package engine

import (
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/bobbyrc/onett/internal/domain"
)

// A project with no GitHub repository can never get a pull request, so the task blocks with that
// reason after the first run instead of re-queueing for a second, identical agent run.
func TestRunnerNoRepositoryBlocksWithoutSecondRun(t *testing.T) {
	env := rtNewEngine(t, rtOpts{noSCM: true})
	task := env.create(domain.Task{Title: "Add greeting", Body: "[fake:commit]"})

	got := env.waitStatus(task.ID, domain.TaskBlocked)
	assert.Contains(t, got.BlockedReason, "no GitHub repository")
	assert.Zero(t, got.PRNumber)
	require.Len(t, env.runs(task.ID), 1, "no second agent run")
}
