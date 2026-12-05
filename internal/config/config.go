// Package config defines onett.yaml. load.go reads, defaults and validates it.
//
// The struct tags are the file format; the JSON tags are how GET /api/v1/config shows it.
package config

import (
	"time"

	"github.com/bobbyrc/onett/internal/domain"
)

// Duration is a time.Duration written as "15m" in YAML and JSON.
type Duration struct{ time.Duration }

// Size is a number of bytes written as "25MB" in YAML and JSON (a bare number is bytes). K, M and
// G are powers of 1024.
type Size int64

type Config struct {
	Server   Server              `yaml:"server" json:"server"`
	Chat     Chat                `yaml:"chat" json:"chat"`
	Limits   Limits              `yaml:"limits" json:"limits"`
	Harness  map[string]Harness  `yaml:"harnesses" json:"harnesses"`
	Agents   map[string]Agent    `yaml:"agents" json:"agents"`
	Routing  map[string]string   `yaml:"routing" json:"routing" onett:"ref:agents"` // task kind → agent name
	Policies map[string]Policy   `yaml:"policies" json:"policies"`
	Projects map[string]*Project `yaml:"projects" json:"projects"`
	Loops    Loops               `yaml:"loops" json:"loops"`
	Notify   []Notifier          `yaml:"notify" json:"notify"`
	Channels []Channel           `yaml:"channels" json:"channels"` // two-way links such as a Telegram bot
	// SelfProject names the project that is onett itself; factory friction is filed there.
	SelfProject string `yaml:"self_project" json:"self_project" onett:"ref:projects"`

	// Path is the file this config was loaded from (not part of the file).
	Path string `yaml:"-" json:"path"`

	// Warnings lists notices from loading, such as a retired key that was ignored. The daemon logs them.
	Warnings []string `yaml:"-" json:"-"`

	expanded []string `yaml:"-" json:"-"` // values substituted for ${NAME} references at load time; redacted wherever they appear
	// defaultRoutes records the task kinds whose routing was filled from the built-in defaults.
	defaultRoutes map[string]bool `yaml:"-" json:"-"`
	// nameConflicts lists agents set under both their old and their current name; Validate
	// reports them.
	nameConflicts []string `yaml:"-" json:"-"`
}

type Server struct {
	Addr      string `yaml:"addr" json:"addr"`             // default 127.0.0.1:7777
	DataDir   string `yaml:"data_dir" json:"data_dir"`     // default ~/.local/share/onett
	PublicURL string `yaml:"public_url" json:"public_url"` // for links in notifications; default http://<addr>
	// AllowedHosts are extra Host header values the server accepts (DNS-rebinding guard).
	// localhost, 127.0.0.1, ::1 and the host parts of addr and public_url are always allowed.
	// A wildcard bind (0.0.0.0, ::) adds no name: to reach onett remotely (e.g. over
	// Tailscale), list the name you use here, or requests get 421 Misdirected Request.
	AllowedHosts []string `yaml:"allowed_hosts" json:"allowed_hosts,omitempty"`
	// Keep event history for this long. Older events are deleted once a day. Default 720h (30 days).
	RetainEvents Duration `yaml:"retain_events" json:"retain_events"`
	// Keep agent run logs for this long. Older logs are deleted once a day. Default 2160h (90 days).
	RetainRunLogs Duration `yaml:"retain_run_logs" json:"retain_run_logs"`
}

