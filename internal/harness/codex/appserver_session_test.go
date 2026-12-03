package codex

import (
	"bufio"
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/bobbyrc/onett/internal/domain"
	"github.com/bobbyrc/onett/internal/harness"
)

// The offline replay tests feed traffic recorded from `codex app-server` (codex-cli 0.172.0,
// hook/* lines dropped, paths and balances scrubbed; see testdata/appserver) through appSession
// and check what it sends and what it reports. Only the server's lines are in a fixture, as in a
// shim's stream.log, so a test plays the part of the engine between turns.

// fixtureLines reads the server lines of testdata/appserver/<name>.
func fixtureLines(t *testing.T, name string) []string {
	t.Helper()
	f, err := os.Open(filepath.Join("testdata", "appserver", name))
	require.NoError(t, err)
	defer f.Close()
	var lines []string
	sc := bufio.NewScanner(f)
	sc.Buffer(make([]byte, 0, 64*1024), 4*1024*1024)
	for sc.Scan() {
		lines = append(lines, sc.Text())
	}
	require.NoError(t, sc.Err())
	return lines
}

// step is the machine's answer to one line.
type step struct {
	line   string
	events []harness.Event
	sent   []msg // what it wrote back, decoded
}

// msg is one outgoing line decoded for assertions.
type msg struct {
	ID     string                 `json:"id"`
	Method string                 `json:"method"`
	Params map[string]interface{} `json:"params"`
}

func decodeSent(t *testing.T, reply []byte) []msg {
	t.Helper()
	var out []msg
	for _, l := range strings.Split(strings.TrimSpace(string(reply)), "\n") {
		if l == "" {
			continue
		}
		var m msg
		require.NoError(t, json.Unmarshal([]byte(l), &m), l)
		out = append(out, m)
	}
	return out
}

func feedServer(t *testing.T, s *appSession, lines []string, replay bool) []step {
	t.Helper()
	var steps []step
	for _, l := range lines {
		evs, reply := s.respond(l, replay)
		steps = append(steps, step{line: l, events: evs, sent: decodeSent(t, reply)})
	}
	return steps
}

func results(steps []step) []*harness.Result {
	var out []*harness.Result
	for _, st := range steps {
		for _, e := range st.events {
			if e.TurnResult != nil {
				out = append(out, e.TurnResult)
			}
		}
	}
	return out
}

func eventsOf(steps []step) []harness.Event {
	var out []harness.Event
	for _, st := range steps {
		out = append(out, st.events...)
	}
	return out
}

func testSpec() harness.Spec {
	return harness.Spec{Workdir: "/work", Instructions: "Be terse."}
}

// splitTurns cuts the lines of a two-turn fixture just before the second turn/start response.
func splitAt(t *testing.T, lines []string, id string) int {
	t.Helper()
	for i, l := range lines {
		if strings.HasPrefix(l, `{"id":"`+id+`"`) {
			return i
		}
	}
	t.Fatalf("no response %s in fixture", id)
	return 0
}

const recordedThread = "01a23e37-ade5-7943-8898-dadd1a81ba1f"

