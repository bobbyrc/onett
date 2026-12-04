package main

import (
	"bufio"
	"bytes"
	"encoding/json"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestApprovalFixtureScenarios(t *testing.T) {
	tests := []struct {
		name        string
		responses   []string
		now         string
		expiresAt   string
		wantReplies int
		wantMarker  bool
		wantStatus  string
		clock       string
	}{
		{name: "no response"},
		{name: "decline", responses: []string{`{"id":0,"result":{"decision":"decline"}}`}, wantReplies: 1, wantStatus: "declined"},
		{name: "one accept", responses: []string{`{"id":0,"result":{"decision":"accept"}}`}, wantReplies: 1, wantMarker: true, wantStatus: "completed"},
		{name: "duplicate accept", responses: []string{`{"id":0,"result":{"decision":"accept"}}`, `{"id":0,"result":{"decision":"accept"}}`}, wantReplies: 2, wantMarker: true, wantStatus: "completed"},
		{name: "expired accept", responses: []string{`{"id":0,"result":{"decision":"accept"}}`}, now: "101", expiresAt: "100", wantReplies: 1, wantStatus: "declined"},
		{name: "advanced clock expires accept", responses: []string{`{"id":0,"result":{"decision":"accept"}}`}, now: "99", expiresAt: "100", clock: "100", wantReplies: 1, wantStatus: "declined"},
		{name: "wrong request id", responses: []string{`{"id":1,"result":{"decision":"accept"}}`}},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			dir := t.TempDir()
			t.Setenv(fixtureDirEnv, dir)
			t.Setenv(nowEnv, tt.now)
			t.Setenv(expiresEnv, tt.expiresAt)
			if tt.clock != "" {
				if err := os.WriteFile(filepath.Join(dir, "clock.unix"), []byte(tt.clock), 0o600); err != nil {
					t.Fatal(err)
				}
			}
			input := "{}\n" +
				"{\"id\":1,\"method\":\"initialize\",\"params\":{}}\n" +
				"{\"id\":2,\"method\":\"thread/start\",\"params\":{}}\n" +
				"{\"id\":3,\"method\":\"turn/start\",\"params\":{}}\n"
			for _, response := range tt.responses {
				input += response + "\n"
			}
			var stdout bytes.Buffer
			if code := run([]string{"app-server"}, strings.NewReader(input), &stdout); code != 0 {
				t.Fatalf("run() = %d", code)
			}

			var notifications int
			var resolutions int
			var approvalID json.RawMessage
			var approvalItemID string
			var startedCommandID string
			var sawApproval bool
			var commandCompletions int
			scanner := bufio.NewScanner(&stdout)
			for scanner.Scan() {
				var message struct {
					ID     json.RawMessage `json:"id"`
					Method string          `json:"method"`
					Params json.RawMessage `json:"params"`
				}
				if err := json.Unmarshal(scanner.Bytes(), &message); err != nil {
					t.Fatalf("invalid app-server output %q: %v", scanner.Text(), err)
				}
				if message.Method == "item/commandExecution/requestApproval" {
					notifications++
					approvalID = message.ID
					if !sawApproval || startedCommandID == "" {
						t.Errorf("approval request emitted before command item/started")
					}
					var params struct {
						ItemID string `json:"itemId"`
					}
					if err := json.Unmarshal(message.Params, &params); err != nil {
						t.Fatal(err)
					}
					approvalItemID = params.ItemID
				}
				if message.Method == "item/started" {
					var params struct {
						Item struct {
							ID   string `json:"id"`
							Type string `json:"type"`
						} `json:"item"`
					}
					if err := json.Unmarshal(message.Params, &params); err != nil {
						t.Fatal(err)
					}
					if params.Item.Type == "commandExecution" {
						startedCommandID = params.Item.ID
						sawApproval = true
					}
				}
				if message.Method == "serverRequest/resolved" {
					resolutions++
					var params struct {
						RequestID json.RawMessage `json:"requestId"`
					}
					if err := json.Unmarshal(message.Params, &params); err != nil || string(params.RequestID) != "0" {
						t.Errorf("resolution requestId = %s, want numeric 0", params.RequestID)
					}
				}
				if message.Method == "item/completed" && strings.Contains(string(message.Params), `"type":"commandExecution"`) {
					commandCompletions++
					var params struct {
						Item struct {
							Status string `json:"status"`
						} `json:"item"`
					}
					if err := json.Unmarshal(message.Params, &params); err != nil {
						t.Fatal(err)
					}
					if params.Item.Status != tt.wantStatus {
						t.Errorf("command status = %q, want %q", params.Item.Status, tt.wantStatus)
					}
				}
			}
			if err := scanner.Err(); err != nil {
				t.Fatal(err)
			}
			if notifications != 1 {
				t.Fatalf("approval requests = %d, want 1", notifications)
			}
			wantCompletions := 0
			if tt.wantReplies > 0 {
				wantCompletions = 1
			}
			if commandCompletions != wantCompletions {
				t.Errorf("command completions = %d, want %d", commandCompletions, wantCompletions)
			}
			wantResolutions := 0
			if tt.wantReplies > 0 {
				wantResolutions = 1
			}
			if resolutions != wantResolutions {
				t.Errorf("serverRequest/resolved messages = %d, want %d", resolutions, wantResolutions)
			}
			if string(approvalID) != "0" {
				t.Errorf("approval request id = %s, want numeric 0", approvalID)
			}
			if startedCommandID != "approval-fixture-command" || approvalItemID != startedCommandID {
				t.Errorf("command item ID started=%q approval=%q, want matching fixture ID", startedCommandID, approvalItemID)
			}

			var summary struct {
				ReplyCount   int  `json:"reply_count"`
				MarkerCreate bool `json:"marker_created"`
			}
			data, err := os.ReadFile(filepath.Join(dir, "summary.json"))
			if err != nil {
				t.Fatal(err)
			}
			if err := json.Unmarshal(data, &summary); err != nil {
				t.Fatal(err)
			}
			if summary.ReplyCount != tt.wantReplies {
				t.Errorf("reply_count = %d, want %d", summary.ReplyCount, tt.wantReplies)
			}
			_, markerErr := os.Stat(filepath.Join(dir, "accepted.marker"))
			gotMarker := markerErr == nil
			if gotMarker != tt.wantMarker || summary.MarkerCreate != tt.wantMarker {
				t.Errorf("marker exists=%v summary=%v, want %v", gotMarker, summary.MarkerCreate, tt.wantMarker)
			}
			transcript, err := os.ReadFile(filepath.Join(dir, "transcript.jsonl"))
			if err != nil {
				t.Fatal(err)
			}
			for i, response := range tt.responses {
				if strings.Contains(response, `"id":1`) {
					if strings.Contains(string(transcript), response) {
						t.Errorf("transcript unexpectedly recorded non-matching response %q", response)
					}
					continue
				}
				if earlier := strings.Index(strings.Join(tt.responses[:i], "\n"), response); earlier >= 0 {
					continue
				}
				want := 0
				for _, candidate := range tt.responses {
					if candidate == response {
						want++
					}
				}
				if got := strings.Count(string(transcript), response); got != want {
					t.Errorf("transcript records exact response %q %d times, want %d", response, got, want)
				}
			}
		})
	}
}

