package api

import (
	"net/http"
	"os"
	"path/filepath"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/bobbyrc/onett/internal/config"
)

// withConfig parses a config document (defaults applied, as the daemon does) and serves it.
func withConfig(t *testing.T, x *harness, doc string) {
	t.Helper()
	cfg, err := config.Parse([]byte(doc), "")
	require.NoError(t, err)
	x.ctl.cfg = cfg
}

// agentViews calls GET target and returns the views by role name.
func agentViews(t *testing.T, x *harness, target string) map[string]AgentView {
	t.Helper()
	rec := x.call(t, http.MethodGet, target, "")
	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
	var agents []AgentView
	decode(t, rec, &agents)
	out := make(map[string]AgentView, len(agents))
	for _, a := range agents {
		out[a.Name] = a
	}
	return out
}

func TestAgentsViewShowsOriginPromptAndUses(t *testing.T) {
	x := newHarness(t)
	withConfig(t, x, "")

	reviewer := agentViews(t, x, "/api/v1/agents")["code-reviewer"]
	assert.Equal(t, config.OriginBuiltin, reviewer.Origin)
	assert.True(t, reviewer.PromptUpdates)
	assert.Empty(t, reviewer.BuiltinPromptText)
	assert.Contains(t, reviewer.PromptText, "# Role: code-reviewer")
	assert.Contains(t, reviewer.Uses, config.AgentUse{Kind: "review", Description: config.KindUse("review")})
}

func TestAgentsViewReportsCommandlessDiagnostic(t *testing.T) {
	x := newHarness(t)
	withConfig(t, x, "harnesses:\n  fake:\n    type: fake\nagents:\n  senior-engineer:\n    harness: fake\n    prompt_text: work\n")
	view := agentViews(t, x, "/api/v1/agents")["senior-engineer"]
	assert.Equal(t, "not_required", view.HarnessCommandCheck)
}

func TestAgentsViewEditedPromptShowsBuiltinForCompare(t *testing.T) {
	x := newHarness(t)
	withConfig(t, x, "agents:\n  reviewer:\n    harness: claude\n    prompt_text: Mine.\n")

	reviewer := agentViews(t, x, "/api/v1/agents")["code-reviewer"]
	assert.Equal(t, config.OriginEdited, reviewer.Origin)
	assert.False(t, reviewer.PromptUpdates)
	assert.Equal(t, "Mine.", reviewer.PromptText)
	assert.Contains(t, reviewer.BuiltinPromptText, "# Role: code-reviewer")
}

func TestAgentsViewMissingPromptFileStill200(t *testing.T) {
	x := newHarness(t)
	missing := filepath.Join(t.TempDir(), "gone.md")
	withConfig(t, x, "agents:\n  reviewer:\n    harness: claude\n    prompt: \""+missing+"\"\n")

	agents := agentViews(t, x, "/api/v1/agents")
	reviewer := agents["code-reviewer"]
	assert.NotEmpty(t, reviewer.PromptError)
	assert.Empty(t, reviewer.PromptText)
	assert.Contains(t, agents, "senior-engineer")
}

func TestAgentsViewMasksExpandedPromptPathOnReadError(t *testing.T) {
	secretPath := filepath.Join(t.TempDir(), "private-prompt-path.md")
	t.Setenv("ONETT_PRIVATE_PROMPT_PATH", secretPath)
	x := newHarness(t)
	withConfig(t, x, "agents:\n  reviewer:\n    harness: claude\n    prompt: ${ONETT_PRIVATE_PROMPT_PATH}\n")

	rec := x.call(t, http.MethodGet, "/api/v1/agents", "")
	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
	assert.NotContains(t, rec.Body.String(), secretPath)
	reviewer := agentViews(t, x, "/api/v1/agents")["code-reviewer"]
	assert.Contains(t, reviewer.Prompt, "***")
	assert.NotEmpty(t, reviewer.PromptError)
	assert.Contains(t, reviewer.PromptError, "***")
}

func TestAgentsViewListsDisabled(t *testing.T) {
	x := newHarness(t)
	withConfig(t, x, "routing:\n  improve: triager\nagents:\n  improver:\n    disabled: true\n")

	improver, ok := agentViews(t, x, "/api/v1/agents")["platform-engineer"]
	require.True(t, ok, "a disabled agent stays in the list")
	assert.True(t, improver.Disabled)
	assert.NotNil(t, improver.Uses, "uses is [] for a disabled agent, never null")
	assert.Empty(t, improver.Uses)
}

