package static

import (
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"
)

func newDist(t *testing.T) string {
	t.Helper()
	dir := t.TempDir()
	if err := os.WriteFile(filepath.Join(dir, "index.html"), []byte("<!doctype html>SHELL"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "app.js"), []byte("console.log(1)"), 0o644); err != nil {
		t.Fatal(err)
	}
	return dir
}

func TestSPAFallback(t *testing.T) {
	mux := http.NewServeMux()
	Mount(mux, newDist(t), t.TempDir())

	// A client route that is not a file must serve the shell, or a refresh 404s.
	for _, path := range []string{"/", "/?view=docs", "/anything/deep"} {
		rec := httptest.NewRecorder()
		mux.ServeHTTP(rec, httptest.NewRequest("GET", path, nil))
		if rec.Code != http.StatusOK {
			t.Fatalf("%s: got %d, want 200", path, rec.Code)
		}
		if body := rec.Body.String(); body != "<!doctype html>SHELL" {
			t.Fatalf("%s: served %q, want the shell", path, body)
		}
	}
}

func TestRealFileWins(t *testing.T) {
	mux := http.NewServeMux()
	Mount(mux, newDist(t), t.TempDir())
	rec := httptest.NewRecorder()
	mux.ServeHTTP(rec, httptest.NewRequest("GET", "/app.js", nil))
	if rec.Body.String() != "console.log(1)" {
		t.Fatalf("a real file must not fall through to index.html, got %q", rec.Body.String())
	}
}

// An unmatched /api/ path must 404 rather than quietly returning the HTML shell — otherwise a
// client fetch gets a 200 full of markup and fails somewhere far away.
func TestAPIPathsDoNotFallThrough(t *testing.T) {
	mux := http.NewServeMux()
	Mount(mux, newDist(t), t.TempDir())
	rec := httptest.NewRecorder()
	mux.ServeHTTP(rec, httptest.NewRequest("GET", "/api/nope", nil))
	if rec.Code != http.StatusNotFound {
		t.Fatalf("got %d, want 404", rec.Code)
	}
}

// WebContainer `run:js` blocks need cross-origin isolation; losing these headers breaks the Run
// button silently, so they are asserted rather than assumed.
func TestIsolationHeaders(t *testing.T) {
	h := Headers(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {}))
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest("GET", "/", nil))
	if got := rec.Header().Get("Cross-Origin-Opener-Policy"); got != "same-origin" {
		t.Fatalf("COOP = %q", got)
	}
	if got := rec.Header().Get("Cross-Origin-Embedder-Policy"); got != "credentialless" {
		t.Fatalf("COEP = %q", got)
	}
}
