package api

import "testing"

func TestParseRoom(t *testing.T) {
	ok := map[string][2]string{
		"doc:abc":                   {"doc", "abc"},
		"board:abc":                 {"board", "abc"},
		"doc:0f8c-4a11-9e2b":        {"doc", "0f8c-4a11-9e2b"},
		"board:with:colons":         {"board", "with:colons"}, // only the first colon splits
	}
	for room, want := range ok {
		kind, id, err := ParseRoom(room)
		if err != nil {
			t.Fatalf("ParseRoom(%q): unexpected error %v", room, err)
		}
		if kind != want[0] || id != want[1] {
			t.Fatalf("ParseRoom(%q) = %q,%q — want %q,%q", room, kind, id, want[0], want[1])
		}
	}

	// Unprefixed names are what made every string a valid room; traversal matters because the
	// room name becomes a LevelDB key.
	for _, room := range []string{"", "abc", "doc:", ":abc", "deck:abc", "doc:../x", `doc:..\x`, "doc:a/b"} {
		if _, _, err := ParseRoom(room); err == nil {
			t.Fatalf("ParseRoom(%q) should have been rejected", room)
		}
	}
}
