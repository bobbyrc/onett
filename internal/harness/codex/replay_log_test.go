package codex

import (
	"os"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/bobbyrc/onett/internal/domain"
	"github.com/bobbyrc/onett/internal/harness"
	"github.com/bobbyrc/onett/internal/runshim"
)

const simpleThread = "01a18082-90f2-7d03-818d-d3226e06531a"

// logRunner returns a runner whose shim data directory holds testdata/simple.jsonl as run r1's
// stream.log.
func logRunner(t *testing.T) *runner {
	t.Helper()
	dir := t.TempDir()
	require.NoError(t, os.MkdirAll(runshim.RunDir(dir, "r1"), 0o755))
	data, err := os.ReadFile("testdata/simple.jsonl")
	require.NoError(t, err)
	require.NoError(t, os.WriteFile(runshim.StreamPath(runshim.RunDir(dir, "r1")), data, 0o644))
	return &runner{cfg: harness.Config{Shim: &harness.ShimOptions{DataDir: dir}}}
}

func TestReplayLogFromStart(t *testing.T) {
	evs, err := logRunner(t).ReplayLog(harness.Spec{RunID: "r1"}, 0)
	require.NoError(t, err)
	require.NotEmpty(t, evs)
	assert.Equal(t, simpleThread, evs[0].SessionID)
	assert.Equal(t, domain.LogSystem, evs[0].Kind)
	var texts []string
	for _, ev := range evs {
		if ev.Kind == domain.LogText {
			texts = append(texts, ev.Text)
		}
	}
	assert.Equal(t, []string{"OK"}, texts)
}

// A replay from a non-zero offset still parses the earlier lines (to rebuild parser state) but
// returns events only from the offset on. The parser attaches the thread ID to the first event
// it emits, which is the dropped thread.started event, so later events carry no session ID.
// The engine reads it from Result (rebuilt by the parser), not from these events; this pins the
// gap.
func TestReplayLogFromOffsetDropsSessionIDEvent(t *testing.T) {
	data, err := os.ReadFile("testdata/simple.jsonl")
	require.NoError(t, err)
	from := int64(0)
	for i, b := range data { // offset just past the first line
		if b == '\n' {
			from = int64(i + 1)
			break
		}
	}
	require.Positive(t, from)

	evs, err := logRunner(t).ReplayLog(harness.Spec{RunID: "r1"}, from)
	require.NoError(t, err)
	require.NotEmpty(t, evs)
	for _, ev := range evs {
		assert.GreaterOrEqual(t, ev.Offset, from)
		assert.Empty(t, ev.SessionID, "thread.started precedes the offset, so no event announces the thread")
	}
	assert.Equal(t, domain.LogText, evs[0].Kind)
	assert.Equal(t, "OK", evs[0].Text)
}

func TestReplayLogWithoutALogIsEmpty(t *testing.T) {
	r := &runner{cfg: harness.Config{Shim: &harness.ShimOptions{DataDir: t.TempDir()}}}
	evs, err := r.ReplayLog(harness.Spec{RunID: "none"}, 0)
	require.NoError(t, err)
	assert.Empty(t, evs)
}
