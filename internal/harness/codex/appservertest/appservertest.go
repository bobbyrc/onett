// Package appservertest is a scripted stand-in for `codex app-server`, for tests that run the
// codex harness against a real child process. A test binary calls Main from its TestMain when it
// is started as the fake (the same re-exec trick as package shimtest), and points the harness's
// command at os.Args[0].
//
// It speaks the part of the JSON-RPC protocol the client uses (initialize, thread/start,
// thread/resume, turn/start, turn/steer) and answers by request id. What a turn does is chosen by
// keywords in the prompt:
//
//	slow     the turn stays open until a turn/steer arrives, then ends with "steered: <text>"
//	race     the turn has already ended on the server, but turn/completed is held back until a
//	         steer arrives, which is refused with "no active turn to steer"
//	wrongid  the server's active turn id differs from the one it announced, so a steer is refused
//	         with "expected active turn id"
//
//	[approve] the server asks to run a command (item/commandExecution/requestApproval) and ends the
//	          turn with "approval: <decision>" once it is answered
//	[hold]   the turn stays open until the file named by HoldFileEnv exists, then ends at once
//
// Any other prompt ends at once. A turn's final text reports what the process saw:
// "pid=<pid> turn=<n> thread=<id> prompt=<text> model=<m> effort=<e> sandbox=<policy json>".
// If PidFileEnv names a file, a slow turn also starts a `sleep` child and writes its pid there,
// so a test can check that a cancel took down the whole process group.
package appservertest

import (
	"bufio"
	"encoding/json"
	"fmt"
	"io"
	"os"
	"os/exec"
	"strconv"
	"strings"
	"sync"
	"time"
)

// EnvVar is set to "1" in the harness's environment to make a test binary act as the fake.
const EnvVar = "ONETT_CODEX_TEST_APPSERVER"

// PidFileEnv names the file the slow turn writes its child's pid to.
const PidFileEnv = "ONETT_CODEX_TEST_APPSERVER_PIDFILE"

// HoldFileEnv names the file whose existence ends a "hold" turn.
const HoldFileEnv = "ONETT_CODEX_TEST_APPSERVER_HOLDFILE"

// Version is what `--version` prints, so the version guard passes.
const Version = "codex-cli 0.172.0"

// Main runs the fake with the process's arguments and stdio and returns its exit code.
func Main() int { return Run(os.Args[1:], os.Stdin, os.Stdout) }

// Run is Main with explicit arguments and streams.
func Run(args []string, in io.Reader, out io.Writer) int {
	for _, a := range args {
		if a == "--version" {
			fmt.Fprintln(out, Version)
			return 0
		}
	}
	s := &server{out: out}
	sc := bufio.NewScanner(in)
	sc.Buffer(make([]byte, 0, 64*1024), 4*1024*1024)
	for sc.Scan() {
		s.handle(sc.Bytes())
	}
	return 0
}

type server struct {
	mu  sync.Mutex
	out io.Writer

	thread string
	turns  int
	active string // the turn the server will accept a steer for, "" when none
	// announced is the turn id the client was told; held is how the current turn is waiting.
	announced string
	hold      string // "", "slow", "race", "wrongid" or "approve"
	prompt    string
}

type request struct {
	ID     json.RawMessage `json:"id"`
	Method string          `json:"method"`
	Params json.RawMessage `json:"params"`
}

func (s *server) send(v any) {
	b, _ := json.Marshal(v)
	s.mu.Lock()
	defer s.mu.Unlock()
	fmt.Fprintf(s.out, "%s\n", b)
}

func (s *server) result(id json.RawMessage, result any) {
	s.send(map[string]any{"id": id, "result": result})
}

func (s *server) fail(id json.RawMessage, msg string) {
	s.send(map[string]any{"id": id, "error": map[string]any{"code": -32600, "message": msg}})
}

func (s *server) notify(method string, params any) {
	s.send(map[string]any{"method": method, "params": params})
}

func (s *server) handle(line []byte) {
	var r request
	if json.Unmarshal(line, &r) != nil {
		return
	}
	if r.Method == "" {
		s.answered(line)
		return
	}
	switch r.Method {
	case "initialize":
		s.result(r.ID, map[string]any{"userAgent": "appservertest/0.172.0"})
	case "thread/start":
		s.thread = "thread-" + strconv.Itoa(os.Getpid())
		s.result(r.ID, map[string]any{"thread": map[string]any{"id": s.thread}})
	case "thread/resume":
		var p struct {
			ThreadID string `json:"threadId"`
		}
		_ = json.Unmarshal(r.Params, &p)
		s.thread = p.ThreadID
		s.result(r.ID, map[string]any{"thread": map[string]any{"id": s.thread}})
	case "turn/start":
		s.turnStart(r)
	case "turn/steer":
		s.turnSteer(r)
	}
}

