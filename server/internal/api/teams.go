package api

import (
	"context"
	"errors"
	"net/http"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/vedantnimbarte/deckcode/server/internal/auth"
	"github.com/vedantnimbarte/deckcode/server/internal/httpx"
	"github.com/vedantnimbarte/deckcode/server/internal/mail"
)

// Permission levels, matching content_level() in 0003_teams.sql.
const (
	LevelNone = 0
	LevelView = 1
	LevelComm = 2
	LevelEdit = 3
	LevelMng  = 4
)

// Level is the ONLY way handlers ask about access, so the single-item check and the list filter
// can never drift apart — they both call the same SQL function.
func Level(ctx context.Context, pool *pgxpool.Pool, userID, contentID string) int {
	var lvl int
	if err := pool.QueryRow(ctx, `select content_level($1, $2)`, userID, contentID).Scan(&lvl); err != nil {
		return LevelNone
	}
	return lvl
}

type Team struct {
	ID      string `json:"id"`
	Name    string `json:"name"`
	Role    string `json:"role"`
	Members int    `json:"members"`
}

type Member struct {
	UserID string `json:"userId"`
	Email  string `json:"email"`
	Name   string `json:"name"`
	Role   string `json:"role"`
}

type Invite struct {
	ID      string  `json:"id"`
	Email   *string `json:"email"`
	Role    string  `json:"role"`
	Link    string  `json:"link,omitempty"` // returned once, at creation
	Expires string  `json:"expires"`
}

type TeamSvc struct {
	Pool *pgxpool.Pool
	Mail mail.Sender
}

func (s TeamSvc) Routes(mux *http.ServeMux) {
	mux.HandleFunc("GET /api/teams", auth.Require(s.list))
	mux.HandleFunc("POST /api/teams", auth.Require(s.create))
	mux.HandleFunc("GET /api/teams/{id}/members", auth.Require(s.members))
	mux.HandleFunc("PATCH /api/teams/{id}/members/{userId}", auth.Require(s.setRole))
	mux.HandleFunc("DELETE /api/teams/{id}/members/{userId}", auth.Require(s.removeMember))
	mux.HandleFunc("POST /api/teams/{id}/invites", auth.Require(s.invite))
	mux.HandleFunc("GET /api/teams/{id}/invites", auth.Require(s.listInvites))
	mux.HandleFunc("POST /api/invites/accept", auth.Require(s.accept))
	mux.HandleFunc("POST /api/content/{id}/team", auth.Require(s.moveToTeam))
	mux.HandleFunc("POST /api/content/{id}/share", auth.Require(s.share))
	mux.HandleFunc("GET /api/shared", auth.Require(s.sharedWithMe))
}

// teamRole returns the caller's role in a team, or "" when they are not a member.
func (s TeamSvc) teamRole(ctx context.Context, teamID, userID string) string {
	var role string
	err := s.Pool.QueryRow(ctx, `select role from team_members where team_id = $1 and user_id = $2`, teamID, userID).Scan(&role)
	if err != nil {
		return ""
	}
	return role
}

func manages(role string) bool { return role == "owner" || role == "admin" }

func (s TeamSvc) list(w http.ResponseWriter, r *http.Request) {
	me := auth.FromContext(r.Context())
	rows, err := s.Pool.Query(r.Context(), `
		select t.id, t.name, tm.role, (select count(*) from team_members x where x.team_id = t.id)
		from teams t join team_members tm on tm.team_id = t.id
		where tm.user_id = $1 order by t.created_at`, me.ID)
	if err != nil {
		httpx.Fail(w, http.StatusInternalServerError, "Could not load your teams.")
		return
	}
	defer rows.Close()
	out := []Team{}
	for rows.Next() {
		var t Team
		if err := rows.Scan(&t.ID, &t.Name, &t.Role, &t.Members); err != nil {
			httpx.Fail(w, http.StatusInternalServerError, "Could not load your teams.")
			return
		}
		out = append(out, t)
	}
	httpx.JSON(w, http.StatusOK, out)
}

