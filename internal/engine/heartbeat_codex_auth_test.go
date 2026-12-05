package engine

import (
	"context"
	"os"
	"path/filepath"
	"strconv"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"

	"github.com/bobbyrc/onett/internal/config"
	"github.com/bobbyrc/onett/internal/domain"
	_ "github.com/bobbyrc/onett/internal/harness/codex"
)

const hbCodexAuthError = "Reconnecting... 2/5 (unexpected status 401 Unauthorized: Missing bearer or basic authentication in header, url: https://api.openai.com/v1/responses)"

func TestRunAuthFailureRecognisesCodex401(t *testing.T) {
	assert.True(t, runAuthFailure(domain.Run{Status: domain.RunFailed, Error: hbCodexAuthError}))
	assert.False(t, runAuthFailure(domain.Run{Status: domain.RunFailed, Error: "unexpected status 401 Unauthorized: other"}))
	assert.False(t, runAuthFailure(domain.Run{Status: domain.RunSucceeded, Error: hbCodexAuthError}))
}

// fakeCodex writes a script that stands in for the codex binary and prints out for any args.
func fakeCodex(t *testing.T, out string, code int) config.Harness {
	t.Helper()
	script := filepath.Join(t.TempDir(), "codex")
	body := "#!/bin/sh\nprintf '%s' '" + out + "'\nexit " + strconv.Itoa(code) + "\n"
	if err := os.WriteFile(script, []byte(body), 0o755); err != nil {
		t.Fatal(err)
	}
	return config.Harness{Type: "codex", Command: []string{script}}
}

func TestHarnessLoggedInCodex(t *testing.T) {
	ctx := context.Background()
	in, known := harnessLoggedIn(ctx, fakeCodex(t, "Logged in using ChatGPT", 0))
	assert.True(t, in)
	assert.True(t, known)

	in, known = harnessLoggedIn(ctx, fakeCodex(t, "Not logged in", 1))
	assert.False(t, in)
	assert.True(t, known)

	_, known = harnessLoggedIn(ctx, fakeCodex(t, "", 1))
	assert.False(t, known)
}

func TestHeartbeatCodexAuthFailureOpensAndClears(t *testing.T) {
	h := hbMemNew(t, "")
	h.harnessRun(domain.RunFailed, hbCodexAuthError, h.now.Add(-10*time.Minute))
	h.blocked("Waits for a login")
	h.e.d.HarnessLoggedIn = func(context.Context, config.Harness) (bool, bool) { return false, true }
	h.tick()
	assert.Empty(t, h.rec.digests, "an open login item holds the digest back")

	h.e.d.HarnessLoggedIn = func(context.Context, config.Harness) (bool, bool) { return true, true }
	h.tick()
	assert.Len(t, h.rec.digests, 1)
	assert.Empty(t, h.authItems())
}
