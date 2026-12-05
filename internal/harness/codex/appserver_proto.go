package codex

import (
	"encoding/json"
	"fmt"
	"strconv"
	"strings"
)

// The wire layer of `codex app-server`: JSON-RPC over stdio, one JSON object per line and no
// "jsonrpc" field. Onett decodes only the fields it uses, so a field the server adds costs
// nothing; a field it removes or renames is what docs/design/codex-app-server.md's schema lock is
// for.

// rpcID is a JSON-RPC id exactly as it appeared on the wire: a string for ours, a number for the
// server's. Server request ids are echoed back verbatim.
type rpcID = json.RawMessage

// rpcMsg is any one line from the server. A line with Method and ID is a server request; Method
// without ID a notification; ID without Method a response (Result or Error).
type rpcMsg struct {
	ID     rpcID           `json:"id,omitempty"`
	Method string          `json:"method,omitempty"`
	Params json.RawMessage `json:"params,omitempty"`
	Result json.RawMessage `json:"result,omitempty"`
	Error  *rpcError       `json:"error,omitempty"`
	// EmittedAtMs is the server's clock (unix milliseconds) on a notification. The heartbeat
	// throttle reads it instead of the wall clock, so replaying an old log behaves as it did live.
	EmittedAtMs int64 `json:"emittedAtMs,omitempty"`
}

type rpcError struct {
	Code    int    `json:"code"`
	Message string `json:"message"`
}

// JSON-RPC error codes onett sends.
const codeMethodNotFound = -32601

// Our request ids are "<kind>-<n>", n increasing. The kind is how a replay (which sees only the
// responses) knows what a result answers.
const (
	idInit      = "i" // initialize
	idThread    = "t" // thread/start or thread/resume
	idTurn      = "u" // turn/start
	idSteer     = "s" // turn/steer
	idInterrupt = "x" // turn/interrupt
	idLimits    = "r" // account/rateLimits/read
)

// reqID formats our request id of the given kind.
func reqID(kind string, n int) string { return kind + "-" + strconv.Itoa(n) }

// parseReqID splits one of our response ids ("u-3", sent as a JSON string) into kind and number.
// ok is false for a number (the server's own id space) or any other shape.
func parseReqID(id rpcID) (kind string, n int, ok bool) {
	var s string
	if json.Unmarshal(id, &s) != nil {
		return "", 0, false
	}
	k, num, found := strings.Cut(s, "-")
	if !found || k == "" {
		return "", 0, false
	}
	n, err := strconv.Atoi(num)
	if err != nil {
		return "", 0, false
	}
	return k, n, true
}

// Outgoing messages. Each encode function returns one whole, newline-terminated line.

func encodeRequest(id, method string, params any) ([]byte, error) {
	return encodeLine(struct {
		ID     string `json:"id"`
		Method string `json:"method"`
		Params any    `json:"params,omitempty"`
	}{id, method, params})
}

func encodeNotification(method string, params any) ([]byte, error) {
	return encodeLine(struct {
		Method string `json:"method"`
		Params any    `json:"params,omitempty"`
	}{method, params})
}

// encodeResponse answers a server request, echoing its id as the server sent it.
func encodeResponse(id rpcID, result any) ([]byte, error) {
	return encodeLine(struct {
		ID     rpcID `json:"id"`
		Result any   `json:"result"`
	}{id, result})
}

// encodeError answers a server request with a JSON-RPC error.
func encodeError(id rpcID, code int, message string) ([]byte, error) {
	return encodeLine(struct {
		ID    rpcID    `json:"id"`
		Error rpcError `json:"error"`
	}{id, rpcError{code, message}})
}

func encodeLine(v any) ([]byte, error) {
	b, err := json.Marshal(v)
	if err != nil {
		return nil, fmt.Errorf("app-server: encode message: %w", err)
	}
	return append(b, '\n'), nil
}

// Request parameters, with the field names the design froze.

type clientInfo struct {
	Name    string `json:"name"`
	Version string `json:"version"`
}

type initializeParams struct {
	ClientInfo clientInfo `json:"clientInfo"`
}

type textInput struct {
	Type string `json:"type"`
	Text string `json:"text"`
}

