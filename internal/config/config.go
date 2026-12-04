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
	// RetainEvents and RetainRunLogs bound how long the event history and agent run logs are
	// kept; older rows are deleted once a day, so a daemon that runs for months does not grow
	// without limit. Tasks, runs, deployments and approvals are kept. Defaults 720h (30 days)
	// and 2160h (90 days); a very large value (e.g. 876000h) keeps them in practice forever.
	RetainEvents  Duration `yaml:"retain_events" json:"retain_events"`
	RetainRunLogs Duration `yaml:"retain_run_logs" json:"retain_run_logs"`
}

// Chat holds the settings of the owner's chat with the orchestrator.
type Chat struct {
	Attachments ChatAttachments `yaml:"attachments" json:"attachments"`
	// SessionIdleTimeout is how long the agent process of an orchestrator or goal conversation
	// stays alive after its last turn (default 30m). While it lives, each message goes to the
	// same process, so the prompt cache keeps hitting and MCP servers connect once; after it,
	// the next message resumes the session in a new process. A negative value turns the
	// long-lived process off: every turn then starts its own process.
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
	// DailyBudgetUSD stops new task runs once today's reported agent cost reaches it (0 = no
	// limit). Only pay-per-token runs count: runs on a flat-rate subscription (see
	// Harness.Billing) report an API-price estimate that nobody is billed for. Chat with the
	// orchestrator is exempt. Codex reports no cost, so it is counted only when its harness has
	// a price.
	DailyBudgetUSD float64 `yaml:"daily_budget_usd" json:"daily_budget_usd"`
	// MaxGoalTurns is how many orchestrator turns one goal gets before it is blocked (default 40).
	MaxGoalTurns int `yaml:"max_goal_turns" json:"max_goal_turns"`
	// RunShim starts each agent behind a small per-run helper process (onett run-shim) that
	// owns the agent and its output, so the agent can outlive a restart of onett, which picks
	// the run up again when it comes back. Default true; read it with RunShimOn.
	RunShim *bool `yaml:"run_shim" json:"run_shim,omitempty" default:"true"`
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
	// Price lets onett estimate the cost of runs whose harness reports tokens but no dollar
	// cost (codex), so limits.daily_budget_usd counts them. With a cached-input rate it also
	// prices a run in flight (its prompt tokens so far at that rate), so the budget counts a
	// running run before it ends.
	Price *Price `yaml:"price" json:"price,omitempty"`
	// Billing says how this harness's runs are paid for: "auto" (default; the adapter detects
	// it), "metered" (pay per token) or "subscription" (flat rate). A value other than auto
	// overrides detection for every run. Subscription runs do not count toward
	// limits.daily_budget_usd.
	Billing string `yaml:"billing" json:"billing,omitempty"`
	// Isolate runs the agent without the owner's personal CLI setup: for claude-code their MCP
	// connectors, plugins, hooks and user-level settings; for codex their config.toml
	// (--ignore-user-config; sign-in still works). Default false: agents use the owner's setup.
	// Set true to drop it, for example when connectors that come and go between turns keep
	// breaking the prompt cache. Other harness types ignore it. Read it with IsolateOn.
	Isolate *bool `yaml:"isolate" json:"isolate,omitempty" default:"false"`
	// Claude holds options that only the claude-code harness has. It is an error on any other
	// harness type. Provider-specific settings go in a section like this one, not at the top
	// level of the harness.
	Claude *ClaudeOptions `yaml:"claude" json:"claude,omitempty"`
	// Codex holds options that only the codex harness has. It is an error on any other harness
	// type. Provider-specific settings go in a section like this one.
	Codex *CodexOptions `yaml:"codex" json:"codex,omitempty"`
	// Agy holds options that only the agy (Google Antigravity) harness has. It is an error on any
	// other harness type.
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
	// Drive Codex through `codex app-server` (JSON-RPC over stdio) instead of one `codex exec`
	// process per turn. Off: every turn runs `codex exec`. See docs/design/codex-app-server.md.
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
	// Effort is the reasoning effort and PermissionMode the permission mode or sandbox, each in
	// the harness's own vocabulary (see the composer's pickers). Empty leaves the harness's
	// default (and the agent's args) in charge. A conversation's own settings override both.
	Effort         string `yaml:"effort" json:"effort,omitempty"`
	PermissionMode string `yaml:"permission_mode" json:"permission_mode,omitempty"`
	// Prompt is "builtin:<name>" or a path to a Markdown file (relative to the config file).
	// Set Prompt or PromptText, not both.
	Prompt string `yaml:"prompt" json:"prompt"`
	// PromptText is the agent's instructions written inline in the config file, for a custom
	// agent that has no Markdown file.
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
	// Paths are doublestar globs matched against changed file paths.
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
	// MaxLines: a diff with more added+deleted lines than this is at least medium risk.
	MaxLines int `yaml:"max_lines" json:"max_lines"`
	// MaxFiles: a diff touching more files than this is at least medium risk.
	MaxFiles int `yaml:"max_files" json:"max_files"`
	// Rules replaces the built-in default rules when set (an explicit empty list means none).
	Rules []Rule `yaml:"rules" json:"rules"`
	// ExtraRules are added to Rules (or to the defaults when Rules is unset). Prefer this:
	// it keeps the built-in protections for migrations, CI, auth and onett's own gates.
	ExtraRules []Rule `yaml:"extra_rules" json:"extra_rules,omitempty"`
	// CIGrace: after onett pushes, a PR with no checks yet counts as CI pending (not "no CI")
	// for this long, so a fast review cannot merge before CI registers. Default 3m.
	CIGrace Duration `yaml:"ci_grace" json:"ci_grace"`
	// RequireChecks: for repositories that always run CI, a PR with no checks never passes the
	// CI gate (it waits, then blocks after 30m) instead of counting as "no CI configured".
	RequireChecks bool `yaml:"require_checks" json:"require_checks"`
	// Gates by risk level: "low", "medium", "high".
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
	// Agents overrides agent roles for this project only: set fields replace the global
	// role's fields (Harness, Model, Prompt, Args, Description); a new name adds a role that
	// only this project has.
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
	// SelfUpdate starts Command to update the running daemon to the self project's latest
	// release once it has been healthy on staging for MinHealthy. Off unless enabled, and it only
	// ever applies to self_project.
	SelfUpdate struct {
		Loop       `yaml:",inline"`
		MinHealthy Duration `yaml:"min_healthy" json:"min_healthy"` // default 10m
		// Command is run with sh -c, detached, with ONETT_UPDATE_REF set to the commit to run.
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
	// Friction files GitHub issues for reported friction.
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
	// Run is a shell command (sh -c) run in the worktree with the agent's environment (the
	// allowlist, the harness's inherit_env, the project's env).
	Run string `yaml:"run" json:"run"`
	// Timeout defaults to 10m.
	Timeout Duration `yaml:"timeout" json:"timeout"`
}

// IntakeSource is an external queue of work, read by running a command.
type IntakeSource struct {
	Name string `yaml:"name" json:"name"`
	// Command is a shell command (sh -c) that prints zero or more tasks, one JSON object per
	// line: {"id","title","body","kind","priority","role"}. id is required and dedupes.
	Command string `yaml:"command" json:"command"`
	// Kind is the default task kind when a line has none (default "feature").
	Kind string `yaml:"kind" json:"kind,omitempty"`
	// Timeout for one run of Command (default 60s).
	Timeout Duration `yaml:"timeout" json:"timeout"`
}
