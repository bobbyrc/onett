package main

import (
	"bytes"
	"os"
	"path/filepath"
	"strings"
	"testing"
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
	t.Setenv(fixtureDirEnv, dir)
	input := "{\"id\":1,\"method\":\"thread/start\"}\n" +
		"{\"id\":2,\"method\":\"turn/start\"}\n"
	var out bytes.Buffer
	if code := run([]string{"app-server"}, strings.NewReader(input), &out); code != 0 {
		t.Fatalf("run() without reply = %d", code)
	}
	if err := os.Remove(filepath.Join(dir, "transcript.jsonl")); err != nil {
		t.Fatal(err)
	}
	if err := os.Mkdir(filepath.Join(dir, "transcript.jsonl"), 0o700); err != nil {
		t.Fatal(err)
	}
	input = "{\"id\":1,\"method\":\"thread/start\"}\n" +
		"{\"id\":2,\"method\":\"turn/start\"}\n" +
		"{\"id\":0,\"result\":{\"decision\":\"accept\"}}\n"
	out.Reset()
	if code := run([]string{"app-server"}, strings.NewReader(input), &out); code == 0 {
		t.Fatal("run() succeeded despite reply transcript failure")
	}
	if strings.Contains(out.String(), `"status":"completed"`) {
		t.Fatalf("reported success without recording exact reply: %s", out.String())
	}
	if _, err := os.Stat(filepath.Join(dir, "accepted.marker")); !os.IsNotExist(err) {
		t.Fatalf("marker exists after transcript failure, stat err = %v", err)
	}
}
