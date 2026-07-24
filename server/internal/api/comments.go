package api

import (
	"context"
	"net/http"
	"regexp"
	"strings"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/vedantnimbarte/deckcode/server/internal/auth"
	"github.com/vedantnimbarte/deckcode/server/internal/httpx"
)

type Comment struct {
	ID       string     `json:"id"`
	ThreadID string     `json:"threadId"`
	Author   string     `json:"author"`
	AuthorID string     `json:"authorId"`
	Body     string     `json:"body"`
	Resolved *time.Time `json:"resolved,omitempty"`
	Created  time.Time  `json:"created"`
}

type Backlink struct {
	ID    string `json:"id"`
	Title string `json:"title"`
	Kind  string `json:"kind"`
}

type CommentSvc struct{ Pool *pgxpool.Pool }

func (s CommentSvc) Routes(mux *http.ServeMux) {
	mux.HandleFunc("GET /api/content/{id}/comments", auth.Require(s.list))
	mux.HandleFunc("POST /api/content/{id}/comments", auth.Require(s.add))
	mux.HandleFunc("POST /api/comments/{id}/resolve", auth.Require(s.resolve))
	mux.HandleFunc("DELETE /api/comments/{id}", auth.Require(s.remove))
	mux.HandleFunc("GET /api/content/{id}/backlinks", auth.Require(s.backlinks))
	mux.HandleFunc("GET /api/mentions", auth.Require(s.mentions))
	mux.HandleFunc("GET /api/people", auth.Require(s.people))
}

func (s CommentSvc) list(w http.ResponseWriter, r *http.Request) {
	me := auth.FromContext(r.Context())
	id := r.PathValue("id")
	if Level(r.Context(), s.Pool, me.ID, id) < LevelView {
		httpx.Fail(w, http.StatusForbidden, "You do not have access to this.")
		return
	}
	rows, err := s.Pool.Query(r.Context(), `
		select c.id, c.thread_id, u.name, c.author_id, c.body, c.resolved_at, c.created_at
		from comments c join users u on u.id = c.author_id
		where c.content_id = $1 order by c.created_at`, id)
	if err != nil {
		httpx.Fail(w, http.StatusInternalServerError, "Could not load comments.")
		return
	}
	defer rows.Close()
	out := []Comment{}
	for rows.Next() {
		var c Comment
		if err := rows.Scan(&c.ID, &c.ThreadID, &c.Author, &c.AuthorID, &c.Body, &c.Resolved, &c.Created); err != nil {
			httpx.Fail(w, http.StatusInternalServerError, "Could not load comments.")
			return
		}
		out = append(out, c)
	}
	httpx.JSON(w, http.StatusOK, out)
}

var mentionRe = regexp.MustCompile(`@([\w.+-]+@[\w.-]+\.\w{2,})`)

func (s CommentSvc) add(w http.ResponseWriter, r *http.Request) {
	var in struct {
		ThreadID string `json:"threadId"`
		Body     string `json:"body"`
	}
	if !httpx.Read(w, r, &in) {
		return
	}
	me := auth.FromContext(r.Context())
	id := r.PathValue("id")
	// Commenting needs comment rights — the middle rung of the item-role vocabulary, which
	// finally means something now.
	if Level(r.Context(), s.Pool, me.ID, id) < LevelComm {
		httpx.Fail(w, http.StatusForbidden, "You do not have permission to comment here.")
		return
	}
	body := strings.TrimSpace(in.Body)
	if body == "" {
		httpx.Fail(w, http.StatusBadRequest, "Write something first.")
		return
	}
	thread := in.ThreadID
	var out Comment
	if err := s.Pool.QueryRow(r.Context(), `
		insert into comments (content_id, thread_id, author_id, body)
		values ($1, coalesce(nullif($2,'')::uuid, gen_random_uuid()), $3, $4)
		returning id, thread_id, created_at`, id, thread, me.ID, body).
		Scan(&out.ID, &out.ThreadID, &out.Created); err != nil {
		httpx.Fail(w, http.StatusBadRequest, "Could not post the comment.")
		return
	}
	out.Author = me.Name
	out.AuthorID = me.ID
	out.Body = body
	// A comment body is plain text, so @mentions are matched by regex here rather than needing a
	// second rich editor per thread.
	s.recordMentions(r.Context(), id, out.ID, body)
	httpx.JSON(w, http.StatusOK, out)
}

func (s CommentSvc) recordMentions(ctx context.Context, contentID, commentID, body string) {
	for _, m := range mentionRe.FindAllStringSubmatch(body, -1) {
		u, err := auth.UserByEmail(ctx, s.Pool, m[1])
		if err != nil {
			continue
		}
		_, _ = s.Pool.Exec(ctx,
			`insert into mentions (comment_id, content_id, user_id) values ($1, $2, $3)`,
			commentID, contentID, u.ID)
	}
}

