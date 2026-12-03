package codex

import (
	"context"
	"os/exec"
	"strings"
	"sync"
	"time"

	"github.com/bobbyrc/onett/internal/sysproc"
)

// supportedAppServer lists the `codex --version` prefixes whose app-server protocol onett has
// verified against testdata/appserver/schema.lock.json. A Codex release outside the list never
// breaks a chat: runs fall back to `codex exec` and only lose the app-server features. To add
// a release, run the opt-in contract test (appserver_schema_test.go) against it, refresh the
// lock if it asks, and add the prefix here.
var supportedAppServer = []string{"0.172."}

const versionTimeout = 10 * time.Second

// AppServerSupported reports whether `codex --version` output names a release on the allow-list.
// `onett doctor` uses it too.
func AppServerSupported(version string) bool { return appServerSupported(version) }

// appServerSupported accepts "codex-cli 0.172.0" (or the bare "0.172.0"). Unreadable or unknown
// output is not supported.
func appServerSupported(version string) bool {
	v := parseCodexVersion(version)
	if v == "" {
		return false
	}
	for _, p := range supportedAppServer {
		if strings.HasPrefix(v, p) {
			return true
		}
	}
	return false
}

// parseCodexVersion returns the version number from `codex --version` output: the last word of
// the first line, "0.172.0" for "codex-cli 0.172.0". It is "" when that word is not a number.
func parseCodexVersion(out string) string {
	line, _, _ := strings.Cut(strings.TrimSpace(out), "\n")
	f := strings.Fields(line)
	if len(f) == 0 {
		return ""
	}
	v := f[len(f)-1]
	if v[0] < '0' || v[0] > '9' {
		return ""
	}
	return v
}

// The version cache is package-level, keyed by the command line, so it needs no field on runner
// (codex.go is owned by another change). Tests replace the two hooks.
var (
	versionMu    sync.Mutex
	versionCache = map[string]versionEntry{}
	versionNow   = time.Now
	versionProbe = runCodexVersion
)

type versionEntry struct {
	version string
	checked time.Time
}

// codexVersion runs `<command> --version` and returns the release number and whether it could be
// read. The answer, failures included, is cached for billingCacheTTL like billing.go's, so a busy
// factory does not spawn it for every run.
func (r *runner) codexVersion(ctx context.Context) (string, bool) {
	args := codexVersionArgs(r.cfg.Command)
	key := strings.Join(args, "\x00")
	versionMu.Lock()
	defer versionMu.Unlock()
	if e, ok := versionCache[key]; ok && versionNow().Sub(e.checked) < billingCacheTTL {
		return e.version, e.version != ""
	}
	ctx, cancel := context.WithTimeout(ctx, versionTimeout)
	defer cancel()
	v := ""
	if out, err := versionProbe(ctx, args, r); err == nil {
		v = parseCodexVersion(out)
	}
	versionCache[key] = versionEntry{version: v, checked: versionNow()}
	return v, v != ""
}

// codexVersionArgs is the configured codex command followed by `--version`.
func codexVersionArgs(command []string) []string {
	args := []string{"codex"}
	if len(command) > 0 {
		args = append([]string(nil), command...)
	}
	return append(args, "--version")
}

// runCodexVersion runs the command with the environment a run would get and returns its output.
func runCodexVersion(ctx context.Context, args []string, r *runner) (string, error) {
	cmd := exec.CommandContext(ctx, args[0], args[1:]...)
	cmd.Env = sysproc.AgentEnv(r.cfg.InheritEnv, mergeEnv(r.cfg.Env, nil))
	out, err := cmd.CombinedOutput()
	return string(out), err
}
