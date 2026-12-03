package harness

import (
	"bytes"
	"context"
	"os"
	"strings"
	"sync"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/bobbyrc/onett/internal/domain"
	"github.com/bobbyrc/onett/internal/runshim"
)

// ackRespond answers every line that starts with "req" with "ack-<line>\n" and reports every
// line as an event. It records the replay flag it was given for each line.
type ackRespond struct {
	mu    sync.Mutex
	calls []string // "<line>|replay" or "<line>|live"
}

func (a *ackRespond) respond(line string, replay bool) ([]Event, []byte) {
	a.mu.Lock()
	flag := "live"
	if replay {
		flag = "replay"
	}
	a.calls = append(a.calls, line+"|"+flag)
	a.mu.Unlock()
	var reply []byte
	if strings.HasPrefix(line, "req") {
		reply = []byte("ack-" + line + "\n")
	}
	return []Event{{Kind: domain.LogText, Text: line}}, reply
}

func (a *ackRespond) seen() []string {
	a.mu.Lock()
	defer a.mu.Unlock()
	return append([]string(nil), a.calls...)
}

func texts(evs []Event) (out []string) {
	for _, e := range evs {
		if e.Kind == domain.LogText {
			out = append(out, e.Text)
		}
	}
	return out
}

// The child asks, reads the answer from stdin and prints it back: the reply reaches it.
func TestProcRespondWritesReplyToStdin(t *testing.T) {
	a := &ackRespond{}
	p, err := StartProcess(context.Background(), ProcSpec{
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
	assert.Equal(t, []string{"req1|live", "got:ack-req1|live"}, a.seen(), "a direct process is never replayed")
}

type recordingStdin struct{ bytes.Buffer }

func (*recordingStdin) Close() error { return nil }

// The reply is on stdin by the time the line's events are handed back, so an event stored with
// its offset implies the reply was written.
func TestLineFuncWritesReplyBeforeReturningEvents(t *testing.T) {
	rec := &recordingStdin{}
	proc := &Proc{stdin: rec}
	var atReturn string
	spec := ProcSpec{Respond: func(line string, _ bool) ([]Event, []byte) {
		return []Event{{Text: line}}, []byte("reply\n")
	}}
	evs := spec.lineFunc(proc)("req", false)
	atReturn = rec.String()
	require.Len(t, evs, 1)
	assert.Equal(t, "reply\n", atReturn)
}

func TestLineFuncDropsReplyOnReplay(t *testing.T) {
	rec := &recordingStdin{}
	proc := &Proc{stdin: rec}
	spec := ProcSpec{Respond: func(line string, replay bool) ([]Event, []byte) {
		assert.True(t, replay)
		return []Event{{Text: line}}, []byte("reply\n")
	}}
	evs := spec.lineFunc(proc)("req", true)
	require.Len(t, evs, 1, "events still come back")
	assert.Empty(t, rec.String(), "the reply is discarded")

	// No process at all (ReplayProcessLog): nothing to write to, and no panic.
	require.Len(t, spec.lineFunc(nil)("req", true), 1)
}

// A closed stdin means the process is going away; the line's events must still be delivered.
func TestLineFuncKeepsEventsWhenStdinIsClosed(t *testing.T) {
	closed := &Proc{}
	closed.stdinClosed.Store(true)
	spec := ProcSpec{Respond: func(line string, _ bool) ([]Event, []byte) {
		return []Event{{Text: line}}, []byte("reply\n")
	}}
	evs := spec.lineFunc(closed)("req", false)
	require.Len(t, evs, 1)
	assert.Equal(t, "req", evs[0].Text)
}

func TestLineFuncParseLineIgnoresReplay(t *testing.T) {
	spec := ProcSpec{ParseLine: textParser}
	for _, replay := range []bool{false, true} {
		assert.Equal(t, []string{"x"}, texts(spec.lineFunc(&Proc{})("x", replay)))
	}
	assert.Nil(t, ProcSpec{}.lineFunc(nil), "no callback, no parsing")
}

func TestStartProcessRejectsBadRespondSpecs(t *testing.T) {
	respond := func(string, bool) ([]Event, []byte) { return nil, nil }
	_, err := StartProcess(context.Background(), ProcSpec{
		Command: []string{"true"}, KeepStdinOpen: true, ParseLine: textParser, Respond: respond,
	})
	require.ErrorContains(t, err, "both set")

	_, err = StartProcess(context.Background(), ProcSpec{Command: []string{"true"}, Respond: respond})
	require.ErrorContains(t, err, "KeepStdinOpen")

	// The same checks apply behind a shim, before any shim is launched.
	_, err = StartProcess(context.Background(), ProcSpec{
		Command: []string{"true"}, KeepStdinOpen: true, ParseLine: textParser, Respond: respond,
		Shim: testShimOptions(t),
	})
	require.ErrorContains(t, err, "both set")
}

func TestReplayProcessLogReplaysWithoutReplies(t *testing.T) {
	dir := t.TempDir()
	runDir := runshim.RunDir(dir, "r1")
	require.NoError(t, os.MkdirAll(runDir, 0o755))
	require.NoError(t, os.WriteFile(runshim.StreamPath(runDir), []byte("req1\nreq2\nreq3\npartial"), 0o644))

	a := &ackRespond{}
	spec := ProcSpec{RunID: "r1", Shim: &ShimOptions{DataDir: dir}, KeepStdinOpen: true, Respond: a.respond}
	evs, err := ReplayProcessLog(spec, 5)
	require.NoError(t, err)
	assert.Equal(t, []string{"req2", "req3"}, texts(evs))
	assert.EqualValues(t, 15, evs[len(evs)-1].Offset)
	assert.Equal(t, []string{"req1|replay", "req2|replay", "req3|replay"}, a.seen(),
		"every line is a replay, including those at or after the offset")

	// Both callbacks set is an error here too.
	spec.ParseLine = textParser
	_, err = ReplayProcessLog(spec, 0)
	require.Error(t, err)
	// A spec with neither is still refused.
	_, err = ReplayProcessLog(ProcSpec{RunID: "r1", Shim: &ShimOptions{DataDir: dir}}, 0)
	require.Error(t, err)
}
