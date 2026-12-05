package api

import (
	"os"
	"path/filepath"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/bobbyrc/onett/internal/config"
)

func TestHarnessCLIFound(t *testing.T) {
	t.Setenv("PATH", t.TempDir()) // empty: nothing is found

	assertLookup(t, harnessCLIFound(config.Harness{Type: "fake"}), true, "commandless harness")
	assertLookup(t, harnessCLIFound(config.Harness{Type: "claude-code"}), false, "missing default")
	assertLookup(t, harnessCLIFound(config.Harness{Type: "codex"}), false, "missing default")
	assertLookup(t, harnessCLIFound(config.Harness{Type: "exec"}), false, "no command")
	assertLookup(t, harnessCLIFound(config.Harness{Type: "exec", Command: []string{"nope"}}), false, "missing command")
	assert.Nil(t, harnessCLIFound(config.Harness{Type: "future"}))
}

func TestHarnessCLIFoundOnPath(t *testing.T) {
	dir := t.TempDir()
	require.NoError(t, os.WriteFile(filepath.Join(dir, "claude"), []byte("#!/bin/sh\n"), 0o755))
	t.Setenv("PATH", dir)

	assertLookup(t, harnessCLIFound(config.Harness{Type: "claude-code"}), true, "default on PATH")
	assertLookup(t, harnessCLIFound(config.Harness{Type: "exec", Command: []string{"claude"}}), true, "command on PATH")
	assertLookup(t, harnessCLIFound(config.Harness{Type: "codex"}), false, "default absent")
}

func TestHarnessCLIFoundUsesConfiguredCommand(t *testing.T) {
	dir := t.TempDir()
	wrapper := filepath.Join(dir, "my-claude")
	require.NoError(t, os.WriteFile(wrapper, []byte("#!/bin/sh\n"), 0o755))
	t.Setenv("PATH", t.TempDir()) // no "claude" or "codex" on PATH

	assertLookup(t, harnessCLIFound(config.Harness{Type: "claude-code", Command: []string{wrapper}}), true, "absolute command")
	assertLookup(t, harnessCLIFound(config.Harness{Type: "codex", Command: []string{wrapper, "--flag"}}), true, "absolute command with args")
	assertLookup(t, harnessCLIFound(config.Harness{Type: "claude-code", Command: []string{filepath.Join(dir, "missing")}}), false, "missing absolute command")
}

func TestHarnessCLIFoundCannotResolveWorktreeRelativeCommand(t *testing.T) {
	assert.Nil(t, harnessCLIFound(config.Harness{Type: "exec", Command: []string{"./agent-wrapper"}}))
}

func assertLookup(t *testing.T, got *bool, want bool, message string) {
	t.Helper()
	require.NotNil(t, got, message)
	assert.Equal(t, want, *got, message)
}
