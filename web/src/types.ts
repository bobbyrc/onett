// Mirrors internal/domain, internal/config and internal/api. Keep in step with the Go structs;
// field names are their JSON tags. Optional fields are the ones Go marks omitempty.

export type TaskKind =
  | 'feature'
  | 'bugfix'
  | 'issue'
  | 'incident'
  | 'review'
  | 'chore'
  | 'improve'
  | 'question';

export type TaskStatus =
  | 'queued'
  | 'running'
  | 'review'
  | 'awaiting_approval'
  | 'merged'
  | 'deploying'
  | 'done'
  | 'blocked'
  | 'failed'
  | 'cancelled';

/** Empty string means unrated; policy treats it as high. */
export type Risk = '' | 'low' | 'medium' | 'high';

export type RunStatus =
  | 'starting'
  | 'running'
  | 'succeeded'
  | 'failed'
  | 'stalled'
  | 'timed_out'
  | 'denied'
  | 'cancelled'
  | 'interrupted';

export type LogKind = 'text' | 'tool_use' | 'tool_result' | 'denial' | 'system' | 'stderr' | 'error' | 'prompt' | 'owner';

export type ApprovalStatus = 'pending' | 'approved' | 'rejected';

export type DeployState = 'pending' | 'deploying' | 'verifying' | 'healthy' | 'failed' | 'rolled_back';

export interface Task {
  id: string;
  project: string;
  parent_id?: string;
  kind: TaskKind;
  title: string;
  body: string;
  role: string;
  status: TaskStatus;
  priority: number;
  risk?: Risk;
  risk_reasons?: string[];
  source: string;
  source_ref?: string;
  branch?: string;
  pr_number?: number;
  pr_url?: string;
  merge_sha?: string;
  approved_sha?: string;
  pushed_at?: string;
  summary?: string;
  blocked_reason?: string;
  /** The short reason tasks with the same trouble share; set when onett gave up after its attempts. */
  blocked_cause?: string;
  /** The underlying error of the block, redacted and bounded. */
  blocked_detail?: string;
  blocked_at?: string;
  follow_up_pending?: boolean;
  attempts: number;
  max_attempts: number;
  created_at: string;
  updated_at: string;
  created_by_run?: string;
  goal_id?: string;
  waiting_on?: string[];
  /** Only in the task list: a claimable queued task's place in the scheduler's claim order (1 = next). */
  queue_position?: number;
  /** Only in the task list: its place among its own project's queued tasks. */
  project_queue_position?: number;
  /** Files handed to the task's agent. */
  attachments?: Attachment[];
}

export type GoalStatus = 'active' | 'paused' | 'blocked' | 'done';

export interface Goal {
  id: string;
  project: string;
  title: string;
  body: string;
  status: GoalStatus;
  conversation_id: string;
  turns: number;
  stalled_turns?: number;
  last_turn_at?: string;
  summary?: string;
  created_by_run?: string;
  created_at: string;
  updated_at: string;
}

export interface GoalDetail {
  goal: Goal;
  tasks: Task[];
}

export type TriggerKind = 'schedule' | 'github_issue';

export type TriggerFiringCause = 'schedule' | 'github_issue' | 'manual';

export type TriggerFiringOutcome = 'started' | 'skipped' | 'failed';

export interface TriggerFiring {
  id: string;
  trigger_id: string;
  at: string;
  cause: TriggerFiringCause;
  scheduled_for?: string;
  issue_number?: number;
  issue_url?: string;
  by?: string;
  outcome: TriggerFiringOutcome;
  reason?: string;
  conversation_id?: string;
  message_id?: string;
}

// A trigger is an owner-defined rule that starts an orchestrator turn; only a signed-in owner
// can change one.
export interface Trigger {
  id: string;
  name: string;
  kind: TriggerKind;
  project: string;
  prompt: string;
  enabled: boolean;
  cron?: string;
  time_zone?: string;
  next_run_at?: string;
  label?: string;
  issues_after?: string;
  conversation_id?: string;
  created_at: string;
  updated_at: string;
  last_firing?: TriggerFiring;
}

