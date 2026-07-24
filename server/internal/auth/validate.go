package auth

import (
	"regexp"
	"strings"
	"unicode"
)

// The client validates too (src/auth/session.ts), but a trust boundary is validated on both
// sides — the client copy is a UX affordance, this one is the rule.

var emailRe = regexp.MustCompile(`^[^\s@]+@[^\s@]+\.[^\s@]{2,}$`)

func ValidEmail(email string) bool { return emailRe.MatchString(strings.TrimSpace(email)) }

// PasswordProblem mirrors the client's messages exactly so the same copy appears whichever side
// rejects it. Empty string means acceptable.
func PasswordProblem(password string) string {
	if len(password) < 8 {
		return "Use at least 8 characters."
	}
	hasLetter := false
	hasDigit := false
	for _, r := range password {
		if unicode.IsLetter(r) {
			hasLetter = true
		}
		if unicode.IsDigit(r) {
			hasDigit = true
		}
	}
	if !hasLetter {
		return "Include at least one letter."
	}
	if !hasDigit {
		return "Include at least one number."
	}
	return ""
}
