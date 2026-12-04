package codex

import (
	"context"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/bobbyrc/onett/internal/domain"
	"github.com/bobbyrc/onett/internal/harness"
	"github.com/bobbyrc/onett/internal/harness/codex/appservertest"
	"github.com/bobbyrc/onett/internal/runshim"
)

// One-shot runs (no conversation) on the app-server: one process, one turn, stdin closed when the
// turn ends. They use the same fake app-server as the chat tests.

func startRun(t *testing.T, r *runner, spec harness.Spec) harness.Session {
	t.Helper()
	if spec.Workdir == "" {
		spec.Workdir = t.TempDir()
	}
	sess, err := r.Start(context.Background(), spec)
	require.NoError(t, err)
	return sess
}

func TestAppServerOneShotRunsOneTurnAndTheProcessExits(t *testing.T) {
	r := appServerRunner(t, nil)
	sess := startRun(t, r, harness.Spec{RunID: "os-happy", Prompt: "hello", Model: "m1", Effort: "high"})
	_, steerable := sess.(harness.Steerable)
	assert.False(t, steerable, "a one-shot run takes no more input")

	res, evs := finish(t, sess) // Wait returns only once the process has exited on its closed stdin
	require.False(t, res.IsError, res.FinalText)
	seen := parseFinal(t, res.FinalText)
	assert.Equal(t, "1", seen.turn)
	assert.Equal(t, "hello", seen.prompt)
	assert.Equal(t, "m1", seen.model)
	assert.Equal(t, "high", seen.effort)
	assert.Equal(t, seen.thread, res.SessionID)
	assert.Equal(t, 0, res.ExitCode)
	assert.EqualValues(t, 100, res.InputTokens)
	assert.EqualValues(t, 5, res.OutputTokens)
	assert.EqualValues(t, 100, res.ContextTokens)
	assert.EqualValues(t, 1000, res.ContextWindow)
	assert.Equal(t, string(harness.BillingSubscription), res.Billing)
	assert.Empty(t, res.Denials)

	var sessionIDs int
	for _, ev := range evs {
		assert.Nil(t, ev.TurnResult, "a one-shot run's result comes from Wait, not from the stream")
		if ev.SessionID == seen.thread {
			sessionIDs++
		}
	}
	assert.Equal(t, 1, sessionIDs, "the session id is announced once")
	assert.Nil(t, sessionFor("os-happy"), "nothing is registered for a run that is not a conversation")
}

func TestAppServerOneShotResumesTheSession(t *testing.T) {
	r := appServerRunner(t, nil)
	res, evs := finish(t, startRun(t, r, harness.Spec{RunID: "os-resume", Prompt: "again", ResumeSessionID: "thread-resumed", Instructions: "be brief"}))
	require.False(t, res.IsError, res.FinalText)
	assert.Equal(t, "thread-resumed", res.SessionID)
	assert.Contains(t, res.FinalText, "thread=thread-resumed")
	assert.Contains(t, res.FinalText, "prompt=be brief", "an edited role prompt reaches a resumed thread in front of the prompt")
	assert.NotEmpty(t, evs)
}

func TestAppServerOneShotDeclinesAnApprovalAndReportsTheDenial(t *testing.T) {
	r := appServerRunner(t, nil)
	res, evs := finish(t, startRun(t, r, harness.Spec{RunID: "os-deny", Prompt: "[approve]"}))

	assert.Contains(t, res.FinalText, "approval: decline", "the server was told no")
	require.Len(t, res.Denials, 1)
	assert.Contains(t, res.Denials[0], "rm -rf /tmp/scratch")
	var line string
	for _, ev := range evs {
		if ev.Kind == domain.LogDenial {
			line = ev.Text
		}
	}
	assert.Equal(t, res.Denials[0], line, "the supervisor sees the same denial in the stream")
}

func TestAppServerOneShotServerExitingMidTurnIsAnError(t *testing.T) {
	r := appServerRunner(t, nil)
	// Answers nothing and exits: the app-server went away before the turn finished.
	script := filepath.Join(t.TempDir(), "codex")
	require.NoError(t, os.WriteFile(script, []byte("#!/bin/sh\nif [ \"$1\" = \"--version\" ]; then echo 'codex-cli 0.172.0'; exit 0; fi\necho 'it broke' >&2\nexit 2\n"), 0o755))
	r.cfg.Command = []string{script}
	res, _ := finish(t, startRun(t, r, harness.Spec{RunID: "os-gone", Prompt: "hi"}))
	assert.True(t, res.IsError)
	assert.Equal(t, 2, res.ExitCode)
	assert.Contains(t, res.FinalText, "exited before the turn finished")
	assert.Contains(t, res.FinalText, "it broke")
}

