package main

import (
	"bytes"
	"context"
	"encoding/xml"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"runtime"
	"strings"
	"text/template"
	"time"

	"github.com/bobbyrc/onett/internal/config"
)

// serviceLabel is the launchd label of the daemon. The plist file is named after it.
const serviceLabel = "io.onett.serve"

// logFileName is the daemon's log, written to ~/Library/Logs/onett.
const logFileName = "onett.log"

// externalTimeout bounds each command the service and doctor commands run.
const externalTimeout = 10 * time.Second

// Package variables so tests can stand in for the host: the OS, the user id, the LaunchAgents
// directory and the command runner. Production code never reassigns them.
var (
	hostOS = runtime.GOOS

	currentUID = os.Getuid

	// launchAgentsDir is ~/Library/LaunchAgents, where launchd finds per-user agents.
	launchAgentsDir = func() string {
		home, err := os.UserHomeDir()
		if err != nil {
			return ""
		}
		return filepath.Join(home, "Library", "LaunchAgents")
	}()

	// serviceLogPath is where launchd writes the daemon's output: ~/Library/Logs/onett/onett.log,
	// not the data directory. launchd opens the file itself, before onett starts, and macOS refuses
	// launchd a data directory on an external volume, so the job exits with EX_CONFIG (#515).
	serviceLogPath = func() (string, error) {
		home, err := os.UserHomeDir()
		if err != nil {
			return "", fmt.Errorf("find home directory for ~/Library/Logs: %w", err)
		}
		return filepath.Join(home, "Library", "Logs", "onett", logFileName), nil
	}

	// pause waits between launchctl polls and retries; tests replace it so they do not sleep.
	pause = time.Sleep

	// commandRunner runs an external program and returns its combined stdout and stderr.
	commandRunner = func(ctx context.Context, name string, args ...string) (string, error) {
		out, err := exec.CommandContext(ctx, name, args...).CombinedOutput()
		return string(out), err
	}
)

// runExternal runs one external command through commandRunner with externalTimeout.
func runExternal(name string, args ...string) (string, error) {
	ctx, cancel := context.WithTimeout(context.Background(), externalTimeout)
	defer cancel()
	return commandRunner(ctx, name, args...)
}

// cmdService installs, removes or reports the launchd agent that keeps `onett serve` running.
func cmdService(e *env, args []string) error {
	if len(args) == 0 {
		return usagef("usage: onett service install|uninstall|status [--config P]")
	}
	action := args[0]
	switch action {
	case "-h", "-help", "--help", "help":
		fmt.Fprintln(e.out, "usage: onett service install|uninstall|status [--config P]")
		return nil
	case "install", "uninstall", "status":
	default:
		return usagef("unknown service action %q: want install, uninstall or status", action)
	}
	fs := newFlagSet("service "+action, e)
	cfgFlag := fs.String("config", "", "config file (default $ONETT_CONFIG or ~/.config/onett/onett.yaml)")
	positional, err := parseArgs(fs, args[1:])
	if err != nil {
		return err
	}
	if err := requireArgs(positional, 0, "service "+action+" [--config P]"); err != nil {
		return err
	}
	if hostOS != "darwin" {
		return fmt.Errorf("onett service uses launchd, which only runs on macOS (this is %s)", hostOS)
	}
	switch action {
	case "install":
		return serviceInstall(e, *cfgFlag)
	case "uninstall":
		return serviceUninstall(e)
	default:
		return serviceStatus(e, *cfgFlag)
	}
}

