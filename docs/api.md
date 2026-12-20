# Onett HTTP API (v1)

Every client — the web UI, the `onett` CLI, the orchestrator agent, future native and mobile
apps — uses this API. JSON field names are the `json` tags in `internal/domain` (Task, Run,
LogLine, Event, Approval, Deployment, Signal, Friction, Conversation, ChatMessage) and
`internal/config` (Config). Times are RFC 3339. The machine-readable OpenAPI 3.1 spec is [openapi.yaml](openapi.yaml).

## Auth and errors

Two kinds of caller, told apart by how they authenticate. Base path `/api/v1`.

- **The API tokens** (`Authorization: Bearer <token>`). The **owner token** is for the owner's
  CLI. It lives at `<data_dir>/token` (created on first start, mode 600). It can read everything
  and do what operators do (approve, retry, cancel, pause, create tasks, chat, run loops, reload
  config). The **agent token** is what the orchestrator agent is given. It is derived from the
  owner token (HMAC-SHA256, so nothing more is stored) and can do the same except a person's
  decisions, which answer 403 with the reason: `POST /approvals/{id}/decide`,
  `POST /control/resume`, `POST /projects/{name}/resume`, `POST /goals/{id}/resume`, `/done` and
  `/block` for a paused goal, `POST /loops/{name}/run`, `POST /conversations/{id}/messages` and
  `/flush`, and `POST /tasks/{id}/retry` or `/messages` for a task that a denial stopped. The
  owner can lift two groups in `onett.yaml`, both off by default: `chat.agent_may_approve_merges`
  lifts the refusal of `/approvals/{id}/decide`, and `chat.agent_may_resume` lifts those of
  `/control/resume`, `/projects/{name}/resume` and the paused-goal routes. The **worker
  token** is what worker agents are given, derived from the owner token under its own label. It
  can only `GET /tasks`, `/tasks/{id}`, `/goals`, `/goals/{id}` and `/deployments`; every other
  route answers 403. No
  token can **ever** edit the config file or manage users. A token is read only from the
  `Authorization` header, never from the URL.
- **A signed-in person** uses the session cookie (`onett_session_<port>`, named after the port
  onett listens on, so two onetts on one host keep separate sessions; a browser still sends it to
  every port on that host, so open a second onett under another host name), set by `POST /auth/setup` (the first
  account) or `POST /auth/login`. The cookie is HttpOnly and SameSite=Strict, lasts 30 days, and
  is `Secure` when `server.public_url` is https. Sign-out (`POST /auth/logout`) ends the session.
  Changing a password ends that user's other sessions. What a person may do depends on their role:

| Role | Reads pages and events | Acts on work | Edits config, manages users |
|---|---|---|---|
| `viewer` | yes | no | no |
| `operator` | yes | yes | no |
| `owner` | yes | yes | yes |

  The last owner cannot be demoted or deleted. A state-changing request with a session cookie
  (any POST, PUT, PATCH or DELETE) must pass a cross-site check: a browser request from another
  site gets 403. Requests with no `Sec-Fetch-Site` or `Origin` header (the CLI's) pass.

- Errors are `{"error": "<message>"}` with:
  - 400 invalid request (bad JSON, unknown field, data after the JSON value, bad value in the URL or query).
  - 401 no valid token or session. A wrong username or password on sign-in also gets 401, with
    the same message for both.
  - 403 `"forbidden"`: signed in, or with the token, but the role or token may not do this. Also
    `"cross-origin request refused"` for a cross-site browser write, and `"the current password is
    wrong"` from `POST /auth/password`. A 403 there does not sign the person out; only 401 does.
  - 404 not found; 409 conflict (including `"that username is taken"`, `"an owner account already
    exists"` and removing the last owner); 429 too many failed sign-ins for one username (five
    within 15 minutes; the lock is in memory and a restart clears it), or too many wrong current
    passwords on `POST /auth/password`; 500 internal (the message is
    hidden and the error is logged).
  - 503 `"busy; try again"`: the server is already running its maximum of four password checks
    (sign-in, setup and password change) and none freed within five seconds. Retry after a moment.
    A client address other than loopback may hold two of the four at once (a public IPv6 /64
    counts as one address), so one address cannot keep everyone else out.
  - 422 the input is well formed but not acceptable. Usually `{"error": "..."}`. A config that does
    not validate gets `{"error": "...", "problems": [{"path","message"}]}`, where `path` is the
    dotted setting (`""` when the message names none).
- Request bodies are limited to 1 MB. A body with a JSON field the route does not define is
  rejected with 400, so check spelling against the shapes below.
- `GET /health` and the `/auth/*` sign-in routes need no token. `GET /auth/state` never answers 401.
- The web UI is served at `/` (single-page app; unknown non-API paths serve `index.html`).

## Routes

| Method & path | Body / query | Response |
|---|---|---|
| `GET /health` | | `{"ok":true,"version":"…","started_at":"…"}`; `started_at` changes when the daemon restarts |
| `GET /auth/state` | | `{"setup_required":bool,"user":User\|null}` (never 401) |
| `POST /auth/setup` | `{"username","password","code"}`; only while no user exists. `code` is the setup code that `onett open` puts after `#` in the address it opens | `User` and sets the cookie (200); 403 without the right code; 409 once a user exists; 503 busy |
| `POST /auth/login` | `{"username","password"}` | `User` and sets the cookie (200); 401 wrong credentials; 429 locked; 503 busy |
| `POST /auth/logout` | | 204, clears the cookie; session only (token gets 403) |
| `POST /auth/password` | `{"current","new"}` | 204; 403 wrong current password; 429 too many wrong guesses (same count rules as sign-in, keyed to the user); 503 busy; other sessions end; session only |
| `GET /secrets` | | `{"secrets":[{"name","set","source","referenced_by"}]}` (owner); names the config refers to plus names in `secrets.env`; never a value or length |
| `PUT /secrets/{name}` | `{"value"}` | `{"name","set","shadowed"}` (owner); 400 bad name or empty value; writes `secrets.env` (0600) and reloads |
| `DELETE /secrets/{name}` | | 204 (owner); 404 when the file lacks it |
| `POST /notify/test` | `{"index"}` | `{"ok":true}` (owner); builds notifier N of the current config and sends one labelled test notification. 404 bad index; 422 `{"ok":false,"error"}` it cannot be built; 502 delivery failed. The error never holds a secret value |
| `POST /restart` | | 202 `{"ok":true}` (owner); the daemon then shuts down as on SIGTERM and starts again on the current config. Under the launchd service it exits and launchd restarts it; otherwise it re-executes itself with the same arguments and environment. Poll `GET /health`. 409 if the config's `server.addr` differs from the running one and cannot be bound (the daemon stays up). 501 if not supported |
| `POST /channels/test` | `{"index"}` | `{"ok":true}` (owner); sends one labelled message through the running bot of channel N to its allowed users. 404 bad index; 409 the bot is not running (the error says why); 501 this channel type cannot send a test; 502 delivery failed |
| `GET /users` | | `[]User` (owner) |
| `POST /users` | `{"username","password","role"}` | `User` (201, owner); 409 taken |
| `POST /users/{name}/role` | `{"role"}` | `User` (owner); 409 last owner |
| `POST /users/{name}/password` | `{"password"}` | 204 (owner); ends that user's sessions; 403 for your own account: change it with `POST /auth/password`, which asks for the current password |
| `DELETE /users/{name}` | | 204 (owner); 409 last owner |
| `GET /config/file` | | `{"path","version","text"}` (owner) |
| `PUT /config/file` | `{"version","text"}` | `ConfigSaved` (owner); 409 stale version; 422 `problems`. A 500 saying the config was applied means its file and runtime project identities remain updated, but a reload hook failed |
| `GET /config/document` | | `{"path","version","document","schema","default_routing","harness_choices"}` (owner); `default_routing` maps each task kind to its built-in agent; `harness_choices` maps each harness type (`claude-code`, `codex`, `agy`) to the `{"models","efforts","permission_modes"}` its adapter offers, the lists the Agents editor shows |
| `PATCH /config/document` | `{"version","changes":[{"op":"set"\|"delete","path":[...],"value"}]}` | `ConfigSaved` (owner); keeps comments. A 500 saying the config was applied means its file and runtime project identities remain updated, but a reload hook failed |
| `GET /events` | `?after=<id>` | SSE stream (below) |
| `GET /ws` | `?after=<id>` | WebSocket stream for the web UI (below) |
| `GET /events/history` | `?after=&project=&task_id=&limit=` (default 500) | `[]Event` |
| `GET /stats` | | `Stats` |
| `GET /problems` | | `[]Problem`: what is wrong per project, one entry per cause |
| `GET /control` | | `{"paused":bool,"pause":PauseView\|null}` |
| `POST /control/pause` | | `{"paused":bool,"pause":PauseView\|null}` |
| `POST /control/resume` | | `{"paused":false,"pause":null}`; clears the reason |
| `GET /projects` | | `[]ProjectView`, including each project's immutable `project_id` for creating fixed-scope chat |
| `POST /projects` | `{"repo","name"?,"branch"?,"policy"?,"instructions"?,"setup"?,"checks"?}`; `setup` and `checks` are lists of `{"name","run"}` | `ProjectView` plus `ConfigSaved` fields (owner); same insertion as `onett project add`, comments kept. `repo` must have been checked first (`POST /projects/inspect`): 409 otherwise, with `check the repository first: POST /projects/inspect`. `name` defaults to the repository's name and `branch` to the checked default branch. `policy` defaults to `supervised` when it is left out; an existing config block that sets no policy keeps `default`, the loader's default, and is not rewritten. `path` is an unknown field (400). No copy is made here; 409 name taken, or a copy already sits at `<data_dir>/repos/<name>` for a different name; 422 `problems` |
| `DELETE /projects/{name}` | `?force=true` | `ConfigSaved` (owner); removes the block from `onett.yaml` and reloads; 409 while the project has queued or running tasks (unless `force`); 404 unknown; deletes no files |
| `POST /projects/{name}/rename` | `{"name":"new-name"}` | `{id,name,repo,path,archived,version,restart_required}` (owner); rewrites the YAML project key and preserves its SQLite ID. Direct edits to the YAML key are treated as removal plus a new identity |
| `GET /github/repos` | | `{"gh":GhStatus,"repos":[]GitHubRepo}` (owner session only). The 100 repositories most recently pushed to, as the GitHub CLI (`gh`) on this machine lists them for its signed-in account. `gh` not signed in is a 200 with `gh.signed_in` false, `gh.fix` `"gh auth login"` and no repositories. A list that failed is a 200 with `gh.error` set. `project` names the configured project that uses the repository, or is null |
| `POST /projects/inspect` | `{"repo":"…"}`: `owner/name`, a GitHub link or an absolute path | NDJSON stream of one check (owner session only; see below). Before the stream starts: 400 for an empty or unreadable repository text, 409 when a project already has the derived name or works on that repository, 409 `already being checked` when another check of the same name is running, 501 when adding projects is not set up |
| `DELETE /projects/inspect/{name}` | | 204 (owner session only): discards the copy an unsaved check made under that name. 404 when there is no such copy; 409 while a project uses the name |
| `POST /projects/{name}/pause`, `POST /projects/{name}/resume` | | `{"paused":bool,"paused_by":""\|"config"\|"owner"}` (409 resuming a project paused in config) |
| `GET /tasks` | `?project=&status=queued,running&kind=&goal_id=&sort=pickup\|created&limit=` | `[]Task`, in pickup order by default: running (oldest start first); review, approval, merged, deploying; queued in the scheduler's claim order; queued tasks waiting on others; blocked; then finished, newest first. A claimable queued task has `queue_position` (overall) and `project_queue_position` (among its project). `sort=created` is newest created first |
| `POST /tasks` | `NewTask` | `Task` (201); 400 for `source: "conversation"`, which only onett creates |
| `GET /tasks/{id}` | | `TaskDetail` |
| `GET /tasks/{id}/conversation` | | `TaskConversation`: the task agent's root task, follow-up tasks, runs across them (oldest first), messages, `live_run_id`, and `can_send` with a `reason` when false. A follow-up task id returns its root's conversation. |
| `GET /tasks/{id}/change` | | `TaskChange`: what the task's pull request changes and what CI said, for deciding on a merge: `head_sha`, `files` (`path`, `additions`, `deletions`; at most 200, with `files_truncated` true when there are more) and `checks` (`name`, `status` of `passed`, `failed`, `running` or `skipped`, and `duration_ms` when known). It answers from what the PR shepherd (the loop that carries a pull request through CI, review and merge) last read, so it never calls GitHub and is filled only while the task is in `review` or `awaiting_approval`. `files` or `checks` is left out when onett does not know it (no pull request yet, the code host could not be read, or it does not report checks); an empty array means there are none. `checks` is also left out when the last reading is older than three shepherd passes (a paused project is not read), and right after a push an empty `checks` can mean GitHub has not registered them yet. Read with either API token or a session |
| `POST /tasks/{id}/messages` | `{"text":"…"}` | `ChatMessage` (202). Messages the task's agent (the root task or any follow-up id). A live agent that takes input gets it at once (`run_id` set); otherwise it is queued (`queued: true`) and the next run resumes the agent's session with it, started now when no run is live. 409 with the `reason` when the agent cannot be messaged. A signed-in person or either token; the agent token's message is stored with `author: "orchestrator"` (a person's, and the owner token's, has no `author`). 403 for the agent token when a denial stopped the task |
| `POST /tasks/{id}/conversation/flush` | | 202; starts the follow-up for queued messages now (the way past a denied, stalled, timed-out or failed run); no-op when none are queued. A signed-in person only (the API token gets 403) |
| `POST /tasks/{id}/conversation/close` | `{"reason":"…"}` | 204; closes the task agent's conversation: it can no longer be messaged and queued messages stay queued, never delivered. Marks the conversation only; the task is untouched. Closed by `orchestrator` (the API token) or `owner:<username>`; 409 when already closed. Emits `conversation.updated` |
| `POST /tasks/{id}/conversation/reopen` | | 204; reopens a closed conversation. A signed-in person only (the API token gets 403); 409 when it is open. Emits `conversation.updated` |
| `GET /agent-conversations` | | `[]AgentConversation`: root tasks with a run; open ones first, then ones closed or active in the last 7 days; at most 100 |
| `POST /tasks/{id}/cancel` | | 204; also closes the task agent's conversation (by `owner:<username>` or `orchestrator`) |
| `POST /tasks/{id}/retry` | `{"note":"…"}` (optional) | 204; 403 for the agent token when a denial stopped the task or its review |
| `GET /goals` | `?project=&status=active,blocked&limit=` | `[]Goal` |
| `POST /goals` | `{"project","title","body"}` | `Goal` (201): active, with its own orchestrator conversation (`conversation_id`); with the API token, `created_by_run` is taken from the `X-Onett-Run-ID` header, as for `POST /tasks` |
| `GET /goals/{id}` | | `{"goal":Goal,"tasks":[]Task}`: the tasks created with this `goal_id`, newest first |
| `POST /goals/{id}/pause`, `POST /goals/{id}/resume` | | `Goal`; 409 unless the goal is active (pause) or paused or blocked (resume); resuming a blocked goal resets its turn count so a goal that hit `max_goal_turns` gets a fresh budget, except with the agent token, which resumes it with the count it has |
| `POST /goals/{id}/done` | `{"summary":"…"}` (required) | `Goal`; notifies the owner (normal priority); 409 when already done |
| `POST /goals/{id}/block` | `{"reason":"…"}` (required) | `Goal`; notifies the owner (high priority); 409 unless active or paused |
| `GET /triggers` | | `[]TriggerView`, oldest first; each carries its newest firing as `last_firing` |
| `POST /triggers` | `{"name","kind","project","prompt","enabled","cron","time_zone","label"}` | `TriggerView` (201, owner); 400 for an unknown field, a bad cron or zone, or a field of the other kind |
| `GET /triggers/{id}` | | `TriggerView`; 404 unknown |
| `PATCH /triggers/{id}` | any subset of `{"name","prompt","enabled","cron","time_zone","label"}` | `TriggerView` (owner); fields left out are unchanged; enabling re-arms the trigger. `kind` and `project` are unknown fields (400) |
| `DELETE /triggers/{id}` | | 204 (owner); deletes the trigger and its firings, not its conversation |
| `POST /triggers/{id}/run` | | `TriggerFiring` (owner), the one it recorded (cause `manual`). Schedule triggers only: 409 for `github_issue`. Works on a disabled trigger and does not change `next_run_at` |
| `GET /triggers/{id}/firings` | `?limit=` (default 200) | `[]TriggerFiring`, newest first. `started` means handed to the trigger's conversation; when the message named by `message_id` has `queued: true` and no `run_id`, the prompt is still waiting there. A firing is recorded as `skipped` with a reason when the factory or project is paused, the daily budget is reached, the harness is rate-limited, or the trigger already started 20 firings in the last hour |
| `GET /trigger-firings` | `?limit=` (default 50) | `[]TriggerFiring` across all triggers, newest first: the log of recent firings. A firing carries `trigger_id`, not the trigger's name; join it with `GET /triggers` |
| `GET /runs` | `?task_id=&project=&status=&limit=` | `[]Run` |
| `GET /runs/{id}` | | `Run` |
| `GET /runs/{id}/logs` | `?after=<seq>&limit=` (default 1000) | `[]LogLine` |
| `POST /runs/{id}/cancel` | | 204 |
| `GET /approvals` | `?status=pending` (default), `approved`, `rejected`, `deciding`, `expired`, `invalidated` or `all` | `[]Approval` (pending command rows appear only with a live, unexpired reply handle) |
| `POST /approvals/{id}/decide` | `{"approve":bool,"note":"…"}` (`approve` is required) | `Approval` (merge/unblock rows only; command rows return 404) |
| `POST /approvals/{id}/command-decision` | `{"decision":"approve"}` or `{"decision":"decline"}` | `Approval` (signed-in owner session only) |
| `GET /deployments` | `?project=&limit=` | `[]Deployment`; failed and rolled-back deployments may include `incident_task_id`, resolved from the task's exact `deploy:<deployment id>` source reference in the same project |
| `GET /signals` | `?project=&limit=` | `[]Signal` |
| `GET /friction` | `?project=&limit=` | `[]Friction` |
| `GET /loops` | | `[]LoopView` |
| `POST /loops/{name}/run` | `?project=` | 202 |
| `GET /agents` | `?project=` (that project's merged view; an unknown project is 400) | `[]AgentView` |
| `GET /config` | | `Config` with secrets replaced by `"***"`: every `env` value (projects and harnesses), every deploy, observer, notifier or channel option whose key contains `token`, `secret`, `password` or `key`, the ntfy `topic`, every value of six characters or more substituted for a `${NAME}` reference, and credentials written as literals in the commands and URLs of harnesses, loops, notifiers, channels and a project's deploy, observers, setup, checks and intake. The last is best effort: it finds the user and password of a URL, the value after a name that contains one of those four words, `Authorization` and bearer values, a `-u user:password` pair, and tokens with a well-known prefix such as `ghp_`. Agent `args` and prose (instructions, prompts, descriptions) are not scanned for literals |
| `POST /config/reload` | | 204 |
| `GET /conversations` | | `[]ConversationListItem`: each `Conversation` plus `last_turn` (`{run_id,status,rate_limited}`, the run of its newest message that has one, absent before any turn; `rate_limited` is true when the run's error starts `rate limited:`) and `queued` (the number of owner messages held until the agent's current run finishes) |
| `POST /conversations` | `{"title":"…","project":"…"}` | `Conversation` (201); legacy request, where `project` remains a default for delegated work and does not fix the conversation's scope |
| `POST /conversations` | `{"title":"…","project":"…","project_id":"…"}` | `Conversation` (201), with immutable `project_id` bound to the selected project identity |
| `POST /conversations` | `{"title":"…","project":"…","project_id":"…","first_message":"…","idempotency_key":"…"}` | `{"conversation":Conversation,"message":ChatMessage,"created":true}` (201); a signed-in owner atomically creates the scoped conversation and queues its first message. Retrying the same project/key returns the same rows (200, `created:false`). `first_message` requires `project_id` and `idempotency_key`; API tokens and non-owner sessions receive 403 |
| `GET /conversations/{id}` | | 404 for a task agent's conversation (use `/tasks/{id}/conversation`). `{"conversation":Conversation,"messages":[]ChatMessage}` |
| `POST /conversations/{id}/attachments` | multipart, one file in the field `file` | `{id,name,mime,size}` (201). Type is sniffed from the bytes; over `chat.attachments.max_size` is 413. 404 for a task agent's conversation. A signed-in person only (the API token gets 403) |
| `GET /conversations/{id}/attachments/{aid}` | | The file. Images and PDFs inline, anything else as a download, always `nosniff`. 404 for another conversation's attachment or an expired one. A signed-in person only |
| `POST /conversations/{id}/messages` | `{"text":"…","attachments":["id",…]}` (`text` may be empty with attachments; at most `chat.attachments.max_per_message`, each from this conversation, else 400) | `ChatMessage` (202, with `attachments`); 404 for a task agent's conversation. Sent while the orchestrator works, it reaches the agent at once if the harness takes input (`run_id` set), else is queued (`queued: true`) |
| `GET /conversations/{id}/settings` | | `{settings,defaults,harness,choices}`: the conversation's model, effort and permission mode overrides (empty = the role's default), the role's default model, effort and permission mode (`agents.<name>.model`, `effort`, `permission_mode`), and the `models`, `efforts` and `permission_modes` its harness accepts (`{value,label,hint?,dangerous?}`). Works for task agent conversations too |
| `GET /new-conversation/settings` | | The same view for a conversation not created yet (the chat start screen): the orchestrator's defaults and choices, with empty `settings`. The client creates the conversation, then `PUT`s the chosen settings, then sends |
| `PUT /conversations/{id}/settings` | `{"model":"","effort":"","permission_mode":"","confirm_dangerous":false}` | The same view. Applies from the next turn; an empty field resets to the role's default; a value outside `choices` is 400; a `dangerous` permission mode that is not already set needs `confirm_dangerous: true`. A signed-in person only (the API token gets 403). Each run records the `model`, `effort` and `permission_mode` it used. A trigger's conversation has `"kind": "trigger"`: settings saved there are stored but not applied, since every turn in it runs with the orchestrator role's defaults, so the UI should disable this control. The server accepts and stores such settings today; it does not apply them. |
| `POST /conversations/{id}/flush` | | 202; sends the queued messages now (no-op when empty or busy) |
| `POST /conversations/{id}/retry` | | 202; starts a new turn carrying the owner messages of the last turn, which did not succeed. No message rows are added: the same messages are stamped with the new run. 409 `The last turn succeeded`, 409 `A turn is running`, 409 `There is nothing to retry`; 404 for a task agent's conversation. If the last turn never got a run (the harness was held), its queued messages are sent as `/flush` does. A signed-in person only (the API token gets 403) |
| `PATCH /messages/{id}` | `{"text":"…"}` | `ChatMessage`; 409 once delivered. A signed-in person only (the API token gets 403) |
| `DELETE /messages/{id}` | | 204; 409 once delivered. A signed-in person only (the API token gets 403) |

For a conversation created with `project_id`, the orchestrator token is bound to that project ID
and conversation ID. Its reads and task or goal creation are limited to that project; cross-project,
factory-wide and unsupported requests return 403 with a direction to Factory chat. The binding
survives an explicit `POST /projects/{name}/rename`. Removing a project archives its identity:
existing history remains readable to an authorised archive reader, but the scoped token cannot
send or create work. Re-adding the same name creates a new identity. Changing a configured
repository or clone path under the same name also creates a new identity; it does not carry scoped
conversations or queued work into the replacement. Legacy conversations created without
`project_id` keep their existing Factory authority and project default behavior.
Command approvals are one-time decisions for an already-running command request. The approval row
contains only the safe display fields (`project`, `run_id`, optional `task_id`, `title`, `command`,
`cwd`, `reason`, `created_at`, `expires_at`, `status`, decision time/actor, and the requested
`decision` once claimed); it never contains
the protocol request ID or reply transport. The command-decision route requires an owner session
and same-origin browser request checks. It returns 404 for an unknown ID or an approval of another
kind, and 409 when the request expired, settled, or no longer has a live reply handle. The generic
merge decision route cannot decide command approvals. The broker emits no command approval
events; clients discover requests by polling `GET /approvals`, which is authoritative, and the
durable approval row is the audit record. Configured Telegram and Discord approval channels never
receive command display text or offer unusable generic buttons.
The broker claims a pending row as
`deciding` before one bounded transport write; a write or settlement fault fails closed and is
never retried. The future Codex integration must call `RecoverCommandApprovals` during startup and
wait for it to finish before serving decisions or exposing pending rows. This invalidates
unresolved command rows because reply handles are process-local. Integration code must separately
prove affirmative eligibility, keep hard denials terminal, and apply the existing sandbox policy
before calling `RegisterCommandApproval`. It must also call `ExpireCommandApprovals` periodically
so unattended requests are settled locally at expiry; stopping the command turn remains the
integration's responsibility. The
broker replaces the title and reason with fixed text and refuses registration if redaction would
alter the command or working directory so the displayed operation always matches the live request.
The broker initially accepts only the exact source-defined command literal
`echo onett-approval-check`, with the source-defined working directory `/repo`; every other
command form is ineligible until an integration can prove an exact safe display. It rejects
oversized or ambiguous fields and any
command or working directory containing a supplied secret, including short values, keeping
unsupported arguments and untrusted reason text out of rows and events. Callers must still supply
the run's secret environment for this check. If invalidation cannot be persisted, the daemon keeps
the reply revoked and hides that pending row from approval lists, task details, and pending counts
until expiry or recovery reconciles it.

`ChatMessage.kind` is `"internal"` on a prompt onett wrote to the orchestrator itself (the follow-up
after delegated tasks settle, a goal check-in; `role` is `system`). It is omitted on every other
message. The web UI hides internal messages and the Telegram and Discord channels never forward
them; other `system` messages (errors, denials) stay visible. Clients that ignore `kind` still work.

`ChatMessage.kind` is `"turn_error"` on a reply onett wrote itself because an orchestrator turn did
not finish: it could not start, the run ended (failed, stalled, timed out, denied, cancelled), or
the harness hit its rate limit. Clients show it as a note about the turn rather than as agent
prose; the Telegram and Discord channels forward it as before. When a rate limit caused it,
`hold_until` (RFC 3339) is when the hold lifts and a new turn can start; `POST
/conversations/{id}/retry` then starts one.

Project chat sends a server-issued token bound to both the conversation ID and the immutable
SQLite project ID. With that token, `GET /conversations` lists only the bound conversation, and
project task/goal/run/deployment/signal/friction reads and task/goal creation or steering are
checked against the same project ID, including parent, waiting-on and goal references. A scoped
task may link back only to its authenticated conversation; cancellation is refused when it would
also cancel a task from another project through child or waiting-on relationships. Unsupported
factory-wide or cross-project requests return 403 and direct the agent to Factory chat. The scoped
token cannot create another chat, change configuration, inspect approvals, events, triggers or
other projects. The normal agent token and Factory chat retain their existing permissions. Old
conversations keep their IDs and content and continue to use the old token rules.

Task agents delegated from a project chat receive a separate read-only worker token bound to the
same immutable project ID. It can read tasks, goals and deployments in that project only; it cannot
read another project or use any write route. Scoped chat can read or steer only task conversations
whose task is marked as scoped and whose source names that exact chat; project ownership alone
does not grant conversation authority. Factory-delegated workers keep the existing factory-wide
read-only worker token.

Project IDs are issued by SQLite. Reconciliation keeps an ID only while both the configured
repository and clone path stay the same; an explicit project rename keeps the ID, while removal
archives it and a later add gets a new one, even under the same name. Archived conversations and
their messages retain their IDs for authorised history reads, but their scoped tokens cannot read
or send as an active project. The UI creates scoped conversations by sending the `project_id`
returned by `GET /projects`; it must retain the returned conversation ID for message sends and
links. First-send retries use the same `idempotency_key` and return the same conversation/message
pair.

Which role may call each route: every `GET` needs `viewer` or better (the token included). Every
`POST` that acts on work (tasks, approvals, pause, loops, chat, `config/reload`, projects) needs
`operator` or better (the token included). Everything under `/users`, `/secrets`, `/notify/test`, `/channels/test`, `/restart` and `/config/file` and
`/config/document` needs `owner` (the token gets 403). So do `/github/repos` and the three
`/projects/inspect` and `POST /projects` routes of adding a project (see below): an owner session
only, and both API tokens get 403.

`User` is `{"username","role","created_at","updated_at"}`. `ConfigSaved` is
`{"version","restart_required":[...]}`: `restart_required` lists settings read only at start-up
that changed (`server.addr` and `server.data_dir`); they take effect after a restart (`POST /restart`). Notifiers,
channels and `server.allowed_hosts` apply on reload. A save writes the file atomically and then
reloads the daemon, so a 500 from a save means the file was written but the reload failed or only
partly applied (for example the new notifiers could not be built and the old ones keep running);
the message says which.

`status` filters on task and run lists take a comma-separated list; `GET /approvals` takes one
value. `limit` is a non-negative integer, where 0 or absent means the route's default; a negative
or non-numeric value is a 400. Most list routes default to 200. The exceptions are
`GET /events/history` (500) and `GET /runs/{id}/logs` (1000).

A run's log starts with a `prompt` line holding the exact text onett gave the agent. `owner` lines
are messages from the owner sent into a run. A `tool_use` line and its `tool_result` line share a
`tool_id`, so a client can pair them; other lines omit it.

`POST /tasks` records `created_by_run` on the task from the `X-Onett-Run-ID` request header, but
only when the caller is the API token; the header is ignored for a signed-in user. The CLI sends
it with the value of `ONETT_RUN_ID` when that variable is set, which onett sets for every agent
run, so a task an agent creates names the run that created it.

`POST /tasks` accepts `goal_id` to link the task to a goal (400 when the goal does not exist or
belongs to another project). The `goal.updated` event carries the `Goal` whenever one is created,
takes a turn or changes status.

`POST /tasks` accepts `attachments`, a list of chat attachment IDs (any conversation's, at most
`chat.attachments.max_per_message`; 400 for an unknown or repeated ID). Onett copies each file into
the task agent's worktree under `.onett-run/attachments/` at the start of every run, and the task
returns them as `attachments`. A file that retention has deleted stays listed with `expired: true`
and the agent is told it is gone.

`POST /tasks` rejects `"kind":"review"` with 400, since onett creates review tasks itself. An
empty `kind` is stored as `feature`. A `risk` field is not part of `NewTask`, so it is rejected
with 400 like any unknown field.

`POST /approvals/{id}/decide` returns 400 `"approve is required"` when the body has no `approve`
field. `approve: false` rejects the approval.

`POST /projects/{name}/pause` and `/resume` change a project's runtime pause, which is saved and
survives restarts. A project paused by `paused: true` in onett.yaml shows `paused_by: "config"`.
The API cannot resume it, so `/resume` returns 409 until the config changes. An unknown project is a
400. While a project is paused, the scheduler starts none of its runs and its loops create no tasks.

**Adding a project** is three owner-session steps. `GET /github/repos` lists the repositories to
pick from. `POST /projects/inspect` checks one: it copies the repository into onett's data
directory, reads its default branch, checks that onett can open pull requests for it (for a GitHub
repository, through `gh`) and guesses its setup and checks from its files. Nothing is written to
`onett.yaml` by the check. The copy is onett's own and is never a person's checkout: a directory
already at that place that is not a clean clone of the same repository, with no uncommitted changes,
stops the check with an error. The guess reads files only; no repository code runs.

`POST /projects/inspect` answers `application/x-ndjson`, one JSON object per line, flushed as each
line is written. Step lines come first, `{"step":{"name","state","detail"?}}`, with `name` one of
`copy`, `branch`, `pull_requests` or `guess` and `state` one of `running`, `done`, `failed` or
`skipped`. Then exactly one last line: `{"result":…}` with the check result (error texts are redacted, as
they are everywhere else), or `{"error":"…"}` when the check failed after the stream had begun.
A failed copy or branch is not an error: it is in the result, with `copy.ok` false. Only a ready
result is kept in memory for `POST /projects`, and only until onett restarts. A ready result has
`copy.ok` true, a `default_branch`, and, for a GitHub repository, `pull_requests.ok` true. After a
restart, check again. A saved copy keeps its derived name unless `POST /projects` gives another
name, in which case it is moved to `<data_dir>/repos/<name>` (409 if that already exists).

`POST /approvals/{id}/decide` returns 409 when the task is not awaiting approval. For a merge
approval it also returns 409 when the PR head changed since the approval was requested. In that
case the approval is recorded as rejected and the task goes back to review so onett can re-check it.

### Shapes not in `internal/domain`

```jsonc
// NewTask
{"project":"onett","kind":"feature","title":"…","body":"…",
 "role":"","priority":0,"parent_id":"","source":"api",   // role "" = routing default
 "waiting_on":[]}   // optional task IDs that must merge first (unknown or failed ones are 400)

// TaskDetail
{"task":Task,"runs":[]Run,"approvals":[]Approval,"children":[]Task}

// ProjectView: the config.Project fields plus. "paused" is the effective state (true whenever
// "paused_by" is set), not the raw config value.
{"name":"…","repo":"…", "...": "...", "paused":false, "paused_by":"", // "config" or "owner"
 "counts":{"queued":0,"running":0,"review":0,"awaiting_approval":0,"blocked":0}}

// Stats
{"tasks_by_status":{"queued":3,...},"active_runs":1,"approvals_pending":0,
 "cost_today_usd":1.23,"subscription_cost_today_usd":38.47,"daily_budget_usd":25,"paused":false,
 "pause":null,  // while paused: a PauseView
 "preflight":[{"project":"onett","ok":true,"checked_at":"…"}],
 // harnesses held after a subscription or provider rate limit; no new run starts on them until "until"
 "holds":[{"harness":"claude","until":"2026-11-04T15:04:00Z","message":"…","hits":1}],
 // true when only the log notifier (and no channel) can reach the owner; then onett cannot tell
 // them when it needs them. "blocked_goals" lists blocked goals; "awaiting_owner" counts pending
 // approvals plus blocked tasks and goals
 "owner_unreachable":true,
 "blocked_goals":[{"id":"…","project":"onett","title":"…","reason":"…"}],
 "awaiting_owner":2}

// PauseView: why the factory is paused. "by" is the signed-in user, or "api token" for the CLI.
{"reason":"owner","by":"api token","since":"2026-11-04T22:36:00Z"}

// LoopView
{"name":"pr_shepherd","project":"onett","enabled":true,"every":"1m",
 "last_run_at":"…","last_error":""}
// the heartbeat loop also sends "next_run_at":"…","item_count":3,"actions_24h":4,"escalations_24h":1,
// "operations_conversation_id":"…" (absent until the Operations conversation exists) and
// "quiet_now":true while its quiet hours are on

// Problem: one thing that is wrong in a project. "kind" is blocked_tasks (the tasks blocked for one
// cause, with "count", "tasks" and "last_at"), failing_loops (with "loops": each failing loop's
// "name", "fails" and "since") or blocked_goal (with "goal_id"). "title" is one line, redacted and
// cut at 200 characters. "detail" is one to three lines, at most 300 characters in all: the first
// line of the underlying error and its last two, each redacted and cut from its start. "told_at"
// is when the owner was last notified about it, and is absent when they were not.
// A project's blocked tasks are read 1,000 at most.
{"kind":"blocked_tasks","project":"onett","key":"blocked_tasks:onett:9f2c1a7e",
 "title":"workspace setup failed","detail":"fatal: unable to access …",
 "count":7,"since":"…","last_at":"…","told_at":"…",
 "tasks":[{"id":"t_…","title":"…","attempts":3,"max_attempts":3}]}

// AgentView
{"name":"senior-engineer","title":"Senior Engineer","origin":"builtin","disabled":false,
 "harness":"codex","harness_type":"codex",
 "harness_cli_found":true,"model":"","prompt":"builtin:senior-engineer",
 "prompt_text":"# Role: implementer…","prompt_updates":true,
 "description":"…","context":["AGENTS.md"],"tools":["Bash(go test:*)"],"args":[],"kinds":["feature","bugfix"],
 "uses":[{"kind":"feature","description":"builds features"}]}
// TriggerView: a Trigger (internal/domain/trigger.go) plus its newest firing, omitted until it has fired
{"id","name","kind","project","prompt","enabled","cron","time_zone","next_run_at",
 "label","issues_after","conversation_id","created_at","updated_at",
 "last_firing":TriggerFiring}   // last_firing is optional
```

An `AgentView` says where the agent's settings come from. `origin` is `builtin` (the factory's own,
unchanged), `edited` (a built-in that the config replaces) or `custom` (added by the config). A
`disabled` agent is removed from use, so its `uses` is `[]`. `prompt_text` is the instructions the
agent runs with, resolved from `prompt` or the inline text; when a file cannot be read,
`prompt_error` says why and `prompt_text` is empty. `prompt_updates` is true when the agent runs
the built-in prompt of its own name. For an `edited` built-in, `builtin_prompt_text` holds that
built-in prompt so the two can be compared. Anyone who can read this route sees these prompts in
full, because every run is given them verbatim, so a prompt must never hold a secret.
`harness_command_check` is one of `found`, `missing`, `not_required` or `unavailable`; it never
contains adapter or command values. `harness_cli_found` remains for older clients and is omitted
when the daemon cannot determine whether the command is available, including worktree-relative
commands whose run directory is unknown. `title` is the role's job title
(such as "Senior Engineer"); `context` lists files the agent reads first and
`tools` the tool permission rules its runs are pre-approved for. Each is omitted when unset. The
built-in names are `chief-of-staff`, `senior-engineer`, `code-reviewer`, `tech-lead`, `sre` and
`platform-engineer`; the old names (`orchestrator`, `implementer`, `reviewer`, `triager`,
`improver`) still work in config and are renamed on load.

