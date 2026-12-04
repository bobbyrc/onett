package codex

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"errors"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"syscall"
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

// These tests run the harness against a real child process: the test binary acting as a scripted
// `codex app-server` (package appservertest), with and without the run shim.

var finalRe = regexp.MustCompile(`pid=(\d+) turn=(\d+) thread=(\S+) prompt=(.*?) model=(\S*) effort=(\S*) sandbox=(.*)`)

type seen struct{ pid, turn, thread, prompt, model, effort, sandbox string }

func parseFinal(t *testing.T, text string) seen {
	t.Helper()
	m := finalRe.FindStringSubmatch(text)
	require.NotNil(t, m, text)
	return seen{m[1], m[2], m[3], m[4], m[5], m[6], m[7]}
}

func uniqueConv(t *testing.T) string {
	t.Helper()
	var b [4]byte
	_, _ = rand.Read(b[:])
	return t.Name() + "-" + hex.EncodeToString(b[:])
}

// appServerRunner is a runner whose codex is the fake app-server.
func appServerRunner(t *testing.T, env map[string]string) *runner {
	t.Helper()
	e := map[string]string{appservertest.EnvVar: "1"}
	for k, v := range env {
		e[k] = v
	}
	t.Cleanup(harness.StopConversations)
	return &runner{cfg: harness.Config{Command: []string{os.Args[0]}, Env: e, AppServer: true, Billing: harness.BillingSubscription}}
}

func shimAppServerRunner(t *testing.T) *runner {
	t.Helper()
	r := appServerRunner(t, nil)
	dir := t.TempDir()
	r.cfg.Shim = &harness.ShimOptions{
		DataDir: dir,
		Launch: runshim.Launch{
			Command: []string{os.Args[0]},
			Env:     []string{"PATH=" + os.Getenv("PATH"), shimReexec + "=1", "GORACE=atexit_sleep_ms=0"},
		},
		Grace: 300 * time.Millisecond,
	}
	// StopConversations only lets go of a process behind a shim; stop the shims too, and wait for
	// them, before the temp directory goes.
	t.Cleanup(func() {
		harness.StopConversations()
		shimtest.StopAll(t, dir)
	})
	return r
}

func startTurn(t *testing.T, r *runner, spec harness.Spec) harness.Session {
	t.Helper()
	if spec.Workdir == "" {
		spec.Workdir = t.TempDir()
	}
	spec.KeepAlive = time.Minute
	sess, err := r.Start(context.Background(), spec)
	require.NoError(t, err)
	return sess
}

func finish(t *testing.T, sess harness.Session) (harness.Result, []harness.Event) {
	t.Helper()
	var evs []harness.Event
	for ev := range sess.Events() {
		evs = append(evs, ev)
	}
	res, err := sess.Wait()
	require.NoError(t, err)
	return res, evs
}

func turn(t *testing.T, r *runner, spec harness.Spec) (harness.Result, seen) {
	t.Helper()
	res, _ := finish(t, startTurn(t, r, spec))
	require.False(t, res.IsError, res.FinalText)
	return res, parseFinal(t, res.FinalText)
}

// waitTurnRunning waits until the conversation's session knows the server's turn id, which is
// when a steer can reach the server.
func waitTurnRunning(t *testing.T, conv string) {
	t.Helper()
	require.Eventually(t, func() bool {
		s := sessionFor(conv)
		if s == nil {
			return false
		}
		s.mu.Lock()
		defer s.mu.Unlock()
		return s.state == stTurn && s.turnID != ""
	}, 10*time.Second, 5*time.Millisecond, "the turn never started")
}

func TestAppServerChatKeepsOneProcessAcrossTurns(t *testing.T) {
	r := appServerRunner(t, nil)
	conv := uniqueConv(t)
	dir := t.TempDir()

	res1, a := turn(t, r, harness.Spec{ConversationID: conv, Workdir: dir, Prompt: "one"})
	res2, b := turn(t, r, harness.Spec{ConversationID: conv, Workdir: dir, Prompt: "two"})

	assert.Equal(t, a.pid, b.pid, "both messages went to one process")
	assert.Equal(t, "1", a.turn)
	assert.Equal(t, "2", b.turn)
	assert.Equal(t, "two", b.prompt)
	assert.Equal(t, a.thread, b.thread)
	assert.Equal(t, a.thread, res1.SessionID)
	assert.Equal(t, res1.SessionID, res2.SessionID)
	assert.Equal(t, harness.BillingSubscription, res2.Billing)
	assert.EqualValues(t, 1000, res2.ContextWindow)
}

