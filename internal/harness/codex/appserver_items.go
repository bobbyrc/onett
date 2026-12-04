package codex

import (
	"encoding/json"
	"fmt"
	"strings"
	"time"

	"github.com/bobbyrc/onett/internal/domain"
	"github.com/bobbyrc/onett/internal/harness"
)

const (
	maxArgsChars  = 300 // MCP tool arguments shown in the log
	maxLabelChars = 80  // what a heartbeat names
	// heartbeatEvery is how often a long item may log "still running". The supervisor's stall
	// clock is 15 minutes by default, so a minute keeps it fresh without flooding the log.
	heartbeatEvery = 60 * time.Second
	// quietEvery is how long Codex may write nothing before the log says so. Codex retries a
	// rate-limited (429) request with backoff for minutes and says nothing on stdout meanwhile.
	quietEvery = 2 * time.Minute
)

// threadItem is a ThreadItem of the protocol, decoded as far as the log needs. Fields are used per
// item type; Arguments, Result and Error stay raw because their shapes differ between types.
type threadItem struct {
	ID               string          `json:"id"`
	Type             string          `json:"type"`
	Text             string          `json:"text"`
	Phase            string          `json:"phase"`
	Command          string          `json:"command"`
	AggregatedOutput string          `json:"aggregatedOutput"`
	ExitCode         *int            `json:"exitCode"`
	Status           string          `json:"status"`
	Changes          []itemChange    `json:"changes"`
	Server           string          `json:"server"`
	Tool             string          `json:"tool"`
	Query            string          `json:"query"`
	Arguments        json.RawMessage `json:"arguments"`
	Result           json.RawMessage `json:"result"`
	Error            json.RawMessage `json:"error"`
	Success          *bool           `json:"success"`
}

type itemChange struct {
	Path string `json:"path"`
}

// itemState is what the session remembers about an item between its start and its completion.
type itemState struct {
	label string
	beat  time.Time // the last time the item was known to be alive: its start, or its last heartbeat
}

// itemStarted maps an item/started notification. at is the notification's time.
func (s *appSession) itemStarted(raw json.RawMessage, at time.Time) []harness.Event {
	var it threadItem
	if json.Unmarshal(raw, &it) != nil || it.ID == "" {
		return nil
	}
	s.items[it.ID] = &itemState{label: itemLabel(it), beat: at}
	switch it.Type {
	case "commandExecution":
		return []harness.Event{toolEvent(domain.LogToolUse, "shell: "+harness.Truncate(it.Command, maxCommandChars), it.ID)}
	case "fileChange":
		return []harness.Event{toolEvent(domain.LogToolUse, "edit: "+changePaths(it), it.ID)}
	case "mcpToolCall":
		text := "mcp: " + it.Server + "." + it.Tool
		if args := rawText(it.Arguments); args != "" {
			text += " " + harness.Truncate(args, maxArgsChars)
		}
		return []harness.Event{toolEvent(domain.LogToolUse, text, it.ID)}
	case "dynamicToolCall":
		return []harness.Event{toolEvent(domain.LogToolUse, "tool: "+it.Tool, it.ID)}
	case "webSearch":
		return []harness.Event{toolEvent(domain.LogToolUse, "search: "+harness.Truncate(it.Query, maxCommandChars), it.ID)}
	}
	return nil // messages, reasoning and the rest are logged when they complete
}

