package engine

import (
	"context"
	"sync/atomic"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/bobbyrc/onett/internal/api"
	"github.com/bobbyrc/onett/internal/harness"
	hfake "github.com/bobbyrc/onett/internal/harness/fake"
)

// After an earlier successful turn, a message sent while the harness is held waits in the
// queue with no run. Retry must answer 409 while the hold lasts and send that message once it
// lifts, not report that the last turn succeeded.
func TestRetryChatAfterHeldTurnWithEarlierSuccess(t *testing.T) {
	old := holdMargin
	holdMargin = 0
	t.Cleanup(func() { holdMargin = old })
	ctx := context.Background()
	var calls atomic.Int32
	prompts := make(chan string, 8)
	resetAt := time.Now().Add(time.Hour).Truncate(time.Second)
	h := hfake.New(func(c context.Context, spec harness.Spec, emit func(harness.Event)) (harness.Result, error) {
		prompts <- spec.Prompt
		if calls.Add(1) == 2 {
			return harness.Result{IsError: true, RateLimit: &harness.RateLimit{ResetAt: resetAt, Message: "limit"}}, nil
		}
		return hfake.DefaultScript(c, spec, emit)
	})
	r, e, convID := cqRig(t, h)

	_, err := e.SendChat(ctx, convID, "first")
	require.NoError(t, err)
	ctWaitIdle(t, r, convID)
	_, err = e.SendChat(ctx, convID, "second") // rate limited: starts the hold
	require.NoError(t, err)
	ctWaitIdle(t, r, convID)
	_, err = e.SendChat(ctx, convID, "third") // held at turn start: no run, queued
	require.NoError(t, err)
	ctWaitIdle(t, r, convID)

	err = e.RetryChat(ctx, convID)
	require.ErrorIs(t, err, api.ErrConflict)
	assert.NotContains(t, err.Error(), "last turn succeeded")
	n := len(prompts)

	_, agent, err := e.harnessFor("demo", chatAgentName)
	require.NoError(t, err)
	e.holds.clear(agent.Harness)
	require.NoError(t, e.RetryChat(ctx, convID))
	ctWaitIdle(t, r, convID)
	assert.Greater(t, len(prompts), n, "the queued message was sent")
}