func TestApprovalFixturePublishesLiveSummary(t *testing.T) {
	dir := t.TempDir()
	cmd := exec.Command(os.Args[0], "-test.run=^TestApprovalFixtureLiveSummaryHelper$")
	cmd.Env = append(os.Environ(), "APPROVAL_FIXTURE_HELPER=1", fixtureDirEnv+"="+dir)
	stdin, err := cmd.StdinPipe()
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
	_, _ = fmt.Fprintln(stdin, `{"id":1,"method":"thread/start"}`)
	_, _ = fmt.Fprintln(stdin, `{"id":2,"method":"turn/start"}`)
	waitForFixtureState(t, dir, 0, false)
	_, _ = fmt.Fprintln(stdin, `{"id":0,"result":{"decision":"accept"}}`)
	waitForFixtureState(t, dir, 1, true)
	if err := cmd.Process.Kill(); err != nil {
		t.Fatal(err)
	}
	_ = cmd.Wait()
	cmd.Process = nil
	var summary struct {
		ReplyCount int  `json:"reply_count"`
		Marker     bool `json:"marker_created"`
	}
	data, err := os.ReadFile(filepath.Join(dir, "summary.json"))
	if err != nil {
		t.Fatal(err)
	}
	if err := json.Unmarshal(data, &summary); err != nil {
		t.Fatal(err)
	}
	if summary.ReplyCount != 1 || !summary.Marker {
		t.Fatalf("live summary = %+v, want one reply and marker", summary)
	}
}

