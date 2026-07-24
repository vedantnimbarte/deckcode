package auth

import (
	"strings"
	"testing"
)

func TestHashPasswordRoundTrip(t *testing.T) {
	hash, err := HashPassword("correct horse battery staple 1")
	if err != nil {
		t.Fatalf("hash: %v", err)
	}
	if strings.Contains(hash, "correct horse") {
		t.Fatal("the hash contains the password in cleartext")
	}
	if !strings.HasPrefix(hash, "$argon2id$") {
		t.Fatalf("unexpected encoding: %s", hash)
	}

	ok, err := VerifyPassword(hash, "correct horse battery staple 1")
	if err != nil || !ok {
		t.Fatalf("correct password rejected: ok=%v err=%v", ok, err)
	}
	ok, err = VerifyPassword(hash, "wrong password 1")
	if err != nil {
		t.Fatalf("verify: %v", err)
	}
	if ok {
		t.Fatal("wrong password accepted")
	}
}

func TestHashPasswordIsSalted(t *testing.T) {
	a, _ := HashPassword("same password 1")
	b, _ := HashPassword("same password 1")
	if a == b {
		t.Fatal("two hashes of the same password are identical — the salt is not random")
	}
}

func TestVerifyRejectsMalformed(t *testing.T) {
	for _, bad := range []string{"", "plain", "$argon2id$broken", "$bcrypt$v=19$m=1,t=1,p=1$c2FsdA$aGFzaA"} {
		if _, err := VerifyPassword(bad, "x"); err == nil {
			t.Fatalf("expected an error for %q", bad)
		}
	}
}

func TestNewOTPShape(t *testing.T) {
	seen := map[string]bool{}
	for i := 0; i < 200; i++ {
		code, err := NewOTP()
		if err != nil {
			t.Fatalf("otp: %v", err)
		}
		if len(code) != 6 {
			t.Fatalf("expected 6 digits, got %q", code)
		}
		for _, r := range code {
			if r < '0' || r > '9' {
				t.Fatalf("non-digit in %q", code)
			}
		}
		seen[code] = true
	}
	if len(seen) < 100 {
		t.Fatalf("only %d distinct codes in 200 draws — not random enough", len(seen))
	}
}

func TestHashTokenIsStableAndNotReversible(t *testing.T) {
	tok, err := NewToken()
	if err != nil {
		t.Fatalf("token: %v", err)
	}
	if len(tok) != 64 {
		t.Fatalf("expected 32 bytes hex, got %d chars", len(tok))
	}
	a := HashToken(tok)
	b := HashToken(tok)
	if string(a) != string(b) {
		t.Fatal("hashing is not deterministic")
	}
	if strings.Contains(string(a), tok) {
		t.Fatal("the stored hash contains the token")
	}
	if string(HashToken(tok)) == string(HashToken(tok+"x")) {
		t.Fatal("distinct tokens collide")
	}
}

func TestNormalizeCode(t *testing.T) {
	for in, want := range map[string]string{
		"123 456":  "123456",
		"123-456":  "123456",
		"  123456": "123456",
		"abc123":   "123",
	} {
		if got := NormalizeCode(in); got != want {
			t.Fatalf("NormalizeCode(%q) = %q, want %q", in, got, want)
		}
	}
}

// The client contract asserted by src/auth/session.test.ts: sign-in trims and lowercases, so
// "  ADA@example.com  " and "ada@example.com" are the same account.
func TestNormalizeEmail(t *testing.T) {
	if got := NormalizeEmail("  ADA@Example.COM  "); got != "ada@example.com" {
		t.Fatalf("got %q", got)
	}
}

func TestValidEmail(t *testing.T) {
	good := []string{"a@b.co", "first.last+tag@sub.example.com"}
	bad := []string{"", "a@b", "no-at.com", "spaces in@example.com"}
	for _, e := range good {
		if !ValidEmail(e) {
			t.Fatalf("%q should be valid", e)
		}
	}
	for _, e := range bad {
		if ValidEmail(e) {
			t.Fatalf("%q should be invalid", e)
		}
	}
}

// Messages are asserted verbatim so the client and server never disagree about the copy.
func TestPasswordProblemMatchesClientCopy(t *testing.T) {
	cases := map[string]string{
		"short1":         "Use at least 8 characters.",
		"alllettershere": "Include at least one number.",
		"12345678":       "Include at least one letter.",
		"goodpass1":      "",
	}
	for in, want := range cases {
		if got := PasswordProblem(in); got != want {
			t.Fatalf("PasswordProblem(%q) = %q, want %q", in, got, want)
		}
	}
}
