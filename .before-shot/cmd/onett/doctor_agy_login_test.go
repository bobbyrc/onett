package main

import (
	"fmt"
	"testing"

	"github.com/stretchr/testify/assert"
)

// agyRunner stubs agy: `--version` works and `usage` prints usageOut.
func agyRunner(t *testing.T, usageOut string) {
	t.Helper()
	fakeRunner(t, func(name string, args ...string) (string, error) {
		switch name {
		case "git":
			return "git version 2.45.0\n", nil
		case "gh":
			return "✓ Logged in to github.com account bobbyrc\n", nil
		case "agy":
			if len(args) > 0 && args[0] == "usage" {
				return usageOut, nil
			}
			return "agy (1.5.23)\n", nil
		}
		return "", fmt.Errorf("unexpected command %s %v", name, args)
	})
}

const agyHarnessYAML = "  gemini:\n    type: agy\n"

func TestDoctorWarnsWhenAgyLoggedOut(t *testing.T) {
	healthyDaemon(t)
	f := newDoctorFixture(t, agyHarnessYAML)
	agyRunner(t, "Error: Please sign in to view account usage. Launch the CLI without arguments to sign in.\n")

	_, out, _ := runCLI("doctor", "--config", f.cfg)
	assertLine(t, out, "ok", "harness gemini: agy (agy (1.5.23))")
	assertLine(t, out, "warn", "harness gemini: agy is not logged in")
}

func TestDoctorQuietWhenAgyLoggedIn(t *testing.T) {
	healthyDaemon(t)
	f := newDoctorFixture(t, agyHarnessYAML)
	agyRunner(t, "Gemini Models\tWeekly Limit Remaining\t98%\t2026-12-10T21:37:38Z\n")

	_, out, _ := runCLI("doctor", "--config", f.cfg)
	assert.NotContains(t, out, "not logged in")
}
