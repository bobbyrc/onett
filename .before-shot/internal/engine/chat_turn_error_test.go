package engine

import (
	"context"
	"sync/atomic"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/bobbyrc/onett/internal/api"
	"github.com/bobbyrc/onett/internal/domain"
	"github.com/bobbyrc/onett/internal/harness"
	hfake "github.com/bobbyrc/onett/internal/harness/fake"
)

// lastAssistant is the newest assistant message of the conversation.
func lastAssistant(t *testing.T, r *ctRig, convID string) domain.ChatMessage {
	t.Helper()
	msgs, err := r.st.ListChatMessages(context.Background(), convID)
	require.NoError(t, err)
	for i := len(msgs) - 1; i >= 0; i-- {
		if msgs[i].Role == "assistant" {
			return msgs[i]
		}
	}
	t.Fatal("no assistant message")
	return domain.ChatMessage{}
}

func TestFailedTurnReplyIsTurnError(t *testing.T) {
	h := hfake.New(func(context.Context, harness.Spec, func(harness.Event)) (harness.Result, error) {
		return harness.Result{IsError: true}, nil
	})
	r, e, convID := cqRig(t, h)
	_, err := e.SendChat(context.Background(), convID, "go")
	require.NoError(t, err)
	ctWaitIdle(t, r, convID)

	m := lastAssistant(t, r, convID)
	assert.Equal(t, domain.ChatKindTurnError, m.Kind)
	assert.Nil(t, m.HoldUntil, "not a rate limit")
	assert.Contains(t, m.Text, "The orchestrator run ended: failed")
}

func TestRateLimitedTurnReplyCarriesHoldUntil(t *testing.T) {
	old := holdMargin
	holdMargin = 0
	t.Cleanup(func() { holdMargin = old })
	var calls atomic.Int32
	resetAt := time.Now().Add(time.Hour).Truncate(time.Second)
	r, e, convID := cqRig(t, hfake.New(limitOnce(resetAt, &calls)))
	_, err := e.SendChat(context.Background(), convID, "go")
	require.NoError(t, err)
	ctWaitIdle(t, r, convID)

	m := lastAssistant(t, r, convID)
	assert.Equal(t, domain.ChatKindTurnError, m.Kind)
	require.NotNil(t, m.HoldUntil)
	assert.True(t, m.HoldUntil.Equal(resetAt), "hold_until %v, want %v", m.HoldUntil, resetAt)

	// While the hold lasts the next turn does not start, and its reply says so the same way.
	_, err = e.SendChat(context.Background(), convID, "again")
	require.NoError(t, err)
	ctWaitIdle(t, r, convID)
	m = lastAssistant(t, r, convID)
	assert.Equal(t, domain.ChatKindTurnError, m.Kind)
	require.NotNil(t, m.HoldUntil)
	assert.Contains(t, m.Text, "I can't run")
}

func TestRetryChatRerunsLastTurnWithoutNewMessages(t *testing.T) {
	ctx := context.Background()
	prompts := make(chan string, 4)
	var calls atomic.Int32
	h := hfake.New(func(_ context.Context, spec harness.Spec, _ func(harness.Event)) (harness.Result, error) {
		prompts <- spec.Prompt
		if calls.Add(1) == 1 {
			return harness.Result{IsError: true}, nil
		}
		return harness.Result{SessionID: "s", FinalText: "ok"}, nil
	})
	r, e, convID := cqRig(t, h)
	sent, err := e.SendChat(ctx, convID, "do the thing")
	require.NoError(t, err)
	assertOwnerText(t, "do the thing", <-prompts)
	ctWaitIdle(t, r, convID)
	before, err := r.st.ListChatMessages(ctx, convID)
	require.NoError(t, err)
	var firstRun string
	for _, m := range before {
		if m.ID == sent.ID {
			firstRun = m.RunID
		}
	}
	require.NotEmpty(t, firstRun)

	require.NoError(t, e.RetryChat(ctx, convID))
	assertOwnerText(t, "do the thing", <-prompts)
	ctWaitIdle(t, r, convID)

	after, err := r.st.ListChatMessages(ctx, convID)
	require.NoError(t, err)
	owners := 0
	for _, m := range after {
		if m.Role == "user" {
			owners++
			assert.Equal(t, sent.ID, m.ID)
			assert.NotEqual(t, firstRun, m.RunID, "stamped with the new run")
			assert.NotEmpty(t, m.RunID)
		}
	}
	assert.Equal(t, 1, owners, "no new owner message rows")
	assert.Len(t, after, len(before)+1, "only the new reply was added")

	// That turn succeeded, so there is nothing to retry.
	err = e.RetryChat(ctx, convID)
	require.ErrorIs(t, err, api.ErrConflict)
	assert.Contains(t, err.Error(), "The last turn succeeded")
}

func TestRetryChatWhileRunningConflicts(t *testing.T) {
	ctx := context.Background()
	release := make(chan struct{})
	h := hfake.New(func(ctx context.Context, _ harness.Spec, _ func(harness.Event)) (harness.Result, error) {
		select {
		case <-release:
		case <-ctx.Done():
		}
		return harness.Result{SessionID: "s", FinalText: "ok"}, nil
	})
	r, e, convID := cqRig(t, h)
	_, err := e.SendChat(ctx, convID, "go")
	require.NoError(t, err)
	err = e.RetryChat(ctx, convID)
	require.ErrorIs(t, err, api.ErrConflict)
	assert.Contains(t, err.Error(), "A turn is running")
	close(release)
	ctWaitIdle(t, r, convID)
}