// serviceInstall writes the plist and loads it. When the plist already exists and renders the same,
// it only restarts the running service, so repeated installs are harmless. When it differs (an
// older onett wrote it, or the PATH or config variables changed), the new plist replaces it and
// the service is unloaded and loaded again: launchd reads the plist only at load time.
func serviceInstall(e *env, cfgFlag string) error {
	plist, err := plistPath()
	if err != nil {
		return err
	}
	cfgPath, err := configPath(cfgFlag)
	if err != nil {
		return err
	}
	cfg, err := loadConfig(cfgPath)
	if err != nil {
		return err
	}
	absCfg, err := filepath.Abs(cfgPath)
	if err != nil {
		return fmt.Errorf("resolve config path: %w", err)
	}
	exe, err := onettExecutable()
	if err != nil {
		return err
	}
	dataDir, err := filepath.Abs(cfg.Server.DataDir)
	if err != nil {
		return fmt.Errorf("resolve data dir: %w", err)
	}
	if err := os.MkdirAll(dataDir, 0o700); err != nil {
		return fmt.Errorf("create data dir: %w", err)
	}
	logPath, err := serviceLogPath()
	if err != nil {
		return err
	}
	// launchd opens the log file before the daemon starts, so its directory must exist.
	if err := os.MkdirAll(filepath.Dir(logPath), 0o700); err != nil {
		return fmt.Errorf("create log dir: %w", err)
	}
	// launchd starts the daemon with none of this shell's environment, so record each variable
	// the config references: without them the config does not load. PATH is recorded anyway.
	data, err := os.ReadFile(absCfg)
	if err != nil {
		return fmt.Errorf("read config: %w", err)
	}
	var vars []envVar
	for _, name := range config.EnvRefs(data) {
		if name != "PATH" {
			vars = append(vars, envVar{Name: name, Value: os.Getenv(name)})
		}
	}

	body, err := renderPlist(plistSpec{
		Args:    []string{exe, "serve", "--config", absCfg},
		Path:    os.Getenv("PATH"),
		Env:     vars,
		LogPath: logPath,
	})
	if err != nil {
		return err
	}
	target := serviceTarget()
	existing, readErr := os.ReadFile(plist)
	if readErr != nil && !errors.Is(readErr, os.ErrNotExist) {
		return readErr
	}
	if readErr == nil {
		// Writing over a file keeps its mode, and this one can hold secrets: one that an older
		// onett or an editor left readable by everyone is made private first.
		if err := os.Chmod(plist, 0o600); err != nil {
			return fmt.Errorf("make %s private: %w", plist, err)
		}
	}
	if readErr == nil && string(existing) == body {
		fmt.Fprintf(e.out, "already installed: %s\n", plist)
		// A failed earlier install or update can leave the plist on disk with the job unloaded;
		// kickstart cannot start a job launchd does not know, so load it instead.
		if out, err := runExternal("launchctl", "print", target); err != nil && notLoadedOutput(out) {
			if err := bootstrapService(plist); err != nil {
				return err
			}
			fmt.Fprintf(e.out, "loaded %s\n", serviceLabel)
			return nil
		}
		if _, err := runLaunchctl("kickstart", "-k", target); err != nil {
			return err
		}
		fmt.Fprintf(e.out, "restarted %s\n", serviceLabel)
		return nil
	}
	if err := os.MkdirAll(filepath.Dir(plist), 0o755); err != nil {
		return fmt.Errorf("create %s: %w", filepath.Dir(plist), err)
	}
	// Only the user may read it: recorded variables can hold secrets.
	if err := os.WriteFile(plist, []byte(body), 0o600); err != nil {
		return fmt.Errorf("write %s: %w", plist, err)
	}
	if readErr == nil {
		// Unloading stops the running daemon; with the old plist that also kills run shims, so
		// install while the factory is idle. A service that was not loaded is fine.
		out, err := runExternal("launchctl", "bootout", target)
		if err != nil && !notLoadedOutput(out) {
			return launchctlError([]string{"bootout", target}, out, err)
		}
		// bootout returns before launchd has finished removing the job, and a bootstrap
		// straight after it fails with error 5.
		waitUnloaded(target)
		fmt.Fprintf(e.out, "updated %s\n", plist)
	}
	// On failure the plist stays as written: a later install sees it, finds the job not
	// loaded and loads it.
	if err := bootstrapService(plist); err != nil {
		return err
	}
	fmt.Fprintf(e.out, "installed %s\n  plist: %s\n  log:   %s\n", serviceLabel, plist, logPath)
	if len(vars) > 0 {
		names := make([]string, len(vars))
		for i, v := range vars {
			names[i] = v.Name
		}
		fmt.Fprintf(e.out, "  env:   %s (from the config; uninstall and install again to change them)\n", strings.Join(names, ", "))
	}
	return nil
}

