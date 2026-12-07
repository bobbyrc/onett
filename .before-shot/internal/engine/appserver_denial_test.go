package engine

import (
	"context"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/bobbyrc/onett/internal/domain"
	"github.com/bobbyrc/onett/internal/harness"
	hfake "github.com/bobbyrc/onett/internal/harness/fake"
)

// A one-shot run on Codex's app-server answers every approval request with a decline and reports
// it as a LogDenial line, with the same text in Result.Denials (internal/harness/codex,
// appserver_requests.go). These two scripts are that harness's two shapes of the same fact; the
// engine must end the run as denied, block the task and never retry it (invariant 4).

const appServerDenial = "command: rm -rf /tmp/scratch"

func TestRunnerAppServerDenialLineEndsTheRunDenied(t *testing.T) {
	env := rtNewEngine(t, rtOpts{script: func(ctx context.Context, spec harness.Spec, emit func(harness.Event)) (harness.Result, error) {
		emit(harness.Event{Kind: domain.LogSystem, Text: "session started (thread t1)", SessionID: "t1"})
		emit(harness.Event{Kind: domain.LogDenial, Text: appServerDenial})
		// The declined command lets the turn go on; the engine ends it on the denial.
		<-ctx.Done()
		return harness.Result{SessionID: "t1", Denials: []string{appServerDenial}, IsError: true}, nil
	}})
	task := env.create(domain.Task{Body: "do the thing"})

	got := env.waitStatus(task.ID, domain.TaskBlocked)
	assert.Contains(t, got.BlockedReason, appServerDenial)
	assert.Contains(t, got.BlockedReason, "never retries")

	runs := env.runs(task.ID)
	require.Len(t, runs, 1, "a denial is never retried")
	assert.Equal(t, domain.RunDenied, runs[0].Status)
}

func TestRunnerAppServerDenialInTheResultAloneEndsTheRunDenied(t *testing.T) {
	env := rtNewEngine(t, rtOpts{script: hfake.Script(func(_ context.Context, _ harness.Spec, emit func(harness.Event)) (harness.Result, error) {
		emit(harness.Event{Kind: domain.LogText, Text: "I could not run it."})
		return harness.Result{SessionID: "t1", Denials: []string{appServerDenial}}, nil
	})})
	task := env.create(domain.Task{Body: "do the thing"})

	got := env.waitStatus(task.ID, domain.TaskBlocked)
	assert.Contains(t, got.BlockedReason, appServerDenial)

	runs := env.runs(task.ID)
	require.Len(t, runs, 1)
	assert.Equal(t, domain.RunDenied, runs[0].Status)
}
