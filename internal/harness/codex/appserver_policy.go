package codex

import (
	"slices"
	"strings"

	"github.com/bobbyrc/onett/internal/harness"
)

// liveSettings are the values a conversation can change between turns. They travel on every
// turn/start, so changing one needs no new process (design, "Retune").
type liveSettings struct {
	Model          string
	Effort         string
	PermissionMode string
	// Network lets the workspace-write and read-only sandboxes reach the network. It is on when
	// the spec carries chatCLIRule, the rule PR #393 keys on.
	Network bool
}

// liveFromSpec is the live settings a spec asks for.
func liveFromSpec(spec harness.Spec) liveSettings {
	return liveSettings{
		Model:          spec.Model,
		Effort:         spec.Effort,
		PermissionMode: spec.PermissionMode,
		Network:        slices.Contains(spec.AllowedTools, chatCLIRule),
	}
}

// Sandbox and approval values of the app-server protocol.
const (
	sandboxReadOnly  = "read-only"
	sandboxWorkspace = "workspace-write"
	sandboxFull      = "danger-full-access"

	approvalOnRequest = "on-request"
	approvalNever     = "never"
)

// sandboxPolicy is the per-turn form of the sandbox. NetworkAccess is absent for full access,
// which has no sandbox to open.
type sandboxPolicy struct {
	Type          string `json:"type"`
	NetworkAccess *bool  `json:"networkAccess,omitempty"`
}

// appPolicy is how a permission mode reaches the protocol: Sandbox on thread/start and
// thread/resume, SandboxPolicy and ApprovalPolicy on every turn/start.
type appPolicy struct {
	Sandbox        string
	SandboxPolicy  sandboxPolicy
	ApprovalPolicy string
}

// policyFor is the one table from design section 8, "Permission mode → thread/turn parameters".
// The mode is the live one if it is set, else a sandbox flag in the profile's or spec's args (so
// this path and buildArgs cannot disagree), else full access when the profile asks for it, else
// the default, which is approve-for-me: workspace-write. A mode it does not know gets the
// default, never more access.
func policyFor(cfg harness.Config, spec harness.Spec, live liveSettings) appPolicy {
	sandbox := sandboxWorkspace
	switch {
	case live.PermissionMode != "":
		sandbox = sandboxForMode(live.PermissionMode)
	default:
		if m, ok := sandboxFromArgs(cfg.Args, spec.Args); ok {
			sandbox = m
		} else if cfg.FullAccess {
			sandbox = sandboxFull
		}
	}
	net := live.Network
	switch sandbox {
	case sandboxReadOnly:
		return appPolicy{sandbox, sandboxPolicy{Type: "readOnly", NetworkAccess: &net}, approvalOnRequest}
	case sandboxFull:
		return appPolicy{sandbox, sandboxPolicy{Type: "dangerFullAccess"}, approvalNever}
	}
	return appPolicy{sandboxWorkspace, sandboxPolicy{Type: "workspaceWrite", NetworkAccess: &net}, approvalOnRequest}
}

// sandboxForMode maps a permission mode from choices.go to a thread sandbox.
func sandboxForMode(mode string) string {
	switch mode {
	case sandboxReadOnly:
		return sandboxReadOnly
	case sandboxFull, permBypass:
		return sandboxFull
	}
	return sandboxWorkspace // approve-for-me, workspace-write, or anything unknown
}

// sandboxFromArgs reads the sandbox an extra argument chooses, the same flags hasSandboxFlag
// recognises: --sandbox/-s, -c sandbox_mode=..., --full-auto, --approve-for-me and
// --dangerously-bypass-approvals-and-sandbox. The last one wins. A flag whose value is not a
// known sandbox is ignored.
func sandboxFromArgs(lists ...[]string) (string, bool) {
	var found string
	set := func(mode string) {
		switch mode {
		case sandboxReadOnly, sandboxWorkspace, sandboxFull:
			found = mode
		}
	}
	unquote := func(s string) string { return strings.Trim(strings.TrimSpace(s), `"'`) }
	config := func(v string) {
		if val, ok := strings.CutPrefix(strings.TrimSpace(v), "sandbox_mode="); ok {
			set(unquote(val))
		}
	}
	for _, list := range lists {
		for i, a := range list {
			next := ""
			if i+1 < len(list) {
				next = list[i+1]
			}
			switch a {
			case "--sandbox", "-s":
				set(unquote(next))
			case "--approve-for-me", "--full-auto":
				set(sandboxWorkspace)
			case "--dangerously-bypass-approvals-and-sandbox":
				set(sandboxFull)
			case "-c", "--config":
				config(next)
			}
			for _, p := range []string{"-c=", "--config="} {
				if v, ok := strings.CutPrefix(a, p); ok {
					config(v)
				}
			}
			if v, ok := strings.CutPrefix(a, "--sandbox="); ok {
				set(unquote(v))
			}
		}
	}
	return found, found != ""
}

// buildAppServerArgs is the command line of the app-server process: the configured codex
// command, `app-server`, and the profile's extra arguments. Sandbox and approval policy do not
// go on the command line; they travel in the thread and turn requests. noProjectDocOverride
// comes after the extras so a profile cannot undo NoProjectConfig, as in buildArgs.
func buildAppServerArgs(cfg harness.Config, spec harness.Spec, iso *isolation) []string {
	args := []string{"codex"}
	if len(cfg.Command) > 0 {
		args = append([]string(nil), cfg.Command...)
	}
	args = append(args, "app-server")
	// Before the extras, so an owner can still override, as --ignore-user-config does in exec.
	args = append(args, iso.args()...)
	args = append(args, cfg.Args...)
	args = append(args, spec.Args...)
	if spec.NoProjectConfig {
		args = append(args, "-c", noProjectDocOverride)
	}
	return args
}