func textInputs(text string) []textInput { return []textInput{{Type: "text", Text: text}} }

// userInput is one item of a turn's input: text, or a localImage the server reads from path (the
// app-server's counterpart of exec's -i). Only the fields of its own type are set.
type userInput struct {
	Type string `json:"type"`
	Text string `json:"text,omitempty"`
	Path string `json:"path,omitempty"`
}

// turnInputs is the prompt as a text item followed by one localImage item per image path.
func turnInputs(text string, images []string) []userInput {
	in := []userInput{{Type: "text", Text: text}}
	for _, img := range images {
		in = append(in, userInput{Type: "localImage", Path: img})
	}
	return in
}

type threadStartParams struct {
	Cwd                   string `json:"cwd"`
	Model                 string `json:"model,omitempty"`
	ApprovalPolicy        string `json:"approvalPolicy"`
	ApprovalsReviewer     string `json:"approvalsReviewer"`
	Sandbox               string `json:"sandbox"`
	DeveloperInstructions string `json:"developerInstructions,omitempty"`
	ServiceName           string `json:"serviceName"`
	// Config overrides config.toml keys for this thread; set only for an isolated harness.
	Config map[string]any `json:"config,omitempty"`
}

type threadResumeParams struct {
	ThreadID          string `json:"threadId"`
	Cwd               string `json:"cwd"`
	ApprovalPolicy    string `json:"approvalPolicy"`
	ApprovalsReviewer string `json:"approvalsReviewer"`
	Sandbox           string `json:"sandbox"`
	ExcludeTurns      bool   `json:"excludeTurns"`
}

type turnStartParams struct {
	ThreadID       string        `json:"threadId"`
	Input          []userInput   `json:"input"`
	Model          string        `json:"model,omitempty"`
	Effort         string        `json:"effort,omitempty"`
	ApprovalPolicy string        `json:"approvalPolicy"`
	SandboxPolicy  sandboxPolicy `json:"sandboxPolicy"`
	Cwd            string        `json:"cwd"`
}

type turnSteerParams struct {
	ThreadID       string      `json:"threadId"`
	ExpectedTurnID string      `json:"expectedTurnId"`
	Input          []textInput `json:"input"`
}

// Server messages, decoded only as far as the client reads them.

type threadResult struct {
	Thread struct {
		ID string `json:"id"`
	} `json:"thread"`
}

type turnResult struct {
	Turn struct {
		ID string `json:"id"`
	} `json:"turn"`
}

type initializeResult struct {
	UserAgent string `json:"userAgent"`
}

// turnNotification is the params of turn/started and turn/completed.
type turnNotification struct {
	ThreadID string `json:"threadId"`
	Turn     struct {
		ID     string     `json:"id"`
		Status string     `json:"status"`
		Error  *turnError `json:"error"`
	} `json:"turn"`
}

// itemNotification is the params of item/started and item/completed.
type itemNotification struct {
	Item     json.RawMessage `json:"item"`
	TurnID   string          `json:"turnId"`
	ThreadID string          `json:"threadId"`
}

// deltaNotification is the params of the streaming notifications (item/agentMessage/delta and
// its siblings): all that matters is which item is still producing output.
type deltaNotification struct {
	ItemID string `json:"itemId"`
}

// appTokens is one breakdown in thread/tokenUsage/updated. InputTokens includes
// CachedInputTokens, as in the exec stream.
type appTokens struct {
	InputTokens           int64 `json:"inputTokens"`
	CachedInputTokens     int64 `json:"cachedInputTokens"`
	CacheWriteInputTokens int64 `json:"cacheWriteInputTokens"`
	OutputTokens          int64 `json:"outputTokens"`
}

// counts converts to the rollout reader's type so both paths share one subtraction.
func (a appTokens) counts() tokenCounts {
	return tokenCounts{Input: a.InputTokens, Cached: a.CachedInputTokens, CacheWrite: a.CacheWriteInputTokens, Output: a.OutputTokens}
}

type tokenUsageNotification struct {
	TurnID     string `json:"turnId"`
	TokenUsage struct {
		Total              appTokens `json:"total"`
		Last               appTokens `json:"last"`
		ModelContextWindow *int64    `json:"modelContextWindow"`
	} `json:"tokenUsage"`
}