/** Body of POST /triggers. */
export interface TriggerCreate {
  name: string;
  kind: TriggerKind;
  project: string;
  prompt: string;
  enabled?: boolean;
  cron?: string;
  time_zone?: string;
  label?: string;
}

/** Body of PATCH /triggers/{id}. A field left out is unchanged. */
export interface TriggerPatch {
  name?: string;
  prompt?: string;
  enabled?: boolean;
  cron?: string;
  time_zone?: string;
  label?: string;
}

export interface Run {
  id: string;
  task_id: string;
  project: string;
  role: string;
  harness: string;
  model?: string;
  effort?: string;
  permission_mode?: string;
  status: RunStatus;
  session_id?: string;
  workdir?: string;
  branch?: string;
  started_at: string;
  ended_at?: string;
  last_output_at: string;
  exit_code: number;
  cost_usd: number;
  cost_estimated?: boolean;
  billing?: "metered" | "subscription";
  input_tokens: number;
  output_tokens: number;
  /** Parts of input_tokens read from / written to the prompt cache, when the harness reports them. */
  cached_input_tokens?: number;
  cache_write_tokens?: number;
  /** Prompt size of the run's last model request: how full the context window is. Absent when unknown. */
  context_tokens?: number;
  /** The model's context window in tokens, as the CLI reported it. Absent on older runs. */
  context_window?: number;
  summary?: string;
  error?: string;
  stream_offset?: number;
  deadline_at?: string;
  start_sha?: string;
  remote_sha?: string;
  goal_turn?: boolean;
  conversation_id?: string;
}

export interface LogLine {
  run_id: string;
  seq: number;
  time: string;
  kind: LogKind;
  text: string;
  /** Pairs a tool_use line with its tool_result line. */
  tool_id?: string;
}

/**
 * A live event from the server (WebSocket for the UI, SSE for the CLI). Live-only events
 * (run.log, chat.delta) may carry id 0.
 */
export interface OnettEvent<T = unknown> {
  id: number;
  time: string;
  type: string;
  project?: string;
  task_id?: string;
  run_id?: string;
  message: string;
  data?: T;
}

/** A frame the server sends on /api/v1/ws. Each is one JSON text message. */
export type WsServerMessage =
  | { kind: 'event'; event: OnettEvent }
  | { kind: 'subscribed' | 'unsubscribed'; run_id?: string; conversation_id?: string }
  | { kind: 'error'; message: string };

/** A frame the client sends on /api/v1/ws. It names exactly one ID. */
export interface WsClientMessage {
  kind: 'subscribe' | 'unsubscribe';
  run_id?: string;
  conversation_id?: string;
}

export interface ChatDeltaData {
  conversation_id: string;
  text: string;
  run_id?: string;
}

export interface Approval {
  id: string;
  task_id: string;
  project: string;
  kind: string;
  title: string;
  reason: string;
  status: ApprovalStatus;
  head_sha?: string;
  note?: string;
  created_at: string;
  decided_at?: string;
}

export interface Deployment {
  id: string;
  project: string;
  task_id?: string;
  incident_task_id?: string;
  ref: string;
  provider_id: string;
  url?: string;
  state: DeployState;
  notes?: string;
  log?: string;
  verifying_since?: string;
  started_at: string;
  updated_at: string;
}

export interface Signal {
  id: string;
  project: string;
  source: string;
  fingerprint: string;
  title: string;
  level: string;
  count: number;
  url?: string;
  culprit?: string;
  release?: string;
  first_seen: string;
  last_seen: string;
  task_id?: string;
  created_at: string;
  updated_at: string;
}

export interface Friction {
  id: string;
  project: string;
  run_id?: string;
  title: string;
  body: string;
  fingerprint: string;
  count: number;
  issue_url?: string;
  issue_state?: 'open' | 'closed';
  issue?: number;
  created_at: string;
  updated_at: string;
}

