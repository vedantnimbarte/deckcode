package api

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func post(t *testing.T, c Config, path, body string) *httptest.ResponseRecorder {
	t.Helper()
	mux := http.NewServeMux()
	c.Routes(mux)
	rec := httptest.NewRecorder()
	req := httptest.NewRequest("POST", path, strings.NewReader(body))
	req.Header.Set("content-type", "application/json")
	mux.ServeHTTP(rec, req)
	return rec
}

func TestAIRequiresKey(t *testing.T) {
	rec := post(t, Config{MaxInstr: 2000}, "/api/ai", `{"action":"rewrite","slide":"# hi"}`)
	if rec.Code != http.StatusBadRequest {
		t.Fatalf("got %d, want 400", rec.Code)
	}
	if !strings.Contains(rec.Body.String(), "ANTHROPIC_API_KEY") {
		t.Fatalf("unhelpful error: %s", rec.Body.String())
	}
}

// The regression this endpoint carries: src/shell/ai.ts posts a free-text `instr` with no
// `action`, and the old handler read only `action`, so Docs' "Ask AI" always 400'd. Both shapes
// must be accepted — here proven by getting *past* the shape check to the upstream call.
func TestAIAcceptsBothShapes(t *testing.T) {
	c := Config{AnthropicKey: "test-key", MaxInstr: 2000}
	for name, body := range map[string]string{
		"action form": `{"action":"rewrite","slide":"# hi"}`,
		"instr form":  `{"instr":"Summarise this","slide":"# hi"}`,
	} {
		rec := post(t, c, "/api/ai", body)
		// No network in tests, so the upstream call fails — but a 502 proves the request was
		// accepted, whereas a 400 would mean it was rejected as malformed.
		if rec.Code == http.StatusBadRequest {
			t.Fatalf("%s: rejected as bad request: %s", name, rec.Body.String())
		}
	}
}

func TestAIRejectsEmptyInstruction(t *testing.T) {
	c := Config{AnthropicKey: "test-key", MaxInstr: 2000}
	rec := post(t, c, "/api/ai", `{"slide":"# hi"}`)
	if rec.Code != http.StatusBadRequest {
		t.Fatalf("got %d, want 400 when neither action nor instr is usable", rec.Code)
	}
}

func TestAssetRejectsNonDataURL(t *testing.T) {
	c := Config{AssetsDir: t.TempDir()}
	rec := post(t, c, "/api/asset", `{"dataUrl":"https://evil.example/x.png","name":"x.png"}`)
	if rec.Code != http.StatusBadRequest {
		t.Fatalf("got %d, want 400", rec.Code)
	}
}

func TestAssetWritesAndSanitisesName(t *testing.T) {
	dir := t.TempDir()
	c := Config{AssetsDir: dir}
	// A traversal attempt in the filename must not escape the assets directory.
	rec := post(t, c, "/api/asset",
		`{"dataUrl":"data:image/png;base64,aGVsbG8=","name":"../../etc/passwd.png"}`)
	if rec.Code != http.StatusOK {
		t.Fatalf("got %d: %s", rec.Code, rec.Body.String())
	}
	var out struct {
		Path string `json:"path"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &out); err != nil {
		t.Fatal(err)
	}
	if !strings.HasPrefix(out.Path, "/assets/") || strings.Contains(out.Path, "..") {
		t.Fatalf("unsafe path returned: %s", out.Path)
	}
	entries, err := os.ReadDir(dir)
	if err != nil || len(entries) != 1 {
		t.Fatalf("expected exactly one file in the assets dir, got %v (%v)", entries, err)
	}
	if got, err := os.ReadFile(filepath.Join(dir, entries[0].Name())); err != nil || string(got) != "hello" {
		t.Fatalf("content not written: %q %v", got, err)
	}
}

func TestImageRequiresKey(t *testing.T) {
	rec := post(t, Config{}, "/api/image", `{"prompt":"a cat"}`)
	if rec.Code != http.StatusBadRequest || !strings.Contains(rec.Body.String(), "IMAGE_API_KEY") {
		t.Fatalf("got %d: %s", rec.Code, rec.Body.String())
	}
}