func TestAppServerOneShotFallsBackToExec(t *testing.T) {
	cases := map[string]struct {
		version string
		spec    harness.Spec
		notice  string
	}{
		"untested version": {"0.999.1", harness.Spec{}, "not a version onett has verified"},
		"images attached":  {"0.172.0", harness.Spec{Images: []string{"/tmp/x.png"}}, "images are attached"},
	}
	for name, c := range cases {
		t.Run(name, func(t *testing.T) {
			r := execFallbackRunner(t, c.version, nil)
			c.spec.RunID, c.spec.Prompt = "os-fallback", "hi"
			res, evs := finish(t, startRun(t, r, c.spec))
			assert.Equal(t, "OK", res.FinalText)
			var notices int
			for _, ev := range evs {
				if ev.Kind == domain.LogSystem && strings.Contains(ev.Text, c.notice) {
					notices++
				}
			}
			assert.Equal(t, 1, notices)
		})
	}
}

// Behind the run shim.

// A run that onett let go of (a restart) and then found again finishes the turn it was in: the
// lines from the stored offset on are live, and a turn that ended while nobody watched has its
// stdin closed on reattach so the process can exit.
func TestAppServerOneShotReattachFinishesTheRun(t *testing.T) {
	hold := filepath.Join(t.TempDir(), "release")
	r := shimAppServerRunner(t)
	r.cfg.Env[appservertest.HoldFileEnv] = hold
	spec := harness.Spec{RunID: "os-reattach", Workdir: t.TempDir(), Prompt: "[hold]"}

	sess := startRun(t, r, spec)
	var offset int64
	var thread string
	for ev := range sess.Events() {
		if ev.SessionID != "" {
			thread = ev.SessionID
		}
		if ev.Offset > 0 && thread != "" {
			offset = ev.Offset
			break
		}
	}
	require.NotZero(t, offset)
	require.True(t, sess.(harness.Detacher).Detach(), "the shim keeps the process")
	_, err := sess.Wait()
	require.ErrorIs(t, err, harness.ErrDetached)

	// The turn ends while onett is away.
	require.NoError(t, os.WriteFile(hold, nil, 0o644))
	time.Sleep(50 * time.Millisecond)

	again, err := r.Reattach(context.Background(), spec, offset)
	require.NoError(t, err)
	res, evs := finish(t, again)
	require.False(t, res.IsError, res.FinalText)
	assert.Equal(t, thread, res.SessionID)
	assert.Equal(t, thread, parseFinal(t, res.FinalText).thread, "the same process finished the turn")
	assert.EqualValues(t, 100, res.InputTokens)
	for _, ev := range evs {
		assert.Nil(t, ev.TurnResult)
		assert.NotEqual(t, "session started (thread "+thread+")", ev.Text, "lines before the offset were already delivered")
	}
}

// The log of a finished shim run read from its start gives back the denial.
func TestAppServerOneShotReplayKeepsTheDenial(t *testing.T) {
	r := shimAppServerRunner(t)
	spec := harness.Spec{RunID: "os-reattach-deny", Workdir: t.TempDir(), Prompt: "[approve]"}
	res, _ := finish(t, startRun(t, r, spec))
	require.Len(t, res.Denials, 1)

	evs, err := r.ReplayLog(spec, 0)
	require.NoError(t, err)
	var denials []string
	for _, ev := range evs {
		assert.Nil(t, ev.TurnResult)
		if ev.Kind == domain.LogDenial {
			denials = append(denials, ev.Text)
		}
	}
	assert.Equal(t, res.Denials, denials)
}

// A dead shim's log is read with a fresh machine: an app-server log (its first line is the answer
// to initialize) is told from an exec one by that line, whatever the flag says.
func TestAppServerOneShotReplayLog(t *testing.T) {
	dir := t.TempDir()
	require.NoError(t, os.MkdirAll(runshim.RunDir(dir, "r2"), 0o755))
	data, err := os.ReadFile("testdata/appserver/approval_decline.jsonl")
	require.NoError(t, err)
	require.NoError(t, os.WriteFile(runshim.StreamPath(runshim.RunDir(dir, "r2")), data, 0o644))
	r := &runner{cfg: harness.Config{Shim: &harness.ShimOptions{DataDir: dir}}} // flag off

	evs, err := r.ReplayLog(harness.Spec{RunID: "r2"}, 0)
	require.NoError(t, err)
	require.NotEmpty(t, evs)
	assert.Equal(t, "01a23e37-ade5-7943-8898-dadd1a81ba1f", evs[0].SessionID)
	var denials int
	for _, ev := range evs {
		assert.Nil(t, ev.TurnResult)
		if ev.Kind == domain.LogDenial {
			denials++
		}
	}
	assert.Equal(t, 1, denials)
}