// Chat holds the settings of the owner's chat with the orchestrator.
type Chat struct {
	Attachments ChatAttachments `yaml:"attachments" json:"attachments"`
	// Keep the agent for an orchestrator or goal conversation available this long after its last
	// message (default 30m). A negative value starts a new agent process for every message.
	//
	// Implementation: keeping the process alive reuses its prompt cache and tool connections;
	// after the timeout, the next message resumes the session in a new process.
	SessionIdleTimeout Duration `yaml:"session_idle_timeout" json:"session_idle_timeout"`
	// AgentMayApproveMerges lets the chief of staff approve or reject a merge approval when you
	// tell it to in chat (default false). Off, only a person decides an approval: on the approval
	// card, in a chat channel, or with `onett approve` in their own terminal. On, the gate of the
	// supervised policy is held only by the agent's instructions, in every turn it runs.
	AgentMayApproveMerges bool `yaml:"agent_may_approve_merges" json:"agent_may_approve_merges" default:"false"`
	// AgentMayResume lets the chief of staff resume the factory, a project and a goal someone
	// paused when you tell it to in chat, and block or finish such a goal (default false). Off,
	// agents can pause but only a person resumes, and a paused goal is the owner's alone.
	AgentMayResume bool `yaml:"agent_may_resume" json:"agent_may_resume" default:"false"`
}

// ChatAttachments bounds the photos and files the owner attaches to a chat message. They are
// stored under <data_dir>/attachments.
type ChatAttachments struct {
	// MaxSize is the largest single file accepted, such as "25MB" (default 25MB). A larger upload
	// is refused with 413 and nothing is kept.
	MaxSize Size `yaml:"max_size" json:"max_size"`
	// MaxPerMessage is how many files one message may carry (default 10).
	MaxPerMessage int `yaml:"max_per_message" json:"max_per_message"`
	// Retention is how long an attachment is kept; older files and their records are deleted once
	// a day, and a message that referenced one shows without it (default 720h = 30 days).
	Retention Duration `yaml:"retention" json:"retention"`
}

type Limits struct {
	MaxConcurrentRuns int      `yaml:"max_concurrent_runs" json:"max_concurrent_runs"`   // default 3
	MaxRunsPerProject int      `yaml:"max_runs_per_project" json:"max_runs_per_project"` // default 1
	StallTimeout      Duration `yaml:"stall_timeout" json:"stall_timeout"`               // default 15m
	RunTimeout        Duration `yaml:"run_timeout" json:"run_timeout"`                   // default 2h
	MaxAttempts       int      `yaml:"max_attempts" json:"max_attempts"`                 // default 3
	// Once today's metered agent cost reaches this amount, onett stops starting new task runs and
	// pauses automatic goal turns and trigger runs. Work already running can spend past this amount.
	// Chat with the chief of staff can still start, and its metered cost counts toward the amount
	// that pauses new automatic work. 0 means no limit.
	// Flat-rate subscription runs do not count. Codex runs count only when prices are set for that
	// harness.
	//
	// Implementation: subscription billing is configured on a harness; Codex needs a price because
	// it does not report a dollar cost.
	DailyBudgetUSD float64 `yaml:"daily_budget_usd" json:"daily_budget_usd"`
	// MaxGoalTurns is how many orchestrator turns one goal gets before it is blocked (default 40).
	MaxGoalTurns int `yaml:"max_goal_turns" json:"max_goal_turns"`
	// Keeps an agent running if onett restarts, so onett can pick up the run when it comes back.
	// Turn this off to stop agents when onett exits. Default true.
	//
	// Implementation: the onett run-shim process owns the agent and its output while onett is down.
	RunShim *bool `yaml:"run_shim" json:"run_shim,omitempty" default:"true"`
	// MinFreeDisk holds new runs of a project while the disk under its path or the worktrees has
	// less free space than this, such as "5GB" (default 5GB): a full disk fails every run.
	MinFreeDisk Size `yaml:"min_free_disk" json:"min_free_disk"`
}

// HarnessTypes lists the registered harness types, sorted. config cannot import the harness
// package, so the list is kept here for the schema's dropdown; a test compares it with
// harness.Types().
var HarnessTypes = []string{"agy", "claude-code", "codex", "exec", "fake"}

