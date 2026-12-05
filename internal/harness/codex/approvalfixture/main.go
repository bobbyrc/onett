// Command approvalfixture is a deterministic fake for Codex app-server approval tests.
// Build it and set ONETT_APPROVAL_FIXTURE_DIR to a fresh directory before starting it as
// `codex app-server`. It writes transcript.jsonl and summary.json there, and creates
// accepted.marker only for the first matching accept before the configured expiry.
package main

import (
	"bufio"
	"encoding/json"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strconv"
	"strings"
)

const (
	fixtureDirEnv = "ONETT_APPROVAL_FIXTURE_DIR"
	nowEnv        = "ONETT_APPROVAL_FIXTURE_NOW_UNIX"
	expiresEnv    = "ONETT_APPROVAL_FIXTURE_EXPIRES_AT_UNIX"
	requestID     = "0"
	version       = "codex-cli 0.172.0"
)

type fixture struct {
	out           io.Writer
	dir           string
	requestID     json.RawMessage
	requestSent   bool
	turnStarted   bool
	replyCount    int
	markerMade    bool
	transcriptErr error
	threadID      string
	turnID        string
	now           int64
	expiresAt     int64
}

func main() { os.Exit(run(os.Args[1:], os.Stdin, os.Stdout)) }

func run(args []string, in io.Reader, out io.Writer) int {
	for _, arg := range args {
		if arg == "--version" {
			fmt.Fprintln(out, version)
			return 0
		}
	}
	if len(args) == 0 || args[0] != "app-server" {
		fmt.Fprintln(os.Stderr, "approvalfixture expects app-server")
		return 2
	}
	dir := os.Getenv(fixtureDirEnv)
	if dir == "" {
		fmt.Fprintln(os.Stderr, fixtureDirEnv, "must name a per-test directory")
		return 2
	}
	if err := os.MkdirAll(dir, 0o700); err != nil {
		fmt.Fprintln(os.Stderr, err)
		return 1
	}
	if markerExists(dir) {
		fmt.Fprintln(os.Stderr, "fixture directory already contains accepted.marker")
		return 2
	}
	f := &fixture{out: out, dir: dir, threadID: "approval-fixture-thread", turnID: "approval-fixture-turn"}
	if f.now, _ = strconv.ParseInt(os.Getenv(nowEnv), 10, 64); f.now == 0 {
		f.now = 1
	}
	if f.expiresAt, _ = strconv.ParseInt(os.Getenv(expiresEnv), 10, 64); f.expiresAt == 0 {
		f.expiresAt = f.now + 3600
	}
	if err := f.serve(in); err != nil {
		fmt.Fprintln(os.Stderr, err)
		return 1
	}
	if f.transcriptErr != nil {
		fmt.Fprintln(os.Stderr, f.transcriptErr)
		return 1
	}
	if err := f.writeSummary(); err != nil {
		fmt.Fprintln(os.Stderr, err)
		return 1
	}
	return 0
}

func (f *fixture) serve(in io.Reader) error {
	s := bufio.NewScanner(in)
	s.Buffer(make([]byte, 0, 4096), 1024*1024)
	for s.Scan() {
		line := append([]byte(nil), s.Bytes()...)
		var msg struct {
			ID     json.RawMessage `json:"id"`
			Method string          `json:"method"`
		}
		if json.Unmarshal(line, &msg) != nil {
			continue
		}
		if msg.Method == "" {
			if err := f.recordResponse(line); err != nil {
				return err
			}
			continue
		}
		switch msg.Method {
		case "initialize":
			f.send(map[string]any{"id": msg.ID, "result": map[string]any{"userAgent": "approvalfixture/0.172.0"}})
		case "thread/start":
			f.send(map[string]any{"id": msg.ID, "result": map[string]any{"thread": map[string]string{"id": f.threadID}}})
		case "turn/start":
			if f.turnStarted {
				f.send(map[string]any{"id": msg.ID, "error": map[string]any{"code": -32600, "message": "approval fixture supports one turn"}})
				continue
			}
			f.turnStarted = true
			f.send(map[string]any{"id": msg.ID, "result": map[string]any{"turn": map[string]any{"id": f.turnID, "status": "inProgress"}}})
			f.send(map[string]any{"method": "turn/started", "params": map[string]any{"threadId": f.threadID, "turn": map[string]string{"id": f.turnID}}})
			f.send(map[string]any{"method": "item/started", "params": map[string]any{
				"threadId": f.threadID, "turnId": f.turnID,
				"item": map[string]any{"type": "commandExecution", "id": "approval-fixture-command", "command": "printf approved > approval-marker", "cwd": "/approval-fixture", "status": "inProgress"},
			}})
			if err := f.sendApproval(); err != nil {
				return err
			}
		}
	}
	return s.Err()
}

func (f *fixture) sendApproval() error {
	request := map[string]any{
		"id": json.RawMessage(requestID), "method": "item/commandExecution/requestApproval",
		"params": map[string]any{
			"kind": "command", "threadId": f.threadID, "turnId": f.turnID,
			"itemId": "approval-fixture-command", "command": "printf approved > approval-marker",
			"cwd": "/approval-fixture", "reason": "Create the fixture marker?",
		},
	}
	requestRaw, _ := json.Marshal(request)
	var envelope struct {
		ID json.RawMessage `json:"id"`
	}
	_ = json.Unmarshal(requestRaw, &envelope)
	f.requestID = envelope.ID
	f.requestSent = true
	if err := f.appendTranscript(requestRaw); err != nil {
		return err
	}
	if err := f.writeSummary(); err != nil {
		return fmt.Errorf("publish approval baseline: %w", err)
	}
	f.sendRaw(requestRaw)
	return nil
}

