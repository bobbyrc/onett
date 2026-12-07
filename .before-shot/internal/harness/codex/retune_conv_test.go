package codex

import (
	"testing"

	"github.com/bobbyrc/onett/internal/harness"
	"github.com/stretchr/testify/assert"
)

// valueAfter returns the argument that follows the first flag that is followed by a value
// starting with prefix (so it can pick one `-c key=...` out of several), or "".
func valueAfter(args []string, flag, prefix string) string {
	for i := 0; i+1 < len(args); i++ {
		if args[i] == flag && len(args[i+1]) >= len(prefix) && args[i+1][:len(prefix)] == prefix {
			return args[i+1]
		}
	}
	return ""
}

// Every chat turn is its own `codex exec resume` process, and the engine rebuilds the Spec from
// the conversation's settings each time. So a model, effort or permission mode changed between
// two turns must show up on the second turn's command line, and an unchanged setting must not
// drift.
func TestRetuneBetweenResumedTurns(t *testing.T) {
	base := harness.Spec{Workdir: "/w", ResumeSessionID: "thread-1", Prompt: "hi"}

	first := base
	first.Model, first.Effort, first.PermissionMode = "gpt-5", "low", "read-only"
	second := base
	second.Model, second.Effort, second.PermissionMode = "gpt-5-codex", "high", "danger-full-access"

	a := buildArgs(harness.Config{}, first)
	b := buildArgs(harness.Config{}, second)

	for _, args := range [][]string{a, b} {
		assert.Equal(t, "resume", args[2])
		assert.Equal(t, "thread-1", args[3])
		assert.Equal(t, 0, countOf(args, "--sandbox"), "resume has no --sandbox flag")
		assert.Equal(t, "-", args[len(args)-1])
	}

	assert.Equal(t, "gpt-5", args(a, "--model"))
	assert.Equal(t, `model_reasoning_effort="low"`, valueAfter(a, "-c", "model_reasoning_effort="))
	assert.Equal(t, `sandbox_mode="read-only"`, valueAfter(a, "-c", "sandbox_mode="))

	assert.Equal(t, "gpt-5-codex", args(b, "--model"))
	assert.Equal(t, `model_reasoning_effort="high"`, valueAfter(b, "-c", "model_reasoning_effort="))
	assert.Equal(t, `sandbox_mode="danger-full-access"`, valueAfter(b, "-c", "sandbox_mode="))

	assert.Equal(t, 1, countOf(b, "--model"))
	assert.NotContains(t, b, "gpt-5", "the first turn's model must not leak into the second")
}

// Retuning the permission mode to the bypass mode on resume sends both config overrides.
func TestRetuneToBypassOnResume(t *testing.T) {
	spec := harness.Spec{ResumeSessionID: "thread-1", PermissionMode: permBypass}
	b := buildArgs(harness.Config{}, spec)
	assert.Equal(t, `sandbox_mode="danger-full-access"`, valueAfter(b, "-c", "sandbox_mode="))
	assert.Equal(t, `approval_policy="never"`, valueAfter(b, "-c", "approval_policy="))
}

// args returns the value following flag, or "".
func args(list []string, flag string) string {
	if i := indexOf(list, flag); i >= 0 && i+1 < len(list) {
		return list[i+1]
	}
	return ""
}