// Harness configures one agent CLI. Type is a registered harness type: agy, claude-code,
// codex, exec, fake.
type Harness struct {
	Type    string            `yaml:"type" json:"type"`
	Command []string          `yaml:"command" json:"command,omitempty"`
	Args    []string          `yaml:"args" json:"args,omitempty"`
	Env     map[string]string `yaml:"env" json:"env,omitempty"`
	// InheritEnv names extra variables passed through from onett's own environment. Agents
	// otherwise get only a small allowlist (PATH, HOME, USER, LANG, TERM, TMPDIR, ...), so
	// secrets loaded into onett (GH_TOKEN, provider tokens) do not reach them.
	InheritEnv []string `yaml:"inherit_env" json:"inherit_env,omitempty"`
	// Add rates when this harness reports token use without a dollar cost, so that usage counts
	// toward the daily budget. A cached-input rate also lets onett estimate the cost of a run while
	// it is in progress.
	Price *Price `yaml:"price" json:"price,omitempty"`
	// Choose how runs from this harness are billed: "auto" detects the billing method,
	// "metered" means you pay per token, and "subscription" means a flat rate. Default "auto".
	// Subscription runs do not count toward the daily spending limit. Change this if runs are
	// counted incorrectly.
	//
	// Implementation: "auto" uses the agent adapter's billing detection; either other value
	// overrides it for every run.
	Billing string `yaml:"billing" json:"billing,omitempty"`
	// Starts agents without some of your personal setup for that program. Claude Code leaves out
	// personal connectors, plugins and hooks. Codex's standard mode ignores config.toml. With the
	// app-server option, hooks and named MCP servers are disabled, but plugins and connectors can
	// still load.
	// Sign-in still works. Other agent types ignore this setting. Default false.
	//
	// Implementation: Claude Code starts without user settings, plugins, hooks or connectors;
	// Codex starts without its user config, but remains signed in.
	Isolate *bool `yaml:"isolate" json:"isolate,omitempty" default:"false"`
	// Settings for Claude Code runs.
	Claude *ClaudeOptions `yaml:"claude" json:"claude,omitempty"`
	// Settings for Codex runs.
	Codex *CodexOptions `yaml:"codex" json:"codex,omitempty"`
	// Settings for Google Antigravity runs.
	Agy *AgyOptions `yaml:"agy" json:"agy,omitempty"`
}

// ClaudeOptions are the options of a `type: claude-code` harness.
type ClaudeOptions struct {
	// Run Claude Code with no sandbox and no permission prompts
	// (--permission-mode bypassPermissions). Off: it runs in auto permission mode, where a
	// classifier approves safe actions and blocks the rest. A permission mode chosen for the
	// conversation or the agent, or one already in the harness args, wins over this.
	FullAccess bool `yaml:"full_access" json:"full_access" default:"false"`
}

// CodexOptions are the options of a `type: codex` harness.
type CodexOptions struct {
	// Run Codex with no sandbox and no permission prompts
	// (--dangerously-bypass-approvals-and-sandbox). Off: it runs in the workspace-write sandbox
	// with approvals reviewed automatically (--approve-for-me), which blocks network access and
	// local listeners. A permission mode chosen for the conversation or the agent, or a sandbox
	// flag already in the harness args, wins over this.
	FullAccess bool `yaml:"full_access" json:"full_access" default:"false"`
	// Keep one Codex process available across chat turns, so you can send follow-up messages while
	// a turn is running and see how much context is used. If this Codex version is not supported,
	// onett uses one process per turn instead. Default false.
	AppServer bool `yaml:"app_server" json:"app_server" default:"false"`
}

// AgyOptions are the options of a `type: agy` harness.
type AgyOptions struct {
	// Run agy with no sandbox and no permission prompts (--dangerously-skip-permissions). Off: it
	// runs with --sandbox, where commands can write only the workspace and temp dirs and have no
	// network. A permission mode chosen for the conversation or the agent, or a permission flag
	// already in the harness args, wins over this.
	FullAccess bool `yaml:"full_access" json:"full_access" default:"false"`
}

