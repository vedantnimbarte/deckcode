// Package mail sends transactional email over SMTP. SMTP rather than a vendor SDK because it is
// stdlib and works with Resend, Postmark, SES, Fastmail or a local relay by changing env only.
//
// With SMTP_HOST empty it prints to the server log instead. That is the local-dev delivery path
// for verification codes, and it is how phase 3's invite emails get tested without a mail
// account. It is deliberately loud so nobody mistakes a dev run for a real send.
package mail

import (
	"fmt"
	"log"
	"net/smtp"
	"strings"
)

type Sender struct {
	Host string // "" disables real sending
	Port string
	User string
	Pass string
	From string
}

func (s Sender) enabled() bool { return s.Host != "" }

// Send delivers a plain-text message. Errors are returned, not swallowed: a failed verification
// email must surface, or a user waits forever for a code that was never sent.
func (s Sender) Send(to, subject, body string) error {
	if !s.enabled() {
		log.Printf("\n--- mail (SMTP_HOST unset, not sent) ---\nTo: %s\nSubject: %s\n\n%s\n---\n", to, subject, body)
		return nil
	}
	from := s.From
	if from == "" {
		from = s.User
	}
	msg := strings.Join([]string{
		"From: " + from,
		"To: " + to,
		"Subject: " + subject,
		"MIME-Version: 1.0",
		"Content-Type: text/plain; charset=UTF-8",
		"",
		body,
	}, "\r\n")

	addr := s.Host + ":" + s.Port
	var auth smtp.Auth
	if s.User != "" {
		auth = smtp.PlainAuth("", s.User, s.Pass, s.Host)
	}
	if err := smtp.SendMail(addr, auth, from, []string{to}, []byte(msg)); err != nil {
		return fmt.Errorf("send to %s: %w", to, err)
	}
	return nil
}