func (s CommentSvc) resolve(w http.ResponseWriter, r *http.Request) {
	me := auth.FromContext(r.Context())
	// Resolving the thread resolves every comment in it, so a resolved thread cannot come back
	// half-open.
	tag, err := s.Pool.Exec(r.Context(), `
		update comments set resolved_at = now()
		where thread_id = (select thread_id from comments where id = $1)
		  and content_level($2, content_id) >= 2`, r.PathValue("id"), me.ID)
	if err != nil || tag.RowsAffected() == 0 {
		httpx.Fail(w, http.StatusForbidden, "Could not resolve that thread.")
		return
	}
	httpx.OK(w)
}

func (s CommentSvc) remove(w http.ResponseWriter, r *http.Request) {
	me := auth.FromContext(r.Context())
	// Only the author deletes their own comment; anyone else resolves the thread instead.
	tag, err := s.Pool.Exec(r.Context(),
		`delete from comments where id = $1 and author_id = $2`, r.PathValue("id"), me.ID)
	if err != nil || tag.RowsAffected() == 0 {
		httpx.Fail(w, http.StatusForbidden, "You can only delete your own comments.")
		return
	}
	httpx.OK(w)
}

func (s CommentSvc) backlinks(w http.ResponseWriter, r *http.Request) {
	me := auth.FromContext(r.Context())
	id := r.PathValue("id")
	rows, err := s.Pool.Query(r.Context(), `
		select c.id, c.title, c.kind from doc_links l join content c on c.id = l.from_id
		where l.to_id = $1 and c.deleted_at is null and content_level($2, c.id) > 0
		order by c.updated_at desc limit 50`, id, me.ID)
	if err != nil {
		httpx.Fail(w, http.StatusInternalServerError, "Could not load backlinks.")
		return
	}
	defer rows.Close()
	out := []Backlink{}
	for rows.Next() {
		var b Backlink
		if err := rows.Scan(&b.ID, &b.Title, &b.Kind); err != nil {
			httpx.Fail(w, http.StatusInternalServerError, "Could not load backlinks.")
			return
		}
		out = append(out, b)
	}
	httpx.JSON(w, http.StatusOK, out)
}

func (s CommentSvc) mentions(w http.ResponseWriter, r *http.Request) {
	me := auth.FromContext(r.Context())
	rows, err := s.Pool.Query(r.Context(), `
		select m.id, c.content_id, cm.title, c.body, m.seen_at is not null
		from mentions m
		join comments c on c.id = m.comment_id
		join content cm on cm.id = m.content_id
		where m.user_id = $1 order by m.created_at desc limit 50`, me.ID)
	if err != nil {
		httpx.Fail(w, http.StatusInternalServerError, "Could not load mentions.")
		return
	}
	defer rows.Close()
	type mention struct {
		ID    string `json:"id"`
		DocID string `json:"docId"`
		Title string `json:"title"`
		Body  string `json:"body"`
		Seen  bool   `json:"seen"`
	}
	out := []mention{}
	for rows.Next() {
		var m mention
		if err := rows.Scan(&m.ID, &m.DocID, &m.Title, &m.Body, &m.Seen); err != nil {
			httpx.Fail(w, http.StatusInternalServerError, "Could not load mentions.")
			return
		}
		out = append(out, m)
	}
	httpx.JSON(w, http.StatusOK, out)
}

// people backs the @-mention picker: everyone who shares a team with the caller. There was no
// user directory at all before — the only "other people" in the app were four hardcoded names.
func (s CommentSvc) people(w http.ResponseWriter, r *http.Request) {
	me := auth.FromContext(r.Context())
	rows, err := s.Pool.Query(r.Context(), `
		select distinct u.id, u.email, u.name from users u
		join team_members mine on mine.user_id = $1
		join team_members theirs on theirs.team_id = mine.team_id and theirs.user_id = u.id
		where u.id <> $1 order by u.name limit 200`, me.ID)
	if err != nil {
		httpx.Fail(w, http.StatusInternalServerError, "Could not load people.")
		return
	}
	defer rows.Close()
	type person struct {
		ID    string `json:"id"`
		Email string `json:"email"`
		Name  string `json:"name"`
	}
	out := []person{}
	for rows.Next() {
		var p person
		if err := rows.Scan(&p.ID, &p.Email, &p.Name); err != nil {
			httpx.Fail(w, http.StatusInternalServerError, "Could not load people.")
			return
		}
		out = append(out, p)
	}
	httpx.JSON(w, http.StatusOK, out)
}

// SaveLinks replaces a document's outbound links. Called from the sync handler with the list the
// client extracted, so the server never parses TipTap JSON.
func SaveLinks(ctx context.Context, pool *pgxpool.Pool, fromID string, links []string) error {
	tx, err := pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx) //nolint:errcheck
	if _, err := tx.Exec(ctx, `delete from doc_links where from_id = $1`, fromID); err != nil {
		return err
	}
	for _, to := range links {
		if to == "" || to == fromID {
			continue
		}
		if _, err := tx.Exec(ctx,
			`insert into doc_links (from_id, to_id) values ($1, $2) on conflict do nothing`, fromID, to); err != nil {
			return err
		}
	}
	return tx.Commit(ctx)
}
