package codex

import (
	"os"
	"path/filepath"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/bobbyrc/onett/internal/harness"
)

func writeCodexConfig(t *testing.T, body string) string {
	t.Helper()
	home := t.TempDir()
	require.NoError(t, os.WriteFile(filepath.Join(home, "config.toml"), []byte(body), 0o600))
	return home
}

func TestMCPServerNames(t *testing.T) {
	good := `[features]
hooks = true

[mcp_servers.hindsight]
command = "x"

[mcp_servers.hindsight.env]
K = "v"

  [mcp_servers."node-repl"]
command = "y"
[ mcp_servers.spaced ]
command = "z"
# [mcp_servers.commented]
[plugins."a@b"]
`
	home := writeCodexConfig(t, good)
	names, err := mcpServerNames(filepath.Join(home, "config.toml"))
	require.NoError(t, err)
	assert.Equal(t, []string{"hindsight", "node-repl", "spaced"}, names)

	none, err := mcpServerNames(filepath.Join(t.TempDir(), "absent.toml"))
	require.NoError(t, err, "no config file means no servers")
	assert.Empty(t, none)

	// Anything that could hide a server from the scan fails closed.
	for name, body := range map[string]string{
		"inline":       "mcp_servers = { a = { command = \"x\" } }\n",
		"dotted":       "mcp_servers.a.command = \"x\"\n",
		"odd name":     "[mcp_servers.\"a.b\"]\ncommand = \"x\"\n",
		"space":        "[mcp_servers.\"my server\"]\n",
		"array tables": "[[mcp_servers]]\n",
		"quoted table": "[\"mcp_servers\".a]\n",
		"spaced array": "[[ mcp_servers ]]\n",
		"spaced bare":  "[ mcp_servers ]\n",
	} {
		t.Run(name, func(t *testing.T) {
			_, err := mcpServerNames(filepath.Join(writeCodexConfig(t, body), "config.toml"))
			assert.Error(t, err)
		})
	}
}

func TestIsolationOnlyWhenIsolated(t *testing.T) {
	home := writeCodexConfig(t, "[mcp_servers.b]\n[mcp_servers.a]\n")
	r := &runner{cfg: harness.Config{Env: map[string]string{"CODEX_HOME": home}}}
	iso, err := r.isolationFor(harness.Spec{})
	require.NoError(t, err)
	assert.Nil(t, iso)
	assert.Nil(t, iso.threadConfig())
	assert.Empty(t, iso.args())

	r.cfg.Isolate = true
	iso, err = r.isolationFor(harness.Spec{})
	require.NoError(t, err)
	assert.Equal(t, []string{"--disable", "hooks", "-c", "mcp_servers.a.enabled=false", "-c", "mcp_servers.b.enabled=false"}, iso.args())
	assert.Equal(t, map[string]any{"features.hooks": false, "mcp_servers.a.enabled": false, "mcp_servers.b.enabled": false}, iso.threadConfig())

	// The denylist is on the command line before the profile's extras, so they can override it.
	args := buildAppServerArgs(harness.Config{Args: []string{"-x"}}, harness.Spec{}, iso)
	assert.Equal(t, []string{"codex", "app-server", "--disable", "hooks", "-c", "mcp_servers.a.enabled=false", "-c", "mcp_servers.b.enabled=false", "-x"}, args)
}

func TestIsolationChangesTheFingerprint(t *testing.T) {
	r := &runner{}
	spec := harness.Spec{Workdir: "/w"}
	plain := r.appServerFingerprint(spec, nil)
	assert.NotEqual(t, plain, r.appServerFingerprint(spec, &isolation{}))
	assert.NotEqual(t, r.appServerFingerprint(spec, &isolation{servers: []string{"a"}}),
		r.appServerFingerprint(spec, &isolation{servers: []string{"a", "b"}}), "a new server in config.toml replaces the process")
}

func TestIsolatedUnreadableConfigFallsBackToExec(t *testing.T) {
	home := writeCodexConfig(t, "mcp_servers = {}\n")
	r := execFallbackRunner(t, "0.172.0", func(c *harness.Config) {
		c.Isolate = true
		c.Env = map[string]string{"CODEX_HOME": home}
	})
	use, why := r.useAppServer(t.Context(), harness.Spec{})
	assert.False(t, use)
	assert.Contains(t, why, "using codex exec")

	r.cfg.Env["CODEX_HOME"] = writeCodexConfig(t, "[mcp_servers.a]\n")
	use, why = r.useAppServer(t.Context(), harness.Spec{})
	assert.True(t, use, why)
}

// thread/start carries the denylist as `config`; a plain harness sends no such key, and a
// thread/resume never does (the process flags cover it).
func TestThreadStartPayloadCarriesTheIsolationConfig(t *testing.T) {
	s := newAppSession(harness.Config{}, testSpec())
	s.iso = &isolation{servers: []string{"hindsight"}}
	ts := lastSent(t, s.threadRequest())
	assert.Equal(t, "thread/start", ts.Method)
	assert.Equal(t, map[string]any{"features.hooks": false, "mcp_servers.hindsight.enabled": false}, ts.Params["config"])

	plain := newAppSession(harness.Config{}, testSpec())
	assert.NotContains(t, lastSent(t, plain.threadRequest()).Params, "config")

	spec := testSpec()
	spec.ResumeSessionID = "th"
	res := newAppSession(harness.Config{}, spec)
	res.iso = s.iso
	rs := lastSent(t, res.threadRequest())
	assert.Equal(t, "thread/resume", rs.Method)
	assert.NotContains(t, rs.Params, "config")
}

func lastSent(t *testing.T, b []byte) msg {
	t.Helper()
	m := decodeSent(t, b)
	require.NotEmpty(t, m)
	return m[len(m)-1]
}

// An isolated chat turn stays on the app-server (steerable, one process), with the flags added.
func TestIsolatedChatRunsOnTheAppServer(t *testing.T) {
	home := writeCodexConfig(t, "[mcp_servers.hindsight]\ncommand = \"x\"\n")
	r := appServerRunner(t, map[string]string{"CODEX_HOME": home})
	r.cfg.Isolate = true
	sess := startTurn(t, r, harness.Spec{ConversationID: uniqueConv(t), Workdir: t.TempDir(), Prompt: "hi"})
	_, steerable := sess.(harness.Steerable)
	assert.True(t, steerable)
	res, _ := finish(t, sess)
	assert.NotEmpty(t, res.FinalText)
}

// A one-shot run (no conversation) is isolated on the app-server too, not sent to exec.
func TestIsolatedOneShotRunsOnTheAppServer(t *testing.T) {
	home := writeCodexConfig(t, "[mcp_servers.hindsight]\ncommand = \"x\"\n")
	r := appServerRunner(t, map[string]string{"CODEX_HOME": home})
	r.cfg.Isolate = true
	sess := startTurn(t, r, harness.Spec{Workdir: t.TempDir(), Prompt: "hi"})
	res, _ := finish(t, sess)
	assert.NotEmpty(t, res.FinalText)
	assert.True(t, r.appServerWanted(harness.Spec{}))
}
