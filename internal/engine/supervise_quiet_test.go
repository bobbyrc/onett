package engine

import (
	"context"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/bobbyrc/onett/internal/domain"
	"github.com/bobbyrc/onett/internal/harness"
	hfake "github.com/bobbyrc/onett/internal/harness/fake"
)

// A harness's own "no output for ..." notes are not agent output: a process that writes
// nothing but those notes still stalls.
func TestSuperviseQuietNotesDoNotResetStall(t *testing.T) {
	env := rtNewEngine(t, rtOpts{script: hfake.Script(func(ctx context.Context, _ harness.Spec, emit func(harness.Event)) (harness.Result, error) {
		tick := time.NewTicker(100 * time.Millisecond)
		defer tick.Stop()
		for {
			select {
			case <-ctx.Done():
				return harness.Result{IsError: true}, nil
			case <-tick.C:
				emit(harness.Event{Kind: domain.LogSystem, Text: "no output from the agent for 1m0s", Synthetic: true})
			}
		}
	})}) // stall_timeout is 2s
	task := env.create(domain.Task{Body: "hung"})

	got := env.waitStatus(task.ID, domain.TaskBlocked)
	assert.Contains(t, got.BlockedReason, "stalled: no output for 2s")
	runs := env.runs(task.ID)
	require.Len(t, runs, 1)
	assert.Equal(t, domain.RunStalled, runs[0].Status)
}
