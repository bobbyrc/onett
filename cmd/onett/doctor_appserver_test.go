package main

import (
	"strings"
	"testing"

	"github.com/stretchr/testify/assert"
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