func (s TeamSvc) create(w http.ResponseWriter, r *http.Request) {
	var in struct {
		Name string `json:"name"`
	}
	if !httpx.Read(w, r, &in) {
		return
	}
	name := strings.TrimSpace(in.Name)
	if name == "" {
		httpx.Fail(w, http.StatusBadRequest, "Give the team a name.")
		return
	}
	me := auth.FromContext(r.Context())
	tx, err := s.Pool.Begin(r.Context())
	if err != nil {
		httpx.Fail(w, http.StatusInternalServerError, "Could not create the team.")
		return
	}
	defer tx.Rollback(r.Context()) //nolint:errcheck

	var id string
	if err := tx.QueryRow(r.Context(),
		`insert into teams (name, created_by) values ($1, $2) returning id`, name, me.ID).Scan(&id); err != nil {
		httpx.Fail(w, http.StatusInternalServerError, "Could not create the team.")
		return
	}
	if _, err := tx.Exec(r.Context(),
		`insert into team_members (team_id, user_id, role) values ($1, $2, 'owner')`, id, me.ID); err != nil {
		httpx.Fail(w, http.StatusInternalServerError, "Could not create the team.")
		return
	}
	if err := tx.Commit(r.Context()); err != nil {
		httpx.Fail(w, http.StatusInternalServerError, "Could not create the team.")
		return
	}
	httpx.JSON(w, http.StatusOK, Team{ID: id, Name: name, Role: "owner", Members: 1})
}

func (s TeamSvc) members(w http.ResponseWriter, r *http.Request) {
	me := auth.FromContext(r.Context())
	teamID := r.PathValue("id")
	if s.teamRole(r.Context(), teamID, me.ID) == "" {
		httpx.Fail(w, http.StatusForbidden, "You are not a member of that team.")
		return
	}
	rows, err := s.Pool.Query(r.Context(), `
		select u.id, u.email, u.name, tm.role from team_members tm join users u on u.id = tm.user_id
		where tm.team_id = $1 order by tm.created_at`, teamID)
	if err != nil {
		httpx.Fail(w, http.StatusInternalServerError, "Could not load the members.")
		return
	}
	defer rows.Close()
	out := []Member{}
	for rows.Next() {
		var m Member
		if err := rows.Scan(&m.UserID, &m.Email, &m.Name, &m.Role); err != nil {
			httpx.Fail(w, http.StatusInternalServerError, "Could not load the members.")
			return
		}
		out = append(out, m)
	}
	httpx.JSON(w, http.StatusOK, out)
}

func (s TeamSvc) setRole(w http.ResponseWriter, r *http.Request) {
	var in struct {
		Role string `json:"role"`
	}
	if !httpx.Read(w, r, &in) {
		return
	}
	me := auth.FromContext(r.Context())
	teamID := r.PathValue("id")
	if !manages(s.teamRole(r.Context(), teamID, me.ID)) {
		httpx.Fail(w, http.StatusForbidden, "Only owners and admins can change roles.")
		return
	}
	target := r.PathValue("userId")
	// The last owner cannot be demoted, or the team becomes unmanageable.
	if s.teamRole(r.Context(), teamID, target) == "owner" && in.Role != "owner" && s.ownerCount(r.Context(), teamID) < 2 {
		httpx.Fail(w, http.StatusBadRequest, "A team needs at least one owner.")
		return
	}
	if _, err := s.Pool.Exec(r.Context(),
		`update team_members set role = $3 where team_id = $1 and user_id = $2`, teamID, target, in.Role); err != nil {
		httpx.Fail(w, http.StatusBadRequest, "That role is not valid.")
		return
	}
	httpx.OK(w)
}

func (s TeamSvc) ownerCount(ctx context.Context, teamID string) int {
	var n int
	_ = s.Pool.QueryRow(ctx, `select count(*) from team_members where team_id = $1 and role = 'owner'`, teamID).Scan(&n)
	return n
}

func (s TeamSvc) removeMember(w http.ResponseWriter, r *http.Request) {
	me := auth.FromContext(r.Context())
	teamID := r.PathValue("id")
	target := r.PathValue("userId")
	// Anyone may remove themselves; removing someone else needs manage rights.
	if target != me.ID && !manages(s.teamRole(r.Context(), teamID, me.ID)) {
		httpx.Fail(w, http.StatusForbidden, "Only owners and admins can remove members.")
		return
	}
	if s.teamRole(r.Context(), teamID, target) == "owner" && s.ownerCount(r.Context(), teamID) < 2 {
		httpx.Fail(w, http.StatusBadRequest, "A team needs at least one owner.")
		return
	}
	if _, err := s.Pool.Exec(r.Context(),
		`delete from team_members where team_id = $1 and user_id = $2`, teamID, target); err != nil {
		httpx.Fail(w, http.StatusInternalServerError, "Could not remove the member.")
		return
	}
	httpx.OK(w)
}