## Event stream

`GET /api/v1/events?after=<id>` is a Server-Sent Events stream. With `after`, it first replays
stored events with a greater ID, then streams live ones. Each event is:

```text
id: 1234
event: task.updated
data: {"id":1234,"time":"…","type":"task.updated","task_id":"…","message":"…","data":{…}}

```

Live-only events (`run.log`, `chat.delta`) carry no `id:` line, since they are not stored. Their
JSON data has `"id":0`, so clients must not use it as a resume cursor.
The server sends `: connected` as soon as a stream opens and `: ping` every 15s. Clients must
ignore event types they do not know and reconnect with the last `id` they saw. Event types are
the `Ev*` constants in `internal/domain/domain.go`.

Trigger events are `trigger.updated` (data: the `Trigger`, after a create, a patch, or a firing
that changed its `next_run_at` or `conversation_id`), `trigger.deleted` (data: `{"id"}`) and
`trigger.fired` (data: the `TriggerFiring`, once per firing with its final outcome). Their
constants are in `internal/domain/trigger.go`, and each carries the trigger's project.

## WebSocket stream

`GET /api/v1/ws?after=<id>` is a WebSocket, a connection that stays open in both directions. The
web UI uses it; the CLI keeps using `GET /events`. It carries the same events, and `after` replays
them the same way. The difference is that the client can subscribe, so it gets `run.log` and
`chat.delta` only for the runs and conversations it shows.

