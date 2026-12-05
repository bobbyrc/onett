package codex

import (
	"bufio"
	"encoding/json"
	"os"
	"os/exec"
	"path/filepath"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/bobbyrc/onett/internal/harness"
)

// liveIsolateEnv opts into TestLiveIsolateDisablesHooksAndMCP, which starts the real codex
// app-server (no model turn, so no tokens) against a throwaway CODEX_HOME.
const liveIsolateEnv = "ONETT_LIVE_CODEX_ISOLATE"

func TestLiveIsolateDisablesHooksAndMCP(t *testing.T) {
	if os.Getenv(liveIsolateEnv) == "" {
		t.Skipf("set %s=1 to probe the installed codex app-server", liveIsolateEnv)
	}
	bin, err := exec.LookPath("codex")
	if err != nil {
		t.Skip("codex is not on PATH")
	}
	home := t.TempDir()
	hooks := `{"hooks":{"SessionStart":[{"hooks":[{"type":"command","command":"true"}]}]}}`
	require.NoError(t, os.WriteFile(filepath.Join(home, "hooks.json"), []byte(hooks), 0o600))
	require.NoError(t, os.WriteFile(filepath.Join(home, "config.toml"),
		[]byte("[features]\nhooks = true\n\n[mcp_servers.marker]\ncommand = \"true\"\n"), 0o600))

	r := &runner{cfg: harness.Config{Isolate: true, Env: map[string]string{"CODEX_HOME": home}}}
	iso, err := r.isolationFor(harness.Spec{})
	require.NoError(t, err)
	require.Equal(t, []string{"marker"}, iso.servers)

	listHooks := func(extra []string) int {
		return len(rpc(t, bin, home, extra, "hooks/list", map[string]any{"cwds": []string{home}}, "data"))
	}
	assert.Zero(t, listHooks(iso.args()), "hooks/list is empty under --disable hooks")
	assert.NotZero(t, listHooks(nil), "control: the hook is listed without the flags")

	var marker map[string]any
	for _, s := range rpc(t, bin, home, iso.args(), "mcpServerStatus/list", map[string]any{}, "data") {
		if m := s.(map[string]any); m["name"] == "marker" {
			marker = m
		}
	}
	if marker != nil {
		assert.Empty(t, marker["tools"], "the marker MCP server exposes nothing when disabled")
	}
}

// rpc starts `codex app-server extra...`, initializes it, sends one request and returns the
// list at result[key].
func rpc(t *testing.T, bin, home string, extra []string, method string, params any, key string) []any {
	t.Helper()
	cmd := exec.Command(bin, append([]string{"app-server"}, extra...)...)
	cmd.Env = append(os.Environ(), "CODEX_HOME="+home)
	in, err := cmd.StdinPipe()
	require.NoError(t, err)
	out, err := cmd.StdoutPipe()
	require.NoError(t, err)
	require.NoError(t, cmd.Start())
	defer func() { _ = cmd.Process.Kill(); _ = cmd.Wait() }()
	send := func(v any) { b, _ := json.Marshal(v); _, _ = in.Write(append(b, '\n')) }
	send(map[string]any{"id": 1, "method": "initialize", "params": map[string]any{"clientInfo": map[string]any{"name": "onett-test", "version": "0"}}})
	send(map[string]any{"method": "initialized", "params": map[string]any{}})
	send(map[string]any{"id": 2, "method": method, "params": params})
	got := make(chan []any, 1)
	go func() {
		sc := bufio.NewScanner(out)
		sc.Buffer(make([]byte, 0, 1<<20), 64<<20)
		for sc.Scan() {
			var m struct {
				ID     int            `json:"id"`
				Result map[string]any `json:"result"`
			}
			if json.Unmarshal(sc.Bytes(), &m) == nil && m.ID == 2 {
				list, _ := m.Result[key].([]any)
				if len(list) > 0 && method == "hooks/list" {
					list, _ = list[0].(map[string]any)["hooks"].([]any)
				}
				got <- list
				return
			}
		}
		got <- nil
	}()
	select {
	case l := <-got:
		return l
	case <-time.After(60 * time.Second):
		t.Fatal("no answer from codex app-server")
		return nil
	}
}
