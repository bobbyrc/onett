package codex

import (
	"context"
	"fmt"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/bobbyrc/onett/internal/domain"
	"github.com/bobbyrc/onett/internal/harness"
	"github.com/bobbyrc/onett/internal/harness/codex/appservertest"
	"github.com/bobbyrc/onett/internal/runshim"
	"github.com/bobbyrc/onett/internal/runshim/shimtest"
)

// shimReexec makes the test binary act as `onett run-shim`, so these tests need no built onett.
const shimReexec = "ONETT_CODEX_TEST_RUNSHIM"

func TestMain(m *testing.M) {
	if os.Getenv(shimReexec) == "1" {
		os.Exit(shimtest.Main())
	}
	// The app-server tests use this binary as the fake `codex app-server`.
	if os.Getenv(appservertest.EnvVar) == "1" {
		os.Exit(appservertest.Main())
	}
	os.Exit(m.Run())
}

// waitingCodex writes a stand-in codex that blocks until the file `release` exists and then runs
// testdata/fake_codex.sh on fixture, so the test can detach before any output exists.
func waitingCodex(t *testing.T, fixture, release string) []string {
	t.Helper()
	fake, err := filepath.Abs("testdata/fake_codex.sh")
	require.NoError(t, err)
	fix, err := filepath.Abs(fixture)
	require.NoError(t, err)
	script := filepath.Join(t.TempDir(), "codex")
	body := fmt.Sprintf("#!/bin/sh\ni=0\nwhile [ ! -e %q ] && [ $i -lt 600 ]; do sleep 0.05; i=$((i+1)); done\nexec sh %q %q \"$@\"\n", release, fake, fix)
	require.NoError(t, os.WriteFile(script, []byte(body), 0o755))
	return []string{script}
}

func newShimRunner(t *testing.T, command []string) *runner {
	t.Helper()
	dir := t.TempDir()
	// Stop the shims and wait for them before the temp directory is removed.
	t.Cleanup(func() { shimtest.StopAll(t, dir) })
	return &runner{cfg: harness.Config{
		Command: command,
		Shim: &harness.ShimOptions{
			DataDir: dir,
			Launch: runshim.Launch{
				Command: []string{os.Args[0]},
				Env:     []string{"PATH=" + os.Getenv("PATH"), shimReexec + "=1", "GORACE=atexit_sleep_ms=0"},
			},
			Grace: time.Minute,
		},
	}}
}

// A codex run behind the shim survives onett letting go of it: a reattach finds the same run,
// and the events and result arrive from the shim's log with the thread ID intact.
func TestDetachedCodexRunReattachesWithEventsAndResult(t *testing.T) {
	release := filepath.Join(t.TempDir(), "go")
	r := newShimRunner(t, waitingCodex(t, "testdata/simple.jsonl", release))
	spec := harness.Spec{RunID: "codex-reattach", Workdir: t.TempDir(), Prompt: "hi"}

	first, err := r.Start(context.Background(), spec)
	require.NoError(t, err)
	d, ok := first.(harness.Detacher)
	require.True(t, ok)
	require.True(t, d.Detach())
	_, err = first.Wait()
	require.ErrorIs(t, err, harness.ErrDetached)

	require.NoError(t, os.WriteFile(release, nil, 0o600)) // the "restarted onett" lets codex run

	var re harness.Reattacher = r
	second, err := re.Reattach(context.Background(), spec, 0)
	require.NoError(t, err)
	var evs []harness.Event
	for ev := range second.Events() {
		evs = append(evs, ev)
	}
	res, err := second.Wait()
	require.NoError(t, err)

	require.NotEmpty(t, evs)
	var texts, ids []string
	for _, ev := range evs {
		if ev.SessionID != "" {
			ids = append(ids, ev.SessionID)
		}
		if ev.Kind == domain.LogText {
			texts = append(texts, ev.Text)
		}
	}
	assert.Equal(t, []string{"OK"}, texts)
	assert.Equal(t, []string{"01a18082-90f2-7d03-818d-d3226e06531a"}, ids, "the thread ID is announced once")
	assert.Equal(t, "OK", res.FinalText)
	assert.Equal(t, "01a18082-90f2-7d03-818d-d3226e06531a", res.SessionID)
	assert.False(t, res.IsError)
	assert.EqualValues(t, 24138, res.InputTokens)
}

// Reattaching from a stream offset drops the events before it but still rebuilds the parser, so
// the result keeps the thread ID and the final text.
func TestReattachFromOffsetKeepsResultState(t *testing.T) {
	release := filepath.Join(t.TempDir(), "go")
	r := newShimRunner(t, waitingCodex(t, "testdata/simple.jsonl", release))
	spec := harness.Spec{RunID: "codex-reattach-offset", Workdir: t.TempDir(), Prompt: "hi"}

	first, err := r.Start(context.Background(), spec)
	require.NoError(t, err)
	require.True(t, first.(harness.Detacher).Detach())
	_, _ = first.Wait()
	require.NoError(t, os.WriteFile(release, nil, 0o600))

	// Everything but the last line (turn.completed) is "already stored".
	data, err := os.ReadFile("testdata/simple.jsonl")
	require.NoError(t, err)
	from := int64(0)
	for i := len(data) - 2; i >= 0; i-- {
		if data[i] == '\n' {
			from = int64(i + 1)
			break
		}
	}
	second, err := r.Reattach(context.Background(), spec, from)
	require.NoError(t, err)
	for ev := range second.Events() {
		if ev.Kind == domain.LogStderr {
			continue // stderr has no stream offset
		}
		assert.GreaterOrEqual(t, ev.Offset, from)
		assert.Empty(t, ev.SessionID, "the thread.started line was before the offset")
	}
	res, err := second.Wait()
	require.NoError(t, err)
	assert.Equal(t, "01a18082-90f2-7d03-818d-d3226e06531a", res.SessionID)
	assert.Equal(t, "OK", res.FinalText)
}

func TestReattachWithoutAShimFails(t *testing.T) {
	r := newShimRunner(t, []string{"codex"})
	_, err := r.Reattach(context.Background(), harness.Spec{RunID: "never-started"}, 0)
	require.Error(t, err)
}