export interface Conversation {
  id: string;
  title: string;
  project?: string;
  session_id?: string;
  busy: boolean;
  created_at: string;
  updated_at: string;
  task_id?: string;
  active_run_id?: string;
  closed_at?: string;
  closed_by?: string;
  closed_reason?: string;
  /** Set on the conversation a goal runs in. */
  goal_id?: string;
  /** "operations" for the conversation the heartbeat wakes, "trigger" for a trigger's
   * conversation (its settings are not applied); empty for an ordinary chat. */
  kind?: string;
  settings?: ConversationSettings;
  /** Only on GET /conversations: the run of the newest message that has one. */
  last_turn?: ConversationLastTurn;
  /** Only on GET /conversations: owner messages waiting for the current run to finish. */
  queued?: number;
}

export interface ConversationLastTurn {
  run_id: string;
  status: string;
  /** The run's error starts "rate limited:". */
  rate_limited: boolean;
}

/** Per-conversation overrides; an empty or missing field means the role's default. */
export interface ConversationSettings {
  model?: string;
  effort?: string;
  permission_mode?: string;
}

export interface SettingsChoice {
  value: string;
  label: string;
  hint?: string;
  /** Skips safety checks: choosing it needs a confirmation. */
  dangerous?: boolean;
}

export interface ConversationSettingsView {
  settings: ConversationSettings;
  defaults: ConversationSettings;
  harness: string;
  choices: HarnessChoices;
}

/** What one harness type accepts for model, effort and permission mode, as its adapter lists them. */
export interface HarnessChoices {
  models: SettingsChoice[];
  efforts: SettingsChoice[];
  permission_modes: SettingsChoice[];
}

export interface ChatMessage {
  id: string;
  conversation_id: string;
  role: 'user' | 'assistant' | 'system';
  text: string;
  run_id?: string;
  created_at: string;
  queued?: boolean;
  /** Files sent with the message; one that retention deleted is left out. */
  attachments?: Attachment[];
  /** "internal" marks onett's own prompt to the orchestrator; the UI hides it. "turn_error" marks a reply onett wrote because a turn did not finish. */
  kind?: string;
  /** On a turn_error caused by a rate limit: when the harness's hold lifts (RFC 3339). */
  hold_until?: string;
  /** "orchestrator" on a message the API token sent to a task agent; absent on the owner's own. */
  author?: string;
}

/** A file attached to a chat message (internal/domain). Download it from
 * /conversations/{conversation_id}/attachments/{id}. */
export interface Attachment {
  id: string;
  conversation_id: string;
  name: string;
  mime: string;
  size: number;
  created_at: string;
  /** Only on a task's attachment: retention deleted the file. */
  expired?: boolean;
}

/** What the upload endpoint answers with. */
export interface UploadedAttachment {
  id: string;
  name: string;
  mime: string;
  size: number;
}

export interface TaskConversation {
  task: Task;
  conversation?: Conversation;
  tasks: Task[];
  runs: Run[];
  messages: ChatMessage[];
  live_run_id?: string;
  can_send: boolean;
  reason?: string;
}

export interface TaskChangeFile {
  path: string;
  additions: number;
  deletions: number;
}

export interface TaskCheck {
  name: string;
  status: 'passed' | 'failed' | 'running' | 'skipped';
  duration_ms?: number;
}

// files and checks are each absent when onett does not know them; an empty array means none.
export interface TaskChange {
  head_sha?: string;
  files?: TaskChangeFile[];
  files_truncated: boolean;
  checks?: TaskCheck[];
}

export interface AgentConversation {
  task_id: string;
  title: string;
  project: string;
  role: string;
  task_status: TaskStatus;
  live: boolean;
  closed: boolean;
  updated_at: string;
}

export interface ConversationDetail {
  conversation: Conversation;
  messages: ChatMessage[];
}

export interface LoopView {
  name: string;
  project: string;
  enabled: boolean;
  every: string;
  last_run_at: string;
  last_error?: string;
  /** Only loops that report it (heartbeat) set these. */
  next_run_at?: string;
  item_count?: number;
  actions_24h?: number;
  escalations_24h?: number;
  /** Empty or absent until the Operations conversation exists. */
  operations_conversation_id?: string;
  quiet_now?: boolean;
}

export type ProblemKind = 'blocked_tasks' | 'failing_loops' | 'blocked_goal';

