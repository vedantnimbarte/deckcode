// Package migrations embeds the .sql files so the binary carries its own schema — no separate
// migration step to forget, and no volume mount needed in compose.
package migrations

import "embed"

//go:embed *.sql
var FS embed.FS
