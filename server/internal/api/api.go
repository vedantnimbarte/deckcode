// Package api ports the endpoints that used to be Vite configureServer middleware, so they exist
// in a built deployment rather than only under `npm run dev`.
package api

import (
	"bytes"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"time"

	"github.com/vedantnimbarte/deckcode/server/internal/httpx"
)

type Config struct {
	AnthropicKey string
	DeckModel    string
	ImageKey     string
	ImageURL     string
	ImageModel   string
	AssetsDir    string // where /api/asset writes, served back at /assets/...
	MaxInstr     int
}

var client = &http.Client{Timeout: 120 * time.Second}

func (c Config) Routes(mux *http.ServeMux) {
	mux.HandleFunc("POST /api/ai", c.ai)
	mux.HandleFunc("POST /api/asset", c.asset)
	mux.HandleFunc("POST /api/image", c.image)
}

// prompts are the deck panel's four fixed actions. src/shell/ai.ts sends a free-text `instr`
// instead; the Vite handler only read `action`, so that path always 400'd. Both are accepted.
var prompts = map[string]string{
	"rewrite":  "Rewrite this slide's markdown to be tighter, clearer, and more compelling for a developer audience. Keep the same slide markdown format (heading, bullets, fenced code). Output only the markdown.",
	"notes":    "Write 2–4 sentences of concise speaker notes for this slide. Output only the notes text.",
	"critique": "Critique this slide for a developer talk: what is weak, what to cut, what is missing. Be specific and brief.",
	"design":   "Suggest concrete visual/structure improvements for this slide — layout, emphasis, what to turn into a diagram or code. Be brief and specific.",
}

func (c Config) ai(w http.ResponseWriter, r *http.Request) {
	var in struct {
		Action string `json:"action"`
		Instr  string `json:"instr"`
		Slide  string `json:"slide"`
	}
	if !httpx.Read(w, r, &in) {
		return
	}
	if c.AnthropicKey == "" {
		httpx.Fail(w, http.StatusBadRequest, "ANTHROPIC_API_KEY not set")
		return
	}
	system := prompts[in.Action]
	if system == "" {
		system = strings.TrimSpace(in.Instr)
		if len(system) > c.MaxInstr {
			system = system[:c.MaxInstr]
		}
	}
	if system == "" {
		httpx.Fail(w, http.StatusBadRequest, "bad request")
		return
	}

	model := c.DeckModel
	if model == "" {
		model = "claude-opus-4-8"
	}
	body, _ := json.Marshal(map[string]any{
		"model":      model,
		"max_tokens": 2000,
		"system":     system,
		"messages":   []map[string]string{{"role": "user", "content": in.Slide}},
	})
	req, _ := http.NewRequestWithContext(r.Context(), "POST", "https://api.anthropic.com/v1/messages", bytes.NewReader(body))
	req.Header.Set("content-type", "application/json")
	req.Header.Set("x-api-key", c.AnthropicKey)
	req.Header.Set("anthropic-version", "2023-06-01")

	res, err := client.Do(req)
	if err != nil {
		httpx.Fail(w, http.StatusBadGateway, err.Error())
		return
	}
	defer res.Body.Close()
	var out struct {
		Content []struct {
			Type string `json:"type"`
			Text string `json:"text"`
		} `json:"content"`
		Error *struct {
			Message string `json:"message"`
		} `json:"error"`
	}
	if err := json.NewDecoder(res.Body).Decode(&out); err != nil {
		httpx.Fail(w, http.StatusBadGateway, "malformed response from the model API")
		return
	}
	if out.Error != nil {
		httpx.Fail(w, http.StatusBadGateway, out.Error.Message)
		return
	}
	var sb strings.Builder
	for _, b := range out.Content {
		if b.Type == "text" {
			sb.WriteString(b.Text)
		}
	}
	httpx.JSON(w, http.StatusOK, map[string]string{"text": sb.String()})
}

var dataURL = regexp.MustCompile(`^data:([\w/+.-]+);base64,(.+)$`)
var unsafeName = regexp.MustCompile(`[^\w.-]`)