// ClaudeFullAccess reports whether the harness's claude section turns full access on.
func (h Harness) ClaudeFullAccess() bool { return h.Claude != nil && h.Claude.FullAccess }

// CodexFullAccess reports whether the harness's codex section turns full access on.
func (h Harness) CodexFullAccess() bool { return h.Codex != nil && h.Codex.FullAccess }

// CodexAppServer reports whether the harness's codex section turns the app-server path on.
func (h Harness) CodexAppServer() bool { return h.Codex != nil && h.Codex.AppServer }

// AgyFullAccess reports whether the harness's agy section turns full access on.
func (h Harness) AgyFullAccess() bool { return h.Agy != nil && h.Agy.FullAccess }

// IsolateOn reports whether the harness's agents run isolated: false unless isolate is true.
func (h Harness) IsolateOn() bool { return h.Isolate != nil && *h.Isolate }

// Price is USD per million tokens. Every field is optional; 0 means unknown. Cached input
// tokens are billed at CachedInputPerMTok, falling back to InputPerMTok when that is 0. That
// fallback is for a finished run only: a run in flight is estimated only when
// CachedInputPerMTok is set (the engine's costSoFar).
type Price struct {
	InputPerMTok       float64 `yaml:"input_per_mtok" json:"input_per_mtok"`
	OutputPerMTok      float64 `yaml:"output_per_mtok" json:"output_per_mtok"`
	CachedInputPerMTok float64 `yaml:"cached_input_per_mtok" json:"cached_input_per_mtok"`
}

// Estimate returns the cost of a run from its token counts. input includes cached.
func (p Price) Estimate(input, cached, output int64) float64 {
	cached = min(max(cached, 0), input)
	cachedPrice := p.CachedInputPerMTok
	if cachedPrice == 0 {
		cachedPrice = p.InputPerMTok
	}
	return (float64(input-cached)*p.InputPerMTok + float64(cached)*cachedPrice + float64(output)*p.OutputPerMTok) / 1e6
}

// Agent is a role: which harness and model run it and with what instructions.
type Agent struct {
	Harness string `yaml:"harness" json:"harness" onett:"ref:harnesses"`
	Model   string `yaml:"model" json:"model,omitempty"`
	// Choose how much reasoning the agent uses, in the harness's own terms. Leave empty for its
	// default. A conversation's setting takes precedence.
	Effort string `yaml:"effort" json:"effort,omitempty"`
	// Choose the agent's permission or sandbox mode. Available choices depend on the agent type;
	// leave empty to use its default. A conversation's settings take precedence.
	PermissionMode string `yaml:"permission_mode" json:"permission_mode,omitempty"`
	// Choose a built-in instruction set with "builtin:<name>" or give the path to a Markdown file
	// relative to this config file. Use this or the inline instructions below, not both.
	Prompt string `yaml:"prompt" json:"prompt"`
	// Write this agent's instructions directly in the config file. Use this or the instruction file
	// above, not both.
	PromptText string   `yaml:"prompt_text" json:"prompt_text,omitempty"`
	Args       []string `yaml:"args" json:"args,omitempty"`
	// Description is shown in the UI and given to the chief of staff so it can pick roles.
	Description string `yaml:"description" json:"description,omitempty"`
	// Title is the agent's human job title, such as "Senior Engineer".
	Title string `yaml:"title" json:"title,omitempty"`
	// Context lists repo-relative files the agent reads before it starts. A path the worktree
	// lacks is skipped.
	Context []string `yaml:"context" json:"context,omitempty"`
	// Tools are harness-native tool permission rules the agent's runs are pre-approved for
	// (claude-code: "Bash(go test:*)"). A harness without such rules ignores them.
	Tools []string `yaml:"tools" json:"tools,omitempty"`
	// Disabled removes the agent from use: no task is routed to it and it cannot be named
	// directly. A built-in agent can be disabled this way but not deleted. Disabling is refused
	// while a route still uses the agent, so move those routes first.
	Disabled bool `yaml:"disabled" json:"disabled,omitempty"`
	// Origin says where the agent came from: builtin, edited (a built-in with changes) or custom.
	// It is computed from the file, not read from it.
	Origin AgentOrigin `yaml:"-" json:"origin"`
}