// invite creates ONE token with two possible deliveries. That is the whole reason there is one
// code path and one accept endpoint rather than a link flow and an email flow.
func (s TeamSvc) invite(w http.ResponseWriter, r *http.Request) {
	var in struct {
		Email string `json:"email"`
		Role  string `json:"role"`
	}
	if !httpx.Read(w, r, &in) {
		return
	}
	me := auth.FromContext(r.Context())
	teamID := r.PathValue("id")
	if !manages(s.teamRole(r.Context(), teamID, me.ID)) {
		httpx.Fail(w, http.StatusForbidden, "Only owners and admins can invite people.")
		return
	}
	role := in.Role
	if role == "" {
		role = "member"
	}
	token, err := auth.NewToken()
	if err != nil {
		httpx.Fail(w, http.StatusInternalServerError, "Could not create the invite.")
		return
	}
	var email *string
	if e := auth.NormalizeEmail(in.Email); e != "" {
		if !auth.ValidEmail(e) {
			httpx.Fail(w, http.StatusBadRequest, "Enter a valid email address.")
			return
		}
		email = &e
	}
	expires := time.Now().Add(auth.InviteTTL)
	var id string
	if err := s.Pool.QueryRow(r.Context(), `
		insert into invites (team_id, email, role, token_hash, created_by, expires_at)
		values ($1, $2, $3, $4, $5, $6) returning id`,
		teamID, email, role, auth.HashToken(token), me.ID, expires).Scan(&id); err != nil {
		httpx.Fail(w, http.StatusBadRequest, "Could not create the invite.")
		return
	}

	link := "/?invite=" + token
	if email != nil {
		var teamName string
		_ = s.Pool.QueryRow(r.Context(), `select name from teams where id = $1`, teamID).Scan(&teamName)
		body := me.Name + " invited you to the " + teamName + " team on DeckCode.\n\nAccept: " + link +
			"\n\nThis link expires in 7 days."
		_ = s.Mail.Send(*email, "You've been invited to "+teamName, body)
	}
	httpx.JSON(w, http.StatusOK, Invite{ID: id, Email: email, Role: role, Link: link, Expires: expires.Format(time.RFC3339)})
}

func (s TeamSvc) listInvites(w http.ResponseWriter, r *http.Request) {
	me := auth.FromContext(r.Context())
	teamID := r.PathValue("id")
	if !manages(s.teamRole(r.Context(), teamID, me.ID)) {
		httpx.Fail(w, http.StatusForbidden, "Only owners and admins can see invites.")
		return
	}
	rows, err := s.Pool.Query(r.Context(), `
		select id, email, role, expires_at from invites
		where team_id = $1 and accepted_at is null and expires_at > now() order by created_at desc`, teamID)
	if err != nil {
		httpx.Fail(w, http.StatusInternalServerError, "Could not load invites.")
		return
	}
	defer rows.Close()
	out := []Invite{}
	for rows.Next() {
		var i Invite
		var exp time.Time
		if err := rows.Scan(&i.ID, &i.Email, &i.Role, &exp); err != nil {
			httpx.Fail(w, http.StatusInternalServerError, "Could not load invites.")
			return
		}
		i.Expires = exp.Format(time.RFC3339)
		out = append(out, i)
	}
	httpx.JSON(w, http.StatusOK, out)
}

func (s TeamSvc) accept(w http.ResponseWriter, r *http.Request) {
	var in struct {
		Token string `json:"token"`
	}
	if !httpx.Read(w, r, &in) {
		return
	}
	me := auth.FromContext(r.Context())
	const bad = "That invite is invalid, expired, or already used."

	var id, teamID, role string
	var email *string
	err := s.Pool.QueryRow(r.Context(), `
		select id, team_id, role, email from invites
		where token_hash = $1 and expires_at > now() and accepted_at is null`,
		auth.HashToken(strings.TrimSpace(in.Token))).Scan(&id, &teamID, &role, &email)
	if errors.Is(err, pgx.ErrNoRows) {
		httpx.Fail(w, http.StatusBadRequest, bad)
		return
	}
	if err != nil {
		httpx.Fail(w, http.StatusInternalServerError, bad)
		return
	}
	// An email invite additionally requires the accepting account to match.
	if email != nil && !strings.EqualFold(*email, me.Email) {
		httpx.Fail(w, http.StatusForbidden, "That invite was sent to a different email address.")
		return
	}
	if _, err := s.Pool.Exec(r.Context(), `
		insert into team_members (team_id, user_id, role) values ($1, $2, $3)
		on conflict (team_id, user_id) do nothing`, teamID, me.ID, role); err != nil {
		httpx.Fail(w, http.StatusInternalServerError, bad)
		return
	}
	// Email invites are single-use; link invites stay open until they expire. One `if`.
	if email != nil {
		_, _ = s.Pool.Exec(r.Context(),
			`update invites set accepted_at = now(), accepted_by = $2 where id = $1`, id, me.ID)
	}
	httpx.JSON(w, http.StatusOK, map[string]string{"teamId": teamID, "role": role})
}

