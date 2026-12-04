package engine

import (
	"context"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/bobbyrc/onett/internal/domain"
)

// A denial's reason already starts with "denied: ", so the note must not say it twice.
func TestChatDeniedNoteSaysDeniedOnce(t *testing.T) {
	ctx := context.Background()
	r := ctNewRig(t)
	e := r.engine(nil)

	conv, err := r.st.CreateConversation(ctx, domain.Conversation{Project: "demo"})
	require.NoError(t, err)
	_, err = e.SendChat(ctx, conv.ID, "[fake:deny] try it")
	require.NoError(t, err)
	ctWaitIdle(t, r, conv.ID)

	msgs, err := r.st.ListChatMessages(ctx, conv.ID)
	require.NoError(t, err)
	require.Len(t, msgs, 2)
	assert.Contains(t, msgs[1].Text, "_(The orchestrator run ended: denied: Bash: rm -rf /.)_")
	assert.NotContains(t, msgs[1].Text, "denied: denied:")
}