func TestAppServerChatResumesTheThreadInANewProcess(t *testing.T) {
	r := appServerRunner(t, nil)
	conv := uniqueConv(t)

	_, a := turn(t, r, harness.Spec{ConversationID: conv, Prompt: "one", ResumeSessionID: "thread-earlier"})
	assert.Equal(t, "thread-earlier", a.thread, "the new process resumed the conversation's thread")
}

func TestAppServerRetuneReachesTheNextTurn(t *testing.T) {
	r := appServerRunner(t, nil)
	conv := uniqueConv(t)
	dir := t.TempDir()

	_, a := turn(t, r, harness.Spec{ConversationID: conv, Workdir: dir, Prompt: "one", Model: "m1", Effort: "low"})
	_, b := turn(t, r, harness.Spec{
		ConversationID: conv, Workdir: dir, Prompt: "two", Model: "m2", Effort: "high",
		AllowedTools: []string{chatCLIRule}, PermissionMode: "read-only",
	})

	assert.Equal(t, a.pid, b.pid, "a changed model, effort, mode or network flag keeps the process")
	assert.Equal(t, "m1", a.model)
	assert.Equal(t, "low", a.effort)
	assert.JSONEq(t, `{"type":"workspaceWrite","networkAccess":false}`, a.sandbox)
	assert.Equal(t, "m2", b.model)
	assert.Equal(t, "high", b.effort)
	assert.JSONEq(t, `{"type":"readOnly","networkAccess":true}`, b.sandbox)
}

func TestAppServerChangedFingerprintReplacesTheProcess(t *testing.T) {
	r := appServerRunner(t, nil)
	conv := uniqueConv(t)

	_, a := turn(t, r, harness.Spec{ConversationID: conv, Workdir: t.TempDir(), Prompt: "one"})
	_, b := turn(t, r, harness.Spec{ConversationID: conv, Workdir: t.TempDir(), Prompt: "two", ResumeSessionID: a.thread})

	assert.NotEqual(t, a.pid, b.pid)
	assert.Equal(t, "1", b.turn)
	assert.Equal(t, a.thread, b.thread, "the new process resumed the thread")
}

func TestAppServerSteerReachesARunningTurn(t *testing.T) {
	r := appServerRunner(t, nil)
	conv := uniqueConv(t)
	sess := startTurn(t, r, harness.Spec{ConversationID: conv, Prompt: "slow please"})
	waitTurnRunning(t, conv)

	require.NoError(t, sess.(harness.Steerable).Send("change of plan"))
	res, _ := finish(t, sess)
	assert.Equal(t, "steered: change of plan", res.FinalText)
	assert.False(t, res.IsError)
}

func TestAppServerSteerAfterTheTurnEndedIsInputClosed(t *testing.T) {
	r := appServerRunner(t, nil)
	sess := startTurn(t, r, harness.Spec{ConversationID: uniqueConv(t), Prompt: "quick"})
	finish(t, sess)
	assert.ErrorIs(t, sess.(harness.Steerable).Send("late"), harness.ErrInputClosed)
}

// The server ended the turn a moment before the client heard of it: the steer is refused, and the
// refusal reads as "no turn", so the engine queues the message for the next turn.
func TestAppServerSteerIdleRaceIsInputClosed(t *testing.T) {
	r := appServerRunner(t, nil)
	conv := uniqueConv(t)
	sess := startTurn(t, r, harness.Spec{ConversationID: conv, Prompt: "race"})
	waitTurnRunning(t, conv)

	err := sess.(harness.Steerable).Send("too late")
	assert.True(t, errors.Is(err, harness.ErrInputClosed), "got %v", err)
	res, evs := finish(t, sess)
	assert.Equal(t, "after refused steer", res.FinalText)
	for _, ev := range evs {
		assert.NotContains(t, ev.Text, "no active turn", "a refused steer never reaches the log")
	}
}

func TestAppServerSteerWithWrongTurnIDIsInputClosed(t *testing.T) {
	r := appServerRunner(t, nil)
	conv := uniqueConv(t)
	sess := startTurn(t, r, harness.Spec{ConversationID: conv, Prompt: "wrongid"})
	waitTurnRunning(t, conv)

	err := sess.(harness.Steerable).Send("hello")
	assert.True(t, errors.Is(err, harness.ErrInputClosed), "got %v", err)
	res, _ := finish(t, sess)
	assert.Equal(t, "after refused steer", res.FinalText)
}

