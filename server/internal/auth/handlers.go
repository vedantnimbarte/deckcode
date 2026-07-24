package auth

import (
	"context"
	"errors"
	"net/http"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/vedantnimbarte/deckcode/server/internal/httpx"
	"github.com/vedantnimbarte/deckcode/server/internal/mail"
)

const CookieName = "dc_session"

type ctxKey struct{}

// FromContext returns the signed-in user, or nil. Handlers behind Require never see nil.
func FromContext(ctx context.Context) *User {
	u, _ := ctx.Value(ctxKey{}).(*User)
	return u
}

type Service struct {
	Pool   *pgxpool.Pool
	Mail   mail.Sender
	Secure bool // Secure cookie flag; false for plain-http local dev
}

func (s Service) setCookie(w http.ResponseWriter, token string) {
	http.SetCookie(w, &http.Cookie{
		Name:     CookieName,
		Value:    token,
		Path:     "/",
		HttpOnly: true,
		Secure:   s.Secure,
		SameSite: http.SameSiteLaxMode,
		Expires:  time.Now().Add(SessionTTL),
	})
}

func (s Service) clearCookie(w http.ResponseWriter) {
	http.SetCookie(w, &http.Cookie{
		Name: CookieName, Value: "", Path: "/", HttpOnly: true,
		Secure: s.Secure, SameSite: http.SameSiteLaxMode, MaxAge: -1,
	})
}

// Attach resolves the session cookie into the request context for every request. It never
// rejects — Require does that — so public routes keep working while still knowing who is asking.
func (s Service) Attach(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if c, err := r.Cookie(CookieName); err == nil && c.Value != "" {
			if u, err := UserBySession(r.Context(), s.Pool, c.Value); err == nil {
				r = r.WithContext(context.WithValue(r.Context(), ctxKey{}, u))
			}
		}
		next.ServeHTTP(w, r)
	})
}

// Require rejects anonymous requests.
func Require(h http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if FromContext(r.Context()) == nil {
			httpx.Fail(w, http.StatusUnauthorized, "Sign in to continue.")
			return
		}
		h(w, r)
	}
}

// Routes registers every auth endpoint. Go 1.22 ServeMux patterns carry the method, so there is
// no router dependency and no per-handler method check.
func (s Service) Routes(mux *http.ServeMux) {
	mux.HandleFunc("POST /api/auth/register", s.register)
	mux.HandleFunc("POST /api/auth/signin", s.signIn)
	mux.HandleFunc("POST /api/auth/signout", s.signOut)
	mux.HandleFunc("GET /api/auth/me", s.me)
	mux.HandleFunc("PATCH /api/auth/me", Require(s.patchMe))
	mux.HandleFunc("POST /api/auth/code/send", Require(s.sendCode))
	mux.HandleFunc("POST /api/auth/code/verify", Require(s.verifyCode))
	mux.HandleFunc("POST /api/auth/password/forgot", s.forgot)
	mux.HandleFunc("POST /api/auth/password/reset", s.reset)
}

type credentials struct {
	Name     string `json:"name"`
	Email    string `json:"email"`
	Password string `json:"password"`
}

func (s Service) register(w http.ResponseWriter, r *http.Request) {
	var in credentials
	if !httpx.Read(w, r, &in) {
		return
	}
	if !ValidEmail(in.Email) {
		httpx.Fail(w, http.StatusBadRequest, "Enter a valid email address.")
		return
	}
	if problem := PasswordProblem(in.Password); problem != "" {
		httpx.Fail(w, http.StatusBadRequest, problem)
		return
	}
	hash, err := HashPassword(in.Password)
	if err != nil {
		httpx.Fail(w, http.StatusInternalServerError, "Could not create the account.")
		return
	}
	u, err := CreateUser(r.Context(), s.Pool, in.Email, in.Name, hash)
	if errors.Is(err, ErrDuplicate) {
		httpx.Fail(w, http.StatusConflict, "That email already has an account. Sign in instead.")
		return
	}
	if err != nil {
		httpx.Fail(w, http.StatusInternalServerError, "Could not create the account.")
		return
	}
	s.startSession(w, r, u)
	s.mailCode(r.Context(), u, "verify")
	httpx.JSON(w, http.StatusOK, u)
}

func (s Service) signIn(w http.ResponseWriter, r *http.Request) {
	var in credentials
	if !httpx.Read(w, r, &in) {
		return
	}
	// One message for both failures — never reveal which addresses are registered.
	const wrong = "That email and password don't match."
	id, hash, err := passwordHash(r.Context(), s.Pool, in.Email)
	if err != nil {
		// Spend comparable time on an unknown address so the response time does not leak
		// whether the account exists.
		_, _ = HashPassword(in.Password)
		httpx.Fail(w, http.StatusUnauthorized, wrong)
		return
	}
	ok, err := VerifyPassword(hash, in.Password)
	if err != nil || !ok {
		httpx.Fail(w, http.StatusUnauthorized, wrong)
		return
	}
	u, err := UserByID(r.Context(), s.Pool, id)
	if err != nil {
		httpx.Fail(w, http.StatusUnauthorized, wrong)
		return
	}
	s.startSession(w, r, u)
	httpx.JSON(w, http.StatusOK, u)
}

func (s Service) startSession(w http.ResponseWriter, r *http.Request, u *User) {
	token, err := CreateSession(r.Context(), s.Pool, u.ID)
	if err != nil {
		httpx.Fail(w, http.StatusInternalServerError, "Could not start a session.")
		return
	}
	s.setCookie(w, token)
}

