package main

import (
	"context"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"sort"
	"strings"

	"github.com/bobbyrc/onett/internal/client"
	"github.com/bobbyrc/onett/internal/config"
	"github.com/bobbyrc/onett/internal/harness"
	"github.com/bobbyrc/onett/internal/harness/codex"
)

// doctor collects one line per check and counts the failures.
type doctor struct {
	out      io.Writer
	failures int
}

// line prints one check: a status (ok, warn, skip or FAIL), its message and, when there is one, the
// fix hint. Only FAIL counts toward the exit code.
func (d *doctor) line(status, msg, fix string) {
	if status == "FAIL" {
		d.failures++
	}
	msg, fix = cleanText(msg), cleanText(fix)
	if fix != "" {
		fmt.Fprintf(d.out, "%-4s  %s — fix: %s\n", status, msg, fix)
		return
	}
	fmt.Fprintf(d.out, "%-4s  %s\n", status, msg)
}

func (d *doctor) ok(msg string)        { d.line("ok", msg, "") }
func (d *doctor) warn(msg, fix string) { d.line("warn", msg, fix) }
func (d *doctor) fail(msg, fix string) { d.line("FAIL", msg, fix) }

// cmdDoctor checks the setup and prints one ok, warn or FAIL line per check. It exits 1 when any
// check fails.
func cmdDoctor(e *env, args []string) error {
	fs := newFlagSet("doctor", e)
	cfgFlag := fs.String("config", "", "config file (default $ONETT_CONFIG or ~/.config/onett/onett.yaml)")
	noDaemon := fs.Bool("no-daemon", false, "skip the checks that contact the daemon, to validate a config file on its own")
	positional, err := parseArgs(fs, args)
	if err != nil {
		return err
	}
	if err := requireArgs(positional, 0, "doctor [--config P] [--no-daemon]"); err != nil {
		return err
	}
	path, err := configPath(*cfgFlag)
	if err != nil {
		return err
	}

	d := &doctor{out: e.out}
	cfg, cfgErr := loadConfig(path)
	if cfgErr != nil {
		// loadConfig's message already says to run `onett init` when there is no file; for a file
		// that exists, init would refuse, so the hint is to fix it.
		fix := "fix the settings the message names in " + path
		if _, statErr := os.Stat(path); os.IsNotExist(statErr) {
			fix = ""
		}
		d.fail("config: "+cfgErr.Error(), fix)
	} else {
		d.ok("config loads: " + path)
		d.checkDataDir(cfg.Server.DataDir)
	}
	d.checkGit()
	d.checkGitHub()
	if cfg != nil {
		d.checkHarnesses(cfg)
		d.checkOwnerReachable(cfg)
		d.checkProjects(cfg)
		inferSelfUpdate(cfg, path, "")
		d.checkSelfUpdate(cfg)
	}
	if *noDaemon {
		d.line("skip", "daemon: not checked (--no-daemon)", "")
	} else {
		d.checkDaemon(apiBaseURL(cfg))
		d.checkPreflight()
	}

	if d.failures > 0 {
		return fmt.Errorf("%d check(s) failed", d.failures)
	}
	return nil
}

// checkDataDir confirms the data directory exists (creating it, as serve does) and accepts a file.
func (d *doctor) checkDataDir(dir string) {
	if err := os.MkdirAll(dir, 0o700); err != nil {
		d.fail(fmt.Sprintf("data dir %s: cannot create: %v", dir, err), "set server.data_dir to a writable directory")
		return
	}
	f, err := os.CreateTemp(dir, ".doctor-*")
	if err != nil {
		d.fail(fmt.Sprintf("data dir %s: not writable: %v", dir, err), "fix the directory's permissions, or set server.data_dir")
		return
	}
	name := f.Name()
	_ = f.Close()
	_ = os.Remove(name)
	d.ok("data dir writable: " + dir)
}

func (d *doctor) checkGit() {
	out, err := runExternal("git", "--version")
	if err != nil {
		d.fail("git: "+firstLine(out, err), "install git (xcode-select --install on macOS)")
		return
	}
	d.ok("git: " + firstLine(out, nil))
}

func (d *doctor) checkGitHub() {
	out, err := runExternal("gh", "auth", "status")
	if err != nil {
		d.fail("gh: not authenticated: "+firstLine(out, err), "gh auth login")
		return
	}
	d.ok("gh: authenticated")
}

