// Package httpx holds the small HTTP helpers every handler shares: JSON in, JSON out, and one
// error shape. Deliberately not a framework — the whole point of the stdlib router is that a
// handler stays a plain http.HandlerFunc.
package httpx

import (
	"encoding/json"
	"log"
	"net/http"
)

// Err is the error body every endpoint returns, matching what the Vite middleware sent so the
// existing client error handling (`j.error`) keeps working unchanged.
type Err struct {
	Error string `json:"error"`
}

// JSON writes v with the given status.
func JSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("content-type", "application/json")
	w.WriteHeader(status)
	if v == nil {
		return
	}
	if err := json.NewEncoder(w).Encode(v); err != nil {
		log.Printf("httpx: encode: %v", err)
	}
}

// Fail writes an error body.
func Fail(w http.ResponseWriter, status int, msg string) { JSON(w, status, Err{Error: msg}) }

// Read decodes a JSON request body into dst, capping the size so a malformed client cannot
// exhaust memory. Returns false and writes the error response when it fails.
func Read(w http.ResponseWriter, r *http.Request, dst any) bool {
	defer r.Body.Close()
	dec := json.NewDecoder(http.MaxBytesReader(w, r.Body, 32<<20))
	if err := dec.Decode(dst); err != nil {
		Fail(w, http.StatusBadRequest, "bad request")
		return false
	}
	return true
}

// OK is the {"ok":true} body the disk-mirror endpoints have always returned.
func OK(w http.ResponseWriter) { JSON(w, http.StatusOK, map[string]bool{"ok": true}) }