func (s *server) turnStart(r request) {
	var p struct {
		Input []struct {
			Text string `json:"text"`
		} `json:"input"`
		Model         string          `json:"model"`
		Effort        string          `json:"effort"`
		SandboxPolicy json.RawMessage `json:"sandboxPolicy"`
	}
	_ = json.Unmarshal(r.Params, &p)
	prompt := ""
	if len(p.Input) > 0 {
		prompt = p.Input[0].Text
	}
	s.turns++
	id := "turn-" + strconv.Itoa(s.turns)
	s.announced = id
	s.active = id
	s.prompt = prompt
	s.result(r.ID, map[string]any{"turn": map[string]any{"id": id, "status": "inProgress"}})
	s.notify("turn/started", map[string]any{"threadId": s.thread, "turn": map[string]any{"id": id}})

	final := fmt.Sprintf("pid=%d turn=%d thread=%s prompt=%s model=%s effort=%s sandbox=%s",
		os.Getpid(), s.turns, s.thread, prompt, p.Model, p.Effort, p.SandboxPolicy)
	switch {
	case strings.Contains(prompt, "slow"):
		s.hold = "slow"
		s.spawnChild()
	case strings.Contains(prompt, "[approve]"):
		s.hold = "approve"
		s.send(map[string]any{"id": 900, "method": "item/commandExecution/requestApproval", "params": map[string]any{
			"threadId": s.thread, "turnId": id, "itemId": "cmd-1", "command": "rm -rf /tmp/scratch", "cwd": "/work",
		}})
	case strings.Contains(prompt, "[hold]"):
		s.hold = "hold"
		go s.waitForHoldFile(final)
	case strings.Contains(prompt, "race"):
		s.hold = "race"
		s.active = "" // the server's turn is over; the client has not been told
	case strings.Contains(prompt, "wrongid"):
		s.hold = "wrongid"
		s.active = "other-" + id
	default:
		s.finish(final)
	}
}

func (s *server) turnSteer(r request) {
	var p struct {
		ExpectedTurnID string `json:"expectedTurnId"`
		Input          []struct {
			Text string `json:"text"`
		} `json:"input"`
	}
	_ = json.Unmarshal(r.Params, &p)
	switch {
	case s.active == "":
		s.fail(r.ID, "no active turn to steer")
		s.finishHeld("after refused steer")
	case p.ExpectedTurnID != s.active:
		s.fail(r.ID, fmt.Sprintf("expected active turn id `%s` but found `%s`", p.ExpectedTurnID, s.active))
		s.finishHeld("after refused steer")
	default:
		s.result(r.ID, map[string]any{"turnId": s.active})
		text := ""
		if len(p.Input) > 0 {
			text = p.Input[0].Text
		}
		s.finish("steered: " + text)
	}
}

// answered handles the client's answer to the fake's one server request.
func (s *server) answered(line []byte) {
	var resp struct {
		ID     json.RawMessage `json:"id"`
		Result struct {
			Decision string `json:"decision"`
		} `json:"result"`
	}
	if json.Unmarshal(line, &resp) != nil || string(resp.ID) != "900" || s.hold != "approve" {
		return
	}
	s.finish("approval: " + resp.Result.Decision)
}

// waitForHoldFile ends a held turn when the test creates the hold file.
func (s *server) waitForHoldFile(final string) {
	path := os.Getenv(HoldFileEnv)
	for {
		if _, err := os.Stat(path); err == nil {
			s.finish(final)
			return
		}
		time.Sleep(5 * time.Millisecond)
	}
}

// finishHeld ends a turn that was held for the race and wrongid scripts.
func (s *server) finishHeld(text string) {
	if s.hold == "race" || s.hold == "wrongid" {
		s.finish(text)
	}
}

// finish ends the turn in flight with final as the agent's answer.
func (s *server) finish(final string) {
	turn := s.announced
	s.hold, s.active = "", ""
	s.notify("item/completed", map[string]any{
		"threadId": s.thread, "turnId": turn,
		"item": map[string]any{"type": "agentMessage", "id": "msg-" + turn, "text": final, "phase": "final_answer"},
	})
	usage := map[string]any{"inputTokens": 100 * s.turns, "cachedInputTokens": 0, "cacheWriteInputTokens": 0, "outputTokens": 5}
	last := map[string]any{"inputTokens": 100, "cachedInputTokens": 0, "cacheWriteInputTokens": 0, "outputTokens": 5}
	s.notify("thread/tokenUsage/updated", map[string]any{
		"threadId": s.thread, "turnId": turn,
		"tokenUsage": map[string]any{"total": usage, "last": last, "modelContextWindow": 1000},
	})
	s.notify("turn/completed", map[string]any{
		"threadId": s.thread, "turn": map[string]any{"id": turn, "status": "completed"},
	})
}

// spawnChild starts a long sleep in the process group and records its pid, when the test asks.
func (s *server) spawnChild() {
	path := os.Getenv(PidFileEnv)
	if path == "" {
		return
	}
	cmd := exec.Command("sleep", "300")
	if err := cmd.Start(); err != nil {
		return
	}
	go func() { _ = cmd.Wait() }()
	_ = os.WriteFile(path, []byte(strconv.Itoa(cmd.Process.Pid)), 0o600)
}
