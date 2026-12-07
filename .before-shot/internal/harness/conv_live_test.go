package harness

import (
	"context"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// A retune that sends no bytes (Codex retunes in place) must still update conv.live, so a
// restarted onett does not retune the process again.
func TestConvLiveFileUpdatedWhenRetuneSendsNothing(t *testing.T) {
	defer StopConversations()
	dir := t.TempDir()
	cs := steerConvStart(nil, nil)
	cs.RunDir = dir
	cs.Live = "a"
	spec := Spec{ConversationID: "live-nobytes", KeepAlive: time.Minute, Prompt: "done"}
	sess, err := StartConvTurn(context.Background(), spec, cs)
	require.NoError(t, err)
	_, _ = sess.Wait()

	cs.Live = "b"
	cs.Retune = func(old string) ([]byte, bool) {
		assert.Equal(t, "a", old)
		return nil, true
	}
	sess, err = StartConvTurn(context.Background(), spec, cs)
	require.NoError(t, err)
	_, _ = sess.Wait()

	got, err := os.ReadFile(filepath.Join(dir, convLiveFile))
	require.NoError(t, err)
	assert.Equal(t, "b", string(got))
}
