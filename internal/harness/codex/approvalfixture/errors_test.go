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
	lines := make(chan string, 16)
	go func() {
		s := bufio.NewScanner(stdout)
		for s.Scan() {
			lines <- s.Text()
		}
		close(lines)
	}()
	waited := false
	t.Cleanup(func() {
		if !waited {
			_ = cmd.Process.Kill()
			for range lines {
			}
			_ = cmd.Wait()
		}
	})
	_, _ = fmt.Fprintln(stdin, `{"id":1,"method":"thread/start"}`)
	_, _ = fmt.Fprintln(stdin, `{"id":2,"method":"turn/start"}`)
	deadline := time.NewTimer(5 * time.Second)
	defer deadline.Stop()
	for {
		select {
		case line, ok := <-lines:
			if !ok {
				err := cmd.Wait()
				waited = true
				t.Fatalf("fixture exited before emitting approval request: %v", err)
			}
			if strings.Contains(line, `"method":"item/commandExecution/requestApproval"`) {
				goto requestSeen
			}
		case <-deadline.C:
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
	// Keep one deadline around the full drain. The fixture must fail while stdin
	// remains open, and every line must be checked before Wait closes the pipe.
	var successLine string
	closed := false
	for !closed {
		select {
		case line, ok := <-lines:
			if !ok {
				closed = true
				continue
			}
			if strings.Contains(line, `"status":"completed"`) {
				successLine = line
			}
		case <-deadline.C:
			_ = cmd.Process.Kill()
			for range lines {
			}
			err := cmd.Wait()
			waited = true
			t.Fatalf("fixture did not fail promptly after reply transcript failure (wait: %v)", err)
		}
	}
	if err := cmd.Wait(); err == nil {
		t.Fatal("fixture succeeded despite reply transcript failure")
	}
	waited = true
	if successLine != "" {
		t.Fatalf("reported success without recording exact reply: %s", successLine)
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
