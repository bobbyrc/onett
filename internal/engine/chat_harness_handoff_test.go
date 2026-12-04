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

func TestChatResumesOnlyMatchingKnownHarness(t *testing.T) {
	const previousSession = "saved-session"
	for _, tc := range []struct {
		name, previousHarness, wantResume, nextSession string
		previousReply                                  bool
	}{
		{"Claude to Codex", "claude", "", "codex-session", true},
		{"Claude to Codex without saved reply", "claude", "", "codex-session", false},
		{"Codex to Codex", "codex", previousSession, previousSession, true},
		{"legacy session", "", previousSession, previousSession, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			ctx := context.Background()
			h := hfake.NewConversational(func(context.Context, harness.Spec, func(harness.Event)) (harness.Result, error) {
				return harness.Result{SessionID: tc.nextSession, FinalText: "ok"}, nil
			})
			r, e, convID := cqRig(t, h)
			agent := r.cfg.Agents[chatAgentName]
			agent.Harness = "codex"
			r.cfg.Agents[chatAgentName] = agent

			_, err := r.st.UpdateConversation(ctx, convID, func(c *domain.Conversation) error {
				c.SessionID = previousSession
				return nil
			})
			require.NoError(t, err)
			if tc.previousHarness != "" {
				run, err := r.st.CreateRun(ctx, domain.Run{
					Project: "demo", Role: chatAgentName, Harness: tc.previousHarness,
					ConversationID: convID, SessionID: previousSession, Status: domain.RunSucceeded,
				})
				require.NoError(t, err)
				if tc.previousReply {
					_, err = r.st.AppendChatMessage(ctx, domain.ChatMessage{
						ConversationID: convID, Role: "assistant", RunID: run.ID, Text: "previous reply",
					})
					require.NoError(t, err)
				}
			}

			llSend(t, r, e, convID, "next message")

			turns := h.Turns()
			require.Len(t, turns, 1)
			assert.Equal(t, convID, turns[0].ConversationID)
			assert.Equal(t, tc.wantResume, turns[0].Resume)
			conv, err := r.st.GetConversation(ctx, convID)
			require.NoError(t, err)
			assert.Equal(t, tc.nextSession, conv.SessionID)
		})
	}
}
