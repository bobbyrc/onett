package engine

import (
	"context"
	"testing"

	"github.com/stretchr/testify/require"

	"github.com/bobbyrc/onett/internal/domain"
	"github.com/bobbyrc/onett/internal/store"
)

type cancelChatClaimStore struct {
	store.Store
	cancel context.CancelFunc
	reads  int
}

func (s *cancelChatClaimStore) ListChatMessages(ctx context.Context, id string) ([]domain.ChatMessage, error) {
	s.reads++
	if s.reads == 2 {
		s.cancel()
		return nil, ctx.Err()
	}
	return s.Store.ListChatMessages(ctx, id)
}

func TestCancelledFirstSendClaimReleasesConversation(t *testing.T) {
	r := rtNewEngine(t, rtOpts{projects: []string{"alpha"}})
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	conv, err := r.st.CreateConversation(context.Background(), domain.Conversation{Project: "alpha"})
	require.NoError(t, err)
	message, err := r.st.AppendChatMessage(context.Background(), domain.ChatMessage{
		ConversationID: conv.ID, Role: "user", Text: "start", Queued: true,
	})
	require.NoError(t, err)
	r.e.d.Store = &cancelChatClaimStore{Store: r.st, cancel: cancel}

	require.Error(t, r.e.StartStoredChatMessage(ctx, conv.ID, message.ID))
	stored, err := r.st.GetConversation(context.Background(), conv.ID)
	require.NoError(t, err)
	require.False(t, stored.Busy, "cancelled claim cleanup must clear busy")
	messages, err := r.st.ListChatMessages(context.Background(), conv.ID)
	require.NoError(t, err)
	require.Len(t, messages, 1)
	require.True(t, messages[0].Queued)
}

func TestCancelledFlushClaimReleasesConversation(t *testing.T) {
	r := rtNewEngine(t, rtOpts{projects: []string{"alpha"}})
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	conv, err := r.st.CreateConversation(context.Background(), domain.Conversation{Project: "alpha"})
	require.NoError(t, err)
	_, err = r.st.AppendChatMessage(context.Background(), domain.ChatMessage{
		ConversationID: conv.ID, Role: "user", Text: "queued", Queued: true,
	})
	require.NoError(t, err)
	r.e.d.Store = &cancelChatClaimStore{Store: r.st, cancel: cancel}

	require.Error(t, r.e.FlushChat(ctx, conv.ID))
	stored, err := r.st.GetConversation(context.Background(), conv.ID)
	require.NoError(t, err)
	require.False(t, stored.Busy, "cancelled claim cleanup must clear busy")
	messages, err := r.st.ListChatMessages(context.Background(), conv.ID)
	require.NoError(t, err)
	require.Len(t, messages, 1)
	require.True(t, messages[0].Queued)
}