func TestAppServerFirstThenLaterTurn(t *testing.T) {
	lines := fixtureLines(t, "first_and_later_turn.jsonl")
	cut := splitAt(t, lines, "u-4")
	s := newAppSession(harness.Config{}, testSpec())

	// The first Encode returns initialize; everything after it is driven by the server.
	first, err := s.encodeTurn("Run the shell command `echo hi` and then reply with exactly: done")
	require.NoError(t, err)
	init := decodeSent(t, first)
	require.Len(t, init, 1)
	assert.Equal(t, "i-1", init[0].ID)
	assert.Equal(t, "initialize", init[0].Method)

	steps := feedServer(t, s, lines[:cut], false)

	// initialize answered: initialized + thread/start with the frozen params.
	require.Equal(t, `{"id":"i-1"`, steps[0].line[:11])
	require.Len(t, steps[0].sent, 2)
	assert.Equal(t, "initialized", steps[0].sent[0].Method)
	ts := steps[0].sent[1]
	assert.Equal(t, "t-2", ts.ID)
	assert.Equal(t, "thread/start", ts.Method)
	assert.Equal(t, map[string]interface{}{
		"cwd": "/work", "approvalPolicy": "on-request", "approvalsReviewer": "user",
		"sandbox": "workspace-write", "developerInstructions": "Be terse.", "serviceName": "onett",
	}, ts.Params)

	// thread/start answered: the session id is announced once, and the queued prompt goes out as
	// turn/start with every setting stated.
	var turnStart *msg
	var announced []harness.Event
	for _, st := range steps {
		for i := range st.sent {
			if st.sent[i].Method == "turn/start" {
				turnStart = &st.sent[i]
			}
		}
		for _, e := range st.events {
			if e.SessionID != "" {
				announced = append(announced, e)
			}
		}
	}
	require.NotNil(t, turnStart)
	assert.Equal(t, "u-3", turnStart.ID)
	assert.Equal(t, recordedThread, turnStart.Params["threadId"])
	assert.Equal(t, []interface{}{map[string]interface{}{"type": "text", "text": "Run the shell command `echo hi` and then reply with exactly: done"}}, turnStart.Params["input"])
	assert.Equal(t, "on-request", turnStart.Params["approvalPolicy"])
	assert.Equal(t, map[string]interface{}{"type": "workspaceWrite", "networkAccess": false}, turnStart.Params["sandboxPolicy"])
	assert.Equal(t, "/work", turnStart.Params["cwd"])
	require.Len(t, announced, 1)
	assert.Equal(t, recordedThread, announced[0].SessionID)
	assert.Equal(t, domain.LogSystem, announced[0].Kind)

	// The turn: the command is a tool_use / tool_result pair with the item's id; the agent's
	// messages are text; the commentary message is not the final answer.
	evs := eventsOf(steps)
	var use, res *harness.Event
	for i := range evs {
		switch evs[i].Kind {
		case domain.LogToolUse:
			use = &evs[i]
		case domain.LogToolResult:
			res = &evs[i]
		}
	}
	require.NotNil(t, use)
	require.NotNil(t, res)
	assert.Equal(t, "shell: /bin/zsh -lc 'echo hi'", use.Text)
	assert.NotEmpty(t, use.ToolID)
	assert.Equal(t, use.ToolID, res.ToolID)
	assert.Equal(t, "exit 0\nhi\n", res.Text)

	// Usage and context: the thread's totals at the end of the turn, minus nothing (a new
	// thread); the context is the last request's prompt, and the window the model's.
	rs := results(steps)
	require.Len(t, rs, 1)
	r := rs[0]
	assert.Equal(t, recordedThread, r.SessionID)
	assert.Equal(t, "done", r.FinalText)
	assert.False(t, r.IsError)
	assert.Equal(t, int64(74941), r.InputTokens)
	assert.Equal(t, int64(44544), r.CachedInputTokens)
	assert.Equal(t, int64(40), r.OutputTokens)
	assert.Equal(t, int64(37517), r.ContextTokens)
	assert.Equal(t, int64(475000), r.ContextWindow)
	// The result ends its line.
	last := steps[len(steps)-1].events
	require.NotEmpty(t, last)
	assert.NotNil(t, last[len(last)-1].TurnResult)

	// A later turn on the same process is one bare turn/start with the next id.
	b, err := s.encodeTurn("Reply with exactly: again")
	require.NoError(t, err)
	later := decodeSent(t, b)
	require.Len(t, later, 1)
	assert.Equal(t, "u-4", later[0].ID)
	assert.Equal(t, "turn/start", later[0].Method)
	assert.Equal(t, recordedThread, later[0].Params["threadId"])

	_, err = s.encodeTurn("while busy")
	assert.Error(t, err, "a second turn/start while one is in flight")

	steps2 := feedServer(t, s, lines[cut:], false)
	rs2 := results(steps2)
	require.Len(t, rs2, 1)
	// Only this turn's usage: the running total at its end minus the total before its first
	// request (112522 - 74941), not the thread's 112522.
	assert.Equal(t, "again", rs2[0].FinalText)
	assert.Equal(t, int64(37581), rs2[0].InputTokens)
	assert.Equal(t, int64(37504), rs2[0].CachedInputTokens)
	assert.Equal(t, int64(5), rs2[0].OutputTokens)
	assert.Equal(t, int64(37581), rs2[0].ContextTokens)

	// Context events during the turn carry only ContextTokens.
	var ctxEvents []int64
	for _, e := range eventsOf(steps2) {
		if e.Kind == "" && e.TurnResult == nil {
			assert.Equal(t, harness.Event{ContextTokens: e.ContextTokens}, e)
			ctxEvents = append(ctxEvents, e.ContextTokens)
		}
	}
	assert.Equal(t, []int64{37581}, ctxEvents)
}

