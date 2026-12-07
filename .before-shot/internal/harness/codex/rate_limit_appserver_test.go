package codex

import (
	"encoding/json"
	"fmt"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/bobbyrc/onett/internal/domain"
	"github.com/bobbyrc/onett/internal/harness"
)

// These tests pin how app-server failures reach harness.Result.RateLimit, so engine/hold.go holds
// the harness exactly as it does for the exec parser. The traffic is built from the generated
// schema (codex-cli 0.172.0), not recorded: no real usage-limit failure could be triggered.

func limitSession() *appSession {
	s := newAppSession(harness.Config{}, testSpec())
	s.state, s.turnID, s.threadID = stTurn, "tu", "th"
	return s
}

func feedLine(t *testing.T, s *appSession, line string) []harness.Event {
	t.Helper()
	evs, reply := s.respond(line, false)
	assert.Empty(t, reply)
	return evs
}

// failTurn completes the turn as failed with a TurnError carrying info (raw JSON, "" for none).
func failTurn(t *testing.T, s *appSession, msg, info string) harness.Result {
	t.Helper()
	i := `null`
	if info != "" {
		i = info
	}
	m, err := json.Marshal(msg)
	require.NoError(t, err)
	evs := feedLine(t, s, fmt.Sprintf(`{"method":"turn/completed","params":{"threadId":"th","turn":{"id":"tu","status":"failed","error":{"message":%s,"codexErrorInfo":%s}}}}`, m, i))
	require.Len(t, evs, 1)
	require.NotNil(t, evs[0].TurnResult)
	return *evs[0].TurnResult
}

// execOutcome is what the exec parser makes of a turn that failed with msg.
func execOutcome(t *testing.T, msg string) harness.Result {
	t.Helper()
	m, _ := json.Marshal(msg)
	p := newParser()
	p.parseLine(`{"type":"turn.started"}`)
	p.parseLine(`{"type":"error","message":` + string(m) + `}`)
	p.parseLine(`{"type":"turn.failed","error":{"message":` + string(m) + `}}`)
	return p.result(1, nil)
}

func TestAppServerFailedTurnPerErrorInfo(t *testing.T) {
	const withDelay = "You've hit your usage limit. Upgrade to Pro or try again in 2 hours 5 minutes."
	const noTime = "429 Too Many Requests"
	cases := []struct {
		info  string
		msg   string
		limit bool
	}{
		{`"usageLimitExceeded"`, withDelay, true},
		{`"rateLimitExceeded"`, noTime, true},
		{`"apiKeySpendLimitExceeded"`, "spend limit reached; try again in 30 minutes", true},
		{`"projectSpendLimitExceeded"`, "project spend limit reached", true},
		{`"organizationSpendLimitExceeded"`, "organization spend limit reached", true},
		// A limit worded like one without the structured value is still a limit, as in exec.
		{`"other"`, withDelay, true},
		{``, noTime, true},
		{`"contextWindowExceeded"`, "context window exceeded", false},
		{`"sessionBudgetExceeded"`, "session budget exceeded", false},
		{`"serverOverloaded"`, "server overloaded", false},
		{`"badRequest"`, "bad request", false},
		{`{"httpConnectionFailed":{"httpStatusCode":502}}`, "connection failed", false},
	}
	for _, c := range cases {
		t.Run(c.info+"/"+c.msg, func(t *testing.T) {
			before := time.Now()
			got := failTurn(t, limitSession(), c.msg, c.info)
			assert.True(t, got.IsError)
			if !c.limit {
				assert.Nil(t, got.RateLimit)
				assert.Nil(t, execOutcome(t, c.msg).RateLimit)
				return
			}
			require.NotNil(t, got.RateLimit)
			want := execOutcome(t, c.msg).RateLimit
			if want != nil { // exec never sees the structured values, only the text
				assert.Equal(t, want.Message, got.RateLimit.Message)
				if want.ResetAt.IsZero() {
					assert.True(t, got.RateLimit.ResetAt.IsZero())
				} else {
					assert.WithinDuration(t, want.ResetAt, got.RateLimit.ResetAt, 5*time.Second)
				}
			}
			assert.Equal(t, c.msg, got.RateLimit.Message)
			assert.False(t, got.RateLimit.ResetAt.Before(before) && !got.RateLimit.ResetAt.IsZero())
		})
	}
}

func TestAppServerRateLimitSnapshotSetsResetAndReason(t *testing.T) {
	s := limitSession()
	now := time.Unix(1_800_000_000, 0)
	s.now = func() time.Time { return now }
	soon, later := now.Add(time.Hour).Unix(), now.Add(48*time.Hour).Unix()
	feedLine(t, s, fmt.Sprintf(`{"method":"account/rateLimits/updated","params":{"rateLimits":{"limitId":"codex","primary":{"usedPercent":100,"windowDurationMins":300,"resetsAt":%d},"secondary":{"usedPercent":100,"resetsAt":%d},"rateLimitReachedType":"rate_limit_reached"}}}`, soon, later))
	// A sparse update that leaves the windows out keeps them.
	feedLine(t, s, `{"method":"account/rateLimits/updated","params":{"rateLimits":{"rateLimitReachedType":"rate_limit_reached"}}}`)

	// The error text names no limit and carries no structured value: the snapshot alone says so.
	got := failTurn(t, s, "stream closed", "")
	require.NotNil(t, got.RateLimit)
	assert.Equal(t, time.Unix(later, 0), got.RateLimit.ResetAt, "the latest reset of a full window")
	assert.Equal(t, "stream closed", got.RateLimit.Message)
}