func (s Service) signOut(w http.ResponseWriter, r *http.Request) {
	if c, err := r.Cookie(CookieName); err == nil && c.Value != "" {
		_ = DeleteSession(r.Context(), s.Pool, c.Value)
	}
	s.clearCookie(w)
	httpx.OK(w)
}

// me is the single call the client makes before its first render, so the six synchronous
// session readers in src/auth/session.ts can stay synchronous behind a cache.
func (s Service) me(w http.ResponseWriter, r *http.Request) {
	u := FromContext(r.Context())
	if u == nil {
		httpx.JSON(w, http.StatusOK, map[string]any{"user": nil})
		return
	}
	httpx.JSON(w, http.StatusOK, map[string]any{"user": u})
}

func (s Service) patchMe(w http.ResponseWriter, r *http.Request) {
	var in struct {
		Name      *string `json:"name"`
		JobTitle  *string `json:"jobTitle"`
		Onboarded *bool   `json:"onboarded"`
		TwoFactor *bool   `json:"twoFactor"`
	}
	if !httpx.Read(w, r, &in) {
		return
	}
	// `verified` is deliberately absent from the accepted fields: the old client-side
	// enterApp() set it directly, which a real backend cannot honour. It moves only through
	// code verification below.
	u, err := PatchUser(r.Context(), s.Pool, FromContext(r.Context()).ID, in.Name, in.JobTitle, in.Onboarded, nil, in.TwoFactor)
	if err != nil {
		httpx.Fail(w, http.StatusInternalServerError, "Could not save your profile.")
		return
	}
	httpx.JSON(w, http.StatusOK, u)
}

func (s Service) mailCode(ctx context.Context, u *User, purpose string) {
	code, err := IssueCode(ctx, s.Pool, u.ID, purpose)
	if err != nil {
		return
	}
	subject := "Your DeckCode verification code"
	if purpose == "reset" {
		subject = "Reset your DeckCode password"
	}
	body := "Your code is " + code + "\n\nIt expires in 15 minutes. If you didn't ask for it, ignore this email."
	if err := s.Mail.Send(u.Email, subject, body); err != nil {
		// Logged by the sender; the caller still reports success so the response never
		// discloses whether an address is deliverable.
		_ = err
	}
}

func (s Service) sendCode(w http.ResponseWriter, r *http.Request) {
	var in struct {
		Purpose string `json:"purpose"`
	}
	if !httpx.Read(w, r, &in) {
		return
	}
	if in.Purpose != "verify" && in.Purpose != "signin" {
		httpx.Fail(w, http.StatusBadRequest, "bad request")
		return
	}
	s.mailCode(r.Context(), FromContext(r.Context()), in.Purpose)
	httpx.OK(w)
}

func (s Service) verifyCode(w http.ResponseWriter, r *http.Request) {
	var in struct {
		Purpose string `json:"purpose"`
		Code    string `json:"code"`
	}
	if !httpx.Read(w, r, &in) {
		return
	}
	u := FromContext(r.Context())
	if in.Purpose == "" {
		in.Purpose = "verify"
	}
	if err := ConsumeCode(r.Context(), s.Pool, u.ID, in.Purpose, in.Code); err != nil {
		httpx.Fail(w, http.StatusBadRequest, "That code is invalid or has expired.")
		return
	}
	yes := true
	out, err := PatchUser(r.Context(), s.Pool, u.ID, nil, nil, nil, &yes, nil)
	if err != nil {
		httpx.Fail(w, http.StatusInternalServerError, "Could not verify the account.")
		return
	}
	httpx.JSON(w, http.StatusOK, out)
}

// forgot always reports success — the response must not reveal whether an address is registered.
func (s Service) forgot(w http.ResponseWriter, r *http.Request) {
	var in struct {
		Email string `json:"email"`
	}
	if !httpx.Read(w, r, &in) {
		return
	}
	if u, err := UserByEmail(r.Context(), s.Pool, in.Email); err == nil {
		s.mailCode(r.Context(), u, "reset")
	}
	httpx.OK(w)
}

func (s Service) reset(w http.ResponseWriter, r *http.Request) {
	var in struct {
		Email    string `json:"email"`
		Code     string `json:"code"`
		Password string `json:"password"`
	}
	if !httpx.Read(w, r, &in) {
		return
	}
	if problem := PasswordProblem(in.Password); problem != "" {
		httpx.Fail(w, http.StatusBadRequest, problem)
		return
	}
	u, err := UserByEmail(r.Context(), s.Pool, in.Email)
	if err != nil {
		httpx.Fail(w, http.StatusBadRequest, "That reset link is no longer valid. Request a new one.")
		return
	}
	if err := ConsumeCode(r.Context(), s.Pool, u.ID, "reset", in.Code); err != nil {
		httpx.Fail(w, http.StatusBadRequest, "That reset link is no longer valid. Request a new one.")
		return
	}
	hash, err := HashPassword(in.Password)
	if err != nil || SetPassword(r.Context(), s.Pool, u.ID, hash) != nil {
		httpx.Fail(w, http.StatusInternalServerError, "Could not reset the password.")
		return
	}
	// Every existing session is invalidated: a password reset is also a "sign me out
	// everywhere", and the point of a reset is often that someone else had access.
	_, _ = s.Pool.Exec(r.Context(), `delete from sessions where user_id = $1`, u.ID)
	httpx.OK(w)
}