type Rule struct {
	// File patterns that match changed files, such as `deploy/**` or `*.sql`.
	Paths  []string `yaml:"paths" json:"paths,omitempty"`
	Labels []string `yaml:"labels" json:"labels,omitempty"` // any label matches
	Kinds  []string `yaml:"kinds" json:"kinds,omitempty"`   // any task kind matches
	// Sources matches the task source ("followup", "retro", "github_issue", "signal", ...).
	Sources []string    `yaml:"sources" json:"sources,omitempty"`
	Risk    domain.Risk `yaml:"risk" json:"risk"`
	Reason  string      `yaml:"reason" json:"reason"`
}

type Gate struct {
	AutoMerge     bool `yaml:"auto_merge" json:"auto_merge"`
	RequireReview bool `yaml:"require_review" json:"require_review"`
	RequireCI     bool `yaml:"require_ci" json:"require_ci"`
}

type Policy struct {
	// A change with more added and deleted lines than this is at least medium risk.
	MaxLines int `yaml:"max_lines" json:"max_lines"`
	// Set the largest number of changed files that can remain low risk. Larger changes are at least
	// medium risk.
	MaxFiles int `yaml:"max_files" json:"max_files"`
	// Chooses the rules to use instead of the built-in rules. An empty list removes all built-in
	// rules, including rules that match labels, task kinds or sources. Extra rules still apply,
	// including any path rules they contain.
	Rules []Rule `yaml:"rules" json:"rules"`
	// Add these rules alongside the selected rules. Use this to keep the built-in protections while
	// adding project-specific rules.
	//
	// Implementation: when Rules is unset, these extend the defaults; otherwise they extend Rules.
	ExtraRules []Rule `yaml:"extra_rules" json:"extra_rules,omitempty"`
	// When risk rules require CI and Require checks is off, wait this long after onett first sees a
	// new commit for checks to appear. If none appear, the policy treats the pull request as having
	// no CI. Default 3m.
	CIGrace Duration `yaml:"ci_grace" json:"ci_grace"`
	// For risk levels whose merge rules require CI, block the task if no checks appear after 30
	// minutes. This overrides the CI grace period. Risk levels that do not require CI are unaffected.
	RequireChecks bool `yaml:"require_checks" json:"require_checks"`
	// Set the merge and review requirements for low-, medium-, and high-risk changes.
	Gates map[string]Gate `yaml:"gates" json:"gates"`
}