func (s TeamSvc) moveToTeam(w http.ResponseWriter, r *http.Request) {
	var in struct {
		TeamID *string `json:"teamId"` // null moves it back to private
	}
	if !httpx.Read(w, r, &in) {
		return
	}
	me := auth.FromContext(r.Context())
	contentID := r.PathValue("id")
	if Level(r.Context(), s.Pool, me.ID, contentID) < LevelMng {
		httpx.Fail(w, http.StatusForbidden, "Only the owner can move this.")
		return
	}
	if in.TeamID != nil && s.teamRole(r.Context(), *in.TeamID, me.ID) == "" {
		httpx.Fail(w, http.StatusForbidden, "You are not a member of that team.")
		return
	}
	if _, err := s.Pool.Exec(r.Context(),
		`update content set team_id = $2, seq = nextval('content_seq_seq') where id = $1`, contentID, in.TeamID); err != nil {
		httpx.Fail(w, http.StatusInternalServerError, "Could not move it.")
		return
	}
	httpx.OK(w)
}

// share grants one person access to one item — the "Can edit / Can comment / Can view" labels
// the Shared page already renders.
func (s TeamSvc) share(w http.ResponseWriter, r *http.Request) {
	var in struct {
		Email string `json:"email"`
		Role  string `json:"role"` // "" revokes
	}
	if !httpx.Read(w, r, &in) {
		return
	}
	me := auth.FromContext(r.Context())
	contentID := r.PathValue("id")
	if Level(r.Context(), s.Pool, me.ID, contentID) < LevelMng {
		httpx.Fail(w, http.StatusForbidden, "Only the owner can share this.")
		return
	}
	target, err := auth.UserByEmail(r.Context(), s.Pool, in.Email)
	if err != nil {
		httpx.Fail(w, http.StatusNotFound, "Nobody with that email has an account yet.")
		return
	}
	if in.Role == "" {
		_, _ = s.Pool.Exec(r.Context(),
			`delete from content_acl where content_id = $1 and user_id = $2`, contentID, target.ID)
		httpx.OK(w)
		return
	}
	if _, err := s.Pool.Exec(r.Context(), `
		insert into content_acl (content_id, user_id, role) values ($1, $2, $3)
		on conflict (content_id, user_id) do update set role = excluded.role`,
		contentID, target.ID, in.Role); err != nil {
		httpx.Fail(w, http.StatusBadRequest, "That access level is not valid.")
		return
	}
	httpx.OK(w)
}

// sharedWithMe replaces the hardcoded SHARED array on the "Shared with me" page.
func (s TeamSvc) sharedWithMe(w http.ResponseWriter, r *http.Request) {
	me := auth.FromContext(r.Context())
	rows, err := s.Pool.Query(r.Context(), `
		select c.id, c.kind, c.title, u.name, c.updated_at,
		       case when a.role is not null then a.role else 'viewer' end
		from content c
		join users u on u.id = c.owner_id
		left join content_acl a on a.content_id = c.id and a.user_id = $1
		where c.deleted_at is null and c.owner_id <> $1 and content_level($1, c.id) > 0
		order by c.updated_at desc limit 50`, me.ID)
	if err != nil {
		httpx.Fail(w, http.StatusInternalServerError, "Could not load shared content.")
		return
	}
	defer rows.Close()
	type shared struct {
		ID      string    `json:"id"`
		Kind    string    `json:"kind"`
		Title   string    `json:"title"`
		Owner   string    `json:"owner"`
		Updated time.Time `json:"updated"`
		Role    string    `json:"role"`
	}
	out := []shared{}
	for rows.Next() {
		var s shared
		if err := rows.Scan(&s.ID, &s.Kind, &s.Title, &s.Owner, &s.Updated, &s.Role); err != nil {
			httpx.Fail(w, http.StatusInternalServerError, "Could not load shared content.")
			return
		}
		out = append(out, s)
	}
	httpx.JSON(w, http.StatusOK, out)
}
