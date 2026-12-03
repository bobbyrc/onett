package agy

import (
	"encoding/json"
	"fmt"
	"strings"
	"time"

	"github.com/bobbyrc/onett/internal/domain"
	"github.com/bobbyrc/onett/internal/harness"
)

const (
	maxSummaryChars = 500  // tool call shown in the log
	maxOutputChars  = 2000 // tool output shown in the log
	maxRawChars     = 500  // unrecognised lines shown in the log
)

// authRequiredText starts the plain-text lines agy prints (not JSON) when it has no login. It then
// waits up to 60 seconds for a code pasted on stdin and ends with an error result.
const authRequiredText = "Authentication required"

// loginHint is what the owner must do; it is the reason the task blocks.
const loginHint = "agy is not logged in: run `agy` once in a terminal as the same user and sign in"

// streamLine is one line of `agy --output-format stream-json`. Its "event" is init, step_update
// or result.
type streamLine struct {
	Event          string      `json:"event"`
	ConversationID string      `json:"conversation_id"`
	StepUpdate     *stepUpdate `json:"step_update"`
	Result         *resultBody `json:"result"`
}

type stepUpdate struct {
	StepIndex int    `json:"step_index"`
	State     string `json:"state"` // ACTIVE, DONE or ERROR
	StepType  string `json:"step_type"`
	TextDelta string `json:"text_delta"`
	ToolName  string `json:"tool_name"`
	ToolInfo  *struct {
		Name       string          `json:"name"`
		Parameters json.RawMessage `json:"parameters"`
		Output     string          `json:"output"`
		Error      *struct {
			Message string `json:"message"`
		} `json:"error"`
	} `json:"tool_info"`
	Usage *usage `json:"usage"`
}

// usage counts tokens. InputTokens EXCLUDES cache reads, which are reported separately.
type usage struct {
	InputTokens     int64 `json:"input_tokens"`
	OutputTokens    int64 `json:"output_tokens"`
	CacheReadTokens int64 `json:"cache_read_tokens"`
}

type resultBody struct {
	ConversationID string `json:"conversation_id"`
	Status         string `json:"status"` // SUCCESS or ERROR
	Response       string `json:"response"`
	Error          string `json:"error"`
	// DeniedActions are tool calls the permission check refused. The run still reports SUCCESS.
	DeniedActions []struct {
		Action      string `json:"action"`
		DisplayName string `json:"display_name"`
	} `json:"denied_actions"`
}

// parser turns agy's stream into events and keeps what the final Result needs.
type parser struct {
	sessionID string
	announced bool
	// text collects an agent_response step's text_delta chunks until its DONE.
	text    map[int]*strings.Builder
	gotDone bool // a result line was seen
	res     resultBody
	// authRequired is set by a plain "Authentication required" line.
	authRequired bool
	// Per-step usage summed here: result.usage is cumulative over a resumed conversation.
	input, cached, output int64
	context               int64
}

func newParser() *parser {
	return &parser{text: map[int]*strings.Builder{}}
}

// parseLine handles one stdout line. Unknown lines become system events; parsing never fails.
func (p *parser) parseLine(line string) []harness.Event {
	var sl streamLine
	if err := json.Unmarshal([]byte(line), &sl); err != nil || sl.Event == "" {
		if strings.Contains(line, authRequiredText) {
			p.authRequired = true
			return p.attach([]harness.Event{event(domain.LogError, loginHint)})
		}
		return p.attach([]harness.Event{event(domain.LogSystem, harness.Truncate(line, maxRawChars))})
	}
	var events []harness.Event
	switch sl.Event {
	case "init":
		if sl.ConversationID != "" && sl.ConversationID != p.sessionID {
			p.sessionID = sl.ConversationID
			p.announced = false
		}
		events = append(events, event(domain.LogSystem, "session started (conversation "+sl.ConversationID+")"))
	case "step_update":
		if sl.StepUpdate != nil {
			events = p.stepEvents(sl.StepUpdate)
		}
	case "result":
		if sl.Result != nil {
			p.gotDone = true
			p.res = *sl.Result
			if p.sessionID == "" {
				p.sessionID = sl.Result.ConversationID
			}
			if sl.Result.Status == "ERROR" && sl.Result.Error != "" {
				events = append(events, event(domain.LogError, sl.Result.Error))
			}
		}
	default:
		events = append(events, event(domain.LogSystem, harness.Truncate(line, maxRawChars)))
	}
	return p.attach(events)
}

