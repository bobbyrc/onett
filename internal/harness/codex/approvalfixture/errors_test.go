package main

import (
	"bufio"
	"bytes"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestApprovalFixtureFailsBeforeRequestWhenTranscriptUnavailable(t *testing.T) {
	dir := t.TempDir()
	t.Setenv(fixtureDirEnv, dir)
	if err := os.Mkdir(filepath.Join(dir, "transcript.jsonl"), 0o700); err != nil {
		t.Fatal(err)
	}
	input := "{\"id\":1,\"method\":\"thread/start\"}\n" +
		"{\"id\":2,\"method\":\"turn/start\"}\n"
	var out bytes.Buffer
	if code := run([]string{"app-server"}, strings.NewReader(input), &out); code == 0 {
		t.Fatal("run() succeeded despite transcript failure")
	}
	if strings.Contains(out.String(), `"method":"item/commandExecution/requestApproval"`) {
		t.Fatalf("approval was exposed without a transcript baseline: %s", out.String())
	}
}

func TestApprovalFixtureFailsOnReplyWhenTranscriptUnavailable(t *testing.T) {
	dir := t.TempDir()
	cmd := exec.Command(os.Args[0], "-test.run=^TestApprovalFixtureReplyFailureHelper$")
	cmd.Env = append(os.Environ(), "APPROVAL_FIXTURE_REPLY_FAILURE_HELPER=1", fixtureDirEnv+"="+dir)
	stdin, err := cmd.StdinPipe()
	if err != nil {
		t.Fatal(err)
	}
	stdout, err := cmd.StdoutPipe()
	if err != nil {
		t.Fatal(err)
	}
	if err := cmd.Start(); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if cmd.Process != nil {
			_ = cmd.Process.Kill()
			_ = cmd.Wait()
		}
	})
	lines := make(chan string, 16)
	go func() {
		s := bufio.NewScanner(stdout)
		for s.Scan() {
			lines <- s.Text()
		}
		close(lines)
	}()
	_, _ = fmt.Fprintln(stdin, `{"id":1,"method":"thread/start"}`)
	_, _ = fmt.Fprintln(stdin, `{"id":2,"method":"turn/start"}`)
	for {
		select {
		case line := <-lines:
			if strings.Contains(line, `"method":"item/commandExecution/requestApproval"`) {
				goto requestSeen
			}
		case <-time.After(5 * time.Second):
			t.Fatal("fixture did not emit approval request")
		}
	}

requestSeen:
	if err := os.Remove(filepath.Join(dir, "transcript.jsonl")); err != nil {
		t.Fatal(err)
	}
	if err := os.Mkdir(filepath.Join(dir, "transcript.jsonl"), 0o700); err != nil {
		t.Fatal(err)
	}
	_, _ = fmt.Fprintln(stdin, `{"id":0,"result":{"decision":"accept"}}`)
	done := make(chan error, 1)
	go func() { done <- cmd.Wait() }()
	select {
	case err := <-done:
		if err == nil {
			t.Fatal("fixture succeeded despite reply transcript failure")
		}
	case <-time.After(5 * time.Second):
		t.Fatal("fixture did not fail immediately after reply transcript failure")
	}
	cmd.Process = nil
	for line := range lines {
		if strings.Contains(line, `"status":"completed"`) {
			t.Fatalf("reported success without recording exact reply: %s", line)
		}
	}
	if _, err := os.Stat(filepath.Join(dir, "accepted.marker")); !os.IsNotExist(err) {
		t.Fatalf("marker exists after transcript failure, stat err = %v", err)
	}
}

func TestApprovalFixtureReplyFailureHelper(t *testing.T) {
	if os.Getenv("APPROVAL_FIXTURE_REPLY_FAILURE_HELPER") != "1" {
		return
	}
	os.Exit(run([]string{"app-server"}, os.Stdin, os.Stdout))
}
