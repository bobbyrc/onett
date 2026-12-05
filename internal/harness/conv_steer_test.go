package harness

import (
	"context"
	"strings"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/bobbyrc/onett/internal/domain"
)

// steerConvStart runs a shell that echoes each stdin line as "got <line>" and ends a turn at a
// line "done".
func steerConvStart(steer func(string) error, encoded *[]string) ConvStart {
	enc := func(p string) ([]byte, error) {
		if encoded != nil {
			*encoded = append(*encoded, p)
		}
		return []byte(p + "\n"), nil
	}
	return ConvStart{
		Fingerprint: "fp",
		Encode:      enc,
		Steer:       steer,
		Start: func(first []byte) (*Proc, error) {
			return StartProcess(context.Background(), ProcSpec{
				Command:       []string{"/bin/sh", "-c", `while read l; do echo "got $l"; done`},
				Stdin:         string(first),
				KeepStdinOpen: true,
				ParseLine: func(line string) []Event {
					if line == "got done" {
						return []Event{{TurnResult: &Result{FinalText: "ok"}}}
					}
					return []Event{{Kind: domain.LogText, Text: line}}
				},
			})
		},
	}
}

func readText(t *testing.T, s Session, want string) {
	t.Helper()
	timeout := time.After(10 * time.Second)
	for {
		select {
		case ev, ok := <-s.Events():
			require.True(t, ok, "events closed before %q", want)
			if ev.Text == want {
				return
			}
		case <-timeout:
			t.Fatalf("timed out waiting for %q", want)
		}
	}
}

func TestConvSteerHookReplacesEncode(t *testing.T) {
	var encoded, steered []string
	cs := steerConvStart(func(text string) error {
		steered = append(steered, text)
		return nil
	}, &encoded)
	spec := Spec{ConversationID: "steer-hook", KeepAlive: time.Minute, Prompt: "first"}
	sess, err := StartConvTurn(context.Background(), spec, cs)
	require.NoError(t, err)
	defer StopConversations()

	require.NoError(t, sess.(Steerable).Send("nudge"))
	assert.Equal(t, []string{"nudge"}, steered)
	assert.Equal(t, []string{"first"}, encoded, "a steer must not go through Encode")

	sess.Cancel()
	_, _ = sess.Wait()
}

func TestConvSteerHookErrorIsReturned(t *testing.T) {
	cs := steerConvStart(func(string) error { return ErrInputClosed }, nil)
	spec := Spec{ConversationID: "steer-err", KeepAlive: time.Minute, Prompt: "first"}
	sess, err := StartConvTurn(context.Background(), spec, cs)
	require.NoError(t, err)
	assert.ErrorIs(t, sess.(Steerable).Send("x"), ErrInputClosed)
	sess.Cancel()
	_, _ = sess.Wait()
}

func TestConvSteerNilWritesEncodedLine(t *testing.T) {
	cs := steerConvStart(nil, nil)
	spec := Spec{ConversationID: "steer-nil", KeepAlive: time.Minute, Prompt: "first"}
	sess, err := StartConvTurn(context.Background(), spec, cs)
	require.NoError(t, err)

	require.NoError(t, sess.(Steerable).Send("more"))
	readText(t, sess, "got more")
	require.NoError(t, sess.(Steerable).Send("done"))
	res, err := sess.Wait()
	require.NoError(t, err)
	assert.Equal(t, "ok", res.FinalText)
	StopConversations()
}

func TestConvSteerAfterTurnEndedSkipsHook(t *testing.T) {
	called := false
	cs := steerConvStart(func(string) error { called = true; return nil }, nil)
	spec := Spec{ConversationID: "steer-ended", KeepAlive: time.Minute, Prompt: "done"}
	sess, err := StartConvTurn(context.Background(), spec, cs)
	require.NoError(t, err)
	_, _ = sess.Wait()

	err = sess.(Steerable).Send("late")
	assert.True(t, err != nil && strings.Contains(err.Error(), "input is closed"), "got %v", err)
	assert.ErrorIs(t, err, ErrInputClosed)
	assert.False(t, called, "the ErrInputClosed check comes before the hook")
	StopConversations()
}
