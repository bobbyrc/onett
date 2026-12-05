package codex

import (
	"strings"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/bobbyrc/onett/internal/domain"
	"github.com/bobbyrc/onett/internal/harness"
)

// The recorded decline round trip (design "Approval round trip"): the server asks, onett answers
// decline with the server's numeric id echoed, and the denial reaches both the log and the Result.
func TestAppServerRecordedDeclineRoundTrip(t *testing.T) {
	lines := fixtureLines(t, "approval_decline.jsonl")
	s := newAppSession(harness.Config{}, testSpec())
	_, err := s.encodeTurn("write a file")
	require.NoError(t, err)

	// Feed the lines by hand: the server's id is a number, which feedServer's decoder (built for
	// our own string ids) cannot read back.
	var steps []step
	var askedLine string
	var askedReply []byte
	for _, l := range lines {
		evs, reply := s.respond(l, false)
		steps = append(steps, step{line: l, events: evs})
		if strings.Contains(l, `"method":"item/commandExecution/requestApproval"`) {
			askedLine, askedReply = l, reply
			require.Len(t, evs, 2)
			assert.Equal(t, domain.LogDenial, evs[0].Kind)
			// The declined item's card is closed by the request itself: the kill that follows the
			// denial means its own item/completed never arrives.
			assert.Equal(t, domain.LogToolResult, evs[1].Kind)
			assert.Equal(t, "declined (not run)", evs[1].Text)
			assert.Equal(t, "exec-46b5e617-0000-4000-8000-000000000001", evs[1].ToolID)
			assert.Contains(t, evs[0].Text, "command: ")
			assert.Contains(t, evs[0].Text, "probe_a.txt")
			assert.Contains(t, evs[0].Text, "(in /work)")
		}
	}
	require.NotEmpty(t, askedLine)
	// The reply is exactly the recorded one, with the server's numeric id echoed.
	assert.JSONEq(t, `{"id":0,"result":{"decision":"decline"}}`, string(askedReply))
	var denial string
	for _, st := range steps {
		if st.line == askedLine {
			denial = st.events[0].Text
		}
	}

	// serverRequest/resolved cleared the id, and the turn's Result carries the denial.
	assert.Empty(t, s.asked)
	rs := results(steps)
	require.Len(t, rs, 1)
	require.Len(t, rs[0].Denials, 1)
	assert.Equal(t, denial, rs[0].Denials[0])
	assert.Equal(t, "REFUSED", rs[0].FinalText)
}