func (f *fixture) recordResponse(line []byte) error {
	var response struct {
		ID     json.RawMessage `json:"id"`
		Result struct {
			Decision string `json:"decision"`
		} `json:"result"`
	}
	if json.Unmarshal(line, &response) != nil || !f.requestSent || len(response.ID) == 0 || string(response.ID) != string(f.requestID) {
		return nil
	}
	if err := f.appendTranscript(line); err != nil {
		return err
	}
	f.replyCount++
	now, err := f.currentTime()
	if err != nil {
		return err
	}
	accepted := response.Result.Decision == "accept" && now < f.expiresAt && f.replyCount == 1
	if accepted {
		file, err := os.OpenFile(filepath.Join(f.dir, "accepted.marker"), os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0o600)
		if err != nil {
			return fmt.Errorf("create accepted marker: %w", err)
		}
		if _, err = file.WriteString("accepted\n"); err != nil {
			_ = file.Close()
			return fmt.Errorf("write accepted marker: %w", err)
		}
		if err = file.Close(); err != nil {
			return fmt.Errorf("close accepted marker: %w", err)
		}
		f.markerMade = true
	}
	if err := f.writeSummary(); err != nil {
		return err
	}
	if f.replyCount == 1 {
		f.completeTurn(accepted)
	}
	return nil
}

// currentTime reads clock.unix for a test that advances expiry while the request is pending.
func (f *fixture) currentTime() (int64, error) {
	b, err := os.ReadFile(filepath.Join(f.dir, "clock.unix"))
	if os.IsNotExist(err) {
		return f.now, nil
	}
	if err != nil {
		return 0, fmt.Errorf("read fixture clock: %w", err)
	}
	now, err := strconv.ParseInt(strings.TrimSpace(string(b)), 10, 64)
	if err != nil {
		return 0, fmt.Errorf("parse fixture clock: %w", err)
	}
	return now, nil
}

func (f *fixture) completeTurn(accepted bool) {
	f.send(map[string]any{"method": "serverRequest/resolved", "params": map[string]any{
		"threadId": f.threadID, "requestId": json.RawMessage(requestID),
	}})
	status := "declined"
	if accepted {
		status = "completed"
	}
	f.send(map[string]any{"method": "item/completed", "params": map[string]any{
		"threadId": f.threadID, "turnId": f.turnID,
		"item": map[string]any{"type": "commandExecution", "id": "approval-fixture-command", "status": status},
	}})
	f.send(map[string]any{"method": "item/completed", "params": map[string]any{
		"threadId": f.threadID, "turnId": f.turnID,
		"item": map[string]any{"type": "agentMessage", "id": "approval-fixture-message", "text": "approval fixture complete", "phase": "final_answer"},
	}})
	f.send(map[string]any{"method": "turn/completed", "params": map[string]any{
		"threadId": f.threadID, "turn": map[string]any{"id": f.turnID, "status": "completed"},
	}})
}

func (f *fixture) appendTranscript(line []byte) error {
	file, err := os.OpenFile(filepath.Join(f.dir, "transcript.jsonl"), os.O_WRONLY|os.O_CREATE|os.O_APPEND, 0o600)
	if err != nil {
		return fmt.Errorf("open fixture transcript: %w", err)
	}
	if _, err = file.Write(append(append([]byte(nil), line...), '\n')); err != nil {
		_ = file.Close()
		return fmt.Errorf("append fixture transcript: %w", err)
	}
	if err = file.Close(); err != nil {
		return fmt.Errorf("close fixture transcript: %w", err)
	}
	return nil
}

func (f *fixture) writeSummary() error {
	return writeJSON(filepath.Join(f.dir, "summary.json"), map[string]any{
		"reply_count": f.replyCount, "marker_created": f.markerMade,
		"request_id": json.RawMessage(requestID), "expires_at_unix": f.expiresAt, "now_unix": f.now,
	})
}

func (f *fixture) send(value any) {
	line, _ := json.Marshal(value)
	f.sendRaw(line)
}

func (f *fixture) sendRaw(line []byte) { _, _ = fmt.Fprintf(f.out, "%s\n", line) }

func markerExists(dir string) bool {
	_, err := os.Stat(filepath.Join(dir, "accepted.marker"))
	return err == nil
}

func writeJSON(path string, value any) error {
	data, err := json.MarshalIndent(value, "", "  ")
	if err != nil {
		return err
	}
	data = append(data, '\n')
	tmp, err := os.CreateTemp(filepath.Dir(path), ".summary-*.tmp")
	if err != nil {
		return err
	}
	tmpName := tmp.Name()
	defer os.Remove(tmpName)
	if err := tmp.Chmod(0o600); err != nil {
		_ = tmp.Close()
		return err
	}
	if _, err := tmp.Write(data); err != nil {
		_ = tmp.Close()
		return err
	}
	if err := tmp.Close(); err != nil {
		return err
	}
	return os.Rename(tmpName, path)
}