func TestAppServerWindowBelowFullDoesNotSetReset(t *testing.T) {
	s := limitSession()
	now := time.Unix(1_800_000_000, 0)
	s.now = func() time.Time { return now }
	feedLine(t, s, fmt.Sprintf(`{"method":"account/rateLimits/updated","params":{"rateLimits":{"primary":{"usedPercent":60,"resetsAt":%d}}}}`, now.Add(time.Hour).Unix()))
	got := failTurn(t, s, "You've hit your usage limit.", `"usageLimitExceeded"`)
	require.NotNil(t, got.RateLimit)
	assert.True(t, got.RateLimit.ResetAt.IsZero())
}

func TestAppServerLimitLiftedByLaterSnapshot(t *testing.T) {
	s := limitSession()
	feedLine(t, s, `{"method":"account/rateLimits/updated","params":{"rateLimits":{"rateLimitReachedType":"rate_limit_reached"}}}`)
	feedLine(t, s, `{"method":"account/rateLimits/updated","params":{"rateLimits":{"rateLimitReachedType":null}}}`)
	assert.Nil(t, failTurn(t, s, "model exploded", "").RateLimit)
}

func TestAppServerPastResetIsIgnored(t *testing.T) {
	s := limitSession()
	now := time.Unix(1_800_000_000, 0)
	s.now = func() time.Time { return now }
	feedLine(t, s, fmt.Sprintf(`{"method":"account/rateLimits/updated","params":{"rateLimits":{"primary":{"usedPercent":100,"resetsAt":%d}}}}`, now.Add(-time.Hour).Unix()))
	got := failTurn(t, s, "usage limit; try again in 10 minutes", `"usageLimitExceeded"`)
	require.NotNil(t, got.RateLimit)
	assert.WithinDuration(t, now.Add(10*time.Minute), got.RateLimit.ResetAt, time.Second)
}

func TestAppServerWillRetryErrorIsNotAFailure(t *testing.T) {
	s := limitSession()
	evs := feedLine(t, s, `{"method":"error","params":{"error":{"message":"Reconnecting... 2/5","codexErrorInfo":{"responseStreamDisconnected":{"httpStatusCode":null}}},"willRetry":true,"threadId":"th","turnId":"tu"}}`)
	require.Len(t, evs, 1)
	assert.Equal(t, domain.LogSystem, evs[0].Kind)
	assert.Equal(t, "retrying: Reconnecting... 2/5", evs[0].Text)

	// A limit message the server is retrying is no limit hit once the turn then completes.
	feedLine(t, s, `{"method":"error","params":{"error":{"message":"rate limit, retrying"},"willRetry":true,"threadId":"th","turnId":"tu"}}`)
	evs = feedLine(t, s, `{"method":"turn/completed","params":{"threadId":"th","turn":{"id":"tu","status":"completed"}}}`)
	res := evs[len(evs)-1].TurnResult
	require.NotNil(t, res)
	assert.False(t, res.IsError)
	assert.Nil(t, res.RateLimit)
}

func TestAppServerFinalErrorIsLoggedAndBacksUpTurnError(t *testing.T) {
	s := limitSession()
	evs := feedLine(t, s, `{"method":"error","params":{"error":{"message":"You've hit your usage limit. try again in 30 minutes","codexErrorInfo":"usageLimitExceeded"},"willRetry":false,"threadId":"th","turnId":"tu"}}`)
	require.Len(t, evs, 1)
	assert.Equal(t, domain.LogError, evs[0].Kind)

	// turn/completed carries no error object: the remembered one stands in.
	evs = feedLine(t, s, `{"method":"turn/completed","params":{"threadId":"th","turn":{"id":"tu","status":"failed","error":null}}}`)
	res := evs[len(evs)-1].TurnResult
	require.NotNil(t, res)
	assert.True(t, res.IsError)
	assert.Contains(t, res.FinalText, "usage limit")
	require.NotNil(t, res.RateLimit)
	assert.False(t, res.RateLimit.ResetAt.IsZero())
}

func TestAppServerUnauthorizedIsAnAuthFailure(t *testing.T) {
	const wire = "unexpected status 401 Unauthorized: Missing bearer or basic authentication in header"
	for name, c := range map[string]struct{ msg, info string }{
		"structured":         {"Unauthorized", `"unauthorized"`},
		"401 text only":      {wire, ``},
		"already recognised": {wire, `"unauthorized"`},
		"logged out":         {"Not logged in. Please log in again.", ``},
	} {
		t.Run(name, func(t *testing.T) {
			got := failTurn(t, limitSession(), c.msg, c.info)
			assert.True(t, got.IsError)
			assert.Nil(t, got.RateLimit)
			assert.Contains(t, got.FinalText, "401 Unauthorized")
			assert.Contains(t, got.FinalText, "Missing bearer")
		})
	}
	// The server's own words are not rewritten when they already carry the 401.
	assert.Equal(t, wire, failTurn(t, limitSession(), wire, `"unauthorized"`).FinalText)
}