export interface ProblemTask {
  id: string;
  title: string;
  attempts: number;
  max_attempts: number;
}

export interface ProblemLoop {
  name: string;
  /** Failed passes in a row. */
  fails: number;
  since: string;
}

/** One thing that is wrong in a project (GET /problems): one entry per cause. */
export interface Problem {
  kind: ProblemKind;
  project: string;
  /** Unique in one response; the same while the problem lasts. */
  key: string;
  /** One line: the cause (or the whole reason), or the goal's title. Empty for failing loops. */
  title: string;
  /** One to three lines: the first line of the underlying error and its last two. May be empty. */
  detail: string;
  count: number;
  since: string;
  last_at?: string;
  /** When onett last notified the owner about it after it stayed open. Absent when it has not. */
  told_at?: string;
  tasks?: ProblemTask[];
  loops?: ProblemLoop[];
  goal_id?: string;
}

/** Where an agent's settings come from: the built-in definition, a built-in with changes, or a custom agent. */
export type AgentOrigin = 'builtin' | 'edited' | 'custom';

export interface AgentView {
  name: string;
  origin: AgentOrigin;
  disabled: boolean;
  harness: string;
  harness_type: string;
  /** Command lookup result; absent when unavailable (including worktree-relative commands). */
  harness_cli_found?: boolean;
  /** Redacted command diagnostic; never contains adapter or command values. */
  harness_command_check?: 'found' | 'missing' | 'not_required' | 'unavailable';
  model: string;
  /** The role's default effort and permission mode; empty is the harness's own. */
  effort?: string;
  permission_mode?: string;
  prompt: string;
  prompt_text: string;
  prompt_error?: string;
  prompt_updates: boolean;
  builtin_prompt_text?: string;
  description: string;
  /** The role's display name; absent from older servers, and the card falls back to `name`. */
  title?: string;
  /** Files the agent reads for context (absent from older servers). */
  context?: string[];
  /** Tool permission rules the agent runs with (absent from older servers). */
  tools?: string[];
  args: string[];
  kinds: string[];
  uses: AgentUse[];
}

export interface AgentUse {
  kind?: string;
  project?: string;
  description: string;
}

/** Why the factory is paused, who paused it and since when. */
export interface PauseView {
  reason: 'owner' | string;
  by: string;
  since: string;
}

export interface Control {
  paused: boolean;
  pause: PauseView | null;
}

export interface Stats {
  tasks_by_status: Partial<Record<TaskStatus, number>>;
  active_runs: number;
  approvals_pending: number;
  cost_today_usd: number;
  subscription_cost_today_usd: number;
  /** 0 or absent means no daily budget. */
  daily_budget_usd?: number;
  paused: boolean;
  pause: PauseView | null;
  preflight: Preflight[];
  holds: HarnessHold[];
  /** True when only the log notifier is configured: onett cannot tell the owner it needs them. */
  owner_unreachable: boolean;
  blocked_goals: { id: string; project: string; title: string; reason: string }[];
  awaiting_owner: number;
}

export interface HarnessHold {
  harness: string;
  until: string;
  message?: string;
  hits: number;
}

export interface Preflight {
  project: string;
  ok: boolean;
  path?: string;
  error?: string;
  fix?: string;
  checked_at: string;
}

export interface TaskDetail {
  task: Task;
  runs: Run[];
  approvals: Approval[];
  children: Task[];
}

export interface NewTask {
  project: string;
  kind: TaskKind;
  title: string;
  body: string;
  role: string;
  priority: number;
  parent_id: string;
  source: string;
}

export interface ProjectCounts {
  queued: number;
  running: number;
  review: number;
  awaiting_approval: number;
  blocked: number;
}

export interface Project {
  name: string;
  repo: string;
  path: string;
  default_branch: string;
  policy: string;
  instructions?: string;
  env?: Record<string, string>;
  agents?: Record<string, Agent>;
  routing?: Record<string, string>;
  deploy?: Deploy | null;
  observe?: Observer[];
  loops?: Loops;
  paused: boolean;
}

/** Who holds the project paused: onett.yaml ("config"), the UI or API ("owner"), or nobody. */
export type PausedBy = '' | 'config' | 'owner';

