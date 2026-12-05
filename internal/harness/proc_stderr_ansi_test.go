package harness

import (
	"testing"

	"github.com/bobbyrc/onett/internal/domain"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// Codex's tracing writes colour escapes to stderr even when it is not a terminal. Onett shows
// those lines in the chat and run log, where the escapes read as "[2m2026-…[0m" noise.
func TestStderrLinesAreStrippedOfColourEscapes(t *testing.T) {
	p := startSh(t, `printf '\033[2m2026-12-04\033[0m \033[31mERROR\033[0m boom\n' >&2`, ProcSpec{})
	events := drain(p)
	_, err := p.Wait()
	require.NoError(t, err)

	var stderr []string
	for _, ev := range events {
		if ev.Kind == domain.LogStderr {
			stderr = append(stderr, ev.Text)
		}
	}
	assert.Equal(t, []string{"2026-12-04 ERROR boom"}, stderr)
	assert.Equal(t, []string{"2026-12-04 ERROR boom"}, p.StderrTail())
}