type Project struct {
	Name          string `yaml:"-" json:"name"`
	Repo          string `yaml:"repo" json:"repo"`                          // owner/name on GitHub
	Path          string `yaml:"path" json:"path"`                          // local clone; default <data_dir>/repos/<name>
	DefaultBranch string `yaml:"default_branch" json:"default_branch"`      // default main
	Policy        string `yaml:"policy" json:"policy" onett:"ref:policies"` // default "default"
	// Instructions are appended to every agent prompt for this project.
	Instructions string            `yaml:"instructions" json:"instructions,omitempty"`
	Env          map[string]string `yaml:"env" json:"env,omitempty"` // added to agent sessions
	// Customize agent roles for this project without changing the roles used by other projects.
	//
	// Implementation: set values replace the global role's values; a new name adds a role used
	// only by this project.
	Agents map[string]Agent `yaml:"agents" json:"agents,omitempty"`
	// Routing overrides the global task kind → agent routing for this project.
	Routing map[string]string `yaml:"routing" json:"routing,omitempty" onett:"ref:agents"`
	// Checks run in the worktree after the agent finishes and before onett commits and
	// pushes (formatters, linters, fast tests). A failing check fails the attempt: the task is
	// re-queued with the check's output, like a CI failure, without spending a CI run.
	Checks []Check `yaml:"checks" json:"checks,omitempty"`
	// Setup runs in a fresh worktree before the agent starts (install dependencies, generate
	// code), so the agent can build and test. A failing setup command fails the attempt before
	// the agent runs: the task is re-queued with the command's output. Setup and checks run
	// with the agent's environment, not onett's, because they execute code the agent may
	// have written.
	Setup []Check `yaml:"setup" json:"setup,omitempty"`
	// Intake sources turn external work queues into tasks: each command prints tasks as JSON
	// lines (see docs/plugins.md, "Intake sources"). Run by the exec_intake loop.
	Intake  []IntakeSource `yaml:"intake" json:"intake,omitempty"`
	Deploy  *Deploy        `yaml:"deploy" json:"deploy,omitempty"`
	Observe []Observer     `yaml:"observe" json:"observe,omitempty"`
	// Loops overrides the global loop settings for this project.
	Loops *Loops `yaml:"loops" json:"loops,omitempty"`
	// Paused stops the scheduler from starting runs and the loops from creating tasks.
	Paused bool `yaml:"paused" json:"paused"`
}

type Deploy struct {
	Type    string         `yaml:"type" json:"type"`
	Options map[string]any `yaml:"options" json:"options,omitempty"`
	// HealthURL must answer 2xx during the verify window. Empty skips the HTTP check.
	HealthURL string `yaml:"health_url" json:"health_url,omitempty"`
	// Logs is a shell command that prints the service's recent logs (e.g. "tail -n 200
	// /var/log/app.log", "vercel logs <url>"). Its output tail is attached to incidents.
	Logs string `yaml:"logs" json:"logs,omitempty"`
	// VerifyFor is how long a release is watched before it is called healthy. Default 10m.
	VerifyFor Duration `yaml:"verify_for" json:"verify_for"`
	// Timeout fails a release still building after this long. Default 30m.
	Timeout Duration `yaml:"timeout" json:"timeout"`
	// AutoRollback rolls back on a failed verify window. Default true.
	AutoRollback *bool `yaml:"auto_rollback" json:"auto_rollback,omitempty" default:"true"`
}

type Observer struct {
	Name    string         `yaml:"name" json:"name"`
	Type    string         `yaml:"type" json:"type"`
	Options map[string]any `yaml:"options" json:"options,omitempty"`
}

type Notifier struct {
	Type        string         `yaml:"type" json:"type"`
	Options     map[string]any `yaml:"options" json:"options,omitempty"`
	MinPriority string         `yaml:"min_priority" json:"min_priority,omitempty"`
}

type Loop struct {
	Enabled *bool    `yaml:"enabled" json:"enabled,omitempty" default:"true"`
	Every   Duration `yaml:"every" json:"every"`
}

// On reports whether the loop is enabled (default true).
func (l Loop) On() bool { return l.Enabled == nil || *l.Enabled }

