package engine

import (
	"context"
	"os"
	"regexp"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/bobbyrc/onett/internal/harness"
	"github.com/bobbyrc/onett/internal/harness/codex"
	"github.com/bobbyrc/onett/internal/harness/codex/appservertest"
	"github.com/bobbyrc/onett/internal/store"
)

var _ = codex.AppServerSupported // registers the codex harness

// The long-lived chat process, as TestTwoMessagesToOneConversationReuseOneAgentProcess checks it
// for the fake harness, here for a real codex harness with app_server: true, whose agent is the
// scripted fake app-server.
func TestCodexAppServerChatReusesOneProcessAndKeepsTheThread(t *testing.T) {
	h, err := harness.New(harness.Config{
		Name: "codex", Type: "codex", Command: []string{os.Args[0]},
		Env: map[string]string{appservertest.EnvVar: "1"}, AppServer: true,
	})
	require.NoError(t, err)
	t.Cleanup(harness.StopConversations)
	r, e, convID := cqRig(t, h)

	llSend(t, r, e, convID, "first")
	llSend(t, r, e, convID, "second")

	runs, err := r.st.ListRuns(context.Background(), store.RunFilter{Limit: 10})
	require.NoError(t, err)
	require.Len(t, runs, 2, "each turn is its own run")
	msgs, err := r.st.ListChatMessages(context.Background(), convID)
	require.NoError(t, err)
	re := regexp.MustCompile(`pid=(\d+) turn=(\d+) thread=(\S+) prompt=(\S+)`)
	var got [][]string
	for _, m := range msgs {
		if m.Role == "assistant" {
			if f := re.FindStringSubmatch(m.Text); f != nil {
				got = append(got, f)
			}
		}
	}
	require.Len(t, got, 2, "an answer per message: %+v", msgs)
	assert.Equal(t, got[0][1], got[1][1], "both messages went to one codex process")
	assert.Equal(t, "1", got[0][2])
	assert.Equal(t, "2", got[1][2])
	assert.Equal(t, got[0][3], got[1][3], "one thread")
	assert.Equal(t, "second", got[1][4])
}