// checkOwnerReachable warns when nothing but the log notifier can tell the owner onett needs them.
func (d *doctor) checkOwnerReachable(cfg *config.Config) {
	if cfg.OwnerReachable() {
		d.ok("owner reachable: a notifier or channel is configured")
		return
	}
	d.warn("only the log notifier is configured, so onett cannot tell you when it needs you",
		"set up a channel or notifier (Telegram, Discord or ntfy): see docs/channels.md")
}

// checkHarnesses checks that each configured harness can run. A missing CLI is a FAIL when an
// agent uses that harness and a warning when none does.
func (d *doctor) checkHarnesses(cfg *config.Config) {
	names := make([]string, 0, len(cfg.Harness))
	for name := range cfg.Harness {
		names = append(names, name)
	}
	sort.Strings(names)
	known := harness.Types()

	for _, name := range names {
		h := cfg.Harness[name]
		agents := agentsUsing(cfg, name)
		if !containsString(known, h.Type) {
			d.fail(fmt.Sprintf("harness %s: unknown type %q", name, h.Type),
				"use one of: "+strings.Join(known, ", "))
			continue
		}
		if h.Type == "claude-code" && h.ClaudeFullAccess() || h.Type == "codex" && h.CodexFullAccess() || h.Type == "agy" && h.AgyFullAccess() {
			d.warn(fmt.Sprintf("harness %s runs with full access: no sandbox, no permission prompts", name),
				"set harnesses."+name+"."+providerSection(h.Type)+".full_access to false to restore the default")
		}
		var cli string
		var runErr error
		var out string
		switch h.Type {
		case "claude-code":
			cli = "claude"
			out, runErr = runExternal(cli, "--version")
		case "codex":
			cli = "codex"
			out, runErr = runExternal(cli, "--version")
		case "agy":
			cli = "agy"
			out, runErr = runExternal(cli, "--version")
		case "exec":
			if len(h.Command) == 0 {
				d.fail(fmt.Sprintf("harness %s: exec harness has no command", name), "set harnesses."+name+".command")
				continue
			}
			cli = h.Command[0]
			if _, err := exec.LookPath(cli); err != nil {
				runErr = err
			} else {
				out = "found"
			}
		default:
			// The fake harness runs no external program.
			d.ok(fmt.Sprintf("harness %s (type %s): no CLI to check", name, h.Type))
			continue
		}
		if runErr != nil {
			d.missingHarness(name, cli, agents, firstLine(out, runErr))
			continue
		}
		d.ok(fmt.Sprintf("harness %s: %s (%s)", name, cli, firstLine(out, nil)))
		if h.Type == "agy" {
			d.checkAgyLogin(name)
		}
		if h.Type == "codex" && codexAppServerFlag(h) {
			d.checkCodexAppServer(name, out)
		}
	}
}

// codexAppServerFlag reports harnesses.<name>.codex.app_server. The key is added by the config
// change that introduces it; until that lands this reads false, so no line is printed. Replace the
// body with h.CodexAppServer() then.
func codexAppServerFlag(config.Harness) bool { return false }

// checkCodexAppServer reports whether the installed codex release is on the app-server allow-list
// (internal/harness/codex/appserver_version.go). An unverified release is a warning, not a
// failure: runs fall back to `codex exec`, so nothing breaks.
func (d *doctor) checkCodexAppServer(name, versionOut string) {
	if codex.AppServerSupported(versionOut) {
		d.ok(fmt.Sprintf("harness %s: codex app-server: supported", name))
		return
	}
	v := firstLine(versionOut, nil)
	if f := strings.Fields(v); len(f) > 0 {
		v = f[len(f)-1] // "codex-cli 0.173.0" -> "0.173.0"
	}
	d.warn(fmt.Sprintf("harness %s: codex app-server: not verified (%s)", name, v),
		"runs fall back to `codex exec` until this release is verified: see supportedAppServer in internal/harness/codex/appserver_version.go")
}