func TestAgentsViewProjectQuery(t *testing.T) {
	x := newHarness(t)
	withConfig(t, x, "projects:\n  app:\n    repo: bobbyrc/app\n    agents:\n      reviewer:\n        description: App review rules.\n")

	global := agentViews(t, x, "/api/v1/agents")
	assert.NotEqual(t, "App review rules.", global["code-reviewer"].Description)

	app := agentViews(t, x, "/api/v1/agents?project=app")
	assert.Equal(t, "App review rules.", app["code-reviewer"].Description)

	rec := x.call(t, http.MethodGet, "/api/v1/agents?project=nope", "")
	assert.Equal(t, http.StatusBadRequest, rec.Code)
}

func TestAgentsViewFindsCommandConfiguredThroughEnvironment(t *testing.T) {
	dir := t.TempDir()
	command := filepath.Join(dir, "codex-wrapper")
	require.NoError(t, os.WriteFile(command, []byte("#!/bin/sh\n"), 0o755))
	t.Setenv("ONETT_CODEX_PATH", command)
	t.Setenv("PATH", t.TempDir())

	x := newHarness(t)
	withConfig(t, x, "harnesses:\n  codex:\n    type: codex\n    command: [\"${ONETT_CODEX_PATH}\"]\n")

	views := agentViews(t, x, "/api/v1/agents")
	require.NotNil(t, views["senior-engineer"].HarnessCLIFound)
	assert.True(t, *views["senior-engineer"].HarnessCLIFound)
	assert.Equal(t, "found", views["senior-engineer"].HarnessCommandCheck)
	assert.NotContains(t, views["senior-engineer"].Harness, command)
}

func TestAgentsViewResolvesRawHarnessNameAndOmitsRelativeCommandLookup(t *testing.T) {
	dir := t.TempDir()
	command := filepath.Join(dir, "team-codex-wrapper")
	require.NoError(t, os.WriteFile(command, []byte("#!/bin/sh\n"), 0o755))
	t.Setenv("ONETT_REVIEW_WRAPPER", "team-codex-wrapper")
	t.Setenv("PATH", dir)
	x := newHarness(t)
	withConfig(t, x, "harnesses:\n  team-codex-wrapper:\n    type: exec\n    command: [\"${ONETT_REVIEW_WRAPPER}\"]\nagents:\n  reviewer:\n    harness: team-codex-wrapper\n    prompt_text: review\n")
	views := agentViews(t, x, "/api/v1/agents")
	require.NotNil(t, views["code-reviewer"].HarnessCLIFound)
	assert.True(t, *views["code-reviewer"].HarnessCLIFound)
	assert.Equal(t, "***", views["code-reviewer"].Harness)
	assert.Equal(t, "exec", views["code-reviewer"].HarnessType)
	assert.Equal(t, "found", views["code-reviewer"].HarnessCommandCheck)

	withConfig(t, x, "harnesses:\n  exec:\n    type: exec\n    command: [\"./agent-wrapper\"]\nagents:\n  reviewer:\n    harness: exec\n    prompt_text: review\n")
	views = agentViews(t, x, "/api/v1/agents")
	assert.Nil(t, views["code-reviewer"].HarnessCLIFound)
	assert.Equal(t, "unavailable", views["code-reviewer"].HarnessCommandCheck)
}

func TestAgentsViewRedactsEnvironmentExpandedHarnessType(t *testing.T) {
	dir := t.TempDir()
	command := filepath.Join(dir, "agent-wrapper")
	require.NoError(t, os.WriteFile(command, []byte("#!/bin/sh\n"), 0o755))
	t.Setenv("ONETT_ADAPTER_TYPE", "claude-code")
	t.Setenv("ONETT_ADAPTER_COMMAND", command)
	t.Setenv("PATH", t.TempDir())
	x := newHarness(t)
	withConfig(t, x, "harnesses:\n  team-wrapper:\n    type: \"${ONETT_ADAPTER_TYPE}\"\n    command: [\"${ONETT_ADAPTER_COMMAND}\"]\nagents:\n  reviewer:\n    harness: team-wrapper\n    prompt_text: review\n")

	rec := x.call(t, http.MethodGet, "/api/v1/agents", "")
	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
	assert.NotContains(t, rec.Body.String(), command)
	assert.NotContains(t, rec.Body.String(), `"harness_type":"claude-code"`)
	views := agentViews(t, x, "/api/v1/agents")
	require.NotNil(t, views["code-reviewer"].HarnessCLIFound)
	assert.True(t, *views["code-reviewer"].HarnessCLIFound)
	assert.Equal(t, "***", views["code-reviewer"].HarnessType)
	assert.Equal(t, "found", views["code-reviewer"].HarnessCommandCheck)
	assert.NotContains(t, rec.Body.String(), `"harness_type":"claude-code","harness_cli_found":true`)
}