func TestAppServerResumedThreadResendsInstructionsOnFirstTurn(t *testing.T) {
	lines := fixtureLines(t, "resume.jsonl")
	spec := testSpec()
	spec.ResumeSessionID = recordedThread
	s := newAppSession(harness.Config{}, spec)
	_, err := s.encodeTurn("Reply with exactly: resumed")
	require.NoError(t, err)

	steps := feedServer(t, s, lines, false)

	// thread/resume, not thread/start, and no developerInstructions: the thread keeps its own.
	require.Len(t, steps[0].sent, 2)
	tr := steps[0].sent[1]
	assert.Equal(t, "thread/resume", tr.Method)
	assert.Equal(t, "t-2", tr.ID)
	assert.Equal(t, map[string]interface{}{
		"threadId": recordedThread, "cwd": "/work", "approvalPolicy": "on-request",
		"approvalsReviewer": "user", "sandbox": "workspace-write", "excludeTurns": true,
	}, tr.Params)

	// The edited role prompt is prepended to the first turn of the process.
	var turnStart *msg
	for _, st := range steps {
		for i := range st.sent {
			if st.sent[i].Method == "turn/start" {
				turnStart = &st.sent[i]
			}
		}
	}
	require.NotNil(t, turnStart)
	in := turnStart.Params["input"].([]interface{})[0].(map[string]interface{})
	assert.Equal(t, "Be terse."+instructionSeparator+"Reply with exactly: resumed", in["text"])

	// The recording has a stale token update (the previous turn's) right after the resume,
	// before the new turn exists. It must not become a context event or count as usage.
	evs := eventsOf(steps)
	var ctx []int64
	for _, e := range evs {
		if e.Kind == "" && e.TurnResult == nil {
			ctx = append(ctx, e.ContextTokens)
		}
	}
	assert.Equal(t, []int64{41000}, ctx)
	rs := results(steps)
	require.Len(t, rs, 1)
	assert.Equal(t, "resumed", rs[0].FinalText)
	assert.Equal(t, int64(41000), rs[0].InputTokens)
	assert.Equal(t, int64(37504), rs[0].CachedInputTokens)
	assert.Equal(t, int64(6), rs[0].OutputTokens)
	assert.Equal(t, int64(41000), rs[0].ContextTokens)

	// Later turns do not repeat the instructions.
	b, err := s.encodeTurn("next")
	require.NoError(t, err)
	next := decodeSent(t, b)[0]
	assert.Equal(t, "next", next.Params["input"].([]interface{})[0].(map[string]interface{})["text"])
}

// The numbers must agree with the exec path's: a rollout built from the same token updates, read
// by rolloutTurnUsage (PR #388), gives the same turn usage and context.
func TestAppServerUsageMatchesRolloutReference(t *testing.T) {
	for _, tc := range []struct {
		fixture string
		spec    harness.Spec
		turns   int
	}{
		{"first_and_later_turn.jsonl", testSpec(), 2},
		{"resume.jsonl", harness.Spec{Workdir: "/work", ResumeSessionID: recordedThread}, 1},
		{"file_change.jsonl", testSpec(), 1},
	} {
		t.Run(tc.fixture, func(t *testing.T) {
			lines := fixtureLines(t, tc.fixture)
			s := newAppSession(harness.Config{}, tc.spec)
			_, err := s.encodeTurn("go")
			require.NoError(t, err)
			var got []*harness.Result
			turnLines := 0
			var rollout []string
			for _, l := range lines {
				evs, _ := s.respond(l, false)
				var m rpcMsg
				require.NoError(t, json.Unmarshal([]byte(l), &m))
				turnLines++
				switch m.Method {
				case "turn/started":
					rollout = append(rollout, `{"type":"event_msg","payload":{"type":"task_started"}}`)
				case "thread/tokenUsage/updated":
					var n struct {
						TokenUsage struct {
							Total, Last appTokens
						} `json:"tokenUsage"`
					}
					require.NoError(t, json.Unmarshal(m.Params, &n))
					// A real rollout holds every update, including the previous turn's that the
					// server repeats after a resume: it is how the reference finds the base total.
					b, _ := json.Marshal(map[string]any{"type": "event_msg", "payload": map[string]any{"type": "token_count", "info": map[string]any{
						"total_token_usage": rolloutCounts(n.TokenUsage.Total), "last_token_usage": rolloutCounts(n.TokenUsage.Last),
					}}})
					rollout = append(rollout, string(b))
				}
				for _, e := range evs {
					if e.TurnResult == nil {
						continue
					}
					got = append(got, e.TurnResult)
					ref, ok := rolloutTurnUsage(strings.NewReader(strings.Join(rollout, "\n")))
					require.True(t, ok)
					assert.Equal(t, ref.Turn.Input, e.TurnResult.InputTokens)
					assert.Equal(t, ref.Turn.Cached, e.TurnResult.CachedInputTokens)
					assert.Equal(t, ref.Turn.CacheWrite, e.TurnResult.CacheWriteTokens)
					assert.Equal(t, ref.Turn.Output, e.TurnResult.OutputTokens)
					assert.Equal(t, ref.Context, e.TurnResult.ContextTokens)
					if len(got) < tc.turns {
						_, err := s.encodeTurn("next")
						require.NoError(t, err)
					}
				}
			}
			assert.Len(t, got, tc.turns)
		})
	}
}

