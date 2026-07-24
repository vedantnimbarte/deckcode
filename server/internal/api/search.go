package api

import (
	"net/http"
	"strings"

	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/vedantnimbarte/deckcode/server/internal/auth"
	"github.com/vedantnimbarte/deckcode/server/internal/httpx"
)

// Search runs in Postgres rather than the client for three reasons, in order of weight:
//  1. permissions must be enforced server-side — search results ARE content disclosure;
//  2. sheets would need getWorkbook(id) per workbook, i.e. N localStorage reads plus N JSON.parse
//     on every keystroke, which is exactly the cost the server already paid at write time;
//  3. content.text_body already exists from the sync layer, so this is a query, not a subsystem.

type Hit struct {
	Kind    string `json:"kind"`
	ID      string `json:"id"`
	Title   string `json:"title"`
	Snippet string `json:"snippet"`
}

func SearchRoutes(mux *http.ServeMux, pool *pgxpool.Pool) {
	mux.HandleFunc("GET /api/search", auth.Require(func(w http.ResponseWriter, r *http.Request) {
		me := auth.FromContext(r.Context())
		q := strings.TrimSpace(r.URL.Query().Get("q"))
		if q == "" {
			httpx.JSON(w, http.StatusOK, []Hit{})
			return
		}
		// websearch_to_tsquery accepts what people actually type — quoted phrases, OR, leading
		// minus — without throwing on syntax the way to_tsquery does.
		rows, err := pool.Query(r.Context(), `
			select kind, id, title,
			       ts_headline('english', left(text_body, 20000), websearch_to_tsquery('english', $2),
			                   'MaxFragments=1, MaxWords=18, MinWords=6, StartSel=<<, StopSel=>>')
			from content
			where deleted_at is null
			  and search @@ websearch_to_tsquery('english', $2)
			  and content_level($1, id) > 0
			order by ts_rank(search, websearch_to_tsquery('english', $2)) desc, updated_at desc
			limit 30`, me.ID, q)
		if err != nil {
			httpx.Fail(w, http.StatusInternalServerError, "Search is unavailable.")
			return
		}
		defer rows.Close()

		out := []Hit{}
		for rows.Next() {
			var h Hit
			if err := rows.Scan(&h.Kind, &h.ID, &h.Title, &h.Snippet); err != nil {
				httpx.Fail(w, http.StatusInternalServerError, "Search is unavailable.")
				return
			}
			out = append(out, h)
		}
		httpx.JSON(w, http.StatusOK, out)
	}))
}
