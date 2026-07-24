package auth

import (
	"context"
	"errors"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

// User is the server's view of an account. It intentionally has no password field — the hash
// never leaves this package.
type User struct {
	ID        string  `json:"id"`
	Email     string  `json:"email"`
	Name      string  `json:"name"`
	Plan      string  `json:"plan"`
	JobTitle  *string `json:"jobTitle,omitempty"`
	Verified  bool    `json:"verified"`
	Onboarded bool    `json:"onboarded"`
	TwoFactor bool    `json:"twoFactor"`
	Color     string  `json:"color"`
}

var (
	ErrNoUser    = errors.New("auth: no such user")
	ErrDuplicate = errors.New("auth: email already registered")
	ErrBadCode   = errors.New("auth: code is invalid or has expired")
)

const userCols = `id, email, name, plan, job_title, verified, onboarded, two_factor, color`

func scanUser(row pgx.Row) (*User, error) {
	var u User
	if err := row.Scan(&u.ID, &u.Email, &u.Name, &u.Plan, &u.JobTitle, &u.Verified, &u.Onboarded, &u.TwoFactor, &u.Color); err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, ErrNoUser
		}
		return nil, err
	}
	return &u, nil
}

func CreateUser(ctx context.Context, pool *pgxpool.Pool, email, name, pwHash string) (*User, error) {
	row := pool.QueryRow(ctx,
		`insert into users (email, name, pw_hash) values ($1, $2, $3)
		 on conflict (email) do nothing returning `+userCols,
		NormalizeEmail(email), name, pwHash)
	u, err := scanUser(row)
	if errors.Is(err, ErrNoUser) {
		return nil, ErrDuplicate // the conflict fired, so the address is taken
	}
	return u, err
}

func UserByEmail(ctx context.Context, pool *pgxpool.Pool, email string) (*User, error) {
	return scanUser(pool.QueryRow(ctx, `select `+userCols+` from users where email = $1`, NormalizeEmail(email)))
}

func UserByID(ctx context.Context, pool *pgxpool.Pool, id string) (*User, error) {
	return scanUser(pool.QueryRow(ctx, `select `+userCols+` from users where id = $1`, id))
}

func passwordHash(ctx context.Context, pool *pgxpool.Pool, email string) (string, string, error) {
	var id, hash string
	err := pool.QueryRow(ctx, `select id, pw_hash from users where email = $1`, NormalizeEmail(email)).Scan(&id, &hash)
	if errors.Is(err, pgx.ErrNoRows) {
		return "", "", ErrNoUser
	}
	return id, hash, err
}

func SetPassword(ctx context.Context, pool *pgxpool.Pool, userID, hash string) error {
	_, err := pool.Exec(ctx, `update users set pw_hash = $2 where id = $1`, userID, hash)
	return err
}

// PatchUser updates only the fields the caller names. Whitelisted so a client cannot flip
// arbitrary columns — notably `verified`, which the old client-side enterApp() used to force.
func PatchUser(ctx context.Context, pool *pgxpool.Pool, userID string, name, jobTitle *string, onboarded, verified, twoFactor *bool) (*User, error) {
	row := pool.QueryRow(ctx, `
		update users set
			name       = coalesce($2, name),
			job_title  = coalesce($3, job_title),
			onboarded  = coalesce($4, onboarded),
			verified   = coalesce($5, verified),
			two_factor = coalesce($6, two_factor)
		where id = $1
		returning `+userCols, userID, name, jobTitle, onboarded, verified, twoFactor)
	return scanUser(row)
}

// ---- sessions ----

func CreateSession(ctx context.Context, pool *pgxpool.Pool, userID string) (string, error) {
	token, err := NewToken()
	if err != nil {
		return "", err
	}
	_, err = pool.Exec(ctx,
		`insert into sessions (token_hash, user_id, expires_at) values ($1, $2, $3)`,
		HashToken(token), userID, time.Now().Add(SessionTTL))
	if err != nil {
		return "", err
	}
	return token, nil
}

// UserBySession resolves a cookie value, rejecting expired rows rather than relying on a sweep.
func UserBySession(ctx context.Context, pool *pgxpool.Pool, token string) (*User, error) {
	return scanUser(pool.QueryRow(ctx, `
		select `+prefixed(userCols, "u.")+`
		from sessions s join users u on u.id = s.user_id
		where s.token_hash = $1 and s.expires_at > now()`, HashToken(token)))
}

func DeleteSession(ctx context.Context, pool *pgxpool.Pool, token string) error {
	_, err := pool.Exec(ctx, `delete from sessions where token_hash = $1`, HashToken(token))
	return err
}

// ---- one-time codes ----

// IssueCode creates a code bound to a user AND a purpose, with an expiry. The plaintext is
// returned once, to be mailed; only its hash is stored.
func IssueCode(ctx context.Context, pool *pgxpool.Pool, userID, purpose string) (string, error) {
	code, err := NewOTP()
	if err != nil {
		return "", err
	}
	// Supersede any outstanding code for the same purpose so only the newest works.
	if _, err := pool.Exec(ctx,
		`update otp_codes set consumed_at = now() where user_id = $1 and purpose = $2 and consumed_at is null`,
		userID, purpose); err != nil {
		return "", err
	}
	_, err = pool.Exec(ctx,
		`insert into otp_codes (user_id, purpose, code_hash, expires_at) values ($1, $2, $3, $4)`,
		userID, purpose, HashToken(code), time.Now().Add(OTPTTL))
	if err != nil {
		return "", err
	}
	return code, nil
}

// ConsumeCode checks a code against a user and purpose and marks it used, all in one statement
// so a code cannot be redeemed twice by racing requests.
func ConsumeCode(ctx context.Context, pool *pgxpool.Pool, userID, purpose, code string) error {
	tag, err := pool.Exec(ctx, `
		update otp_codes set consumed_at = now()
		where id = (
			select id from otp_codes
			where user_id = $1 and purpose = $2 and code_hash = $3
			  and consumed_at is null and expires_at > now()
			order by created_at desc limit 1
		)`, userID, purpose, HashToken(NormalizeCode(code)))
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return ErrBadCode
	}
	return nil
}

// prefixed qualifies a column list for a join, so userCols can be reused in both the plain
// select and the sessions join without writing the column list twice.
func prefixed(cols, prefix string) string {
	parts := strings.Split(cols, ",")
	for i, c := range parts {
		parts[i] = prefix + strings.TrimSpace(c)
	}
	return strings.Join(parts, ", ")
}
