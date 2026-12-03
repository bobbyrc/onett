// Package agy runs Google Antigravity's CLI non-interactively (agy -p, stream-json in and out)
// as an onett harness of type "agy".
//
// Known gap: agy has no switch to keep it from reading its configuration. It always loads the
// working directory's AGENTS.md and GEMINI.md and the owner's ~/.gemini/config (MCP servers,
// hooks, skills), and a different HOME loses the login, which sits in the OS keyring. So
// harness.Spec.NoProjectConfig and harness.Config.Isolate are not supported here, and a review
// run on agy can be steered by the change under review. Keep agy off the reviewer role.
package agy

import (
	"context"
	"encoding/json"
	"strings"

	"github.com/bobbyrc/onett/internal/harness"
)

const harnessType = "agy"

// instructionSeparator joins Spec.Instructions and Spec.Prompt, because agy has no flag for a
// system prompt.
const instructionSeparator = "\n\n---\n\n"

func init() {
	harness.Register(harnessType, func(cfg harness.Config) (harness.Harness, error) {
		return &runner{cfg: cfg}, nil
	})
}

// runner starts agy sessions for one configured harness.
type runner struct {
	cfg harness.Config
}

// Start runs one agy session, or resumes one. The prompt is written to stdin.
func (r *runner) Start(ctx context.Context, spec harness.Spec) (harness.Session, error) {
	ps, proc := r.procSpec(spec)
	p, err := harness.StartProcess(ctx, ps)
	if err != nil {
		return nil, err
	}
	*proc = p
	return p, nil
}

// Reattach resumes the session that Start began for spec, if its shim is still running.
func (r *runner) Reattach(ctx context.Context, spec harness.Spec, from int64) (harness.Session, error) {
	ps, proc := r.procSpec(spec)
	p, err := harness.ReattachProcess(ctx, ps, from)
	if err != nil {
		return nil, err
	}
	*proc = p
	return p, nil
}

// ReplayLog returns the output a dead shim's log holds from offset from on.
func (r *runner) ReplayLog(spec harness.Spec, from int64) ([]harness.Event, error) {
	ps, _ := r.procSpec(spec)
	return harness.ReplayProcessLog(ps, from)
}

var (
	_ harness.Harness     = (*runner)(nil)
	_ harness.Reattacher  = (*runner)(nil)
	_ harness.LogReplayer = (*runner)(nil)
)

// procSpec builds the process spec for spec, with a new parser, so a spec serves one process or
// reattachment only. OnExit reads the Proc through the returned pointer, which the caller sets
// before Wait can run.
func (r *runner) procSpec(spec harness.Spec) (harness.ProcSpec, **harness.Proc) {
	ps := newParser()
	proc := new(*harness.Proc)
	env := mergeEnv(r.cfg.Env, spec.Env)
	return harness.ProcSpec{
		Command:    buildArgs(r.cfg, spec),
		Dir:        spec.Workdir,
		Env:        env,
		InheritEnv: r.cfg.InheritEnv,
		RunID:      spec.RunID,
		Shim:       r.cfg.Shim,
		Stdin:      stdinMessage(spec),
		ParseLine:  ps.parseLine,
		OnExit: func(exitCode int, _ error) (harness.Result, error) {
			var tail []string
			if *proc != nil {
				tail = (*proc).StderrTail()
			}
			res := ps.result(exitCode, tail)
			res.Billing = r.billing()
			return res, nil
		},
	}, proc
}

// billing is how runs are paid for. agy cannot be asked, so unless the config says metered it
// is a subscription.
func (r *runner) billing() string {
	if r.cfg.Billing == harness.BillingMetered {
		return harness.BillingMetered
	}
	return harness.BillingSubscription
}

// stdinMessage is the prompt as one stream-json user message: instructions first, when there
// are any. The prompt goes on stdin, not argv, so it stays out of the process list and a prompt
// starting with "/" is not read as a slash command.
func stdinMessage(spec harness.Spec) string {
	text := spec.Prompt
	if spec.Instructions != "" {
		text = spec.Instructions + instructionSeparator + spec.Prompt
	}
	b, _ := json.Marshal(map[string]any{
		"event":   "user",
		"message": map[string]string{"content": text},
	})
	return string(b) + "\n"
}

// buildArgs returns the command line. `-p ""` is required: the prompt itself arrives on stdin.
// The permission flag is the spec's mode, else a flag already in the config or spec args, else
// the harness's full_access setting, else the sandbox.
func buildArgs(cfg harness.Config, spec harness.Spec) []string {
	args := []string{"agy"}
	if len(cfg.Command) > 0 {
		args = append([]string(nil), cfg.Command...)
	}
	args = append(args, "-p", "", "--input-format", "stream-json", "--output-format", "stream-json",
		"--disable-slash-commands")
	if spec.Model != "" {
		args = append(args, "--model", spec.Model)
	}
	if spec.Effort != "" {
		args = append(args, "--effort", spec.Effort)
	}
	if spec.ResumeSessionID != "" {
		args = append(args, "--conversation", spec.ResumeSessionID)
	}
	// The sandbox lets the agent write the workspace and temp dirs only; the outbox may be neither.
	if out := spec.Env["ONETT_OUTBOX"]; out != "" {
		args = append(args, "--add-dir", out)
	}
	args = append(args, cfg.Args...)
	args = append(args, spec.Args...)
	switch {
	case spec.PermissionMode != "":
		args = append(args, permissionArgs(spec.PermissionMode)...)
	case hasPermissionFlag(cfg.Args, spec.Args):
	case cfg.FullAccess:
		args = append(args, permissionArgs(permFullAccess)...)
	default:
		args = append(args, permissionArgs(permSandbox)...)
	}
	return args
}

// permissionArgs turns a permission mode choice into flags. An unknown value gets the sandbox.
func permissionArgs(mode string) []string {
	switch mode {
	case permFullAccess:
		return []string{"--dangerously-skip-permissions"}
	case permPlan:
		return []string{"--mode", "plan"}
	}
	return []string{"--sandbox"}
}

// hasPermissionFlag reports whether an extra argument already chooses a permission mode.
func hasPermissionFlag(lists ...[]string) bool {
	for _, list := range lists {
		for _, a := range list {
			switch {
			case a == "--sandbox", a == "--dangerously-skip-permissions", a == "--mode",
				strings.HasPrefix(a, "--mode="):
				return true
			}
		}
	}
	return false
}

// mergeEnv returns the union of the maps, with later maps winning.
func mergeEnv(maps ...map[string]string) map[string]string {
	out := map[string]string{}
	for _, m := range maps {
		for k, v := range m {
			out[k] = v
		}
	}
	return out
}