func rolloutCounts(a appTokens) map[string]int64 {
	return map[string]int64{"input_tokens": a.InputTokens, "cached_input_tokens": a.CachedInputTokens,
		"cache_write_input_tokens": a.CacheWriteInputTokens, "output_tokens": a.OutputTokens}
}

// A session rebuilt from a stream.log (replay lines, no encodeTurn) ends idle with the thread
// known and the request counter past every id in the log, so the next turn is a bare turn/start.
func TestAppServerRebuiltFromLogIsIdle(t *testing.T) {
	lines := fixtureLines(t, "first_and_later_turn.jsonl")
	s := newAppSession(harness.Config{}, testSpec())
	steps := feedServer(t, s, lines, true)

	assert.Len(t, results(steps), 2)
	var announced int
	for _, e := range eventsOf(steps) {
		if e.SessionID != "" {
			announced++
			assert.Equal(t, recordedThread, e.SessionID)
		}
	}
	assert.Equal(t, 1, announced)

	b, err := s.encodeTurn("after the restart")
	require.NoError(t, err)
	sent := decodeSent(t, b)
	require.Len(t, sent, 1)
	assert.Equal(t, "u-5", sent[0].ID)
	assert.Equal(t, "turn/start", sent[0].Method)
	assert.Equal(t, recordedThread, sent[0].Params["threadId"])
}

func TestAppServerFileChangeAndToolIDs(t *testing.T) {
	lines := fixtureLines(t, "file_change.jsonl")
	s := newAppSession(harness.Config{}, testSpec())
	_, err := s.encodeTurn("go")
	require.NoError(t, err)
	evs := eventsOf(feedServer(t, s, lines, false))

	open := map[string]string{}
	var texts []string
	for _, e := range evs {
		switch e.Kind {
		case domain.LogToolUse:
			require.NotEmpty(t, e.ToolID, e.Text)
			open[e.ToolID] = e.Text
			texts = append(texts, e.Text)
		case domain.LogToolResult:
			require.NotEmpty(t, e.ToolID, e.Text)
			_, ok := open[e.ToolID]
			assert.True(t, ok, "tool_result %q has no earlier tool_use", e.Text)
			delete(open, e.ToolID)
		}
	}
	assert.Contains(t, texts, "edit: /work/note.txt")
	// The recorded turn never completed its fileChange item (Codex sent only item/started for
	// it), so exactly that tool_use is left open.
	require.Len(t, open, 1)
	for _, text := range open {
		assert.Equal(t, "edit: /work/note.txt", text)
	}
	for _, e := range evs {
		if e.Kind == domain.LogToolResult && strings.HasPrefix(e.Text, "exit ") {
			assert.Regexp(t, `^exit (\d+|\?)`, e.Text)
		}
	}
}

func TestAppServerNoHeartbeatForShortItems(t *testing.T) {
	s := newAppSession(harness.Config{}, testSpec())
	_, _ = s.encodeTurn("go")
	for _, e := range eventsOf(feedServer(t, s, fixtureLines(t, "first_and_later_turn.jsonl")[:70], false)) {
		assert.NotContains(t, e.Text, "still running")
	}
}

func TestAppServerHeartbeatAtMostOncePerMinutePerItem(t *testing.T) {
	s := newAppSession(harness.Config{}, testSpec())
	s.state = stTurn
	s.turnID = "turn-1"
	at := func(sec int) int64 { return time.Date(2026, 12, 3, 12, 0, sec, 0, time.UTC).UnixMilli() }
	line := func(method, params string, sec int) string {
		return `{"method":"` + method + `","params":` + params + `,"emittedAtMs":` + itoa(at(sec)) + `}`
	}
	started := line("item/started", `{"item":{"type":"commandExecution","id":"c1","command":"sleep 600","status":"inProgress"},"turnId":"turn-1","threadId":"th"}`, 0)
	delta := func(sec int) string {
		return line("item/commandExecution/outputDelta", `{"itemId":"c1","delta":"x","turnId":"turn-1","threadId":"th"}`, sec)
	}
	var beats []string
	for _, l := range []string{started, delta(10), delta(59), delta(61), delta(90), delta(120), delta(121), delta(122)} {
		evs, reply := s.respond(l, false)
		assert.Empty(t, reply)
		for _, e := range evs {
			if e.Kind == domain.LogSystem {
				beats = append(beats, e.Text)
			}
		}
	}
	// One at 61 s, the next not before 121 s.
	assert.Equal(t, []string{"still running: shell: sleep 600", "still running: shell: sleep 600"}, beats)

	// Another item has its own clock, and an item that completed is forgotten.
	other := line("item/started", `{"item":{"type":"mcpToolCall","id":"m1","server":"s","tool":"t","arguments":{"a":1},"status":"inProgress"}}`, 130)
	evs, _ := s.respond(other, false)
	require.Len(t, evs, 1)
	assert.Equal(t, `mcp: s.t {"a":1}`, evs[0].Text)
	assert.Equal(t, "m1", evs[0].ToolID)
	evs, _ = s.respond(line("item/mcpToolCall/progress", `{"itemId":"m1"}`, 150), false)
	assert.Empty(t, evs)
	evs, _ = s.respond(line("item/mcpToolCall/progress", `{"itemId":"m1"}`, 191), false)
	require.Len(t, evs, 1)
	assert.Equal(t, "still running: mcp: s.t", evs[0].Text)
}