// checkAgyLogin warns when agy has no login. agy has no `login status`, so this runs the cheap,
// read-only `agy usage`, which a logged-out agy answers with "Please sign in to view account
// usage". Any other outcome (a quota table, a network error) is not read as logged out.
func (d *doctor) checkAgyLogin(name string) {
	out, _ := runExternal("agy", "usage")
	if strings.Contains(strings.ToLower(out), "please sign in") {
		d.warn(fmt.Sprintf("harness %s: agy is not logged in", name),
			"run `agy` once in a terminal as the same user and sign in")
	}
}

// providerSection is the harness config section that holds a type's own options.
func providerSection(typ string) string {
	if typ == "claude-code" {
		return "claude"
	}
	return typ
}

// missingHarness reports a harness whose CLI cannot run.
func (d *doctor) missingHarness(name, cli string, agents []string, reason string) {
	if len(agents) > 0 {
		d.fail(fmt.Sprintf("harness %s: %s not runnable (%s); agents %s use it", name, cli, reason, strings.Join(agents, ", ")),
			fmt.Sprintf("install %s and make sure it is on PATH", cli))
		return
	}
	d.warn(fmt.Sprintf("harness %s: %s not runnable (%s); no agent uses it", name, cli, reason),
		fmt.Sprintf("install %s if you plan to use this harness", cli))
}

// agentsUsing lists the roles that run on the harness name, sorted. That is every role that
// some context resolves to this harness: the global roles (context ""), and each project's merged
// roles from AgentsFor, so a role only one project has is found too. A role a project re-points
// to name is labelled with the project.
func agentsUsing(cfg *config.Config, name string) []string {
	seen := map[string]bool{}
	for _, ctx := range append([]string{""}, cfg.ProjectNames()...) {
		for role, a := range cfg.AgentsFor(ctx) {
			if a.Harness != name {
				continue
			}
			label := role
			if g, ok := cfg.Agents[role]; ctx != "" && (!ok || g.Harness != name) {
				label = fmt.Sprintf("%s (project %s)", role, ctx)
			}
			seen[label] = true
		}
	}
	out := make([]string, 0, len(seen))
	for label := range seen {
		out = append(out, label)
	}
	sort.Strings(out)
	return out
}

// checkProjects checks each project's repository, clone and pause state.
func (d *doctor) checkProjects(cfg *config.Config) {
	for _, name := range cfg.ProjectNames() {
		p := cfg.Projects[name]
		if !githubRepo.MatchString(p.Repo) || strings.HasPrefix(p.Repo, ".") {
			d.warn(fmt.Sprintf("project %s: repo %q is not owner/name; pull requests need a GitHub repository", name, p.Repo),
				"set repo: owner/name for the project in the config")
		} else {
			d.ok(fmt.Sprintf("project %s: repo %s", name, p.Repo))
		}

		switch info, err := os.Stat(p.Path); {
		case err == nil && info.IsDir():
			d.checkClone(name, p.Path)
		case err == nil:
			d.warn(fmt.Sprintf("project %s: %s exists but is not a directory", name, p.Path),
				"move it aside, or set path for the project in the config")
		case os.IsNotExist(err):
			d.ok(fmt.Sprintf("project %s: no clone at %s yet; it will be cloned there", name, p.Path))
		default:
			d.warn(fmt.Sprintf("project %s: cannot read %s: %v", name, p.Path, err), "fix the path's permissions")
		}

		if p.Paused {
			d.warn(fmt.Sprintf("project %s: paused — queued work will not start", name),
				"set paused: false for the project in the config")
		} else {
			d.ok(fmt.Sprintf("project %s: not paused", name))
		}
	}
}

// checkClone checks an existing project directory the way the engine will use it. A directory
// with no .git is cloned into, which git allows only when it is empty. A checkout needs no
// origin remote of its own: onett fetches from and pushes to the project's configured repo, and
// writes origin into the checkout itself (internal/workspace), so no git runs here.
func (d *doctor) checkClone(name, path string) {
	if _, err := os.Stat(filepath.Join(path, ".git")); os.IsNotExist(err) {
		if entries, err := os.ReadDir(path); err == nil && len(entries) == 0 {
			d.ok(fmt.Sprintf("project %s: %s is empty; it will be cloned there", name, path))
			return
		}
		d.fail(fmt.Sprintf("project %s: %s is not a git checkout and is not empty, so onett cannot clone into it", name, path),
			"point path at a clone of the repository, or remove path so onett clones it itself")
		return
	}
	d.ok(fmt.Sprintf("project %s: clone at %s", name, path))
}