// unloadPolls and unloadInterval bound how long waitUnloaded waits for launchd: 15 seconds.
const (
	unloadPolls    = 60
	unloadInterval = 250 * time.Millisecond
)

// waitUnloaded polls `launchctl print` until launchd reports the service gone. It gives up
// quietly after the bound: bootstrapService retries the errors a lingering job causes.
func waitUnloaded(target string) {
	for range unloadPolls {
		if out, err := runExternal("launchctl", "print", target); err != nil && notLoadedOutput(out) {
			return
		}
		pause(unloadInterval)
	}
}

// bootstrapAttempts is how many times bootstrapService tries; the wait doubles from 500ms.
const bootstrapAttempts = 5

// bootstrapService loads the plist into the user's launchd domain. launchd answers a bootstrap
// that races a recent bootout with exit status 5 (Input/output error), so only that failure is
// retried, with a growing wait; any other error is returned at once.
func bootstrapService(plist string) error {
	wait := 500 * time.Millisecond
	args := []string{"bootstrap", launchdDomain(), plist}
	var err error
	for i := range bootstrapAttempts {
		var out string
		if out, err = runLaunchctl(args...); err == nil {
			return nil
		}
		if !busyOutput(out, err) || i == bootstrapAttempts-1 {
			break
		}
		pause(wait)
		wait *= 2
	}
	return err
}

// busyOutput reports whether a launchctl failure is the transient error 5.
func busyOutput(out string, err error) bool {
	return strings.Contains(out, "Input/output error") || strings.Contains(err.Error(), "exit status 5")
}

// serviceUninstall unloads the service and removes its plist. A service that was not loaded is
// not an error.
func serviceUninstall(e *env) error {
	plist, err := plistPath()
	if err != nil {
		return err
	}
	out, err := runExternal("launchctl", "bootout", serviceTarget())
	if err != nil && !notLoadedOutput(out) {
		return launchctlError([]string{"bootout", serviceTarget()}, out, err)
	}
	if err := os.Remove(plist); err != nil {
		if errors.Is(err, os.ErrNotExist) {
			fmt.Fprintf(e.out, "%s is not installed\n", serviceLabel)
			return nil
		}
		return fmt.Errorf("remove %s: %w", plist, err)
	}
	fmt.Fprintf(e.out, "uninstalled %s (removed %s)\n", serviceLabel, plist)
	return nil
}

// pidLine matches the pid line of `launchctl print`, which is present only while the process runs.
var pidLine = regexp.MustCompile(`(?m)^\s*pid = (\d+)\s*$`)

// serviceStatus reports whether launchd is running the daemon and where its log is.
func serviceStatus(e *env, cfgFlag string) error {
	plist, err := plistPath()
	if err != nil {
		return err
	}
	out, _ := runExternal("launchctl", "print", serviceTarget())
	_, statErr := os.Stat(plist)
	installed := statErr == nil

	if m := pidLine.FindStringSubmatch(out); m != nil {
		fmt.Fprintf(e.out, "running (pid %s)\n", m[1])
	} else if installed {
		fmt.Fprintln(e.out, "installed, not running")
	} else {
		fmt.Fprintln(e.out, "not installed")
	}

	logPath, err := serviceLogPath()
	if err != nil {
		return err
	}
	fmt.Fprintf(e.out, "log: %s\n", logPath)
	return nil
}

// plistSpec is what the plist template needs.
type plistSpec struct {
	Label   string
	Args    []string
	Path    string
	Env     []envVar // recorded besides PATH
	LogPath string
}

// envVar is one environment variable set in the plist.
type envVar struct {
	Name, Value string
}

