package api

import (
	"errors"
	"net/http"
	"net/http/httputil"
	"net/url"
	"strings"

	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/vedantnimbarte/deckcode/server/internal/auth"
	"github.com/vedantnimbarte/deckcode/server/internal/httpx"
)

// The Yjs server is NOT rewritten in Go. httputil.ReverseProxy forwards WebSocket upgrades, so
// Go authenticates the connection and then hands it to the existing Node y-websocket process
// untouched: same-origin cookies, real authorization, and zero new CRDT code.
//
// Before this, server/collab-server.ts accepted any connection to any room. It never inspected
// the request — no token, no Origin check, no verifyClient — so anyone who could reach the port
// could read and write any board by guessing its id.

var errBadRoom = errors.New("collab: unrecognised room")

// ParseRoom splits "doc:<id>" or "board:<id>". Rejecting unprefixed names is what ends "any
// string is a valid room, created on demand", and it doubles as the path-traversal guard, since
// the room name becomes a LevelDB key.
func ParseRoom(room string) (kind, id string, err error) {
	kind, id, found := strings.Cut(room, ":")
	if !found || (kind != "doc" && kind != "board") || id == "" {
		return "", "", errBadRoom
	}
	if strings.ContainsAny(id, "/\\") || strings.Contains(id, "..") {
		return "", "", errBadRoom
	}
	return kind, id, nil
}

// CollabRoutes authenticates /collab/{room} and proxies it to the Node process.
func CollabRoutes(mux *http.ServeMux, pool *pgxpool.Pool, target string) error {
	upstream, err := url.Parse(target)
	if err != nil {
		return err
	}
	proxy := httputil.NewSingleHostReverseProxy(upstream)

	mux.HandleFunc("/collab/{room}", func(w http.ResponseWriter, r *http.Request) {
		me := auth.FromContext(r.Context())
		if me == nil {
			httpx.Fail(w, http.StatusUnauthorized, "Sign in to collaborate.")
			return
		}
		room := r.PathValue("room")
		_, id, err := ParseRoom(room)
		if err != nil {
			httpx.Fail(w, http.StatusBadRequest, "Unrecognised collaboration room.")
			return
		}
		// Yjs has no read-only mode — a connected client can always write — so anything less
		// than edit is refused outright. Viewers get the read-only share page instead.
		if Level(r.Context(), pool, me.ID, id) < LevelEdit {
			httpx.Fail(w, http.StatusForbidden, "You do not have edit access to this.")
			return
		}
		// y-websocket takes the room from the path; keep it as the single trailing segment.
		r.URL.Path = "/" + room
		proxy.ServeHTTP(w, r)
	})
	return nil
}
