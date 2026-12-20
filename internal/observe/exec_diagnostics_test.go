package observe

import (
	"context"
	"os/exec"
	"strings"
	"syscall"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestExecCommandDiagnostics(t *testing.T) {
	t.Run("observer deadline", func(t *testing.T) {
		o := newTestExec(t, map[string]any{"command": "sleep 30 & wait", "timeout": "200ms"}, nil)
		_, err := o.Poll(context.Background(), time.Now())
		require.ErrorIs(t, err, context.DeadlineExceeded)
		assert.Contains(t, err.Error(), "observer deadline expired after 200ms")
	})

	t.Run("parent cancelled", func(t *testing.T) {
		ctx, cancel := context.WithCancel(context.Background())
		cancel()
		o := newTestExec(t, map[string]any{"command": "sleep 30"}, nil)
		_, err := o.Poll(ctx, time.Now())
		require.ErrorIs(t, err, context.Canceled)
		assert.Contains(t, err.Error(), "poll cancelled by parent")
	})

	t.Run("parent deadline", func(t *testing.T) {
		ctx, cancel := context.WithTimeout(context.Background(), 200*time.Millisecond)
		defer cancel()
		o := newTestExec(t, map[string]any{"command": "sleep 30 & wait"}, nil)
		_, err := o.Poll(ctx, time.Now())
		require.ErrorIs(t, err, context.DeadlineExceeded)
		assert.Contains(t, err.Error(), "poll cancelled by parent")
	})

	t.Run("command killed", func(t *testing.T) {
		o := newTestExec(t, map[string]any{
			"command": "printf 'discard-me%3000s' x; echo keep-me >&2; kill -KILL $$",
		}, nil)
		_, err := o.Poll(context.Background(), time.Now())
		var exitErr *exec.ExitError
		require.ErrorAs(t, err, &exitErr)
		assert.Equal(t, syscall.SIGKILL, exitErr.Sys().(syscall.WaitStatus).Signal())
		assert.Contains(t, err.Error(), "command failed: signal: killed")
		_, output, found := strings.Cut(err.Error(), "output: ")
		require.True(t, found)
		assert.LessOrEqual(t, len(output), outputTail+len("..."))
		assert.NotContains(t, output, "discard-me")
		assert.True(t, strings.HasSuffix(output, "keep-me"))
	})
}

func TestExecDiagnosticPreservesIndependentKillDuringCancellation(t *testing.T) {
	// Collect a real independent SIGKILL, then model both possible orderings of Wait
	// and the cancellation hook without relying on their scheduling.
	waitErr := exec.Command("sh", "-c", "kill -KILL $$").Run()
	var exitErr *exec.ExitError
	require.ErrorAs(t, waitErr, &exitErr)
	require.Equal(t, syscall.SIGKILL, exitErr.Sys().(syscall.WaitStatus).Signal())
	ctx, cancel := context.WithCancel(context.Background())
	cancel()

	o := execObserver{}
	err := o.commandError(ctx, waitErr, true)
	assert.ErrorIs(t, err, waitErr)
	assert.ErrorIs(t, err, context.Canceled)
	assert.Contains(t, err.Error(), "poll cancelled by parent (SIGKILL cause uncertain)")

	deadlineCtx, stop := context.WithDeadlineCause(context.Background(), time.Now().Add(-time.Second), errObserverTimeout)
	defer stop()
	o.timeout = time.Second
	err = o.commandError(deadlineCtx, waitErr, true)
	assert.ErrorIs(t, err, waitErr)
	assert.ErrorIs(t, err, context.DeadlineExceeded)
	assert.Contains(t, err.Error(), "observer deadline expired after 1s (SIGKILL cause uncertain)")

	err = o.commandError(ctx, waitErr, false)
	assert.ErrorIs(t, err, waitErr)
	assert.NotErrorIs(t, err, context.Canceled)
	assert.Contains(t, err.Error(), "command failed: signal: killed")
}
