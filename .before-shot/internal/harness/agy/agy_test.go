package agy

import (
	"bufio"
	"context"
	"os"
	"path/filepath"
	"testing"

	"github.com/bobbyrc/onett/internal/domain"
	"github.com/bobbyrc/onett/internal/harness"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// replay feeds a recorded stream to a parser and returns its events and Result.
func replay(t *testing.T, name string, exit int, stderr ...string) ([]harness.Event, harness.Result) {
	t.Helper()
	f, err := os.Open(filepath.Join("testdata", name))
	require.NoError(t, err)
	defer f.Close()
	p := newParser()
	var evs []harness.Event
	sc := bufio.NewScanner(f)
	for sc.Scan() {
		evs = append(evs, p.parseLine(sc.Text())...)
	}
	return evs, p.result(exit, stderr)
}

func kinds(evs []harness.Event, k domain.LogKind) []harness.Event {
	var out []harness.Event
	for _, e := range evs {
		if e.Kind == k {
			out = append(out, e)
		}
	}
	return out
}

func TestParseSimple(t *testing.T) {
	evs, res := replay(t, "simple.jsonl", 0)
	assert.Equal(t, "85a69ce7-e3fb-4e70-852c-d9de0fc2c225", res.SessionID)
	assert.Equal(t, res.SessionID, evs[0].SessionID, "first event announces the session")
	text := kinds(evs, domain.LogText)
	require.Len(t, text, 1)
	assert.Equal(t, "ok", text[0].Text)
	assert.Equal(t, "ok\n", res.FinalText)
	assert.False(t, res.IsError)
	assert.Equal(t, int64(10480), res.InputTokens)
	assert.Equal(t, int64(17), res.OutputTokens)
	assert.Equal(t, int64(10480), res.ContextTokens)
	assert.Empty(t, res.Denials)
}

func TestParseToolsPairsByStepAndSumsUsage(t *testing.T) {
	evs, res := replay(t, "tools.jsonl", 0)
	uses, results := kinds(evs, domain.LogToolUse), kinds(evs, domain.LogToolResult)
	require.Len(t, uses, 2)
	require.Len(t, results, 2)
	assert.Equal(t, "read_file: /tmp/agyt/note.txt", uses[0].Text)
	assert.Equal(t, "run_command: echo hi-from-shell", uses[1].Text)
	assert.Equal(t, uses[1].ToolID, results[1].ToolID)
	assert.Contains(t, results[1].Text, "hi-from-shell")
	// Per-step usage: (2309+9560) + (1000+2000) input, 9560+2000 cached. result.usage is not used.
	assert.Equal(t, int64(14869), res.InputTokens)
	assert.Equal(t, int64(11560), res.CachedInputTokens)
	assert.Equal(t, int64(90), res.OutputTokens)
	assert.Equal(t, int64(3000), res.ContextTokens, "last step's input plus cache reads")
}

func TestParseDeniedActionsAreDenials(t *testing.T) {
	evs, res := replay(t, "denied.jsonl", 0)
	assert.Equal(t, []string{"Bash (command)"}, res.Denials)
	assert.False(t, res.IsError, "agy reports SUCCESS for a denied run; the denial blocks it")
	results := kinds(evs, domain.LogToolResult)
	require.Len(t, results, 1)
	assert.Contains(t, results[0].Text, "error: permission check failed")
}

func TestParseAuthRequiredBlocks(t *testing.T) {
	evs, res := replay(t, "error_auth.jsonl", 1)
	assert.True(t, res.IsError)
	require.Len(t, res.Denials, 1)
	assert.Contains(t, res.Denials[0], "not logged in")
	assert.Len(t, kinds(evs, domain.LogError), 2, "the login line and the error result")
	assert.Nil(t, res.RateLimit)
}

func TestParseRateLimited(t *testing.T) {
	_, res := replay(t, "rate_limit.jsonl", 1)
	assert.True(t, res.IsError)
	require.NotNil(t, res.RateLimit)
	assert.False(t, res.RateLimit.ResetAt.IsZero())
}

func TestNoResultIsAnError(t *testing.T) {
	p := newParser()
	assert.True(t, p.result(0, nil).IsError)
}

func TestBuildArgs(t *testing.T) {
	spec := harness.Spec{Workdir: "/w"}
	base := []string{"agy", "-p", "", "--input-format", "stream-json", "--output-format", "stream-json", "--disable-slash-commands"}
	assert.Equal(t, append(append([]string{}, base...), "--sandbox"), buildArgs(harness.Config{}, spec))

	spec = harness.Spec{Model: "m", Effort: "high", ResumeSessionID: "c1", Env: map[string]string{"ONETT_OUTBOX": "/out"}}
	assert.Equal(t, append(append([]string{}, base...),
		"--model", "m", "--effort", "high", "--conversation", "c1", "--add-dir", "/out", "--sandbox"),
		buildArgs(harness.Config{}, spec))
}

func TestBuildArgsPermissions(t *testing.T) {
	full := []string{"--dangerously-skip-permissions"}
	cases := []struct {
		name string
		cfg  harness.Config
		spec harness.Spec
		want []string
		not  string
	}{
		{"full_access config", harness.Config{FullAccess: true}, harness.Spec{}, full, "--sandbox"},
		{"spec plan beats full_access", harness.Config{FullAccess: true}, harness.Spec{PermissionMode: "plan"}, []string{"--mode", "plan"}, "--dangerously-skip-permissions"},
		{"spec full-access", harness.Config{}, harness.Spec{PermissionMode: "full-access"}, full, "--sandbox"},
		{"args flag wins over config", harness.Config{FullAccess: true, Args: []string{"--mode", "plan"}}, harness.Spec{}, []string{"--mode", "plan"}, "--dangerously-skip-permissions"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			args := buildArgs(tc.cfg, tc.spec)
			assert.Subset(t, args, tc.want)
			assert.NotContains(t, args, tc.not)
		})
	}
}