func itoa(n int64) string { b, _ := json.Marshal(n); return string(b) }

func TestAppServerItemMapping(t *testing.T) {
	s := newAppSession(harness.Config{}, testSpec())
	s.state = stTurn
	s.turnID = "tu"
	long := strings.Repeat("x", 3000)
	cases := []struct {
		name, method, item string
		kind               domain.LogKind
		text               string
		toolID             string
	}{
		{"command started truncated", "item/started", `{"type":"commandExecution","id":"a","command":"` + long + `"}`, domain.LogToolUse, "shell: " + strings.Repeat("x", 500) + "...", "a"},
		{"command declined", "item/completed", `{"type":"commandExecution","id":"a","status":"declined","aggregatedOutput":null}`, domain.LogToolResult, "declined (not run)", "a"},
		{"command failed no exit code", "item/completed", `{"type":"commandExecution","id":"a","status":"failed","aggregatedOutput":"boom","exitCode":null}`, domain.LogToolResult, "exit ?\nboom", "a"},
		{"command output truncated", "item/completed", `{"type":"commandExecution","id":"a","status":"completed","exitCode":2,"aggregatedOutput":"` + long + `"}`, domain.LogToolResult, "exit 2\n" + strings.Repeat("x", 2000) + "...", "a"},
		{"file change started", "item/started", `{"type":"fileChange","id":"f","changes":[{"path":"a.go","kind":{"type":"add"},"diff":""},{"path":"b.go","kind":{"type":"update"},"diff":""}]}`, domain.LogToolUse, "edit: a.go, b.go", "f"},
		{"file change applied", "item/completed", `{"type":"fileChange","id":"f","status":"completed","changes":[]}`, domain.LogToolResult, "applied", "f"},
		{"file change failed", "item/completed", `{"type":"fileChange","id":"f","status":"failed","changes":[]}`, domain.LogToolResult, "failed", "f"},
		{"file change declined", "item/completed", `{"type":"fileChange","id":"f","status":"declined","changes":[]}`, domain.LogToolResult, "declined", "f"},
		{"mcp started args truncated", "item/started", `{"type":"mcpToolCall","id":"m","server":"srv","tool":"go","arguments":"` + long + `"}`, domain.LogToolUse, "mcp: srv.go " + harnessTrunc(`"`+long+`"`, 300), "m"},
		{"mcp completed result", "item/completed", `{"type":"mcpToolCall","id":"m","status":"completed","result":{"content":[]},"error":null}`, domain.LogToolResult, "completed\n{\"content\":[]}", "m"},
		{"mcp failed", "item/completed", `{"type":"mcpToolCall","id":"m","status":"failed","error":{"message":"nope"}}`, domain.LogToolResult, "failed: nope", "m"},
		{"dynamic tool started", "item/started", `{"type":"dynamicToolCall","id":"d","tool":"lookup"}`, domain.LogToolUse, "tool: lookup", "d"},
		{"web search started", "item/started", `{"type":"webSearch","id":"w","query":"go slog"}`, domain.LogToolUse, "search: go slog", "w"},
		{"plan", "item/completed", `{"type":"plan","id":"p","text":"1. do it"}`, domain.LogSystem, "plan: 1. do it", ""},
		{"compaction", "item/completed", `{"type":"contextCompaction","id":"c"}`, domain.LogSystem, "context compacted", ""},
		{"agent message", "item/completed", `{"type":"agentMessage","id":"g","text":"hello","phase":"commentary"}`, domain.LogText, "hello", ""},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			evs, reply := s.respond(`{"method":"`+tc.method+`","params":{"item":`+tc.item+`}}`, false)
			assert.Empty(t, reply)
			require.Len(t, evs, 1)
			assert.Equal(t, tc.kind, evs[0].Kind)
			assert.Equal(t, tc.text, evs[0].Text)
			assert.Equal(t, tc.toolID, evs[0].ToolID)
		})
	}

	// Nothing is logged for our own echo, reasoning, or an item's start when it logs on completion.
	for _, item := range []string{
		`{"type":"userMessage","id":"u","content":[]}`,
		`{"type":"reasoning","id":"r","summary":[],"content":[]}`,
	} {
		for _, method := range []string{"item/started", "item/completed"} {
			evs, _ := s.respond(`{"method":"`+method+`","params":{"item":`+item+`}}`, false)
			assert.Empty(t, evs, method+" "+item)
		}
	}
	evs, _ := s.respond(`{"method":"item/started","params":{"item":{"type":"agentMessage","id":"g","text":""}}}`, false)
	assert.Empty(t, evs)

	// An item type the client does not know is logged raw, truncated, and does not fail.
	evs, _ = s.respond(`{"method":"item/completed","params":{"item":{"type":"imageView","id":"i","path":"`+long+`"}}}`, false)
	require.Len(t, evs, 1)
	assert.Equal(t, domain.LogSystem, evs[0].Kind)
	assert.LessOrEqual(t, len(evs[0].Text), 503)
}

