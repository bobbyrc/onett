package codex

import (
	"bufio"
	"bytes"
	"encoding/json"
	"io"
	"os"
	"path/filepath"
	"strings"
)

// `codex exec --json` does not print the model's context window on stdout. Codex does write it
// to the session's rollout file ($CODEX_HOME/sessions/YYYY/MM/DD/rollout-<time>-<thread>.jsonl)
// as an event_msg of type token_count, in info.model_context_window, so the harness reads it
// from there once the run has ended. Any failure just leaves the window unknown.

// rolloutWindow returns the last model_context_window in a rollout stream, or 0.
func rolloutWindow(r io.Reader) int64 {
	var window int64
	sc := bufio.NewScanner(r)
	sc.Buffer(make([]byte, 0, 64*1024), 16*1024*1024)
	for sc.Scan() {
		line := sc.Bytes()
		// The file holds large prompts and tool output; skip lines that cannot match cheaply.
		if !bytes.Contains(line, []byte("model_context_window")) {
			continue
		}
		var l struct {
			Type    string `json:"type"`
			Payload struct {
				Type string `json:"type"`
				Info *struct {
					Window int64 `json:"model_context_window"`
				} `json:"info"`
			} `json:"payload"`
		}
		if json.Unmarshal(line, &l) != nil || l.Type != "event_msg" || l.Payload.Type != "token_count" {
			continue
		}
		if l.Payload.Info != nil && l.Payload.Info.Window > 0 {
			window = l.Payload.Info.Window
		}
	}
	return window
}

// tokenCounts is one total_token_usage or last_token_usage object in a token_count event.
type tokenCounts struct {
	Input      int64 `json:"input_tokens"`
	Cached     int64 `json:"cached_input_tokens"`
	CacheWrite int64 `json:"cache_write_input_tokens"`
	Output     int64 `json:"output_tokens"`
}

func (a tokenCounts) minus(b tokenCounts) tokenCounts {
	return tokenCounts{a.Input - b.Input, a.Cached - b.Cached, a.CacheWrite - b.CacheWrite, a.Output - b.Output}
}

// rolloutUsage is what the rollout says about the last turn in it.
type rolloutUsage struct {
	// Turn is this turn's own usage: the thread's running total at the end minus the total
	// when the turn started, so a resumed thread's earlier turns are not counted again.
	Turn tokenCounts
	// Context is the last model request's prompt size (last_token_usage.input_tokens).
	Context int64
}

// rolloutTurnUsage reads token_count events from a rollout stream. stdout's turn.completed
// usage is the thread's running total, not the turn's, so the rollout is the only place that
// has the per-request prompt size and the total before the turn. ok is false when the stream
// holds no token_count with usage.
func rolloutTurnUsage(r io.Reader) (u rolloutUsage, ok bool) {
	var total, base tokenCounts
	sc := bufio.NewScanner(r)
	sc.Buffer(make([]byte, 0, 64*1024), 16*1024*1024)
	for sc.Scan() {
		line := sc.Bytes()
		if !bytes.Contains(line, []byte(`"token_count"`)) && !bytes.Contains(line, []byte(`"task_started"`)) && !bytes.Contains(line, []byte(`"turn_started"`)) {
			continue
		}
		var l struct {
			Type    string `json:"type"`
			Payload struct {
				Type string `json:"type"`
				Info *struct {
					Total *tokenCounts `json:"total_token_usage"`
					Last  *tokenCounts `json:"last_token_usage"`
				} `json:"info"`
			} `json:"payload"`
		}
		if json.Unmarshal(line, &l) != nil || l.Type != "event_msg" {
			continue
		}
		switch l.Payload.Type {
		case "task_started", "turn_started":
			base = total // a new turn: what the thread had used so far is not this turn's
		case "token_count":
			if l.Payload.Info == nil || l.Payload.Info.Total == nil {
				continue
			}
			total, ok = *l.Payload.Info.Total, true
			if l.Payload.Info.Last != nil {
				u.Context = l.Payload.Info.Last.Input
			}
		}
	}
	u.Turn = total.minus(base)
	return u, ok
}

// rolloutPath finds the rollout file of thread sessionID under codexHome (default ~/.codex),
// or returns "".
func rolloutPath(codexHome, sessionID string) string {
	if sessionID == "" || strings.ContainsAny(sessionID, `/\*?[`) {
		return ""
	}
	if codexHome == "" {
		home, err := os.UserHomeDir()
		if err != nil {
			return ""
		}
		codexHome = filepath.Join(home, ".codex")
	}
	matches, err := filepath.Glob(filepath.Join(codexHome, "sessions", "*", "*", "*", "rollout-*-"+sessionID+".jsonl"))
	if err != nil || len(matches) == 0 {
		return ""
	}
	return matches[len(matches)-1]
}

// sessionRolloutUsage reads the usage of the last turn of thread sessionID from its rollout.
func sessionRolloutUsage(codexHome, sessionID string) (rolloutUsage, bool) {
	f, err := os.Open(rolloutPath(codexHome, sessionID))
	if err != nil {
		return rolloutUsage{}, false
	}
	defer f.Close()
	return rolloutTurnUsage(f)
}

// sessionContextWindow finds the rollout file of thread sessionID under codexHome (default
// ~/.codex) and returns the context window it records, or 0.
func sessionContextWindow(codexHome, sessionID string) int64 {
	f, err := os.Open(rolloutPath(codexHome, sessionID))
	if err != nil {
		return 0
	}
	defer f.Close()
	return rolloutWindow(f)
}