func (c Config) asset(w http.ResponseWriter, r *http.Request) {
	var in struct {
		DataURL string `json:"dataUrl"`
		Name    string `json:"name"`
	}
	if !httpx.Read(w, r, &in) {
		return
	}
	m := dataURL.FindStringSubmatch(in.DataURL)
	if m == nil {
		httpx.Fail(w, http.StatusBadRequest, "expected a base64 data URL")
		return
	}
	raw, err := base64.StdEncoding.DecodeString(m[2])
	if err != nil {
		httpx.Fail(w, http.StatusBadRequest, "expected a base64 data URL")
		return
	}
	path, err := c.writeAsset(in.Name, raw)
	if err != nil {
		httpx.Fail(w, http.StatusInternalServerError, err.Error())
		return
	}
	httpx.JSON(w, http.StatusOK, map[string]string{"path": path})
}

// writeAsset sanitises the filename the same way the Vite handler did — the name is attacker
// controlled, and it becomes a path.
func (c Config) writeAsset(name string, raw []byte) (string, error) {
	base := unsafeName.ReplaceAllString(filepath.Base(name), "-")
	if len(base) > 40 {
		base = base[:40]
	}
	ext := filepath.Ext(base)
	stem := strings.TrimSuffix(base, ext)
	if stem == "" {
		stem = "asset"
	}
	if ext == "" {
		ext = ".png"
	}
	file := fmt.Sprintf("%s-%d%s", stem, time.Now().UnixMilli(), ext)
	if err := os.MkdirAll(c.AssetsDir, 0o755); err != nil {
		return "", err
	}
	if err := os.WriteFile(filepath.Join(c.AssetsDir, file), raw, 0o644); err != nil {
		return "", err
	}
	return "/assets/" + file, nil
}

func (c Config) image(w http.ResponseWriter, r *http.Request) {
	var in struct {
		Prompt string `json:"prompt"`
	}
	if !httpx.Read(w, r, &in) {
		return
	}
	if c.ImageKey == "" {
		httpx.Fail(w, http.StatusBadRequest, "Set IMAGE_API_KEY — Claude cannot generate images; use an image model (e.g. OpenAI gpt-image-1).")
		return
	}
	if strings.TrimSpace(in.Prompt) == "" {
		httpx.Fail(w, http.StatusBadRequest, "missing prompt")
		return
	}
	url := c.ImageURL
	if url == "" {
		url = "https://api.openai.com/v1/images/generations"
	}
	model := c.ImageModel
	if model == "" {
		model = "gpt-image-1"
	}
	body, _ := json.Marshal(map[string]any{"model": model, "prompt": in.Prompt, "size": "1024x1024", "n": 1})
	req, _ := http.NewRequestWithContext(r.Context(), "POST", url, bytes.NewReader(body))
	req.Header.Set("content-type", "application/json")
	req.Header.Set("authorization", "Bearer "+c.ImageKey)

	res, err := client.Do(req)
	if err != nil {
		httpx.Fail(w, http.StatusBadGateway, err.Error())
		return
	}
	defer res.Body.Close()
	var out struct {
		Data []struct {
			B64 string `json:"b64_json"`
			URL string `json:"url"`
		} `json:"data"`
		Error *struct {
			Message string `json:"message"`
		} `json:"error"`
	}
	if err := json.NewDecoder(res.Body).Decode(&out); err != nil || out.Error != nil {
		msg := "image API error"
		if out.Error != nil {
			msg = out.Error.Message
		}
		httpx.Fail(w, http.StatusBadGateway, msg)
		return
	}
	if len(out.Data) == 0 {
		httpx.Fail(w, http.StatusBadGateway, "no image in response")
		return
	}
	raw, err := fetchImage(r, out.Data[0].B64, out.Data[0].URL)
	if err != nil {
		httpx.Fail(w, http.StatusBadGateway, err.Error())
		return
	}
	path, err := c.writeAsset("ai.png", raw)
	if err != nil {
		httpx.Fail(w, http.StatusInternalServerError, err.Error())
		return
	}
	httpx.JSON(w, http.StatusOK, map[string]string{"path": path})
}

func fetchImage(r *http.Request, b64, url string) ([]byte, error) {
	if b64 != "" {
		return base64.StdEncoding.DecodeString(b64)
	}
	if url == "" {
		return nil, fmt.Errorf("no image in response")
	}
	req, _ := http.NewRequestWithContext(r.Context(), "GET", url, nil)
	res, err := client.Do(req)
	if err != nil {
		return nil, err
	}
	defer res.Body.Close()
	return io.ReadAll(io.LimitReader(res.Body, 32<<20))
}
