package codex

import (
	"encoding/json"
	"regexp"
	"strings"
	"time"

	"github.com/bobbyrc/onett/internal/domain"
	"github.com/bobbyrc/onett/internal/harness"
)

// turnError is the error a failed turn carries (TurnError in the schema), and the error half of an
// `error` notification. CodexErrorInfo is a bare string for most kinds and a one-key object for the
// ones with details, so it stays raw until errorKind reads it.
type turnError struct {
	Message        string          `json:"message"`
	CodexErrorInfo json.RawMessage `json:"codexErrorInfo"`
}

// errorNotification is the params of an `error` notification.
type errorNotification struct {
	Error     turnError `json:"error"`
	WillRetry bool      `json:"willRetry"`
}

// rateWindow is one RateLimitWindow of a snapshot; resetsAt is unix seconds.
type rateWindow struct {
	UsedPercent int    `json:"usedPercent"`
	ResetsAt    *int64 `json:"resetsAt"`
}

// rateSnapshot is what the session keeps of account/rateLimits/updated. The server sends sparse
// updates, so a window that is absent from one is kept from the one before.
type rateSnapshot struct {
	Primary     *rateWindow
	Secondary   *rateWindow
	ReachedType string // rateLimitReachedType, "" when null
}

// noteRateLimits folds an account/rateLimits/updated into the snapshot. It makes no event.
func (s *appSession) noteRateLimits(params json.RawMessage) {
	var n struct {
		RateLimits struct {
			Primary     *rateWindow `json:"primary"`
			Secondary   *rateWindow `json:"secondary"`
			ReachedType *string     `json:"rateLimitReachedType"`
		} `json:"rateLimits"`
	}
	if json.Unmarshal(params, &n) != nil {
		return
	}
	r := n.RateLimits
	if r.Primary != nil {
		s.limits.Primary = r.Primary
	}
	if r.Secondary != nil {
		s.limits.Secondary = r.Secondary
	}
	// The reached type is the one field that is meaningful when null: the limit lifted.
	s.limits.ReachedType = ""
	if r.ReachedType != nil {
		s.limits.ReachedType = *r.ReachedType
	}
}

// onErrorNotification handles an `error` notification. One the server will retry is progress, not
// failure, and a recovered turn's result must not mention it. Any other is logged and remembered,
// in case the turn's own error is missing from turn/completed.
func (s *appSession) onErrorNotification(m rpcMsg, line string) []harness.Event {
	var n errorNotification
	if json.Unmarshal(m.Params, &n) != nil {
		return []harness.Event{event(domain.LogSystem, harness.Truncate(line, maxRawChars))}
	}
	if n.WillRetry {
		return []harness.Event{event(domain.LogSystem, "retrying: "+n.Error.Message)}
	}
	e := n.Error
	s.lastErr = &e
	return []harness.Event{event(domain.LogError, n.Error.Message)}
}

// errorKind is the name of a codexErrorInfo value: the string itself, or the key of the object.
func errorKind(raw json.RawMessage) string {
	var name string
	if json.Unmarshal(raw, &name) == nil {
		return name
	}
	var obj map[string]json.RawMessage
	if json.Unmarshal(raw, &obj) == nil {
		for k := range obj {
			return k
		}
	}
	return ""
}

// limitKinds are the codexErrorInfo values that mean a subscription, rate or spend limit stopped
// the turn. Other budget or policy values (sessionBudgetExceeded, contextWindowExceeded) are
// failures of the work, not limits to wait out.
var limitKinds = map[string]bool{
	"usageLimitExceeded":             true,
	"rateLimitExceeded":              true,
	"apiKeySpendLimitExceeded":       true,
	"projectSpendLimitExceeded":      true,
	"organizationSpendLimitExceeded": true,
}

// loggedOutText reads like a logged-out CLI whose server error carries no codexErrorInfo.
var loggedOutText = regexp.MustCompile(`(?i)401 unauthorized|not logged in|logged out|log ?in again|sign ?in again|please (?:log|sign) ?in`)

// authFailureText is what engine/heartbeat.go's isAuthFailureText recognises for Codex.
const authFailureText = "unexpected status 401 Unauthorized: Missing bearer or basic authentication in header"

// failedTurn applies a failed turn's error to its result: the auth failure the heartbeat
// recognises, or the RateLimit the engine holds the harness for. A nil e is an error that never
// reached us; the result then stays a plain failure.
func (s *appSession) failedTurn(res *harness.Result, e *turnError) {
	if e == nil {
		return
	}
	kind := errorKind(e.CodexErrorInfo)
	if kind == "unauthorized" || loggedOutText.MatchString(e.Message) {
		res.FinalText = authFailureMessage(e.Message)
		return
	}
	msg := e.Message
	if !limitKinds[kind] && !harness.LooksRateLimited(msg) && s.limits.ReachedType == "" {
		return
	}
	if msg == "" {
		msg = "rate limit reached"
		if s.limits.ReachedType != "" {
			msg += " (" + s.limits.ReachedType + ")"
		}
	}
	res.RateLimit = &harness.RateLimit{ResetAt: s.limitReset(msg), Message: harness.Truncate(msg, maxOutputChars)}
}

// authFailureMessage is msg with the 401 text the heartbeat looks for. The server's own words are
// kept when they already carry it, and kept in brackets when they do not.
func authFailureMessage(msg string) string {
	if isAuthText(msg) {
		return msg
	}
	if msg == "" {
		return authFailureText
	}
	return authFailureText + " (" + msg + ")"
}

// isAuthText mirrors engine.isAuthFailureText for Codex's side; the engine owns the real check.
func isAuthText(s string) bool {
	return strings.Contains(s, "401 Unauthorized") && strings.Contains(s, "Missing bearer")
}

// limitReset is when the limit lifts: the latest reset of a window that is full, else what the
// message says, else the zero time (the engine then holds for its default).
func (s *appSession) limitReset(msg string) time.Time {
	now := s.now()
	var latest time.Time
	for _, w := range []*rateWindow{s.limits.Primary, s.limits.Secondary} {
		if w == nil || w.UsedPercent < 100 || w.ResetsAt == nil {
			continue
		}
		if at := time.Unix(*w.ResetsAt, 0); at.After(now) && at.After(latest) {
			latest = at
		}
	}
	if !latest.IsZero() {
		return latest
	}
	return harness.ResetFromText(msg, now)
}