func TestStdinMessage(t *testing.T) {
	got := stdinMessage(harness.Spec{Instructions: "be brief", Prompt: "do \"x\""})
	assert.Equal(t, `{"event":"user","message":{"content":"be brief\n\n---\n\ndo \"x\""}}`+"\n", got)
	assert.Contains(t, stdinMessage(harness.Spec{Prompt: "p"}), `"content":"p"`)
}

func TestBilling(t *testing.T) {
	assert.Equal(t, harness.BillingSubscription, (&runner{}).billing())
	assert.Equal(t, harness.BillingMetered, (&runner{cfg: harness.Config{Billing: "metered"}}).billing())
}

func TestChoicesRegistered(t *testing.T) {
	c := harness.ChoicesFor("agy")
	assert.NotEmpty(t, c.PermissionModes)
	assert.Contains(t, harness.Types(), "agy")
}

// TestRunsFixtureThroughProcess runs the whole path against a stand-in agy script.
func TestRunsFixtureThroughProcess(t *testing.T) {
	script, err := filepath.Abs("testdata/fake_agy.sh")
	require.NoError(t, err)
	h, err := harness.New(harness.Config{
		Type: "agy", Command: []string{script},
		Env: map[string]string{"AGY_FIXTURE": "tools.jsonl"},
	})
	require.NoError(t, err)
	s, err := h.Start(context.Background(), harness.Spec{Workdir: t.TempDir(), Prompt: "go"})
	require.NoError(t, err)
	var n int
	for range s.Events() {
		n++
	}
	res, err := s.Wait()
	require.NoError(t, err)
	assert.Positive(t, n)
	assert.False(t, res.IsError)
	assert.Equal(t, harness.BillingSubscription, res.Billing)
	assert.Equal(t, "b0166ab0-3c5c-4fa8-8680-9db0d8548539", res.SessionID)
}
