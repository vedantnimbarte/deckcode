// Package static serves the built SPA and the uploaded assets from one origin as the API, so
// there is no CORS configuration and no SameSite=None cookie to get wrong.
//
// ponytail: the dist directory is read from disk rather than embedded with //go:embed. Embedding
// would force `npm run build` to run before `go build` even for a server-only change; the
// Dockerfile copies dist into the image, which gets the same single-artifact deploy.
package static

import (
	"net/http"
	"os"
	"path/filepath"
	"strings"
)

// Headers applies the cross-origin isolation the WebContainer `run:js` blocks require. These
// were set by vite.config.ts and scripts/serve.ts; without them, Run buttons stop working.
func Headers(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cross-Origin-Opener-Policy", "same-origin")
		w.Header().Set("Cross-Origin-Embedder-Policy", "credentialless")
		next.ServeHTTP(w, r)
	})
}

// Mount registers the SPA at "/" with a history fallback: a path that is not a real file and is
// not an API route serves index.html so client-side routes survive a refresh.
func Mount(mux *http.ServeMux, distDir, assetsDir string) {
	files := http.FileServer(http.Dir(distDir))
	mux.Handle("GET /assets/", http.StripPrefix("/assets/", http.FileServer(http.Dir(assetsDir))))
	mux.HandleFunc("GET /", func(w http.ResponseWriter, r *http.Request) {
		if strings.HasPrefix(r.URL.Path, "/api/") {
			http.NotFound(w, r)
			return
		}
		if p := filepath.Join(distDir, filepath.Clean(r.URL.Path)); r.URL.Path != "/" && exists(p) {
			files.ServeHTTP(w, r)
			return
		}
		index := filepath.Join(distDir, "index.html")
		if !exists(index) {
			http.Error(w, "dist/ not built — run `npm run build`", http.StatusNotFound)
			return
		}
		w.Header().Set("cache-control", "no-cache") // the shell must not pin to an old build
		http.ServeFile(w, r, index)
	})
}

func exists(path string) bool {
	info, err := os.Stat(path)
	return err == nil && !info.IsDir()
}
