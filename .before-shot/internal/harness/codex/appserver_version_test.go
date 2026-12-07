package codex

import (
	"context"
	"errors"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"

	"github.com/bobbyrc/onett/internal/harness"
)

func TestAppServerSupported(t *testing.T) {
	for in, want := range map[string]bool{
		"codex-cli 0.172.0":         true,
		"codex-cli 0.172.9\n":       true,
		"0.172.0":                   true,
		"codex-cli 0.173.0":         false,
		"codex-cli 0.17.2":          false,
		"codex-cli 1.172.0":         false,
		"codex-cli 0.172.0-alpha.1": true, // same minor: the protocol is the minor's
		"":                          false,
		"codex-cli":                 false,
		"command not found":         false,
	} {
		assert.Equal(t, want, appServerSupported(in), "%q", in)
		assert.Equal(t, want, AppServerSupported(in), "%q", in)
	}
}

// stubVersion replaces the probe and the clock for one test and returns the call counter.
func stubVersion(t *testing.T, out string, err error) (*int, *time.Time) {
	t.Helper()
	versionMu.Lock()
	versionCache = map[string]versionEntry{}
	versionMu.Unlock()
	calls := 0
	now := time.Unix(1000, 0)
	oldNow, oldProbe := versionNow, versionProbe
	versionNow = func() time.Time { return now }
	versionProbe = func(context.Context, []string, *runner) (string, error) { calls++; return out, err }
	t.Cleanup(func() { versionNow, versionProbe = oldNow, oldProbe })
	return &calls, &now
}

func TestCodexVersionIsCachedForFiveMinutes(t *testing.T) {
	calls, now := stubVersion(t, "codex-cli 0.172.0\n", nil)
	r := &runner{cfg: harness.Config{}}
	v, ok := r.codexVersion(context.Background())
	assert.True(t, ok)
	assert.Equal(t, "0.172.0", v)
	r.codexVersion(context.Background())
	assert.Equal(t, 1, *calls)
	*now = now.Add(billingCacheTTL + time.Second)
	r.codexVersion(context.Background())
	assert.Equal(t, 2, *calls)
}

func TestCodexVersionUnreadableIsNotOK(t *testing.T) {
	stubVersion(t, "", errors.New("exec: codex: not found"))
	v, ok := (&runner{}).codexVersion(context.Background())
	assert.False(t, ok)
	assert.Empty(t, v)

	stubVersion(t, "something unexpected", nil)
	_, ok = (&runner{}).codexVersion(context.Background())
	assert.False(t, ok)
}

func TestCodexVersionArgsFollowTheConfiguredCommand(t *testing.T) {
	assert.Equal(t, []string{"codex", "--version"}, codexVersionArgs(nil))
	assert.Equal(t, []string{"npx", "codex", "--version"}, codexVersionArgs([]string{"npx", "codex"}))
}
