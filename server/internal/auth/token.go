package auth

import (
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"math/big"
	"strings"
	"time"
)

// Session and OTP secrets. Everything here is pure so it is testable without a database; the
// SQL that stores these lives in store.go.
//
// The client mock this replaces had four holes, all closed here: codes were stored in plaintext
// and shown in the UI, never expired, were not bound to an email or a purpose, and were not
// consumed on use.

const (
	SessionTTL = 30 * 24 * time.Hour
	OTPTTL     = 15 * time.Minute
	InviteTTL  = 7 * 24 * time.Hour
)

// NewToken returns a 32-byte random secret, hex encoded. This is the value that goes in the
// cookie or an invite link — only its hash is ever stored.
func NewToken() (string, error) {
	b := make([]byte, 32)
	if _, err := rand.Read(b); err != nil {
		return "", err
	}
	return hex.EncodeToString(b), nil
}

// HashToken is the at-rest form of any bearer secret. A database leak must not yield usable
// sessions or invite links.
func HashToken(token string) []byte {
	sum := sha256.Sum256([]byte(token))
	return sum[:]
}

// NewOTP returns a uniformly distributed 6-digit code. crypto/rand with a modulus would bias the
// low digits; big.Int's Int does rejection sampling.
func NewOTP() (string, error) {
	n, err := rand.Int(rand.Reader, big.NewInt(1_000_000))
	if err != nil {
		return "", err
	}
	s := n.String()
	return strings.Repeat("0", 6-len(s)) + s, nil
}

// NormalizeCode strips the spacing people paste in from an email.
func NormalizeCode(code string) string {
	return strings.Map(func(r rune) rune {
		if r >= '0' && r <= '9' {
			return r
		}
		return -1
	}, code)
}

// NormalizeEmail matches the client's contract: trimmed and lowercased, so a session lookup and
// a sign-in agree on the key. session.test.ts asserts this.
func NormalizeEmail(email string) string { return strings.ToLower(strings.TrimSpace(email)) }