// attach puts the conversation ID on the first emitted event after it is first seen.
func (p *parser) attach(events []harness.Event) []harness.Event {
	if len(events) > 0 && !p.announced && p.sessionID != "" {
		events[0].SessionID = p.sessionID
		p.announced = true
	}
	return events
}

// stepEvents maps one step update. Assistant text is reported once per step, when it is done. A
// tool is a tool_use when it starts and a tool_result when it finishes or fails; agy has no tool
// id, so the step index pairs them.
func (p *parser) stepEvents(su *stepUpdate) []harness.Event {
	switch su.StepType {
	case "agent_response":
		b := p.text[su.StepIndex]
		if b == nil {
			b = &strings.Builder{}
			p.text[su.StepIndex] = b
		}
		b.WriteString(su.TextDelta)
		if su.State == "ACTIVE" {
			return nil
		}
		delete(p.text, su.StepIndex)
		var events []harness.Event
		if t := strings.TrimSpace(b.String()); t != "" {
			events = append(events, event(domain.LogText, t))
		}
		if u := su.Usage; u != nil {
			p.input += u.InputTokens + u.CacheReadTokens
			p.cached += u.CacheReadTokens
			p.output += u.OutputTokens
			// The last request's prompt, cached part included, is the context size.
			p.context = u.InputTokens + u.CacheReadTokens
			events = append(events, harness.Event{ContextTokens: p.context})
		}
		return events
	case "tool":
		id := fmt.Sprint(su.StepIndex)
		name := su.ToolName
		if su.ToolInfo != nil && name == "" {
			name = su.ToolInfo.Name
		}
		if su.State == "ACTIVE" {
			var params json.RawMessage
			if su.ToolInfo != nil {
				params = su.ToolInfo.Parameters
			}
			ev := event(domain.LogToolUse, name+": "+harness.Truncate(summarize(params), maxSummaryChars))
			ev.ToolID = id
			return []harness.Event{ev}
		}
		text := "ok"
		if ti := su.ToolInfo; ti != nil {
			switch {
			case ti.Error != nil:
				text = "error: " + ti.Error.Message
			case ti.Output != "":
				text = ti.Output
			}
		}
		if su.State == "ERROR" && text == "ok" {
			text = "error"
		}
		ev := event(domain.LogToolResult, harness.Truncate(text, maxOutputChars))
		ev.ToolID = id
		return []harness.Event{ev}
	}
	return nil
}

// summarize shows a tool call's most telling parameter: the command line or the path. Anything
// else is shown as its JSON.
func summarize(params json.RawMessage) string {
	var m map[string]any
	if json.Unmarshal(params, &m) == nil {
		for _, k := range []string{"CommandLine", "Path"} {
			if s, ok := m[k].(string); ok && s != "" {
				return s
			}
		}
	}
	return string(params)
}

// result builds the Result once the process has exited.
func (p *parser) result(exitCode int, stderrTail []string) harness.Result {
	res := harness.Result{
		SessionID:         p.sessionID,
		ExitCode:          exitCode,
		FinalText:         p.res.Response,
		InputTokens:       p.input,
		CachedInputTokens: p.cached,
		OutputTokens:      p.output,
		ContextTokens:     p.context,
		// A stream that ended with no result line did not finish.
		IsError: p.res.Status == "ERROR" || exitCode != 0 || !p.gotDone,
	}
	for _, d := range p.res.DeniedActions {
		res.Denials = append(res.Denials, fmt.Sprintf("%s (%s)", d.DisplayName, d.Action))
	}
	if p.authRequired {
		// A denial blocks the task: retrying cannot help until the owner signs in.
		res.IsError = true
		res.Denials = append(res.Denials, loginHint)
	}
	errText := p.res.Error
	if errText == "" && res.IsError && p.res.Response == "" && len(stderrTail) > 0 {
		errText = strings.Join(stderrTail, "\n")
	}
	if res.FinalText == "" {
		res.FinalText = errText
	}
	if res.IsError && errText != "" && harness.LooksRateLimited(errText) {
		res.RateLimit = &harness.RateLimit{
			ResetAt: harness.ResetFromText(errText, time.Now()),
			Message: harness.Truncate(errText, maxOutputChars),
		}
	}
	return res
}

func event(kind domain.LogKind, text string) harness.Event {
	return harness.Event{Kind: kind, Text: text}
}