func processGone(pid int) bool { return syscall.Kill(pid, 0) == syscall.ESRCH }

// Cancel kills the process group, children included, and the turn ends as failed.
func TestAppServerCancelKillsTheProcessGroup(t *testing.T) {
	pidFile := filepath.Join(t.TempDir(), "child.pid")
	r := appServerRunner(t, map[string]string{appservertest.PidFileEnv: pidFile})
	conv := uniqueConv(t)
	sess := startTurn(t, r, harness.Spec{ConversationID: conv, Prompt: "slow"})
	waitTurnRunning(t, conv)
	require.Eventually(t, func() bool { _, err := os.Stat(pidFile); return err == nil }, 10*time.Second, 5*time.Millisecond)
	b, err := os.ReadFile(pidFile)
	require.NoError(t, err)
	child, err := strconv.Atoi(string(b))
	require.NoError(t, err)
	require.False(t, processGone(child))

	sess.Cancel()
	res, _ := finish(t, sess)
	assert.True(t, res.IsError)
	require.Eventually(t, func() bool { return processGone(child) }, 15*time.Second, 20*time.Millisecond, "the child outlived the cancel")
	assert.Nil(t, sessionFor(conv), "the exited process left the registry")
}

// With the flag off, or on an install the client is not verified for, a conversation turn runs on
// `codex exec` exactly as before.
func execFallbackRunner(t *testing.T, version string, mod func(*harness.Config)) *runner {
	t.Helper()
	fake, err := filepath.Abs("testdata/fake_codex.sh")
	require.NoError(t, err)
	fix, err := filepath.Abs("testdata/simple.jsonl")
	require.NoError(t, err)
	script := filepath.Join(t.TempDir(), "codex")
	body := "#!/bin/sh\nif [ \"$1\" = \"--version\" ]; then echo 'codex-cli " + version + "'; exit 0; fi\nexec sh " + fake + " " + fix + " \"$@\"\n"
	require.NoError(t, os.WriteFile(script, []byte(body), 0o755))
	r := &runner{cfg: harness.Config{Command: []string{script}, AppServer: true, Billing: harness.BillingSubscription}}
	if mod != nil {
		mod(&r.cfg)
	}
	return r
}

func TestAppServerFallsBackToExec(t *testing.T) {
	cases := map[string]struct {
		version string
		mod     func(*harness.Config)
		notice  string
	}{
		"flag off":         {"0.172.0", func(c *harness.Config) { c.AppServer = false }, ""},
		"untested version": {"0.999.1", nil, "not a version onett has verified"},
		"isolate is on":    {"0.172.0", func(c *harness.Config) { c.Isolate = true }, "isolate is on"},
	}
	for name, c := range cases {
		t.Run(name, func(t *testing.T) {
			r := execFallbackRunner(t, c.version, c.mod)
			sess := startTurn(t, r, harness.Spec{ConversationID: uniqueConv(t), Prompt: "hi"})
			_, isSteerable := sess.(harness.Steerable)
			assert.False(t, isSteerable, "an exec turn is not a long-lived conversation process")
			res, evs := finish(t, sess)
			assert.Equal(t, "OK", res.FinalText)
			var notices []string
			for _, ev := range evs {
				if ev.Kind == domain.LogSystem && regexp.MustCompile(`using codex exec|verified`).MatchString(ev.Text) {
					notices = append(notices, ev.Text)
				}
			}
			if c.notice == "" {
				assert.Empty(t, notices)
				return
			}
			require.Len(t, notices, 1)
			assert.Regexp(t, regexp.QuoteMeta(c.notice[len("not a "):])+"|"+regexp.QuoteMeta(c.notice), notices[0])
		})
	}
}

func TestAppServerOneShotRunsStayOnExecWhenTheFlagIsOff(t *testing.T) {
	r := execFallbackRunner(t, "0.172.0", func(c *harness.Config) { c.AppServer = false })
	sess, err := r.Start(context.Background(), harness.Spec{RunID: "one-shot", Workdir: t.TempDir(), Prompt: "hi"})
	require.NoError(t, err)
	res, evs := finish(t, sess)
	assert.Equal(t, "OK", res.FinalText)
	for _, ev := range evs {
		assert.NotContains(t, ev.Text, "using codex exec", "a flag that is off needs no notice")
	}
}

// Behind the run shim: onett letting go of the process, as at a restart, and the next turn
// finding it again.

