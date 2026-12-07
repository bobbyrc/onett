package harness

import (
	"context"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// Behind a shim the reply goes over the shim's control connection and reaches the agent.
func TestShimRespondWritesReplyToStdin(t *testing.T) {
	a := &ackRespond{}
	p, err := StartProcess(context.Background(), ProcSpec{
		RunID:         "run-" + strings.ReplaceAll(t.Name(), "/", "-"),
		Shim:          testShimOptions(t),
		Command:       []string{"sh", "-c", `echo req1; read r; echo "got:$r"`},
		KeepStdinOpen: true,
		Respond:       a.respond,
	})
	require.NoError(t, err)
	evs := drain(p)
	res, err := p.Wait()
	require.NoError(t, err)
	assert.Equal(t, 0, res.ExitCode)
	assert.Equal(t, []string{"req1", "got:ack-req1"}, texts(evs))
	assert.Equal(t, []string{"req1|live", "got:ack-req1|live"}, a.seen())
}

// A reattach replays the whole log to rebuild parser state, but a line before the resume offset
// was answered by the earlier process: it is parsed with replay=true and gets no second reply.
func TestShimReattachRepliesOnlyToLinesAfterTheOffset(t *testing.T) {
	opts := testShimOptions(t)
	release := filepath.Join(t.TempDir(), "go")
	runID := "run-" + strings.ReplaceAll(t.Name(), "/", "-")
	// req1 comes out at once; req2 only after release. The agent takes the first line on stdin as
	// its answer, so a stray reply to req1 would show up as "got:ack-req1".
	script := fmt.Sprintf(`echo req1; i=0; while [ ! -e '%s' ] && [ $i -lt 600 ]; do sleep 0.05; i=$((i+1)); done; echo req2; read r; echo "got:$r"; sleep 30`, release)
	spec := ProcSpec{RunID: runID, Shim: opts, Command: []string{"sh", "-c", script}, KeepStdinOpen: true, ParseLine: textParser}

	p, err := StartProcess(context.Background(), spec)
	require.NoError(t, err)
	require.True(t, p.Detach())
	_, err = p.Wait()
	require.ErrorIs(t, err, ErrDetached)

	a := &ackRespond{}
	spec.ParseLine, spec.Respond = nil, a.respond
	p, err = ReattachProcess(context.Background(), spec, int64(len("req1\n")))
	require.NoError(t, err)
	require.NoError(t, os.WriteFile(release, nil, 0o600))

	deadline := time.After(20 * time.Second)
	var got []string
loop:
	for {
		select {
		case ev, ok := <-p.Events():
			if !ok {
				t.Fatal("events closed before the agent answered")
			}
			got = append(got, ev.Text)
			if ev.Text == "got:ack-req2" {
				break loop
			}
			if strings.HasPrefix(ev.Text, "got:") {
				t.Fatalf("agent read the wrong reply: %q", ev.Text)
			}
		case <-deadline:
			t.Fatalf("timed out; events so far: %v", got)
		}
	}
	p.Cancel()
	drain(p)
	_, _ = p.Wait()

	assert.Equal(t, []string{"req2", "got:ack-req2"}, got, "req1 lies before the offset and is not delivered")
	assert.Equal(t, []string{"req1|replay", "req2|live", "got:ack-req2|live"}, a.seen())
}

func TestShimReattachRejectsBadRespondSpecs(t *testing.T) {
	respond := func(string, bool) ([]Event, []byte) { return nil, nil }
	base := ProcSpec{RunID: "x", Shim: testShimOptions(t), Command: []string{"true"}}

	both := base
	both.KeepStdinOpen, both.ParseLine, both.Respond = true, textParser, respond
	_, err := ReattachProcess(context.Background(), both, 0)
	require.ErrorContains(t, err, "both set")

	noStdin := base
	noStdin.Respond = respond
	_, err = ReattachProcess(context.Background(), noStdin, 0)
	require.ErrorContains(t, err, "KeepStdinOpen")
}