// itemCompleted maps an item/completed notification and remembers the turn's agent messages.
func (s *appSession) itemCompleted(raw json.RawMessage) []harness.Event {
	var it threadItem
	if json.Unmarshal(raw, &it) != nil {
		return nil
	}
	delete(s.items, it.ID)
	switch it.Type {
	case "agentMessage":
		if it.Text == "" {
			return nil
		}
		s.turn.lastText = it.Text
		if it.Phase == "final_answer" {
			s.turn.finalText = it.Text
		}
		return []harness.Event{event(domain.LogText, it.Text)}
	case "userMessage", "reasoning":
		// Our own echo (deliverToRunAs already logs the owner's line) and the model's thinking.
		return nil
	case "commandExecution":
		if it.Status == "declined" {
			return []harness.Event{toolEvent(domain.LogToolResult, "declined (not run)", it.ID)}
		}
		text := "exit ?"
		if it.ExitCode != nil {
			text = fmt.Sprintf("exit %d", *it.ExitCode)
		}
		if out := harness.Truncate(it.AggregatedOutput, maxOutputChars); out != "" {
			text += "\n" + out
		}
		return []harness.Event{toolEvent(domain.LogToolResult, text, it.ID)}
	case "fileChange":
		text := "applied"
		switch it.Status {
		case "failed", "declined":
			text = it.Status
		}
		return []harness.Event{toolEvent(domain.LogToolResult, text, it.ID)}
	case "mcpToolCall":
		text := it.Status
		if msg := errorMessage(it.Error); msg != "" {
			text += ": " + msg
		} else if res := rawText(it.Result); res != "" {
			text += "\n" + res
		}
		return []harness.Event{toolEvent(domain.LogToolResult, harness.Truncate(text, maxOutputChars), it.ID)}
	case "dynamicToolCall":
		text := it.Status
		if it.Success != nil && !*it.Success {
			text = "failed"
		}
		return []harness.Event{toolEvent(domain.LogToolResult, text, it.ID)}
	case "webSearch":
		return []harness.Event{toolEvent(domain.LogToolResult, "done", it.ID)}
	case "plan":
		return []harness.Event{event(domain.LogSystem, harness.Truncate("plan: "+it.Text, maxRawChars))}
	case "contextCompaction":
		return []harness.Event{event(domain.LogSystem, "context compacted")}
	}
	return []harness.Event{event(domain.LogSystem, harness.Truncate(string(raw), maxRawChars))}
}

// isDelta reports whether method is one of the streaming notifications of a running item
// (item/agentMessage/delta, item/commandExecution/outputDelta, item/mcpToolCall/progress, the
// reasoning deltas). They are not logged; they only show the item is alive.
func isDelta(method string) bool {
	if !strings.HasPrefix(method, "item/") {
		return false
	}
	return strings.HasSuffix(method, "Delta") || strings.HasSuffix(method, "/delta") || strings.HasSuffix(method, "/progress")
}

// heartbeat turns a streaming notification into at most one "still running" line per item per
// heartbeatEvery, counted from the item's start or its last heartbeat. Short items log nothing.
func (s *appSession) heartbeat(params json.RawMessage, at time.Time) []harness.Event {
	var d deltaNotification
	if json.Unmarshal(params, &d) != nil || d.ItemID == "" {
		return nil
	}
	st, ok := s.items[d.ItemID]
	if !ok {
		st = &itemState{label: "agent", beat: at}
		s.items[d.ItemID] = st
		return nil
	}
	if at.Sub(st.beat) < heartbeatEvery {
		return nil
	}
	st.beat = at
	return []harness.Event{event(domain.LogSystem, "still running: "+st.label)}
}

// itemLabel names an item for a heartbeat.
func itemLabel(it threadItem) string {
	switch it.Type {
	case "commandExecution":
		return "shell: " + harness.Truncate(it.Command, maxLabelChars)
	case "mcpToolCall":
		return "mcp: " + it.Server + "." + it.Tool
	case "agentMessage":
		return "reply"
	case "reasoning":
		return "thinking"
	case "fileChange":
		return "edit"
	case "dynamicToolCall":
		return "tool: " + it.Tool
	case "webSearch":
		return "search"
	}
	return it.Type
}

func changePaths(it threadItem) string {
	paths := make([]string, 0, len(it.Changes))
	for _, c := range it.Changes {
		paths = append(paths, c.Path)
	}
	return strings.Join(paths, ", ")
}

// rawText is a raw JSON value as text, or "" when it is absent or null.
func rawText(raw json.RawMessage) string {
	if s := strings.TrimSpace(string(raw)); s != "" && s != "null" {
		return s
	}
	return ""
}

// errorMessage reads the message of an item's error, which is an object with a message, or a
// plain string. Anything else that is not null is shown as it is.
func errorMessage(raw json.RawMessage) string {
	var e struct {
		Message string `json:"message"`
	}
	if json.Unmarshal(raw, &e) == nil && e.Message != "" {
		return e.Message
	}
	var s string
	if json.Unmarshal(raw, &s) == nil && s != "" {
		return s
	}
	return rawText(raw)
}