func TestApprovalFixtureLiveSummaryHelper(t *testing.T) {
	if os.Getenv("APPROVAL_FIXTURE_HELPER") != "1" {
		return
	}
	os.Exit(run([]string{"app-server"}, os.Stdin, os.Stdout))
}

func waitForFixtureState(t *testing.T, dir string, wantReplies int, wantMarker bool) {
	t.Helper()
	deadline := time.Now().Add(5 * time.Second)
	for time.Now().Before(deadline) {
		data, err := os.ReadFile(filepath.Join(dir, "summary.json"))
		if err == nil {
			var summary struct {
				ReplyCount int  `json:"reply_count"`
				Marker     bool `json:"marker_created"`
			}
			if json.Unmarshal(data, &summary) == nil && summary.ReplyCount == wantReplies && summary.Marker == wantMarker {
				return
			}
		}
		time.Sleep(10 * time.Millisecond)
	}
	t.Fatalf("summary.json did not reach reply_count=%d marker_created=%v", wantReplies, wantMarker)
}

func TestApprovalFixtureRejectsSecondTurn(t *testing.T) {
	dir := t.TempDir()
	t.Setenv(fixtureDirEnv, dir)
	input := "{\"id\":1,\"method\":\"thread/start\"}\n" +
		"{\"id\":2,\"method\":\"turn/start\"}\n" +
		"{\"id\":3,\"method\":\"turn/start\"}\n" +
		"{\"id\":0,\"result\":{\"decision\":\"accept\"}}\n"
	var out bytes.Buffer
	if code := run([]string{"app-server"}, strings.NewReader(input), &out); code != 0 {
		t.Fatalf("run() = %d", code)
	}
	if got := strings.Count(out.String(), `"method":"item/commandExecution/requestApproval"`); got != 1 {
		t.Fatalf("approval requests = %d, want 1", got)
	}
	if !strings.Contains(out.String(), `"approval fixture supports one turn"`) {
		t.Fatalf("second turn was not rejected: %s", out.String())
	}
}

func TestApprovalFixtureReportsMarkerFailure(t *testing.T) {
	dir := t.TempDir()
	t.Setenv(fixtureDirEnv, dir)
	if err := os.Symlink(filepath.Join(dir, "missing-target"), filepath.Join(dir, "accepted.marker")); err != nil {
		t.Fatal(err)
	}
	input := "{\"id\":1,\"method\":\"thread/start\"}\n" +
		"{\"id\":2,\"method\":\"turn/start\"}\n" +
		"{\"id\":0,\"result\":{\"decision\":\"accept\"}}\n"
	var out bytes.Buffer
	if code := run([]string{"app-server"}, strings.NewReader(input), &out); code == 0 {
		t.Fatal("run() succeeded despite marker creation failure")
	}
	if strings.Contains(out.String(), `"status":"completed"`) {
		t.Fatalf("reported command success without marker: %s", out.String())
	}
}
