package main

import (
	"fmt"
	"strings"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/bobbyrc/onett/internal/config"
)

func TestDoctorCodexAppServerLine(t *testing.T) {
	var sb strings.Builder
	d := &doctor{out: &sb}
	d.checkCodexAppServer("codex", "codex-cli 0.172.0\n")
	d.checkCodexAppServer("codex", "codex-cli 0.173.0\n")
	out := sb.String()
	assertLine(t, out, "ok", "harness codex: codex app-server: supported")
	assertLine(t, out, "warn", "harness codex: codex app-server: not verified (0.173.0)")
	assert.Zero(t, d.failures)
}

// TestDoctorCodexAppServerFollowsConfigFlag runs the harness loop: the app-server line appears
// only when harnesses.<name>.codex.app_server is on, and tracks the installed release.
func TestDoctorCodexAppServerFollowsConfigFlag(t *testing.T) {
	run := func(t *testing.T, version, codexSection string) string {
		t.Helper()
		fakeRunner(t, func(name string, args ...string) (string, error) {
			switch name {
			case "codex":
				return version, nil
			case "claude": // the default config also has a claude harness
				return "2.1.0 (Claude Code)\n", nil
			}
			return "", fmt.Errorf("unexpected command %s %v", name, args)
		})
		cfg, err := config.Parse([]byte("harnesses:\n  codex:\n    type: codex\n"+codexSection), "")
		require.NoError(t, err)
		var sb strings.Builder
		d := &doctor{out: &sb}
		d.checkHarnesses(cfg)
		assert.Zero(t, d.failures, sb.String())
		return sb.String()
	}
	on := "    codex:\n      app_server: true\n"

	out := run(t, "codex-cli 0.172.0\n", on)
	assertLine(t, out, "ok", "harness codex: codex app-server: supported")

	out = run(t, "codex-cli 0.173.0\n", on)
	assertLine(t, out, "warn", "harness codex: codex app-server: not verified (0.173.0)")

	out = run(t, "codex-cli 0.173.0\n", "")
	assert.NotContains(t, out, "app-server")
}