type Loops struct {
	// IssueIntake turns open issues carrying Label into tasks.
	IssueIntake struct {
		Loop  `yaml:",inline"`
		Label string `yaml:"label" json:"label"` // default "onett"
	} `yaml:"issue_intake" json:"issue_intake"`
	// PRShepherd moves tasks in review through CI, review, policy and merge.
	PRShepherd Loop `yaml:"pr_shepherd" json:"pr_shepherd"`
	// DeployWatch releases merged work and verifies it.
	DeployWatch Loop `yaml:"deploy_watch" json:"deploy_watch"`
	// ProdWatch polls observers and opens incident tasks.
	ProdWatch struct {
		Loop     `yaml:",inline"`
		MinLevel string `yaml:"min_level" json:"min_level"` // default "error"
		MinCount int64  `yaml:"min_count" json:"min_count"` // default 1
	} `yaml:"prod_watch" json:"prod_watch"`
	// Retro periodically gives an improver agent the evidence of what went wrong recently
	// (blocked/failed tasks and their reasons, open friction, incidents, review findings) to fix
	// the top problem, consolidate duplicate friction issues and file follow-ups. Default every
	// 24h; enabled by default only for self_project (it spends agent time).
	Retro struct {
		Loop     `yaml:",inline"`
		Lookback Duration `yaml:"lookback" json:"lookback"` // evidence window; default = Every
	} `yaml:"retro" json:"retro"`
	// ExecIntake runs each project's intake sources. Default every 1m.
	ExecIntake Loop `yaml:"exec_intake" json:"exec_intake"`
	// Updates onett to its latest release after that release has been healthy on staging for the
	// time set below. Applies only to the project named in self_project when enabled.
	SelfUpdate struct {
		Loop       `yaml:",inline"`
		MinHealthy Duration `yaml:"min_healthy" json:"min_healthy"` // default 10m
		// Command to run to update this onett instance.
		//
		// Implementation: it runs through sh -c in the background with ONETT_UPDATE_REF set to the
		// commit to install.
		Command string `yaml:"command" json:"command"`
	} `yaml:"self_update" json:"self_update"`
	// Goals wakes the orchestrator on each active goal whose last step has settled. Default every 1m.
	Goals Loop `yaml:"goals" json:"goals"`
	// Heartbeat wakes the orchestrator on a schedule when the attention digest (blocked or
	// failed work, stuck queues, failed deploys, pending approvals) has an item it has not
	// shown before. Default every 15m.
	Heartbeat struct {
		Loop `yaml:",inline"`
		// QuietHours is a window such as "22:00-07:00", in the daemon's local time, when the
		// heartbeat does not wake anyone. It may wrap midnight. Empty means no quiet hours.
		QuietHours string `yaml:"quiet_hours" json:"quiet_hours"`
		// StaleQueued is how long a task may sit queued before it counts as stuck; default 4h.
		StaleQueued Duration `yaml:"stale_queued" json:"stale_queued"`
		// EscalateAfter is how many heartbeats in a row an item may stay unresolved before the
		// owner is notified once, at high priority; default 3.
		EscalateAfter int `yaml:"escalate_after" json:"escalate_after"`
	} `yaml:"heartbeat" json:"heartbeat"`
	// Periodically review reported problems and file them as GitHub issues.
	Friction struct {
		Loop      `yaml:",inline"`
		AutoFile  *bool  `yaml:"auto_file" json:"auto_file,omitempty" default:"true"`
		AutoQueue bool   `yaml:"auto_queue" json:"auto_queue"` // also label the issue for intake
		Label     string `yaml:"label" json:"label"`           // default "friction"
		MinCount  int    `yaml:"min_count" json:"min_count"`   // reports before filing; default 1
	} `yaml:"friction" json:"friction"`
}

// Check is one command onett runs in an agent's worktree: a check before pushing its work, or a
// setup command before the agent starts.
type Check struct {
	Name string `yaml:"name" json:"name"`
	// Run this shell command in the project's worktree.
	//
	// Implementation: it runs with the agent's environment, including the allowed variables and
	// this project's environment settings.
	Run string `yaml:"run" json:"run"`
	// Timeout defaults to 10m.
	Timeout Duration `yaml:"timeout" json:"timeout"`
}

// IntakeSource is an external queue of work, read by running a command.
type IntakeSource struct {
	Name string `yaml:"name" json:"name"`
	// Run this shell command to check an external work queue. Print one JSON object per line with
	// task details such as id, title, body, kind, priority and role. Each task needs a unique id.
	Command string `yaml:"command" json:"command"`
	// Kind is the default task kind when a line has none (default "feature").
	Kind string `yaml:"kind" json:"kind,omitempty"`
	// Timeout for one run of Command (default 60s).
	Timeout Duration `yaml:"timeout" json:"timeout"`
}
