package harness

import (
	"context"
	"strings"
	"testing"
	"time"

	"github.com/bobbyrc/onett/internal/domain"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func quietNotes(t *testing.T, p *Proc) (notes int) {
	t.Helper()
	for ev := range p.Events() {
		if ev.Kind == domain.LogSystem && strings.Contains(ev.Text, "no output from the agent") {
			notes++
		}
	}
	return notes
}

func TestQuietProcessLogsNote(t *testing.T) {
	p, err := StartProcess(context.Background(), ProcSpec{
		Command:    []string{"sh", "-c", "sleep 0.6"},
		ParseLine:  textParser,
		QuietEvery: 200 * time.Millisecond,
	})
	require.NoError(t, err)
	assert.GreaterOrEqual(t, quietNotes(t, p), 1)
	_, _ = p.Wait()
}

func TestQuietNoteSkippedWhenInactiveOrTalkative(t *testing.T) {
	p, err := StartProcess(context.Background(), ProcSpec{
		Command:     []string{"sh", "-c", "sleep 0.6"},
		ParseLine:   textParser,
		QuietEvery:  200 * time.Millisecond,
		QuietActive: func() bool { return false },
	})
	require.NoError(t, err)
	assert.Zero(t, quietNotes(t, p))
	_, _ = p.Wait()

	p, err = StartProcess(context.Background(), ProcSpec{
		Command:    []string{"sh", "-c", "for i in 1 2 3 4 5 6; do echo x; sleep 0.1; done"},
		ParseLine:  textParser,
		QuietEvery: 400 * time.Millisecond,
	})
	require.NoError(t, err)
	assert.Zero(t, quietNotes(t, p))
	_, _ = p.Wait()
}

func TestQuietNoteIsSynthetic(t *testing.T) {
	p, err := StartProcess(context.Background(), ProcSpec{
		Command:    []string{"sh", "-c", "sleep 0.6"},
		ParseLine:  textParser,
		QuietEvery: 200 * time.Millisecond,
	})
	require.NoError(t, err)
	seen := false
	for ev := range p.Events() {
		if strings.Contains(ev.Text, "no output from the agent") {
			seen = true
			assert.True(t, ev.Synthetic)
		}
	}
	assert.True(t, seen)
	_, _ = p.Wait()
}