// checkSelfUpdate says whether the daemon will keep itself current. It is silent when there is
// no self_project or self-update is switched off on purpose.
func (d *doctor) checkSelfUpdate(cfg *config.Config) {
	if cfg.SelfProject == "" {
		return
	}
	su := cfg.LoopsFor(cfg.SelfProject).SelfUpdate
	if su.Enabled != nil && !*su.Enabled {
		return
	}
	if strings.TrimSpace(su.Command) == "" {
		d.warn("self-update is off: no command", "set loops.self_update.command")
		return
	}
	d.ok("self-update is on for " + cfg.SelfProject)
}

// checkDaemon asks the daemon's health route whether it is up.
func (d *doctor) checkDaemon(base string) {
	ctx, cancel := context.WithTimeout(context.Background(), externalTimeout)
	defer cancel()
	h, err := client.New(base, "").Health(ctx)
	if err != nil {
		d.warn(fmt.Sprintf("daemon: not reachable at %s (%v)", base, err),
			"run `onett serve`, or `onett service install` to keep it running")
		return
	}
	if !h.OK {
		d.warn(fmt.Sprintf("daemon: %s reports not ok", base), "check the daemon log")
		return
	}
	d.ok(fmt.Sprintf("daemon: running at %s (version %s)", base, h.Version))
	// A daemon started before the last build keeps running the old code until it is restarted.
	if h.Version != version {
		d.warn(fmt.Sprintf("daemon: runs version %s, but this onett is version %s", h.Version, version),
			"restart the daemon (stop `onett serve` and start it again) so it runs this build")
	}
}

// checkPreflight reports the daemon's own last check of each project's tool directories. It has
// to come from the daemon: a launchd service can be refused access to a path (an external drive)
// that this terminal can read. Skipped when the daemon cannot be asked.
func (d *doctor) checkPreflight() {
	c, err := apiClient()
	if err != nil {
		return
	}
	ctx, cancel := context.WithTimeout(context.Background(), externalTimeout)
	defer cancel()
	stats, err := c.Stats(ctx)
	if err != nil {
		return
	}
	volume := false
	for _, p := range stats.Preflight {
		if p.OK {
			d.ok("daemon preflight " + p.Project + ": tool directories readable")
		} else {
			d.fail("daemon preflight "+p.Project+": cannot read "+p.Path+" ("+p.Error+")", p.Fix)
			volume = volume || underVolumes(p.Path)
		}
	}
	if volume {
		d.checkAdhocSigning()
	}
}

// goos is runtime.GOOS; a test replaces it.
var goos = runtime.GOOS

// underVolumes reports whether path, with symlinks resolved, is on an external volume (macOS
// mounts them under /Volumes).
func underVolumes(path string) bool {
	resolved, err := filepath.EvalSymlinks(path)
	if err != nil {
		resolved = path
	}
	return strings.HasPrefix(resolved, "/Volumes/")
}

// isAdhocSigned reports whether `codesign -dv` output describes an ad-hoc signature. macOS
// privacy grants for such code are tied to its hash, so every build loses them.
func isAdhocSigned(codesignOutput string) bool {
	return strings.Contains(codesignOutput, "Signature=adhoc")
}

// checkAdhocSigning warns when an unreadable external-volume path goes with an ad-hoc signed
// onett binary: the likely cause is a Full Disk Access grant lost on the last update.
func (d *doctor) checkAdhocSigning() {
	if goos != "darwin" {
		return
	}
	exe, err := os.Executable()
	if err != nil {
		return
	}
	out, _ := runExternal("codesign", "-dv", exe)
	if !isAdhocSigned(out) {
		return
	}
	d.warn(exe+" is ad-hoc signed, so macOS forgets its Full Disk Access grant whenever the binary changes",
		"build with a stable code-signing certificate (set ONETT_CODESIGN_IDENTITY for scripts/build.sh, see the README), then grant Full Disk Access again")
}

// firstLine returns the first non-empty line of out, or of err when out has none. With a nil err
// and empty out it returns "".
func firstLine(out string, err error) string {
	for _, l := range strings.Split(out, "\n") {
		if l = strings.TrimSpace(l); l != "" {
			return l
		}
	}
	if err != nil {
		return err.Error()
	}
	return ""
}