Each frame is one JSON text message with a `kind` field.

Server to client:

| kind | fields | meaning |
|---|---|---|
| `event` | `event`: one `Event`, as `GET /events` sends it in `data:` | one event |
| `subscribed` | `run_id` or `conversation_id` | the subscription is active; events for it follow |
| `unsubscribed` | `run_id` or `conversation_id` | the subscription is gone |
| `error` | `message` | a client message was rejected; the socket stays open |

Client to server:

| kind | fields | meaning |
|---|---|---|
| `subscribe` | exactly one of `run_id`, `conversation_id` | receive `run.log` for that run, or `chat.delta` for that conversation |
| `unsubscribe` | exactly one of `run_id`, `conversation_id` | stop |

Rules:

- `run.log` goes only to a socket subscribed to its run, and `chat.delta` only to one subscribed to
  its conversation. Every other event goes to every socket, as on `GET /events`.
- The server sends `subscribed` only once the subscription is in effect. A client that waits for
  it and then loads the stored log misses no line. It may see a line twice, so it should drop
  repeats by sequence number.
- A client message that is not JSON, has an unknown `kind` or field, or has both or neither ID
  gets an `error` and changes nothing. A binary frame gets an `error` too.
- A socket can hold 64 subscriptions. A 65th gets an `error`.
- A client message over 4096 bytes closes the socket, and so does a write to the client that takes
  longer than 10 seconds. A client that falls too far behind is closed and should reconnect with
  `after` set to the last `id` it saw.
- The server sends a WebSocket ping every 15 seconds. The ping also tells the server when a client
  has gone.
- Sockets and `GET /events` streams share one limit of 32. When it is full, the upgrade gets 503
  with `Retry-After: 5`.
- The Origin header, when present, must name this server's host and port, or the upgrade gets 403.
  A page on another site cannot open the socket with the user's cookie. Clients with no Origin
  (the CLI, scripts) are accepted.
- Credentials are the bearer header or the session cookie. A token in the URL is not accepted on any route.
- A signed-out or demoted user's socket closes within one ping interval.
