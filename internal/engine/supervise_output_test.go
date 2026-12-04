package engine

import (
	"context"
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
		return err == nil && len(lines) > 0
	}, 5*time.Second, 10*time.Millisecond)
	require.Equal(t, run.StartedAt, run.LastOutputAt)
}