// plistText is the launchd property list. Every value goes through xmlEscape.
const plistText = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
	<key>Label</key>
	<string>{{xmlEscape .Label}}</string>
	<key>ProgramArguments</key>
	<array>
{{- range .Args}}
		<string>{{xmlEscape .}}</string>
{{- end}}
	</array>
	<key>EnvironmentVariables</key>
	<dict>
		<key>PATH</key>
		<string>{{xmlEscape .Path}}</string>
{{- range .Env}}
		<key>{{xmlEscape .Name}}</key>
		<string>{{xmlEscape .Value}}</string>
{{- end}}
	</dict>
	<key>RunAtLoad</key>
	<true/>
	<key>KeepAlive</key>
	<true/>
	<key>AbandonProcessGroup</key>
	<true/>
	<key>ThrottleInterval</key>
	<integer>10</integer>
	<key>StandardOutPath</key>
	<string>{{xmlEscape .LogPath}}</string>
	<key>StandardErrorPath</key>
	<string>{{xmlEscape .LogPath}}</string>
</dict>
</plist>
`

var plistTemplate = template.Must(template.New("plist").
	Funcs(template.FuncMap{"xmlEscape": xmlEscape}).
	Parse(plistText))

// renderPlist returns the plist for spec. Label defaults to serviceLabel.
func renderPlist(spec plistSpec) (string, error) {
	if spec.Label == "" {
		spec.Label = serviceLabel
	}
	var b bytes.Buffer
	if err := plistTemplate.Execute(&b, spec); err != nil {
		return "", fmt.Errorf("render plist: %w", err)
	}
	return b.String(), nil
}

// xmlEscape escapes s for use as XML character data, including quotes and control whitespace.
func xmlEscape(s string) string {
	var b bytes.Buffer
	_ = xml.EscapeText(&b, []byte(s))
	return b.String()
}

// plistPath is where the plist lives: ~/Library/LaunchAgents/io.onett.serve.plist.
func plistPath() (string, error) {
	if launchAgentsDir == "" {
		return "", errors.New("find home directory for ~/Library/LaunchAgents")
	}
	return filepath.Join(launchAgentsDir, serviceLabel+".plist"), nil
}

// domain is the launchd domain of the logged-in user, gui/<uid>.
func launchdDomain() string {
	return fmt.Sprintf("gui/%d", currentUID())
}

// serviceTarget is the service's full launchd name, gui/<uid>/io.onett.serve.
func serviceTarget() string {
	return launchdDomain() + "/" + serviceLabel
}

// onettExecutable is the running binary's absolute path with symlinks resolved, so the plist
// keeps working after the symlink (for example a Homebrew link) is re-pointed.
func onettExecutable() (string, error) {
	exe, err := os.Executable()
	if err != nil {
		return "", fmt.Errorf("find onett binary: %w", err)
	}
	resolved, err := filepath.EvalSymlinks(exe)
	if err != nil {
		return "", fmt.Errorf("resolve onett binary: %w", err)
	}
	abs, err := filepath.Abs(resolved)
	if err != nil {
		return "", fmt.Errorf("resolve onett binary: %w", err)
	}
	return abs, nil
}

// runLaunchctl runs launchctl with args and turns a failure into an error that includes its output.
func runLaunchctl(args ...string) (string, error) {
	out, err := runExternal("launchctl", args...)
	if err != nil {
		return out, launchctlError(args, out, err)
	}
	return out, nil
}

func launchctlError(args []string, out string, err error) error {
	msg := strings.TrimSpace(out)
	if msg == "" {
		return fmt.Errorf("launchctl %s: %w", strings.Join(args, " "), err)
	}
	return fmt.Errorf("launchctl %s: %w: %s", strings.Join(args, " "), err, msg)
}

// notLoadedOutput reports whether launchctl said the service was not loaded to begin with.
func notLoadedOutput(out string) bool {
	for _, s := range []string{"No such process", "Could not find service", "not loaded", "No such file"} {
		if strings.Contains(out, s) {
			return true
		}
	}
	return false
}
