package codex

import (
	"context"
	"strings"

	"github.com/bobbyrc/onett/internal/harness"
)

var _ harness.LoginChecker = (*runner)(nil)

// LoggedIn runs `codex login status` with the agent environment a run would get. A logged-out
// CODEX_HOME prints "Not logged in" (and exits non-zero), so the text is read whatever the exit
// code; empty or unrecognised output is unknown.
func (r *runner) LoggedIn(ctx context.Context) (loggedIn, known bool) {
	probe := r.loginStatus
	if probe == nil {
		probe = r.runLoginStatus
	}
	ctx, cancel := context.WithTimeout(ctx, loginStatusTimeout)
	defer cancel()
	out, _ := probe(ctx, loginStatusArgs(r.cfg), harness.Spec{})
	return parseLoggedIn(out)
}

// parseLoggedIn reads `codex login status` output for the login itself, not how it is billed.
func parseLoggedIn(out string) (loggedIn, known bool) {
	s := strings.ToLower(out)
	switch {
	case strings.Contains(s, "not logged in"):
		return false, true
	case strings.Contains(s, "logged in"):
		return true, true
	}
	return false, false
}
