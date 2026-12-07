package codex

import (
	"encoding/json"
	"sort"
	"strings"

	"github.com/bobbyrc/onett/internal/domain"
	"github.com/bobbyrc/onett/internal/harness"
)

// Server requests (design section 3). The server asks onett questions mid-turn: may I run this
// command, write these files, widen the sandbox, answer this prompt. Every message with both an
// id and a method must be answered or the turn hangs, and onett's answer to an approval is always
// no, with a LogDenial so the supervisor's terminal-denial rule ends the run (invariant 4).

// maxDenialChars bounds one denial's text (design: at most 300 characters).
const maxDenialChars = 300

// requestPlan is how one server request method is answered.
type requestPlan struct {
	kind   string // the label at the front of the denial text
	denial bool   // whether the request is a denial that ends the run
	// result is the success reply; nil means answer with a JSON-RPC error instead.
	result any
	errMsg string // the JSON-RPC error message when result is nil
	// detail describes what was asked for, from the request's params.
	detail func(params json.RawMessage) string
}

// planFor maps a server request method to its answer. ok is false for a method the design does
// not list: the caller then fails closed with an error reply and a denial.
func planFor(method string) (requestPlan, bool) {
	switch method {
	case "item/commandExecution/requestApproval":
		return requestPlan{kind: "command", denial: true, result: map[string]string{"decision": "decline"}, detail: commandDetail}, true
	case "item/fileChange/requestApproval":
		return requestPlan{kind: "file change", denial: true, result: map[string]string{"decision": "decline"}, detail: fileChangeDetail}, true
	case "item/permissions/requestApproval":
		// A grant of nothing. The shape is from the schema only (design "Unverified").
		return requestPlan{kind: "permissions", denial: true, result: map[string]any{"permissions": map[string]any{}}, detail: permissionsDetail}, true
	case "execCommandApproval":
		return requestPlan{kind: "command", denial: true, result: map[string]string{"decision": "denied"}, detail: legacyCommandDetail}, true
	case "applyPatchApproval":
		return requestPlan{kind: "file change", denial: true, result: map[string]string{"decision": "denied"}, detail: legacyPatchDetail}, true
	case "mcpServer/elicitation/request":
		return requestPlan{kind: "mcp elicitation", denial: true, result: map[string]string{"action": "decline"}, detail: elicitationDetail}, true
	case "item/tool/requestUserInput":
		// The agent is asking the owner something nobody can answer: stuck, so a denial.
		return requestPlan{kind: "user input", denial: true, errMsg: "onett does not answer user-input requests", detail: userInputDetail}, true
	case "item/tool/call", "account/chatgptAuthTokens/refresh", "attestation/generate":
		return requestPlan{kind: method, errMsg: "onett does not handle " + method}, true
	}
	return requestPlan{}, false
}

// onServerRequest is the dispatcher for requests the server makes of us. The reply is returned
// with the events and the caller writes it first (the Respond contract), so the process is never
// left waiting. A replayed line moves the machine the same way but returns no reply: the process
// answered it live already.
func (s *appSession) onServerRequest(m rpcMsg, replay bool) ([]harness.Event, []byte) {
	s.asked[string(m.ID)] = struct{}{}
	plan, known := planFor(m.Method)
	if !known {
		// Fail closed: a request this version of onett has never seen could be an approval.
		plan = requestPlan{kind: m.Method, denial: true, errMsg: "onett does not handle " + m.Method}
	}

	var reply []byte
	var err error
	if plan.result != nil {
		reply, err = encodeResponse(m.ID, plan.result)
	} else {
		reply, err = encodeError(m.ID, codeMethodNotFound, plan.errMsg)
	}
	if err != nil || replay {
		reply = nil
	}

	if !plan.denial {
		return []harness.Event{event(domain.LogSystem, "server request not handled: "+m.Method)}, reply
	}
	text := plan.kind
	if plan.detail != nil {
		if d := plan.detail(m.Params); d != "" {
			text += ": " + d
		}
	}
	text = harness.Truncate(text, maxDenialChars)
	s.turn.denials = append(s.turn.denials, text)
	events := []harness.Event{event(domain.LogDenial, text)}
	// The denial ends the run and the process is killed, so the declined item's own completion
	// never arrives. Close its tool card here, or the chat shows "no result" for it.
	if id := field(m.Params, "itemId"); id != "" && (plan.kind == "command" || plan.kind == "file change") {
		events = append(events, toolEvent(domain.LogToolResult, "declined (not run)", id))
	}
	return events, reply
}

// field reads one string field of a request's params, "" when absent or not a string.
func field(params json.RawMessage, key string) string {
	var m map[string]json.RawMessage
	if json.Unmarshal(params, &m) != nil {
		return ""
	}
	var s string
	_ = json.Unmarshal(m[key], &s)
	return s
}

// joinDetail joins the non-empty parts with " - ".
func joinDetail(parts ...string) string {
	var out []string
	for _, p := range parts {
		if p = strings.TrimSpace(p); p != "" {
			out = append(out, p)
		}
	}
	return strings.Join(out, " - ")
}

func commandDetail(p json.RawMessage) string {
	cmd := field(p, "command")
	if cmd == "" {
		return field(p, "reason")
	}
	if cwd := field(p, "cwd"); cwd != "" {
		cmd += " (in " + cwd + ")"
	}
	return cmd
}

func fileChangeDetail(p json.RawMessage) string {
	return joinDetail(field(p, "grantRoot"), field(p, "reason"))
}

func permissionsDetail(p json.RawMessage) string {
	var r struct {
		Permissions json.RawMessage `json:"permissions"`
		Reason      string          `json:"reason"`
	}
	_ = json.Unmarshal(p, &r)
	perms := ""
	if len(r.Permissions) > 0 && string(r.Permissions) != "null" {
		perms = string(r.Permissions)
	}
	return joinDetail(r.Reason, perms)
}

func legacyCommandDetail(p json.RawMessage) string {
	var r struct {
		Command []string `json:"command"`
		Cwd     string   `json:"cwd"`
		Reason  string   `json:"reason"`
	}
	_ = json.Unmarshal(p, &r)
	cmd := strings.Join(r.Command, " ")
	if cmd == "" {
		return r.Reason
	}
	if r.Cwd != "" {
		cmd += " (in " + r.Cwd + ")"
	}
	return cmd
}

func legacyPatchDetail(p json.RawMessage) string {
	var r struct {
		FileChanges map[string]json.RawMessage `json:"fileChanges"`
		GrantRoot   string                     `json:"grantRoot"`
		Reason      string                     `json:"reason"`
	}
	_ = json.Unmarshal(p, &r)
	paths := make([]string, 0, len(r.FileChanges))
	for path := range r.FileChanges {
		paths = append(paths, path)
	}
	sort.Strings(paths)
	if len(paths) == 0 {
		return joinDetail(r.GrantRoot, r.Reason)
	}
	return strings.Join(paths, ", ")
}

func elicitationDetail(p json.RawMessage) string {
	return joinDetail(field(p, "serverName"), field(p, "message"))
}

func userInputDetail(p json.RawMessage) string {
	var r struct {
		Questions []struct {
			Question string `json:"question"`
		} `json:"questions"`
	}
	_ = json.Unmarshal(p, &r)
	var qs []string
	for _, q := range r.Questions {
		qs = append(qs, q.Question)
	}
	return joinDetail(qs...)
}