func TestAppServerIdleProcessIsAdoptedAfterARestart(t *testing.T) {
	r := shimAppServerRunner(t)
	conv := uniqueConv(t)
	dir := t.TempDir()

	_, a := turn(t, r, harness.Spec{ConversationID: conv, Workdir: dir, Prompt: "one", Model: "m1"})
	harness.StopConversations() // the "restart": the shim keeps the idle process
	_, b := turn(t, r, harness.Spec{ConversationID: conv, Workdir: dir, Prompt: "two", Model: "m1", ResumeSessionID: a.thread})

	assert.Equal(t, a.pid, b.pid, "the same process answered after the restart")
	assert.Equal(t, "2", b.turn)
	assert.Equal(t, a.thread, b.thread)
}

// The adopted process is retuned like any other: the new turn's settings win.
func TestAppServerAdoptedProcessTakesNewSettings(t *testing.T) {
	r := shimAppServerRunner(t)
	conv := uniqueConv(t)
	dir := t.TempDir()

	_, a := turn(t, r, harness.Spec{ConversationID: conv, Workdir: dir, Prompt: "one", Model: "m1"})
	harness.StopConversations()
	_, b := turn(t, r, harness.Spec{ConversationID: conv, Workdir: dir, Prompt: "two", Model: "m2", Effort: "high", AllowedTools: []string{chatCLIRule}})

	assert.Equal(t, a.pid, b.pid)
	assert.Equal(t, "m2", b.model)
	assert.Equal(t, "high", b.effort)
	assert.JSONEq(t, `{"type":"workspaceWrite","networkAccess":true}`, b.sandbox)
}

func TestAppServerChangedSettingsReplaceTheProcessAfterARestart(t *testing.T) {
	r := shimAppServerRunner(t)
	conv := uniqueConv(t)

	_, a := turn(t, r, harness.Spec{ConversationID: conv, Workdir: t.TempDir(), Prompt: "one"})
	harness.StopConversations()
	_, b := turn(t, r, harness.Spec{ConversationID: conv, Workdir: t.TempDir(), Prompt: "two", ResumeSessionID: a.thread}) // another workdir

	assert.NotEqual(t, a.pid, b.pid)
	assert.Equal(t, "1", b.turn)
	assert.Equal(t, a.thread, b.thread, "the new process resumed the thread")
}

// A process that was answering when onett went away is not adopted: its next result would be taken
// for the next turn's. The thread resumes in a new process.
func TestAppServerBusyProcessIsReplacedAfterARestart(t *testing.T) {
	r := shimAppServerRunner(t)
	conv := uniqueConv(t)
	dir := t.TempDir()

	sess := startTurn(t, r, harness.Spec{ConversationID: conv, Workdir: dir, Prompt: "slow"})
	waitTurnRunning(t, conv)
	old := sessionFor(conv)
	old.mu.Lock()
	thread := old.threadID
	old.mu.Unlock()
	harness.StopConversations()
	res, _ := finish(t, sess)
	assert.True(t, res.IsError, "the first onett lost its turn")

	_, b := turn(t, r, harness.Spec{ConversationID: conv, Workdir: dir, Prompt: "after", ResumeSessionID: thread})
	assert.Equal(t, "1", b.turn, "a new process, not the busy one")
	assert.Equal(t, thread, b.thread)
}

// A line after turn/completed that produces no event must not make an idle process look busy.
func TestIdleReplayRestampsTheLastResultToTheEndOfTheLog(t *testing.T) {
	r := &runner{}
	s := r.newSession(harness.Spec{})
	lines := []string{
		`{"id":"i-1","result":{"userAgent":"x"}}`,
		`{"id":"t-2","result":{"thread":{"id":"th"}}}`,
		`{"id":"u-3","result":{"turn":{"id":"tu"}}}`,
		`{"method":"turn/started","params":{"turn":{"id":"tu"}}}`,
		`{"method":"turn/completed","params":{"turn":{"id":"tu","status":"completed"}}}`,
		`{"method":"thread/status/changed","params":{}}`,
	}
	dir := t.TempDir()
	log := ""
	var evs []harness.Event
	for _, l := range lines {
		log += l + "\n"
		for _, ev := range func() []harness.Event { e, _ := s.respond(l, true); return e }() {
			ev.Offset = int64(len(log))
			evs = append(evs, ev)
		}
	}
	require.NoError(t, os.WriteFile(runshim.StreamPath(dir), []byte(log), 0o600))

	got := idleReplay(evs, s, dir)
	require.NotEmpty(t, got)
	last := got[len(got)-1]
	require.NotNil(t, last.TurnResult)
	assert.Equal(t, int64(len(log)), last.Offset)
}