/** A project as GET /api/v1/projects returns it: config fields, effective pause state and counts. */
export interface ProjectView extends Omit<Project, 'deploy' | 'observe'> {
  deploy: Deploy | null;
  observe: Observer[];
  paused_by: PausedBy;
  counts: ProjectCounts;
}

// ---- Config (internal/config) ----

export interface ServerConfig {
  addr: string;
  data_dir: string;
  public_url: string;
  /** Go duration string, e.g. "720h". */
  retain_events?: string;
  retain_run_logs?: string;
}

export interface LimitsConfig {
  max_concurrent_runs: number;
  max_runs_per_project: number;
  /** Go duration string, e.g. "15m". */
  stall_timeout: string;
  run_timeout: string;
  max_attempts: number;
  max_goal_turns: number;
  run_shim?: boolean;
}

export interface Harness {
  type: string;
  command?: string[];
  args?: string[];
  env?: Record<string, string>;
  inherit_env?: string[];
  /** claude-code: run agents without the owner's MCP servers, plugins and hooks. Default true. */
  isolate?: boolean;
  /** Options only a claude-code harness has. */
  claude?: { full_access: boolean };
  /** Options only a codex harness has. */
  codex?: { full_access: boolean; app_server?: boolean };
  /** Options only an agy (Google Antigravity) harness has. */
  agy?: { full_access: boolean };
}

export interface Agent {
  harness: string;
  model?: string;
  effort?: string;
  permission_mode?: string;
  prompt: string;
  prompt_text?: string;
  args?: string[];
  description?: string;
  disabled?: boolean;
}

export interface Rule {
  paths?: string[];
  labels?: string[];
  kinds?: string[];
  risk: Risk;
  reason: string;
}

export interface Gate {
  auto_merge: boolean;
  require_review: boolean;
  require_ci: boolean;
}

export interface Policy {
  max_lines: number;
  max_files: number;
  /** Go nil slices and maps marshal as null, so these may be null. */
  rules: Rule[] | null;
  gates: Record<string, Gate> | null;
}

export interface Deploy {
  type: string;
  options?: Record<string, unknown>;
  health_url?: string;
  verify_for: string;
  auto_rollback?: boolean;
}

export interface Observer {
  name: string;
  type: string;
  options?: Record<string, unknown>;
}

export interface Notifier {
  type: string;
  options?: Record<string, unknown>;
  min_priority?: string;
}

export interface Channel {
  type: string;
  options?: Record<string, unknown>;
}

export interface LoopSettings {
  enabled?: boolean;
  every: string;
}

export interface Loops {
  issue_intake: LoopSettings & { label: string };
  exec_intake: LoopSettings;
  goals: LoopSettings;
  heartbeat: LoopSettings & { quiet_hours: string; stale_queued: string; escalate_after: number };
  pr_shepherd: LoopSettings;
  deploy_watch: LoopSettings;
  prod_watch: LoopSettings & { min_level: string; min_count: number };
  friction: LoopSettings & {
    auto_file?: boolean;
    auto_queue: boolean;
    label: string;
    min_count: number;
  };
  retro: LoopSettings & { lookback: string };
  self_update: LoopSettings & { min_healthy: string; command: string };
}

export interface Config {
  server: ServerConfig;
  limits: LimitsConfig;
  harnesses: Record<string, Harness>;
  agents: Record<string, Agent>;
  routing: Record<string, string>;
  policies: Record<string, Policy>;
  projects: Record<string, Project | null>;
  loops: Loops;
  notify: Notifier[] | null;
  channels: Channel[] | null;
  self_project: string;
  chat?: { attachments?: { max_per_message?: number } };
  path: string;
}

// ---- accounts ----

export type Role = 'viewer' | 'operator' | 'owner';

export interface User {
  username: string;
  role: Role;
  created_at: string;
  updated_at: string;
}

/** The answer to GET /auth/state. `user` is the signed-in account, or null. */
export interface AuthStateResponse {
  setup_required: boolean;
  user: User | null;
}

// ---- Config editing (owner only; GET/PATCH /config/document and GET/PUT /config/file) ----