// One case per row of the design's section 3 table.
func TestAppServerServerRequestTable(t *testing.T) {
	cases := []struct {
		name   string
		line   string
		reply  string // JSON of the whole reply line
		denial bool
		text   string // substring of the LogDenial text
	}{
		{
			name:   "command approval",
			line:   `{"method":"item/commandExecution/requestApproval","id":0,"params":{"command":"rm -rf x","cwd":"/work"}}`,
			reply:  `{"id":0,"result":{"decision":"decline"}}`,
			denial: true, text: "command: rm -rf x (in /work)",
		},
		{
			name:   "file change approval",
			line:   `{"method":"item/fileChange/requestApproval","id":1,"params":{"grantRoot":"/etc","reason":"needs write"}}`,
			reply:  `{"id":1,"result":{"decision":"decline"}}`,
			denial: true, text: "file change: /etc - needs write",
		},
		{
			name:   "permissions approval",
			line:   `{"method":"item/permissions/requestApproval","id":2,"params":{"reason":"network","permissions":{"network":{"enabled":true}}}}`,
			reply:  `{"id":2,"result":{"permissions":{}}}`,
			denial: true, text: "permissions: network",
		},
		{
			name:   "legacy exec approval",
			line:   `{"method":"execCommandApproval","id":3,"params":{"callId":"c","command":["ls","-la"],"cwd":"/work","parsedCmd":[]}}`,
			reply:  `{"id":3,"result":{"decision":"denied"}}`,
			denial: true, text: "command: ls -la (in /work)",
		},
		{
			name:   "legacy apply patch approval",
			line:   `{"method":"applyPatchApproval","id":4,"params":{"callId":"c","fileChanges":{"b.go":{},"a.go":{}}}}`,
			reply:  `{"id":4,"result":{"decision":"denied"}}`,
			denial: true, text: "file change: a.go, b.go",
		},
		{
			name:   "mcp elicitation",
			line:   `{"method":"mcpServer/elicitation/request","id":5,"params":{"serverName":"docs","message":"pick one"}}`,
			reply:  `{"id":5,"result":{"action":"decline"}}`,
			denial: true, text: "mcp elicitation: docs - pick one",
		},
		{
			name:   "user input",
			line:   `{"method":"item/tool/requestUserInput","id":6,"params":{"questions":[{"question":"Which branch?"}]}}`,
			reply:  `{"id":6,"error":{"code":-32601,"message":"onett does not answer user-input requests"}}`,
			denial: true, text: "user input: Which branch?",
		},
		{
			name:  "dynamic tool call",
			line:  `{"method":"item/tool/call","id":7,"params":{}}`,
			reply: `{"id":7,"error":{"code":-32601,"message":"onett does not handle item/tool/call"}}`,
		},
		{
			name:  "auth token refresh",
			line:  `{"method":"account/chatgptAuthTokens/refresh","id":8,"params":{}}`,
			reply: `{"id":8,"error":{"code":-32601,"message":"onett does not handle account/chatgptAuthTokens/refresh"}}`,
		},
		{
			name:  "attestation",
			line:  `{"method":"attestation/generate","id":9,"params":{}}`,
			reply: `{"id":9,"error":{"code":-32601,"message":"onett does not handle attestation/generate"}}`,
		},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			s := newAppSession(harness.Config{}, testSpec())
			evs, reply := s.respond(tc.line, false)
			assert.JSONEq(t, tc.reply, string(reply))
			require.Len(t, evs, 1)
			if tc.denial {
				assert.Equal(t, domain.LogDenial, evs[0].Kind)
				assert.Contains(t, evs[0].Text, tc.text)
				assert.Equal(t, []string{evs[0].Text}, s.turn.denials)
			} else {
				assert.Equal(t, domain.LogSystem, evs[0].Kind)
				assert.Empty(t, s.turn.denials)
			}
			assert.Len(t, s.asked, 1)
		})
	}
}

func TestAppServerUnknownServerRequestIsDeniedWithAnError(t *testing.T) {
	s := newAppSession(harness.Config{}, testSpec())
	evs, reply := s.respond(`{"method":"item/brandNew/requestApproval","id":"abc","params":{}}`, false)
	// A string id is echoed as it came.
	assert.JSONEq(t, `{"id":"abc","error":{"code":-32601,"message":"onett does not handle item/brandNew/requestApproval"}}`, string(reply))
	require.Len(t, evs, 1)
	assert.Equal(t, domain.LogDenial, evs[0].Kind)
	assert.Equal(t, "item/brandNew/requestApproval", evs[0].Text)
	assert.Len(t, s.turn.denials, 1)
}

func TestAppServerDenialTextIsBounded(t *testing.T) {
	s := newAppSession(harness.Config{}, testSpec())
	evs, _ := s.respond(`{"method":"item/commandExecution/requestApproval","id":0,"params":{"command":"`+strings.Repeat("x", 2000)+`"}}`, false)
	require.Len(t, evs, 1)
	assert.LessOrEqual(t, len(evs[0].Text), maxDenialChars+3)
}

// A replayed approval line (a shim's stream.log read again) moves the machine and reports the
// denial but never produces a reply: the live process answered it already.
func TestAppServerReplayedApprovalProducesNoReply(t *testing.T) {
	s := newAppSession(harness.Config{}, testSpec())
	evs, reply := s.respond(`{"method":"item/commandExecution/requestApproval","id":0,"params":{"command":"ls"}}`, true)
	assert.Empty(t, reply)
	require.Len(t, evs, 1)
	assert.Equal(t, domain.LogDenial, evs[0].Kind)
	assert.Contains(t, s.asked, "0")

	// Same for an error-shaped reply.
	_, reply = s.respond(`{"method":"item/tool/requestUserInput","id":1,"params":{}}`, true)
	assert.Empty(t, reply)
}
