package api

import (
	"context"
	"net/http"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/bobbyrc/onett/internal/domain"
)

func TestListConversationsReportsLastTurnAndQueued(t *testing.T) {
	x := newHarness(t)
	ctx := context.Background()
	mk := func(title string) string {
		c, err := x.st.CreateConversation(ctx, domain.Conversation{Title: title})
		require.NoError(t, err)
		return c.ID
	}
	run := func(status domain.RunStatus, errText string) string {
		r, err := x.st.CreateRun(ctx, domain.Run{Status: status, Error: errText})
		require.NoError(t, err)
		return r.ID
	}
	msg := func(conv string, m domain.ChatMessage) {
		m.ConversationID = conv
		if m.Role == "" {
			m.Role = "assistant"
		}
		_, err := x.st.AppendChatMessage(ctx, m)
		require.NoError(t, err)
	}

	limited, failed, quiet, waiting := mk("limited"), mk("failed"), mk("quiet"), mk("waiting")
	old := run(domain.RunFailed, "boom")
	msg(limited, domain.ChatMessage{RunID: old})
	limitedRun := run(domain.RunFailed, "rate limited: try again later")
	msg(limited, domain.ChatMessage{RunID: limitedRun})
	msg(limited, domain.ChatMessage{Text: "no run on the newest message"})
	failedRun := run(domain.RunFailed, "exit 1")
	msg(failed, domain.ChatMessage{RunID: failedRun})
	msg(quiet, domain.ChatMessage{Role: "user", Text: "hi"})
	msg(waiting, domain.ChatMessage{Role: "user", Text: "one", Queued: true})
	msg(waiting, domain.ChatMessage{Role: "user", Text: "two", Queued: true})
	msg(waiting, domain.ChatMessage{Role: "user", Text: "sent"})

	rec := x.do(t, http.MethodGet, "/api/v1/conversations", "", testToken)
	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
	var out []struct {
		ID       string `json:"id"`
		Queued   int    `json:"queued"`
		LastTurn *struct {
			RunID       string `json:"run_id"`
			Status      string `json:"status"`
			RateLimited bool   `json:"rate_limited"`
		} `json:"last_turn"`
	}
	decode(t, rec, &out)
	by := map[string]int{}
	for i, c := range out {
		by[c.ID] = i
	}

	l := out[by[limited]]
	require.NotNil(t, l.LastTurn)
	assert.Equal(t, limitedRun, l.LastTurn.RunID, "the newest message that has a run wins")
	assert.Equal(t, "failed", l.LastTurn.Status)
	assert.True(t, l.LastTurn.RateLimited)
	assert.Equal(t, 0, l.Queued)

	f := out[by[failed]]
	require.NotNil(t, f.LastTurn)
	assert.False(t, f.LastTurn.RateLimited)

	assert.Nil(t, out[by[quiet]].LastTurn)
	assert.Equal(t, 0, out[by[quiet]].Queued)
	assert.Equal(t, 2, out[by[waiting]].Queued)
}