func harnessTrunc(s string, n int) string { return harness.Truncate(s, n) }

func TestAppServerFinalTextPrefersFinalAnswerPhase(t *testing.T) {
	complete := func(s *appSession, status, errMsg string) *harness.Result {
		errJSON := `null`
		if errMsg != "" {
			errJSON = `{"message":"` + errMsg + `"}`
		}
		evs, _ := s.respond(`{"method":"turn/completed","params":{"threadId":"th","turn":{"id":"tu","status":"`+status+`","error":`+errJSON+`}}}`, false)
		require.Len(t, evs, 1)
		require.NotNil(t, evs[0].TurnResult)
		return evs[0].TurnResult
	}
	msgs := func(s *appSession, items ...string) {
		for _, it := range items {
			s.respond(`{"method":"item/completed","params":{"item":`+it+`}}`, false)
		}
	}
	busy := func() *appSession {
		s := newAppSession(harness.Config{}, testSpec())
		s.state, s.turnID, s.threadID = stTurn, "tu", "th"
		return s
	}

	s := busy()
	msgs(s, `{"type":"agentMessage","id":"1","text":"final","phase":"final_answer"}`, `{"type":"agentMessage","id":"2","text":"trailing","phase":"commentary"}`)
	assert.Equal(t, "final", complete(s, "completed", "").FinalText)

	s = busy()
	msgs(s, `{"type":"agentMessage","id":"1","text":"only","phase":null}`)
	assert.Equal(t, "only", complete(s, "completed", "").FinalText)

	s = busy()
	r := complete(s, "failed", "model exploded")
	assert.True(t, r.IsError)
	assert.Equal(t, "model exploded", r.FinalText)
	assert.Equal(t, "th", r.SessionID)
	assert.Equal(t, stIdle, s.state)

	s = busy()
	msgs(s, `{"type":"agentMessage","id":"1","text":"partial"}`)
	r = complete(s, "interrupted", "")
	assert.True(t, r.IsError)
	assert.Equal(t, "turn interrupted", r.FinalText)

	// A completion for some other turn is not ours: logged, and the turn stays open.
	s = busy()
	evs, _ := s.respond(`{"method":"turn/completed","params":{"threadId":"th","turn":{"id":"other","status":"completed"}}}`, false)
	require.Len(t, evs, 1)
	assert.Nil(t, evs[0].TurnResult)
	assert.Equal(t, stTurn, s.state)
}

func TestAppServerBillingComesFromHook(t *testing.T) {
	s := newAppSession(harness.Config{}, testSpec())
	s.billing = func() string { return harness.BillingSubscription }
	s.state, s.turnID = stTurn, "tu"
	evs, _ := s.respond(`{"method":"turn/completed","params":{"turn":{"id":"tu","status":"completed"}}}`, false)
	assert.Equal(t, harness.BillingSubscription, evs[0].TurnResult.Billing)
}

func TestAppServerRequestErrorsEndTheTurn(t *testing.T) {
	spec := testSpec()
	spec.ResumeSessionID = "gone"
	s := newAppSession(harness.Config{}, spec)
	_, err := s.encodeTurn("hi")
	require.NoError(t, err)
	steps := feedServer(t, s, []string{
		`{"id":"i-1","result":{"userAgent":"x"}}`,
		`{"id":"t-2","error":{"code":-32600,"message":"no rollout found for thread id gone"}}`,
	}, false)
	rs := results(steps)
	require.Len(t, rs, 1)
	assert.True(t, rs[0].IsError)
	assert.Equal(t, "no rollout found for thread id gone", rs[0].FinalText)
	assert.Equal(t, "gone", rs[0].SessionID)
	assert.Equal(t, domain.LogError, steps[1].events[0].Kind)
	assert.Equal(t, stDead, s.state)
	_, err = s.encodeTurn("again")
	assert.Error(t, err, "no new thread is started behind a failed resume")

	// A rejected turn/start leaves the thread usable.
	s = newAppSession(harness.Config{}, testSpec())
	s.state, s.threadID = stIdle, "th"
	_, err = s.encodeTurn("x")
	require.NoError(t, err)
	evs, _ := s.respond(`{"id":"u-1","error":{"code":-32600,"message":"bad turn"}}`, false)
	require.Len(t, evs, 2)
	assert.True(t, evs[1].TurnResult.IsError)
	assert.Equal(t, stIdle, s.state)
}

