package harness

import (
	"context"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// A later turn on a live process is encoded by the closure of the call that started it, so each
// turn's images have to reach EncodeImages as an argument.
func TestConvEncodeImagesGetsEachTurnsImages(t *testing.T) {
	type call struct {
		prompt string
		images []string
	}
	var calls []call
	cs := steerConvStart(nil, nil)
	cs.EncodeImages = func(p string, imgs []string) ([]byte, error) {
		calls = append(calls, call{p, imgs})
		return []byte(p + "\n"), nil
	}
	defer StopConversations()

	first := Spec{ConversationID: "images-conv", KeepAlive: time.Minute, Prompt: "done", Images: []string{"/a.png"}}
	sess, err := StartConvTurn(context.Background(), first, cs)
	require.NoError(t, err)
	_, err = sess.Wait()
	require.NoError(t, err)

	second := first
	second.Prompt, second.Images = "two", []string{"/b.png"}
	sess, err = StartConvTurn(context.Background(), second, cs)
	require.NoError(t, err)
	readText(t, sess, "got two")
	sess.Cancel()
	_, _ = sess.Wait()

	assert.Equal(t, []call{{"done", []string{"/a.png"}}, {"two", []string{"/b.png"}}}, calls)
}
