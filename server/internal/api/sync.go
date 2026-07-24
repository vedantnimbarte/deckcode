package api

import (
	"encoding/json"
	"net/http"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/vedantnimbarte/deckcode/server/internal/auth"
	"github.com/vedantnimbarte/deckcode/server/internal/httpx"
)

// One endpoint for the whole sync protocol: push a batch of ops, get back everything that has
// changed since the client's cursor. No WebSocket — Yjs covers the cases where real-time
// actually matters, and a doc save does not.

type Op struct {
	Kind  string          `json:"kind"`
	ID    string          `json:"id"`
	Op    string          `json:"op"` // "put" | "del"
	Rev   int64           `json:"rev"`
	Title string          `json:"title"`
	Text  string          `json:"text"`
	Data  json.RawMessage `json:"data"`
	// Outbound doc links, extracted client-side. Backlinks come free with mentions rather than
	// needing a second extractor or a Go-side TipTap parser.
	Links []string `json:"links,omitempty"`
}

type Change struct {
	Kind    string          `json:"kind"`
	ID      string          `json:"id"`
	Data    json.RawMessage `json:"data,omitempty"`
	Rev     int64           `json:"rev"`
	Deleted bool            `json:"deleted,omitempty"`
}

type SyncRequest struct {
	Cursor  int64 `json:"cursor"`
	Initial bool  `json:"initial"` // first-boot upload: never clobber what is already there
	Ops     []Op  `json:"ops"`
}

type SyncResponse struct {
	Cursor  int64    `json:"cursor"`
	Changes []Change `json:"changes"`
}

var kinds = map[string]bool{"deck": true, "doc": true, "sheet": true, "dashboard": true, "board": true}

const maxText = 200 << 10 // ponytail: a huge workbook's text is capped rather than indexed whole

func SyncRoutes(mux *http.ServeMux, pool *pgxpool.Pool) {
	mux.HandleFunc("POST /api/sync", auth.Require(func(w http.ResponseWriter, r *http.Request) {
		user := auth.FromContext(r.Context())
		var in SyncRequest
		if !httpx.Read(w, r, &in) {
			return
		}
		for _, op := range in.Ops {
			if !kinds[op.Kind] || op.ID == "" {
				continue // a malformed op is skipped, not fatal — the rest of the batch still lands
			}
			if err := applyOp(r, pool, user.ID, op, in.Initial); err != nil {
				httpx.Fail(w, http.StatusInternalServerError, "Could not save your changes.")
				return
			}
		}
		changes, cursor, err := pull(r, pool, user.ID, in.Cursor)
		if err != nil {
			httpx.Fail(w, http.StatusInternalServerError, "Could not read your content.")
			return
		}
		httpx.JSON(w, http.StatusOK, SyncResponse{Cursor: cursor, Changes: changes})
	}))
}

func applyOp(r *http.Request, pool *pgxpool.Pool, userID string, op Op, initial bool) error {
	ctx := r.Context()
	if op.Op == "del" {
		// Only someone who could edit it may delete it.
		if Level(ctx, pool, userID, op.ID) < LevelEdit {
			return nil
		}
		_, err := pool.Exec(ctx,
			`update content set deleted_at = now(), seq = nextval('content_seq_seq'), updated_by = $2
			 where id = $1`, op.ID, userID)
		return err
	}

	if len(op.Text) > maxText {
		op.Text = op.Text[:maxText]
	}
	if len(op.Data) == 0 {
		op.Data = json.RawMessage(`{}`)
	}

	// The first-boot upload must merge, never clobber: a second device signing in already has
	// server content, and its local copy is not authoritative.
	if initial {
		_, err := pool.Exec(ctx, `
			insert into content (id, kind, owner_id, title, data, text_body, updated_by)
			values ($1, $2, $3, $4, $5, $6, $3)
			on conflict (id) do nothing`,
			op.ID, op.Kind, userID, op.Title, op.Data, op.Text)
		return err
	}

	// Last writer wins, but nothing is lost: when the client's base revision is stale the current
	// row is copied into content_history first, so the superseded version stays recoverable.
	tx, err := pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx) //nolint:errcheck // no-op once committed

	var curRev int64
	var owner string
	err = tx.QueryRow(ctx, `select rev, owner_id from content where id = $1 for update`, op.ID).Scan(&curRev, &owner)
	switch {
	case err == pgx.ErrNoRows:
		if _, err := tx.Exec(ctx, `
			insert into content (id, kind, owner_id, title, data, text_body, updated_by)
			values ($1, $2, $3, $4, $5, $6, $3)`,
			op.ID, op.Kind, userID, op.Title, op.Data, op.Text); err != nil {
			return err
		}
	case err != nil:
		return err
	default:
		// A stranger's write is dropped rather than errored: one rejected op must not fail the
		// whole batch. Owner, team member and one-off share all resolve through content_level.
		_ = owner
		if Level(ctx, pool, userID, op.ID) < LevelEdit {
			return nil
		}
		if curRev != op.Rev {
			if _, err := tx.Exec(ctx, `
				insert into content_history (content_id, rev, data, updated_at, updated_by)
				select id, rev, data, updated_at, updated_by from content where id = $1
				on conflict do nothing`, op.ID); err != nil {
				return err
			}
		}
		if _, err := tx.Exec(ctx, `
			update content set title = $2, data = $3, text_body = $4, rev = rev + 1,
				seq = nextval('content_seq_seq'), updated_at = now(), updated_by = $5, deleted_at = null
			where id = $1`, op.ID, op.Title, op.Data, op.Text, userID); err != nil {
			return err
		}
	}
	if err := tx.Commit(ctx); err != nil {
		return err
	}
	if op.Kind == "doc" && op.Links != nil {
		return SaveLinks(ctx, pool, op.ID, op.Links)
	}
	return nil
}

func pull(r *http.Request, pool *pgxpool.Pool, userID string, cursor int64) ([]Change, int64, error) {
	rows, err := pool.Query(r.Context(), `
		select kind, id, case when deleted_at is null then data else null end, rev, seq, deleted_at is not null
		from content
		where seq > $2 and content_level($1, id) > 0
		order by seq asc
		limit 500`, userID, cursor)
	if err != nil {
		return nil, cursor, err
	}
	defer rows.Close()

	out := []Change{}
	next := cursor
	for rows.Next() {
		var c Change
		var seq int64
		var data *json.RawMessage
		if err := rows.Scan(&c.Kind, &c.ID, &data, &c.Rev, &seq, &c.Deleted); err != nil {
			return nil, cursor, err
		}
		if data != nil {
			c.Data = *data
		}
		out = append(out, c)
		next = seq
	}
	return out, next, rows.Err()
}