func TestAppServerSteer(t *testing.T) {
	setup := func() (*appSession, chan []byte) {
		s := newAppSession(harness.Config{}, testSpec())
		wrote := make(chan []byte, 4)
		s.write = func(b []byte) error { wrote <- b; return nil }
		s.state, s.threadID, s.turnID = stTurn, "th", "tu"
		s.next = 5
		return s, wrote
	}
	run := func(s *appSession, text string) chan error {
		out := make(chan error, 1)
		go func() { out <- s.steer(text) }()
		return out
	}

	t.Run("answered", func(t *testing.T) {
		s, wrote := setup()
		done := run(s, "change course")
		sent := decodeSent(t, <-wrote)
		require.Len(t, sent, 1)
		assert.Equal(t, "s-5", sent[0].ID)
		assert.Equal(t, "turn/steer", sent[0].Method)
		assert.Equal(t, "th", sent[0].Params["threadId"])
		assert.Equal(t, "tu", sent[0].Params["expectedTurnId"])
		assert.Equal(t, "change course", sent[0].Params["input"].([]interface{})[0].(map[string]interface{})["text"])
		evs, reply := s.respond(`{"id":"s-5","result":{"turnId":"tu"}}`, false)
		assert.Empty(t, evs)
		assert.Empty(t, reply)
		assert.NoError(t, <-done)
	})

	for _, msg := range []string{"no active turn to steer", "expected active turn id `bogus` but found `tu`"} {
		t.Run("race: "+msg, func(t *testing.T) {
			s, wrote := setup()
			done := run(s, "late")
			<-wrote
			evs, _ := s.respond(`{"id":"s-5","error":{"code":-32600,"message":"`+msg+`"}}`, false)
			assert.Empty(t, evs, "a steer error never reaches the log")
			assert.ErrorIs(t, <-done, harness.ErrInputClosed)
		})
	}

	t.Run("other error", func(t *testing.T) {
		s, wrote := setup()
		done := run(s, "x")
		<-wrote
		s.respond(`{"id":"s-5","error":{"code":-32603,"message":"internal"}}`, false)
		err := <-done
		require.Error(t, err)
		assert.NotErrorIs(t, err, harness.ErrInputClosed)
	})

	t.Run("no answer", func(t *testing.T) {
		s, wrote := setup()
		s.steerWait = 20 * time.Millisecond
		done := run(s, "x")
		<-wrote
		assert.EqualError(t, <-done, "steer: no answer")
		assert.Empty(t, s.pending)
	})

	t.Run("not in a turn", func(t *testing.T) {
		for _, st := range []sessState{stNew, stIdle, stThreadStarting, stDead} {
			s, wrote := setup()
			s.state = st
			assert.ErrorIs(t, s.steer("x"), harness.ErrInputClosed)
			assert.Empty(t, wrote)
		}
		s, _ := setup()
		s.turnID = "" // turn/start sent, not yet answered
		assert.ErrorIs(t, s.steer("x"), harness.ErrInputClosed)
	})

	t.Run("write fails", func(t *testing.T) {
		s, _ := setup()
		s.write = func([]byte) error { return harness.ErrInputClosed }
		assert.ErrorIs(t, s.steer("x"), harness.ErrInputClosed)
		assert.Empty(t, s.pending)
	})
}

func TestAppServerRetuneReachesNextTurn(t *testing.T) {
	s := newAppSession(harness.Config{}, harness.Spec{Workdir: "/work", Model: "gpt-a", Effort: "low"})
	s.state, s.threadID = stIdle, "th"
	b, ok := s.retune("gpt-a|low||false", liveSettings{Model: "gpt-b", Effort: "high", PermissionMode: "read-only", Network: true})
	assert.True(t, ok)
	assert.Nil(t, b, "nothing is written ahead of the prompt")

	b, err := s.encodeTurn("go")
	require.NoError(t, err)
	p := decodeSent(t, b)[0].Params
	assert.Equal(t, "gpt-b", p["model"])
	assert.Equal(t, "high", p["effort"])
	assert.Equal(t, map[string]interface{}{"type": "readOnly", "networkAccess": true}, p["sandboxPolicy"])
	assert.Equal(t, "on-request", p["approvalPolicy"])
}

