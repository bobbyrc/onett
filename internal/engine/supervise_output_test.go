package engine

import (
	"context"
	"fmt"
	"os"
	"path/filepath"
	"sync/atomic"
	"testing"
	"time"

	"github.com/stretchr/testify/require"

	"github.com/bobbyrc/onett/internal/domain"
	"github.com/bobbyrc/onett/internal/harness"
)

func TestSuperviseSyntheticSilenceDoesNotAdvanceLastOutputAt(t *testing.T) {
	env := rtNewEngine(t, rtOpts{script: func(ctx context.Context, _ harness.Spec, emit func(harness.Event)) (harness.Result, error) {
		emit(harness.Event{Kind: domain.LogText, Text: "No output for 2m", Synthetic: true})
		<-ctx.Done()
		return harness.Result{IsError: true}, nil
	}})
	task := env.create(domain.Task{Body: "wait for synthetic notice"})

	var run domain.Run
	require.Eventually(t, func() bool {
		runs := env.runs(task.ID)
		if len(runs) == 0 || runs[0].Status != domain.RunRunning {
			return false
		}
		run = runs[0]
		lines, err := env.e.d.Store.ListRunLogs(context.Background(), run.ID, 0, 10)
		return err == nil && len(lines) > 0 && lines[len(lines)-1].Text == "No output for 2m" && !run.LastActivityAt.IsZero()
	}, 5*time.Second, 10*time.Millisecond)
	require.Equal(t, run.StartedAt, run.LastOutputAt)
	require.Equal(t, run.LastActivityAt, watchdogBaseline(run, true, run.LastActivityAt.Add(time.Minute)))
}

func TestWatchdogBaselineSurvivesReattachAfterSyntheticOutput(t *testing.T) {
	started := time.Date(2026, 12, 4, 12, 0, 0, 0, time.UTC)
	supervised := started.Add(30 * time.Minute)
	run := domain.Run{StartedAt: started, LastOutputAt: started, LastActivityAt: supervised}

	require.Equal(t, supervised, watchdogBaseline(run, true, supervised.Add(time.Hour)))
	require.Equal(t, supervised, watchdogBaseline(run, false, supervised))
}

func TestSuperviseRealOutputAdvancesLastOutputAt(t *testing.T) {
	env := rtNewEngine(t, rtOpts{script: func(ctx context.Context, _ harness.Spec, emit func(harness.Event)) (harness.Result, error) {
		time.Sleep(20 * time.Millisecond)
		emit(harness.Event{Kind: domain.LogText, Text: "agent output"})
		<-ctx.Done()
		return harness.Result{IsError: true}, nil
	}})
	task := env.create(domain.Task{Body: "wait for real output"})

	var run domain.Run
	require.Eventually(t, func() bool {
		runs := env.runs(task.ID)
		if len(runs) == 0 || runs[0].Status != domain.RunRunning {
			return false
		}
		run = runs[0]
		lines, err := env.e.d.Store.ListRunLogs(context.Background(), run.ID, 0, 10)
		return err == nil && len(lines) > 0 && run.LastOutputAt.After(run.StartedAt)
	}, 5*time.Second, 10*time.Millisecond)
}

func TestSuperviseStallGraceStartsAfterSlowSetup(t *testing.T) {
	setupDir := t.TempDir()
	ready := filepath.Join(setupDir, "ready")
	release := filepath.Join(setupDir, "release")
	var clock atomic.Int64
	clock.Store(time.Now().UnixNano())
	env := rtNewEngine(t, rtOpts{
		now: func() time.Time { return time.Unix(0, clock.Load()) },
		projectExtra: map[string]string{"demo": fmt.Sprintf(
			"    setup: [{name: prep, run: \"touch %s && while test ! -e %s; do sleep 0.05; done\"}]\n", ready, release,
		)},
		script: func(ctx context.Context, _ harness.Spec, _ func(harness.Event)) (harness.Result, error) {
			<-ctx.Done()
			return harness.Result{IsError: true}, nil
		},
	}) // stall_timeout is 2s
	task := env.create(domain.Task{Body: "wait quietly"})

	// Setup holds the runner after StartedAt is recorded. Move the controlled clock past the
	// configured stall timeout before letting setup finish, which makes an old run-start seed
	// trigger the watchdog on its first tick.
	require.Eventually(t, func() bool { _, err := os.Stat(ready); return err == nil }, 5*time.Second, 10*time.Millisecond)
	started := time.Unix(0, clock.Load())
	clock.Add(int64(30 * time.Second))
	require.NoError(t, os.WriteFile(release, nil, 0o600))

	var run domain.Run
	require.Eventually(t, func() bool {
		runs := env.runs(task.ID)
		if len(runs) == 0 || runs[0].Status != domain.RunRunning {
			return false
		}
		run = runs[0]
		return true
	}, 5*time.Second, 10*time.Millisecond)
	require.True(t, started.Equal(run.StartedAt))
	time.Sleep(750 * time.Millisecond) // allow the watchdog's 500ms tick to run
	runs := env.runs(task.ID)
	require.Len(t, runs, 1)
	require.Equal(t, domain.RunRunning, runs[0].Status, "slow setup must not consume the watchdog grace period")
	require.True(t, started.Equal(runs[0].LastOutputAt), "no output must preserve the persisted start timestamp")
	clock.Add(int64(3 * time.Second))
	got := env.waitStatus(task.ID, domain.TaskBlocked)
	require.Contains(t, got.BlockedReason, "stalled: no output for 2s")
}
