package engine

import (
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/bobbyrc/onett/internal/domain"
	"github.com/bobbyrc/onett/internal/workspace"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestSweepRunScratchRemovesOnlyEndedRuns(t *testing.T) {
	env := wsNewEngine(t)
	t0 := time.Date(2026, 12, 4, 9, 0, 0, 0, time.UTC)
	task := wsTask(t, env, domain.TaskBlocked)

	ended := wsRun(t, env, task.ID, t0, true)
	running := wsRun(t, env, task.ID, t0, false)
	finishing := wsRun(t, env, task.ID, t0, true)
	env.e.registerRun(finishing.ID, task.ID, "demo", func() {})

	mk := func(name string) string {
		dir := filepath.Join(env.e.Config().Server.DataDir, scratchDirName, name)
		require.NoError(t, os.MkdirAll(filepath.Join(dir, "web", "node_modules"), 0o755))
		return dir
	}
	endedDir, runningDir, finishingDir, strayDir := mk(ended.ID), mk(running.ID), mk(finishing.ID), mk("not-a-run")

	env.e.sweepRunScratch(env.ctx)

	assert.False(t, wsExists(t, endedDir), "scratch of an ended run is removed, whatever its task's status")
	assert.True(t, wsExists(t, runningDir), "scratch of a run that has not ended is kept")
	assert.True(t, wsExists(t, finishingDir), "scratch of a run still registered as live is kept")
	assert.True(t, wsExists(t, strayDir), "directory that is not a known run is kept")
}

func TestTaskEnvGivesEachRunItsOwnScratch(t *testing.T) {
	env := wsNewEngine(t)
	p := env.e.Config().Projects["demo"]
	got := env.e.taskEnv(domain.Task{ID: "t1", Project: "demo"}, domain.Run{ID: "r1"}, p, workspace.Workspace{Dir: t.TempDir()})
	assert.Equal(t, filepath.Join(env.e.Config().Server.DataDir, scratchDirName, "r1"), got["ONETT_SCRATCH"])
}

func TestEndRunScratchRemovesTheRunsOwnScratch(t *testing.T) {
	env := wsNewEngine(t)
	task := wsTask(t, env, domain.TaskBlocked)
	run := wsRun(t, env, task.ID, time.Date(2026, 12, 4, 9, 0, 0, 0, time.UTC), true)
	// runTask defers this while the run is still registered as live; the sweep alone keeps it.
	env.e.registerRun(run.ID, task.ID, "demo", func() {})
	dir := env.e.runScratchDir(run.ID)
	require.NoError(t, os.MkdirAll(dir, 0o700))

	env.e.endRunScratch(env.ctx, run.ID)

	assert.False(t, wsExists(t, dir), "a run's own scratch goes when the run ends")
}

func TestEndRunScratchKeepsScratchOfARunThatOutlivesOnett(t *testing.T) {
	env := wsNewEngine(t)
	task := wsTask(t, env, domain.TaskRunning)
	// onett stopping makes runTask return while the agent keeps going; its row has not ended.
	run := wsRun(t, env, task.ID, time.Date(2026, 12, 4, 9, 0, 0, 0, time.UTC), false)
	dir := env.e.runScratchDir(run.ID)
	require.NoError(t, os.MkdirAll(dir, 0o700))

	env.e.endRunScratch(env.ctx, run.ID)

	assert.True(t, wsExists(t, dir), "scratch of a run that is still going is kept for its reattach")
}