func TestAppServerTurnStartOmitsEmptyModelAndEffort(t *testing.T) {
	s := newAppSession(harness.Config{}, harness.Spec{Workdir: "/work"})
	s.state, s.threadID = stIdle, "th"
	b, err := s.encodeTurn("go")
	require.NoError(t, err)
	p := decodeSent(t, b)[0].Params
	assert.NotContains(t, p, "model")
	assert.NotContains(t, p, "effort")
}

func TestAppServerServerRequestsAreAnsweredAndTracked(t *testing.T) {
	s := newAppSession(harness.Config{}, testSpec())
	evs, reply := s.respond(`{"method":"item/commandExecution/requestApproval","id":0,"params":{"kind":"command"}}`, false)
	require.Len(t, evs, 1)
	assert.Equal(t, domain.LogSystem, evs[0].Kind)
	// The reply echoes the server's numeric id verbatim, and it is an error, never a grant.
	assert.JSONEq(t, `{"id":0,"error":{"code":-32601,"message":"onett does not handle item/commandExecution/requestApproval"}}`, string(reply))
	assert.Contains(t, s.asked, "0")
	s.respond(`{"method":"serverRequest/resolved","params":{"threadId":"th","requestId":0}}`, false)
	assert.Empty(t, s.asked)
}

func TestAppServerDroppedAndUnknownNotifications(t *testing.T) {
	s := newAppSession(harness.Config{}, testSpec())
	for _, l := range []string{
		`{"method":"hook/started","params":{}}`,
		`{"method":"mcpServer/startupStatus/updated","params":{}}`,
		`{"method":"thread/status/changed","params":{}}`,
		`{"method":"thread/readState/changed","params":{}}`,
		`{"method":"turn/moderationMetadata","params":{}}`,
		`{"method":"account/updated","params":{}}`,
		`{"method":"remoteControl/status/changed","params":{}}`,
		`{"method":"thread/settings/updated","params":{}}`,
		`{"method":"thread/goal/cleared","params":{}}`,
		`{"method":"thread/started","params":{}}`,
		`{"method":"account/rateLimits/updated","params":{"rateLimits":{}}}`,
	} {
		evs, reply := s.respond(l, false)
		assert.Empty(t, evs, l)
		assert.Empty(t, reply, l)
	}
	assert.JSONEq(t, `{"rateLimits":{}}`, string(s.limits))

	long := `{"method":"brand/new","params":{"x":"` + strings.Repeat("y", 2000) + `"}}`
	evs, _ := s.respond(long, false)
	require.Len(t, evs, 1)
	assert.Equal(t, domain.LogSystem, evs[0].Kind)
	assert.LessOrEqual(t, len(evs[0].Text), 503)

	evs, _ = s.respond(`not json at all`, false)
	require.Len(t, evs, 1)
	assert.Equal(t, "not json at all", evs[0].Text)
}

func TestAppServerResponseIDParsing(t *testing.T) {
	k, n, ok := parseReqID(json.RawMessage(`"u-12"`))
	assert.True(t, ok)
	assert.Equal(t, idTurn, k)
	assert.Equal(t, 12, n)
	for _, bad := range []string{`7`, `"nodash"`, `"u-x"`, `"-3"`, `null`} {
		_, _, ok := parseReqID(json.RawMessage(bad))
		assert.False(t, ok, bad)
	}
	// A response with an id that is not ours is logged, not interpreted.
	s := newAppSession(harness.Config{}, testSpec())
	evs, reply := s.respond(`{"id":999,"result":{}}`, false)
	require.Len(t, evs, 1)
	assert.Empty(t, reply)
}

func TestAppServerRepliesAreWholeLines(t *testing.T) {
	s := newAppSession(harness.Config{}, testSpec())
	b, err := s.encodeTurn("multi\nline \"quoted\" prompt")
	require.NoError(t, err)
	require.True(t, strings.HasSuffix(string(b), "\n"))
	assert.Equal(t, 1, strings.Count(string(b), "\n"), "newlines in text are escaped, one message per line")
	_, reply := s.respond(`{"id":"i-1","result":{"userAgent":"ua"}}`, false)
	assert.Equal(t, 2, strings.Count(string(reply), "\n"))
	assert.Equal(t, "ua", s.userAgent)
}

// respond is the shape ProcSpec.Respond takes and encodeTurn the shape of ConvStart.Encode.
func TestAppSessionFitsTheHarnessHooks(t *testing.T) {
	s := newAppSession(harness.Config{}, testSpec())
	_ = harness.ProcSpec{Respond: s.respond}
	_ = harness.ConvStart{Encode: s.encodeTurn}
}
