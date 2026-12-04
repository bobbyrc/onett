package codex

import (
	"os"
	"path/filepath"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// installRollout copies a testdata rollout into a fake CODEX_HOME as thread's rollout file.
func installRollout(t *testing.T, fixture, thread string) string {
	t.Helper()
	data, err := os.ReadFile(filepath.Join("testdata", fixture))
	require.NoError(t, err)
	home := t.TempDir()
	dir := filepath.Join(home, "sessions", "2026", "11", "24")
	require.NoError(t, os.MkdirAll(dir, 0o755))
	require.NoError(t, os.WriteFile(filepath.Join(dir, "rollout-2026-11-24T03-00-00-"+thread+".jsonl"), data, 0o600))
	return home
}

// A resumed thread: stdout reports the thread's running total (140371 input), but this turn
// used 140371-59662 and the last request's prompt was 40371 tokens.
func TestResumedTurnUsageAndContextComeFromRollout(t *testing.T) {
	p := newParser()
	p.home = installRollout(t, "rollout_resumed.jsonl", "thread-resumed")
	p.parseLine(`{"type":"thread.started","thread_id":"thread-resumed"}`)
	p.parseLine(`{"type":"turn.completed","usage":{"input_tokens":140371,"cached_input_tokens":99000,"cache_write_input_tokens":100,"output_tokens":160}}`)
	res := p.result(0, nil)
	assert.Equal(t, int64(80709), res.InputTokens)
	assert.Equal(t, int64(71224), res.CachedInputTokens)
	assert.Equal(t, int64(100), res.CacheWriteTokens)
	assert.Equal(t, int64(59), res.OutputTokens)
	assert.Equal(t, int64(40371), res.ContextTokens)
}

func TestRolloutTurnUsageFirstTurnIsWholeTotal(t *testing.T) {
	f, err := os.Open(filepath.Join("testdata", "rollout_resumed.jsonl"))
	require.NoError(t, err)
	defer f.Close()
	u, ok := rolloutTurnUsage(f)
	require.True(t, ok)
	assert.Equal(t, int64(80709), u.Turn.Input)

	// Cut the file before the second task_started: the only turn is the whole thread.
	data, err := os.ReadFile(filepath.Join("testdata", "rollout_resumed.jsonl"))
	require.NoError(t, err)
	home := t.TempDir()
	dir := filepath.Join(home, "sessions", "2026", "11", "24")
	require.NoError(t, os.MkdirAll(dir, 0o755))
	lines := splitLines(string(data))[:6]
	require.NoError(t, os.WriteFile(filepath.Join(dir, "rollout-x-first.jsonl"), []byte(join(lines)), 0o600))
	u, ok = sessionRolloutUsage(home, "first")
	require.True(t, ok)
	assert.Equal(t, int64(59662), u.Turn.Input)
	assert.Equal(t, int64(31793), u.Context)
}

// Without a rollout the stdout totals stand (right for a new thread) and the context is unknown.
func TestNoRolloutKeepsStdoutTotals(t *testing.T) {
	p := newParser()
	p.home = t.TempDir()
	p.parseLine(`{"type":"thread.started","thread_id":"nope"}`)
	p.parseLine(`{"type":"turn.completed","usage":{"input_tokens":100,"cached_input_tokens":40,"output_tokens":5}}`)
	p.parseLine(`{"type":"turn.completed","usage":{"input_tokens":150,"cached_input_tokens":90,"output_tokens":9}}`)
	res := p.result(0, nil)
	assert.Equal(t, int64(150), res.InputTokens) // a running total replaces, it is not summed
	assert.Equal(t, int64(90), res.CachedInputTokens)
	assert.Equal(t, int64(9), res.OutputTokens)
	assert.Zero(t, res.ContextTokens)
}

func splitLines(s string) []string {
	var out []string
	start := 0
	for i := 0; i < len(s); i++ {
		if s[i] == '\n' {
			out = append(out, s[start:i])
			start = i + 1
		}
	}
	return out
}

func join(lines []string) string {
	s := ""
	for _, l := range lines {
		s += l + "\n"
	}
	return s
}
