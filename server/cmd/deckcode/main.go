// Command deckcode serves the built SPA, the JSON API and (from phase 5) the collab proxy on a
// single origin.
package main

import (
	"context"
	"errors"
	"log"
	"net/http"
	"os"
	"os/signal"
	"strconv"
	"syscall"
	"time"

	"github.com/vedantnimbarte/deckcode/server/internal/api"
	"github.com/vedantnimbarte/deckcode/server/internal/auth"
	"github.com/vedantnimbarte/deckcode/server/internal/db"
	"github.com/vedantnimbarte/deckcode/server/internal/mail"
	"github.com/vedantnimbarte/deckcode/server/internal/static"
)

func env(key, fallback string) string {
	if v := os.Getenv(key); v != "" {
		return v
	}
	return fallback
}

func main() {
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	dsn := env("DATABASE_URL", "postgres://deckcode:deckcode@localhost:5432/deckcode?sslmode=disable")
	pool, err := db.Open(ctx, dsn)
	if err != nil {
		log.Fatalf("database: %v", err)
	}
	defer pool.Close()

	secure, _ := strconv.ParseBool(env("COOKIE_SECURE", "false"))
	authSvc := auth.Service{
		Pool:   pool,
		Secure: secure,
		Mail: mail.Sender{
			Host: os.Getenv("SMTP_HOST"),
			Port: env("SMTP_PORT", "587"),
			User: os.Getenv("SMTP_USER"),
			Pass: os.Getenv("SMTP_PASS"),
			From: env("SMTP_FROM", "DeckCode <no-reply@deckcode.local>"),
		},
	}
	assetsDir := env("ASSETS_DIR", "public/assets")
	apiCfg := api.Config{
		AnthropicKey: os.Getenv("ANTHROPIC_API_KEY"),
		DeckModel:    os.Getenv("DECK_MODEL"),
		ImageKey:     os.Getenv("IMAGE_API_KEY"),
		ImageURL:     os.Getenv("IMAGE_API_URL"),
		ImageModel:   os.Getenv("IMAGE_MODEL"),
		AssetsDir:    assetsDir,
		MaxInstr:     2000,
	}

	mux := http.NewServeMux()
	authSvc.Routes(mux)
	apiCfg.Routes(mux)
	api.SyncRoutes(mux, pool)
	api.TeamSvc{Pool: pool, Mail: authSvc.Mail}.Routes(mux)
	api.SearchRoutes(mux, pool)
	api.CommentSvc{Pool: pool}.Routes(mux)
	if err := api.CollabRoutes(mux, pool, env("COLLAB_URL", "http://localhost:1234")); err != nil {
		log.Fatalf("collab proxy: %v", err)
	}
	mux.HandleFunc("GET /api/health", func(w http.ResponseWriter, r *http.Request) {
		if err := pool.Ping(r.Context()); err != nil {
			http.Error(w, "database unavailable", http.StatusServiceUnavailable)
			return
		}
		_, _ = w.Write([]byte("ok"))
	})
	static.Mount(mux, env("DIST_DIR", "dist"), assetsDir)

	addr := ":" + env("PORT", "8080")
	srv := &http.Server{
		Addr:              addr,
		Handler:           static.Headers(authSvc.Attach(mux)),
		ReadHeaderTimeout: 10 * time.Second,
	}

	go func() {
		log.Printf("deckcode listening on %s", addr)
		if err := srv.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
			log.Fatalf("serve: %v", err)
		}
	}()

	<-ctx.Done()
	shutdown, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	if err := srv.Shutdown(shutdown); err != nil {
		log.Printf("shutdown: %v", err)
	}
}