/** The kinds of node in the config schema. "section" has fields; "map" and "list" have an item. */
export type SchemaType = 'section' | 'map' | 'list' | 'string' | 'int' | 'float' | 'bool' | 'duration' | 'any' | 'variant';

/** One node of the schema the server sends with the document. The root is a section with key "". */
export interface SchemaNode {
  key: string;
  type: SchemaType;
  help?: string;
  /** Sections: their fields, in display order. */
  fields?: SchemaNode[];
  /** Maps: the schema of each value. Lists: the schema of each element. */
  item?: SchemaNode;
  /** Scalars: the value the setting has when the file leaves it out; absent when empty or context-dependent. */
  default?: string | number | boolean;
  /** Strings: the allowed values, shown as a dropdown. */
  enum?: string[];
  /** Strings: the value is the NAME of an environment variable that holds a secret. */
  secret_env?: boolean;
  /** Variants: the sibling key whose value picks the variant ("type"). */
  discriminator?: string;
  /** Variants: the options section for each value of the discriminator. */
  variants?: Record<string, SchemaNode>;
}

/** One edit to the file. `path` is the mapping keys; decimal strings index lists. */
export interface ConfigChange {
  op: 'set' | 'delete';
  path: string[];
  value?: unknown;
}

/** A problem the server found in the edited file. `path` is dotted, and "" means the whole file. */
export interface ConfigProblem {
  path: string;
  message: string;
}

/** GET /config/document: the file as JSON, with ${NAME} references left unexpanded. */
export interface ConfigDocument {
  path: string;
  version: string;
  document: unknown;
  schema: SchemaNode;
  /** The built-in agent for each task kind; a kind falls back to it when the file drops its route. */
  default_routing: Record<string, string>;
  /** The choices of each harness type (claude-code, codex, agy) for the Agents editor; absent from older servers. */
  harness_choices?: Record<string, HarnessChoices>;
}

/** GET /config/file: the raw text of the file. */
export interface ConfigText {
  path: string;
  version: string;
  text: string;
}

/** One entry of GET /secrets. A value, or its length, is never part of it. */
export interface SecretView {
  name: string;
  set: boolean;
  /** "file" (secrets.env), "environment" (the daemon's own, which wins) or "" (unset). */
  source: 'file' | 'environment' | '';
  /** Config paths that refer to the name, such as channels[0].options.bot_token_env. */
  referenced_by: string[];
}

/** The answer to PUT /secrets/{name}. `shadowed`: the daemon's environment owns the name. */
export interface SecretSaved {
  name: string;
  set: boolean;
  shadowed: boolean;
}

/** The answer to a successful save. `restart_required` lists the settings that need a restart. */
export interface ConfigSaved {
  version: string;
  restart_required: string[];
}

export interface GithubRepo { full_name: string; private: boolean; description: string; default_branch: string; pushed_at: string; project: string | null }
export interface GhStatus { signed_in: boolean; user: string; host: string; fix?: string; error?: string }
export interface GithubReposResponse { gh: GhStatus; repos: GithubRepo[] }
export interface SetupCommand { name: string; run: string; from?: string }
export interface InspectResult {
  name: string; repo: string; github: boolean; private: boolean;
  copy: { ok: boolean; error: string };
  default_branch: string; branch_from: 'github' | 'repository' | '';
  pull_requests: { ok: boolean; gh_user: string; error: string };
  guess: { setup: SetupCommand[]; checks: SetupCommand[]; top_files: string[] };
  suggest: string;
}
export type InspectStepName = 'copy' | 'branch' | 'pull_requests' | 'guess';
export type InspectStepState = 'running' | 'done' | 'failed' | 'skipped';
export interface InspectStep { name: InspectStepName; state: InspectStepState; detail?: string }
export type InspectLine = { step: InspectStep } | { result: InspectResult } | { error: string };

/** POST /projects. Only repo is required; nothing is cloned here, the check already copied it. */
export interface NewProjectRequest { repo: string; name?: string; branch?: string; policy?: string; instructions?: string;
  setup?: { name: string; run: string }[]; checks?: { name: string; run: string }[] }
