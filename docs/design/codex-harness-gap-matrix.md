# Codex vs Claude harness: gap matrix

Goal: make `codex` a first-class harness, so any role (the chief-of-staff chat included) can run on
Codex with the behaviour it has on Claude Code. This page is the survey the follow-up tasks are cut
from. It changes no code. Surveyed on 2026-12-03 against `codex-cli 0.172.0` and the code at
`52ce8fa`.

## How to read it

- **Claude** column: where the Claude adapter does it (`internal/harness/claude/…`) and the test
  that pins it. `harness/…` is the shared layer both adapters use.
- **Codex today**: what `internal/harness/codex/…` does now, or "missing".
- **CLI can?**: whether Codex 0.172.0 can do it, with the mechanism and the evidence. "codex CLI
  cannot" is said only where I found it impossible.
- Sizes: S under half a day, M about a day or two, L several days or a design step first.

## The one finding that shapes everything

Codex has two ways to be driven, and onett uses only the weaker one.

1. **`codex exec --json`** (what onett runs): one process per turn. Output is a short JSONL stream
   (`thread.started`, `turn.started`, `item.started|completed`, `turn.completed`). There is no way
   to give it more input mid-turn, no live token usage, no structured approval or rate-limit
   events. A chat continues with `codex exec resume <thread>`, a new process each turn.
2. **`codex app-server`** (marked `[experimental]` in `codex --help`): a JSON-RPC server on stdio
   (`--listen stdio://` is the default; `unix://` and `ws://` also exist). I generated its schema
   (`codex app-server generate-json-schema --out DIR`) and made a real handshake. Client requests
   include `thread/start`, `thread/resume`, `turn/start`, `turn/steer`, `turn/interrupt`,
   `thread/compact/start`, `thread/attachment/add`, `model/list`, `account/rateLimits/read`.
   Server notifications include `thread/tokenUsage/updated`, `item/started`, `item/completed`,
   `item/agentMessage/delta`, `item/commandExecution/outputDelta`, `account/rateLimits/updated`,
   `turn/completed`. Server requests (which a client must answer) include
   `item/commandExecution/requestApproval`, `item/fileChange/requestApproval` and
   `item/permissions/requestApproval`. `turn/start` takes `model`, `effort`, `sandboxPolicy`,
   `approvalPolicy` and `cwd` per turn.

Steering, a long-lived process, live context, tool progress, structured denials and in-place retune
all live in (2). Every row below marked "app-server" is blocked on one shared piece of work: an
app-server session client (row A in the follow-ups). Everything else is small.

Proof the server works here:

```
$ printf '%s\n' '{"id":1,"method":"initialize","params":{"clientInfo":{"name":"probe","version":"0"}}}' \
    '{"method":"initialized"}' \
    '{"id":3,"method":"thread/start","params":{"cwd":"/tmp/cxprobe","ephemeral":true,"sandbox":"read-only"}}' \
  | codex app-server
{"id":1,"result":{"userAgent":"probe/0.172.0 (Mac OS 27.2.1; arm64) unknown (probe; 0)","codexHome":"/Users/bcraig/.codex",...}}
{"id":3,"result":{"thread":{"id":"01a23dd9-b0ef-7160-9e9a-149d894e72a7",...,"ephemeral":true,...}}}
{"method":"thread/started","params":{...}}
```

There is no `codex mcp-server` mode in 0.172.0 (`codex mcp-server --help` falls through to the
top-level help; `codex mcp` only manages external MCP servers) and no `proto` mode.

## Probes (all real, in `/tmp`, output trimmed)

```
$ printf 'Reply with exactly: pong' | codex exec --json --skip-git-repo-check -C /tmp/cxprobe --ephemeral -s read-only -
{"type":"thread.started","thread_id":"01a23dd8-02ba-7ae0-a286-a6d86f8119cc"}
{"type":"turn.started"}
{"type":"item.completed","item":{"id":"item_0","type":"agent_message","text":"pong"}}
{"type":"turn.completed","usage":{"input_tokens":27802,"cached_input_tokens":7296,"cache_write_input_tokens":0,"output_tokens":5,"reasoning_output_tokens":0}}
```

A tool call and then `codex exec resume <thread>` (a second process). The resume remembers the
first turn:

```
{"type":"item.started","item":{"id":"item_1","type":"command_execution","command":"/bin/zsh -lc 'echo hi'","aggregated_output":"","exit_code":null,"status":"in_progress"}}
{"type":"item.completed","item":{"id":"item_1",...,"aggregated_output":"hi\n","exit_code":0,"status":"completed"}}
{"type":"turn.completed","usage":{"input_tokens":73117,"cached_input_tokens":36480,...}}      <- first process
{"type":"item.completed","item":{"id":"item_0","type":"agent_message","text":"I ran `echo hi` earlier."}}
{"type":"turn.completed","usage":{"input_tokens":113150,"cached_input_tokens":72960,...}}     <- resume process
```

The rollout file (`~/.codex/sessions/2026/12/03/rollout-…-<thread>.jsonl`) for that thread:

```
total_token_usage.input_tokens=36511  last_token_usage.input_tokens=36511  model_context_window=475000
total_token_usage.input_tokens=73117  last_token_usage.input_tokens=36606
total_token_usage.input_tokens=113150 last_token_usage.input_tokens=40033
```

So **`turn.completed.usage` is the thread's running total, not this process's or this request's
usage** (73117 and 113150 equal `total_token_usage`). The adapter reads it as per-turn usage and as
the context size. See row 8, and the bug follow-up.

The default `workspace-write` sandbox has no network, including loopback. A listener on
`127.0.0.1:47123` answers 200 from my shell; inside `codex exec -s workspace-write`:

```
curl: (7) Failed to connect to 127.0.0.1 port 47123 after 0 ms: Couldn't connect to server   (exit 7)
```

and with `-c sandbox_workspace_write.network_access=true` the same command prints `200`. This is why
the chief of staff, which runs the `onett` CLI against `ONETT_API`, cannot work on Codex's default
sandbox (row 13).

Environment variables reach a Codex command intact (a script run under `-s read-only` saw
`FOO_API_TOKEN`, `ONETT_TOKEN`, `ONETT_API` all set), so `sysproc.AgentEnv` carries over.

A logged-out Codex does not fail fast (row 14): with an empty `CODEX_HOME`, `codex login status`
prints `Not logged in` and `codex exec` retries `Reconnecting... 2/5 (unexpected status 401
Unauthorized: Missing bearer or basic authentication in header …)`.

## Matrix

| # | Capability | Claude implementation (file:line; test) | Codex today | Can Codex CLI 0.172.0 do it? | Proposed approach | Size |
|---|---|---|---|---|---|---|
| 1 | **One-shot worker run** (sandbox / full access, settings args, no-project-config, billing, context window) | `claude.go:92` Start, `:264` buildArgs (permission mode, `cfg.FullAccess` at `:308`, `Args` order `:286`, `NoProjectConfig` at `:293`); billing from init line `parse.go:396`; window from `modelUsage` `parse.go:63`. Tests: `claude_test.go`, `full_access_test.go`, `settings_args_test.go`, `no_project_config_test.go`, `billing_test.go` | **Parity, with three small holes.** `codex.go:54` Start, `:141` buildArgs: `--approve-for-me` default, `-C`, `--model`, `-c model_reasoning_effort`, `cfg.Args` then `spec.Args`, `FullAccess` → `--dangerously-bypass-approvals-and-sandbox` (`:171`), `NoProjectConfig` → `-c project_doc_max_bytes=0` (`:165`). Billing: `billing.go:29` via `codex login status` (5 min cache). Window: `rollout.go:50` reads the rollout file after the run. Tests: `codex_test.go`, `full_access_test.go`, `settings_args_test.go`, `no_project_config_test.go`, `billing_test.go`, `rollout_test.go`. Holes: (a) `cfg.Isolate` is ignored (never read in `codex/`); (b) `NoProjectConfig` covers AGENTS.md only; (c) `cache_write_input_tokens` is not parsed, so `Result.CacheWriteTokens` stays 0 | (a) yes: `codex exec --ignore-user-config` ("Do not load `$CODEX_HOME/config.toml`; auth still uses `CODEX_HOME`") and `--ignore-rules`. (b) partial: project `.codex/` config is only read for trusted projects and onett never passes `--trust`, so only AGENTS.md needs the override; confirm with a probe before relying on it. (c) yes: probe shows `"cache_write_input_tokens":0` in `turn.completed.usage` | Map `cfg.Isolate` to `--ignore-user-config` (and decide whether it also drops the login: the help says auth still works). Parse `cache_write_input_tokens`. Add a test pinning that `NoProjectConfig` leaves a `.codex/` dir inert | S |
| 2 | **Persistent multi-turn conversation** (one long-lived process per chat, prompt cache and MCP connections reused, idle timer) | `harness/conv.go:169` `StartConvTurn` (registry, router, idle timer), `claude.go:110` `startTurn` (stream-json stdin, `perTurn` parser emits a `TurnResult` event, `parse.go:310`). Tests: `claude/persistent_conv_test.go`, `persistent_cancel_test.go`, `engine/chat_longlived_conv_test.go` | **Resume only, no process reuse.** `Spec.ConversationID`/`KeepAlive` are ignored (documented on `harness.Spec`). A chat turn is `codex exec resume <thread> --json … -` (`codex.go:147-150`, `resume.jsonl` fixture); the thread id comes back on `thread.started` and `engine/chat.go:188` passes `conv.SessionID`. History carries over (probe above), but each turn starts a new process, reconnects every MCP server and re-reads the whole rollout. `resume_sandbox_conv_test.go` only pins that a resumed session keeps `sandbox_mode="workspace-write"` (`codex.go:25`) because `exec resume` has no `--sandbox` | Resume: yes (probed). Long-lived: **only via `codex app-server`**: `thread/start` once, then `turn/start` per message on the same process (`turn/start` params: `threadId, input, model, effort, sandboxPolicy, approvalPolicy, cwd`). `codex exec` reads its prompt once and exits | Build an app-server session client (see follow-up A) and hang it on `StartConvTurn`. `StartConvTurn` assumes a one-way line protocol (`Encode`, `ParseLine`); JSON-RPC needs the parser to *reply* (answer `initialize`, take the `thread/start` result before sending `turn/start`, answer approval requests), so `ProcSpec` needs a hook that lets `ParseLine` return bytes to write to stdin | L |
| 3 | **Daemon-restart reattach via the shim** | `harness/shim.go:46,80,208` (`startShimProcess`, `ReattachProcess`, `ReplayProcessLog`), `conv.go:245` `reattachConv` (adopts an idle process if the fingerprint matches), `claude.go:183` Reattach, `:199` ReplayLog. Tests: `harness/shim_test.go`, `shim_reattach_peer_test.go`, `claude/persistent_shim_conv_test.go`, `engine/reattach*_test.go` | **Works for one-shot runs and per-turn chat runs; no test.** `codex.go:65` Reattach and `:76` ReplayLog exist and `procSpec` passes `RunID` and `Shim` (`:98-99`), so a Codex task or chat turn survives an onett restart exactly like a Claude one-shot. `engine/chat.go:179` starts a `Reattacher` harness without the run's cancel, so Codex qualifies. Nothing in `codex/*_test.go` mentions `Shim`, and there is nothing to adopt between turns because no process is idle | Yes for the exec path: the shim wraps any argv. For adopting an idle app-server process: yes in principle (it is a stdio process behind the same shim), but replay must rebuild JSON-RPC state (thread id, pending turn) from `stream.log` | Add a shim test for Codex (start behind a shim with the `fake_codex.sh` script, detach, reattach, replay): S. Idle-process adoption comes with the app-server client | S (test) / part of A |
| 4 | **Steering a running turn** (owner sends a message while the agent works) | `claude.go:63-72` `session.Send` writes a stream-json user line; `conv.go:481` `convTurn.Send`; `engine/steer.go:82` takes the `harness.Steerable` path. Tests: `claude/steer_conv_test.go`, `engine/steer_conv_test.go`, `fake/steer_conv_test.go` | **Missing.** `*harness.Proc` has no `Send`; the engine gets `harness.ErrInputClosed` (`steer.go:82-84`) and queues the message for the next turn. Safe, but the owner cannot redirect a long turn | **`codex exec` cannot** (it reads the prompt from stdin once; `codex exec --help` has no input channel). **`codex app-server` can**: `turn/steer` with `{threadId, expectedTurnId, input}` (schema `v2/TurnSteerParams.json`). There is also `codex queue --thread T --message M` ("Queue a message for an existing session"), which I did not exercise: it targets a daemon or `--remote` server, not a bare `exec` process | App-server client: implement `Steerable.Send` as `turn/steer`; if no turn is running, return `ErrInputClosed` so the engine queues, as it does today | M (after A) |
| 5 | **Retune model/effort mid-chat** | `claude.go:345` `liveSettings`, `:357` `retuneLines` (control requests `set_model`, `set_permission_mode`), `conv.go` `ConvStart.Retune`. Tests: `claude/retune_conv_test.go`, `engine/conversation_settings_test.go` | **Works today by construction, untested for Codex.** Each turn is a fresh process: `engine/chat.go:110-117` re-reads `conv.Settings` per turn and `buildArgs` (`codex.go:155-159`) passes `--model` and `-c model_reasoning_effort=…`; `codex exec resume --help` lists `-m`, `-c`. Permission mode changes become `-c sandbox_mode=…` (`:185`). Nothing needs a control channel | Yes: exec resume accepts `-m` and `-c`; app-server accepts `model`, `effort`, `sandboxPolicy`, `approvalPolicy` on every `turn/start` | Keep as is; add a conv test that a model/effort/mode change between two chat turns reaches the second command line. With app-server, send the new values on the next `turn/start` | S (test) |
| 6 | **Tool progress events** | `claude/parse.go:251-255` tool_use carries `ToolID`; results pair by `ToolUseID` (`:261-280`); the `tool_progress` heartbeat is kept as a system line so the stall clock stays fresh. Tests: `claude/tool_progress_test.go`, `parse_conv_test.go` | **Partial.** `codex/parse.go:148-165`: `command_execution` `item.started` → `tool_use "shell: …"`, `item.completed` → `tool_result`; `file_change` → `tool_use "edit: paths"`. But **no event sets `ToolID`**, so the UI cannot pair a call with its result (the web handles Codex by name, `toolRuns.ts:39`), and there is no output while a command runs, so a long `cargo build` looks like a stall. The `item.id` (`item_1`) is in the JSON and is dropped | `exec`: ids yes (`item.id` appears on both lines in the probe), progress no (no delta events in `--json`). App-server: yes, `item/commandExecution/outputDelta` and `item/mcpToolCall/progress` | Now: set `ToolID` from `item.id` (S). Later: app-server output deltas feed the stall clock as system lines | S now, part of A later | S |
| 7 | **Attachments** | Chat: `engine/attachments.go` `attachmentNote` lists absolute paths and tells the agent to read them; task: `taskAttachmentNote` lists copies placed in the worktree and says "Open them with the Read tool; images and PDFs are viewable". Claude reads images and PDFs natively. Tests: `engine/attachments_test.go`, `attachments_prompt_test.go`, `task_attachments_prompt_test.go`, `attachments_queued_test.go` | **Text-only.** The same paths go in the prompt, so Codex can `cat` text files with its shell (read access is not sandboxed away). Images are not seen: no `-i` is ever passed (`codex.go` has no image handling) and `harness.Spec` has no attachment field. The prompt wording ("Read tool") is Claude's. PDFs are not viewable | Images: yes, `codex exec -i/--image <FILE>…` and `exec resume -i` ("Optional image(s) to attach to the prompt"); app-server `turn/start.input` takes typed inputs and has `thread/attachment/add`. PDFs: no native support found; would need text extraction in onett | Add `Spec.Images []string` (shared `harness.go`, claude ignores it or maps to a path hint), set from image attachments in `chat.go`/`runner.go`, emit `-i` in `codex/buildArgs`, and make the note tool-neutral ("open it", not "Read tool"). Decide separately on PDFs | M |
| 8 | **Live context ring / context usage** | Live: `claude/parse.go:182-186,221` emits `Event{ContextTokens}` per assistant message from that request's usage; final: `Result.ContextTokens` = last request, `ContextWindow` from `modelUsage` (`:63`). Tests: `claude/context_test.go` | **Wrong numbers, no live ring.** `codex/parse.go:101-108` takes `turn.completed.usage.input_tokens` as both usage and context. The probe shows that value is the *thread running total* (113150 on the third request, true last-request prompt 40033), so `ContextTokens` over-reports on any multi-request turn and by the whole history on a resumed one, and `InputTokens` (which feeds cost estimates and the daily budget) is inflated on every resumed chat turn. `codex/context_test.go` pins the wrong model (two `turn.completed` lines, takes the last, sums the rest). Window: `rollout.go` after the run (probe: `model_context_window=475000`; web fallback `composerSettings.ts:36` says 400k). No `ContextTokens` events during a turn | Final numbers: yes, the rollout has `last_token_usage` (true context) and `total_token_usage`; also `turn.completed` for totals. Live: **only app-server** (`thread/tokenUsage/updated`), or tailing the rollout file | Bug first (follow-up 1): take context from the rollout's last `last_token_usage.input_tokens`, and per-turn usage as the difference of `total_token_usage` before and after (or sum of `last_token_usage` over the turn). Live ring later from `thread/tokenUsage/updated` | S (fix) / part of A (live) |
| 9 | **Rate-limit detection and handling** | `harness/ratelimit.go` (`LooksRateLimited`, `ResetFromText`), `claude/parse.go:191` (rejected `rate_limit_event` with `resetsAt`) and `:370` `rateLimit` (429, text). Engine: `engine/hold.go`/`noteRateLimit`. Tests: `harness/ratelimit_test.go`, `claude/rate_limit_test.go` | **Works from text.** `codex/parse.go:109-127,192-218`: `turn.failed`/`error` text matched with `LooksRateLimited`, reset time parsed with `ResetFromText`, a recovered error is not a hit (`turn.completed` clears it); stderr-only deaths handled (`:208`). Tests: `codex/rate_limit_test.go` (6 cases) + fixtures `usage_limit.jsonl`, `rate_limit_no_time.jsonl`. Reset time is whatever the prose says | Text path: yes (as shipped). Structured: app-server has `account/rateLimits/read` and the `account/rateLimits/updated` notification (schema `v2/GetAccountRateLimitsResponse.json`), which would give a real reset time and let a warning be seen before the hit | No work needed for parity. Optional: use `account/rateLimits/read` to fill `ResetAt` when the text has none | S (optional, after A) |
| 10 | **Cancellation of a running turn** | `harness/proc.go:332` `Proc.Cancel` (SIGTERM, SIGKILL after grace), `conv.go:469` `convTurn.Cancel` (kills the whole process: its state is not trusted after a denial or stall). Tests: `claude/persistent_cancel_test.go`, `harness/proc_test.go` | **Parity for exec.** `*harness.Proc` is returned directly (`codex.go:61`), so Cancel, context-cancel and stall kill work as for Claude. Test coverage is the shared `proc_test.go`; none Codex-specific | Yes for exec (kill the process; a resumed thread keeps the finished items in its rollout). App-server adds a gentle `turn/interrupt` (schema `TurnInterruptParams`), which keeps the process and thread alive | Nothing for exec. With A, keep "cancel = kill process" for denial/stall (same rule as Claude's), and offer `turn/interrupt` only for an owner-initiated stop | none (S with A) |
| 11 | **Replay log** (read a dead shim's stream.log) | `harness/shim.go:208` `ReplayProcessLog`, `claude.go:199` `ReplayLog` (uses a parser without the `onResult` hook). Tests: `harness/replay_log_test.go`, `claude/replay_log_test.go` | **Present.** `codex.go:76` `ReplayLog` builds the same procSpec and replays. No Codex test; the parser only keeps `sessionID`/`announced` state, so a replay from a non-zero offset will not see `thread.started` and the events will carry no session id; worth pinning in the test | Yes (pure log parsing) | Add `codex/replay_log_test.go` using `testdata/simple.jsonl` with a non-zero offset, mirroring the Claude one | S |
| 12 | **Model/effort choices exposed to config and UI** | `claude/choices.go` registers models (`opus`, `sonnet`, `haiku`), efforts, permission modes (with `Dangerous`); `harness/choices.go:30` `RegisterChoices`; `engine/conversation_settings.go:34` merges models named in `agents:`. Web: Chat composer settings and `Agents` editor read `/api/conversations/{id}/settings`. Tests: `engine/conversation_settings_test.go` | **Registered, but no model list.** `codex/choices.go:15` has efforts (`minimal`…`xhigh`) and five permission modes; `Models` is deliberately empty, so the model picker for a Codex chat shows only the models some agent in `onett.yaml` names. The built-in Codex roles set no model, so the list is empty on a fresh install | Yes: `codex app-server` request `model/list`; the exec CLI has no list command | Either register a short static list (cheap, goes stale) or have the adapter ask `model/list` once and cache it. Needs the app-server client for the second | S (static) / M (live) |
| 13 | **Allowed tools / permission model; denial blocking** | `Spec.AllowedTools` → one `--allowedTools` per rule, after the extras (`claude.go:290`). Chat pre-approves `Bash(onett:*)` (`engine/chat.go:107,192`); roles add `agents.<n>.tools`. Refusals arrive as `permission_denials` on the result line (`parse.go:298`) → `LogDenial` events and `Result.Denials`; `engine/supervise.go:143,187` turns either into `RunDenied` and kills the run (invariant 4). Tests: `claude/allowed_tools_test.go`, `claude/testdata/denial.jsonl`, `engine/chat_allowed_tools_test.go` | **No mapping, no denial signal.** `Spec.AllowedTools` is ignored (comment on the field: "Adapters without such rules ignore them"). Sandbox refusals are only in prose: `design.md:905` records that "the denial is terminal" rule relies on the prompt and the stall timeout for Codex. **Consequence for chat:** the chief of staff runs `onett …` against `ONETT_API` on loopback, and the default Codex sandbox has no network (probe: `curl: (7) … Couldn't connect`), so a Codex chief of staff cannot call the CLI at all until the sandbox allows it | Network: yes, `-c sandbox_workspace_write.network_access=true` (probed: prints `200`), or full access (`--dangerously-bypass…`, which weakens the safety model). Per-command allowlist: partial: Codex has execpolicy `.rules` files (`codex exec --ignore-rules` exists "Do not load user or project execpolicy `.rules` files"), so a `prefix_rule` allowing `onett` is plausible, but I did not verify the rule syntax or whether `exec` honours it for sandbox escapes; **needs a spike**. Structured denials: **only app-server**: approval requests arrive as server requests (`item/commandExecution/requestApproval`, `item/fileChange/requestApproval`, `item/permissions/requestApproval`); the client answers them, so onett can answer "decline" and emit a real `LogDenial` | Two steps. (1) In `codex/buildArgs`, when `spec.AllowedTools` contains `Bash(onett:*)` (the only rule the chat uses), add the network override; document that other rules are ignored. (2) With A, treat every approval request as a denial: decline it and emit `LogDenial`, which gives Codex the same terminal-denial behaviour as Claude and is *stricter* than today. Keep the permission-mode names the owner sees unchanged | S (1) / M (2, after A) |
| 14 | **Chief-of-staff chat path** | `engine/chat.go:117` `harnessFor(project, "chief-of-staff")` → `agents.<name>.harness` → `harnesses.<name>`; `defaults.go:234` makes it `claude`/`opus`. Health: `engine/heartbeat.go:750` `claudeLoggedIn` and `:692` `runAuthFailure` ("Failed to authenticate"); `engine/engine.go:215` default `HarnessLoggedIn`. Tests: `engine/chat_*_test.go`, `heartbeat*_test.go` | **Not rejected anywhere.** Config validation (`config/validate.go:60-65`) only checks the harness name exists; `HarnessTypes` (`config.go:121`) includes codex; the API (`handlers.go:715`), `onett doctor` (`doctor.go:171`) and the web Agents/Config pages are schema-driven and treat `codex` like `claude-code` (`web/src/types.ts:645` has `codex.full_access`). The owner can already set `agents.chief-of-staff.harness: codex`; it would then start, but: (a) no network → no `onett` CLI (row 13); (b) per-turn processes, no steering/live ring (rows 2, 4, 8); (c) the **login-failure heartbeat is Claude-only**: `claudeLoggedIn` returns "unknown" for other types and `runAuthFailure` looks for Claude's text. A logged-out Codex retries `Reconnecting... 2/5 (… 401 Unauthorized: Missing bearer …)` and never trips it; (d) `HoldBanner` and run labels are generic; (e) `composerSettings.ts:36` guesses 400k for `gpt-5`/`codex` when the run reported none, while the rollout says 475000 | `codex login status` prints `Logged in using ChatGPT` / `Not logged in` (probed); the 401 text is in the `error` event | Add a Codex login check beside `claudeLoggedIn` (reuse `parseLoginStatus`; move the "is it logged in" probe into the adapter so the engine has no per-type code), and make `runAuthFailure` recognise Codex's 401 text. Then flip nothing by default: the owner opts in by config | S |
| 15 | **Process hygiene: env allowlist, no credentials** (extra) | `sysproc.AgentEnv` (allowlist plus `inherit_env`), used by `harness/proc.go:106` for both adapters. Tests: `sysproc` | **Parity.** `CODEX_HOME`, `OPENAI_API_KEY`, `OPENAI_BASE_URL` are on the allowlist (`sysproc.go:102`). Probe: `ONETT_TOKEN`, `ONETT_API` and an arbitrary `*_TOKEN` variable reached the Codex shell command unchanged, so Codex's default env filtering did not strip them | n/a | None. Record in the app-server work that the server process must get the same `AgentEnv` | none |
| 16 | **Cost reporting** (extra) | `Result.CostUSD` from `total_cost_usd` (`parse.go:343`) | **Estimated by onett**: Codex reports tokens only; `config.Harness.Price` turns them into dollars (`config.go:107,135`; `design.md:908`). Correct once row 8's inflated `InputTokens` is fixed | Tokens yes; dollars no | Covered by the row 8 fix | none |

## What does not need to change

Claude-specific names in prompts: `internal/engine/prompts/*` mentions `CLAUDE.md` only as a file
name to follow, and has no Claude tool names, so a role prompt works on either harness. The one
Claude-ism the model sees is the task attachment note ("Open them with the Read tool", row 7).

## Follow-up tasks, smallest and most independent first

Each is one task. "Serialise" means the tasks touch the same file and must not run at the same time.

1. **Fix Codex token accounting** (bugfix, S): read the context size from the rollout's last
   `last_token_usage.input_tokens` and per-turn usage as a difference of `total_token_usage`;
   stop reading `turn.completed` as per-turn; parse `cache_write_input_tokens`. Touches
   `internal/harness/codex/parse.go`, `rollout.go`, `context_test.go` (rewrite; it pins the wrong
   behaviour), `testdata/`. *Serialise with 2 and 6 (same `parse.go`).*
2. **Set `ToolID` on Codex tool events** (feature, S): copy `item.id` onto the `tool_use` and
   `tool_result` events so the UI pairs them. Touches `internal/harness/codex/parse.go` and a new
   `parse_toolid_test.go`. *Serialise after 1.*
3. **Codex login check and auth-failure detection** (bugfix, S): extend the heartbeat's
   `HarnessLoggedIn` and `runAuthFailure` to Codex (`codex login status`, the 401 "Missing bearer"
   text). Touches `internal/engine/heartbeat.go`, `internal/engine/engine.go`, and a new
   `heartbeat_codex_auth_test.go`. Independent.
4. **Codex shim and replay tests** (chore, S): add `internal/harness/codex/shim_conv_test.go` and
   `replay_log_test.go` (detach, reattach, replay from an offset) using `testdata/fake_codex.sh`.
   Tests only. Independent.
5. **Retune-between-turns test for Codex** (chore, S): a new
   `internal/harness/codex/retune_conv_test.go` asserting a model, effort and mode change between two
   resumed turns reaches the second command line. Tests only. Independent.
6. **Isolate and image flags in `codex/buildArgs`** (feature, S): map `Config.Isolate` to
   `--ignore-user-config`, and a loopback-network override when `Spec.AllowedTools` holds
   `Bash(onett:*)` (document that other rules are ignored). Touches
   `internal/harness/codex/codex.go`, a new `isolate_conv_test.go`, and `docs/design.md` (the
   "Known limits of the harnesses" section). *Serialise with 7 and 9 (same `codex.go`).*
7. **Image attachments for Codex** (feature, M): add `Spec.Images []string`, fill it from image
   attachments, emit `-i` in `buildArgs`, and make the attachment notes tool-neutral. Touches
   `internal/harness/harness.go`, `internal/harness/codex/codex.go`, `internal/engine/chat.go`,
   `internal/engine/runner.go`, `internal/engine/attachments.go`. *Serialise after 6 (codex.go);
   `chat.go` and `runner.go` are shared with other engine work.*
8. **Codex model choices** (feature, S for a static list): register the models in
   `internal/harness/codex/choices.go`, so the model picker is not empty; a later live list needs A.
   *Serialise with 6 only if it also edits `codex.go`; otherwise independent.*
9. **Spike: execpolicy rules for `Bash(onett:*)`** (investigation, S): find out whether a
   `prefix_rule` under `CODEX_HOME/rules` (or `-c`) lets `exec` run `onett` without approval, and how
   a refused command shows in `--json`. Output is a note, no code. Independent; informs 6 and 13.
10. **A. Codex app-server session client** (feature, L): a new `internal/harness/codex/appserver*.go`
    plus a `ProcSpec` hook that lets `ParseLine` return bytes to write to stdin
    (`internal/harness/proc.go`, `shim.go`), speaking `initialize`, `thread/start|resume`, `turn/start`,
    `turn/interrupt`; answers every approval request with a decline and emits `LogDenial`; pins the
    protocol with a vendored generated schema and a version check (the server is `[experimental]`).
    Behind `harnesses.<n>.codex.app_server: true`, off by default. *Serialise: owns `proc.go`,
    `shim.go`, `codex.go`; start after 1, 2, 6.*
11. **Persistent Codex chat on app-server** (feature, M): hook the client into
    `harness.StartConvTurn` (`Encode`, `Retune` = next `turn/start`, `Replay`, `Reattach`), so
    `chat_longlived_conv_test.go` passes for Codex. Touches `internal/harness/codex/`,
    `internal/harness/conv.go` only if the hook needs it. *After A; serialise with 12 and 13.*
12. **Steering and live context on app-server** (feature, M): `Steerable.Send` as `turn/steer`;
    live `Event.ContextTokens` from `thread/tokenUsage/updated`; output deltas as system lines for
    the stall clock; structured rate limits from `account/rateLimits/*`. Touches
    `internal/harness/codex/` only. *After A; serialise with 11.*
13. **Chief of staff on Codex, end to end** (feature, M): run the real flow with a throwaway
    daemon (as `tasks/lessons.md` requires) with `agents.chief-of-staff.harness: codex`, add the
    missing cases found (settings, restart, steering, attachments), and update `docs/design.md`,
    `README.md` and `docs/ui.md`. *Last; touches docs and engine tests, so serialise after all of
    the above.*

Serialisation summary: **1 → 2** (`codex/parse.go`); **6 → 7 → A** (`codex/codex.go`, then the
shared `harness.go`/`proc.go`); **A → 11 ∥ 12** (11 and 12 both edit the app-server session file, so
one at a time). Tasks 3, 4, 5, 9 touch separate files and can run any time.

## Open questions and unverified claims

- `codex queue` and `--remote` were read from `--help` only; I did not run them.
- Execpolicy rule syntax (row 13) is unverified; task 9 settles it.
- Whether `turn/steer` works on a turn started by `turn/start` over stdio (versus a TUI-owned
  thread) is read from the schema, not exercised; task A should prove it first.
- App-server is `[experimental]`: its schema may change between Codex releases. Task A has to
  guard with a version check and a vendored schema test.

## Status (2026-12-03)

Closing review of the 16 rows above. The sections above are the survey as it stood at `52ce8fa`;
this one records what happened since. Each claim was checked against the code on `main` (the files
and tests named exist and exercise the behaviour). "app-server" means the `codex app-server` client
(`internal/harness/codex/appserver_*.go`), designed in `docs/design/codex-app-server.md`, behind
`harnesses.<n>.codex.app_server` (#408, #413, #415).

1. **One-shot worker run: Closed.** `Isolate` maps to `--ignore-user-config` (#393;
   `isolate_conv_test.go`). `NoProjectConfig` is pinned by `no_project_config_test.go` and only drops
   `AGENTS.md`; a project's `.codex/` directory is read by Codex only for a trusted project, which
   onett never grants, so no flag is needed (`docs/design.md`, "Known limits"). `cache_write_input_tokens`
   is parsed (#388, and on app-server #417; `context_test.go`, `rollout_test.go`). On app-server,
   `Isolate` is honoured with a hooks/MCP denylist (#443; `appserver_isolate_test.go`,
   `appserver_isolate_live_test.go`) and one-shot runs use app-server (#442;
   `appserver_oneshot_test.go`).
2. **Persistent chat: Closed.** `ProcSpec.Respond` lets a parser answer on stdin (#414;
   `harness/proc_stdin_conv_test.go`), the session core is #417 (`appserver_session_test.go`), and chats
   run on one long-lived process per conversation (#434; `appserver_conv_test.go`,
   `engine/chat_codex_appserver_conv_test.go`). `ConvStart.Steer` is #412.
3. **Shim reattach: Closed.** Exec path: #392 (`shim_conv_test.go`). App-server: idle processes are
   adopted after a daemon restart (#434, #442; `appserver_conv_test.go`, `appserver_oneshot_test.go`),
   and the 2026-12-03 drill restarted the daemon between turns and reused the pid (#452).
4. **Steering: Closed on app-server; `codex exec` cannot.** `codex exec` reads its prompt once and has no
   input channel (`codex exec --help`). App-server sends `turn/steer` through `ConvStart.Steer` (#412,
   #434; `harness/conv_steer_test.go`, `engine/steer_conv_test.go`, `appserver_conv_test.go`). With
   `app_server: false` the engine queues the message for the next turn, as before.
5. **Retune: Closed.** Exec: a fresh process per turn takes the new `--model`/`-c` (#391;
   `retune_conv_test.go`). App-server: new values go on the next `turn/start` (#434), and the stored
   live settings are rewritten even when no bytes are sent (#440; `harness/conv_live_test.go`).
6. **Tool progress: Closed.** `ToolID` comes from `item.id` (#406; `parse_toolid_test.go`) and from the
   app-server items (#417; `appserver_session_test.go`). A refused command's tool card is closed as
   "declined (not run)" (#452; `appserver_requests_test.go`). A quiet Codex (for example 429 backoff,
   which sends nothing for minutes) logs a note so the run does not look dead (#453;
   `harness/proc_quiet_test.go`, `engine/supervise_quiet_test.go`).
7. **Attachments: Closed for images; PDFs stay path-only (`codex CLI cannot`).** Images go as `-i`
   (#407; `images_test.go`) and as `localImage` items on app-server (#439;
   `appserver_images_test.go`); the attachment notes are tool-neutral. Codex has no PDF input:
   `codex exec -i/--image` is documented as "image(s)" only and the app-server input items onett
   uses are text and `localImage`. A PDF is listed by path for the agent to open with its shell
   (`docs/design.md`, `docs/getting-started.md`).
8. **Context and usage: Closed.** Per-turn usage and context size come from the rollout, not from
   `turn.completed` (#388; `context_test.go`, `rollout_test.go`). Live context comes from
   `thread/tokenUsage/updated` on app-server (#417; `appserver_session_test.go`).
9. **Rate limits: Closed.** The text path was already in place (`rate_limit_test.go`). App-server
   maps `account/rateLimits/*`, errors and 401 into `Result.RateLimit` and the auth failure (#424;
   `rate_limit_appserver_test.go`); #453 covers the silent-backoff case.
10. **Cancellation: Closed; `turn/interrupt` Not needed for parity.** Cancel, denial and stall kill the
    process group, as for Claude (#434; `harness/proc_test.go`, `appserver_conv_test.go`). A killed
    process keeps its thread, and the next message `thread/resume`s it (verified in the #452 drill).
    A gentle `turn/interrupt` owner stop would keep the process alive, but kill-and-resume already
    gives the same outcome; onett does not send it (only its response id is handled in
    `appserver_session.go`).
11. **Replay log: Closed.** #392 (`replay_log_test.go`) and #398, which carries the session id across a
    replay offset.
12. **Model choices: Closed.** A static list of Codex's own catalogue (#397; `choices_test.go`);
    the Agents and Config pages list each harness's own values (#425). A live `model/list` was not
    built: the list is a short fixed set and goes stale only slowly. Not needed.
13. **Permissions and denials: Closed, with a `codex CLI cannot` for per-command allowlists.**
    The chat's `Bash(onett:*)` rule turns on loopback network access (#393; `codex.go`
    `networkAccessOverride`); every other `AllowedTools` rule is ignored. On app-server every approval
    request is declined and emitted as `LogDenial`, so a denial is terminal as invariant 4 requires
    (#422; `appserver_requests_test.go`, `appserver_policy_test.go`); #452 closes the card. Execpolicy
    spike: a rule that allows a command makes Codex run it with no sandbox, so it would escape the
    sandbox rather than just add network. Onett therefore keeps the blanket loopback override and
    does not use `.rules` files. (The spike left no note in the repo; this line is its record.)
14. **Chief-of-staff path: Closed.** Login state and the 401 text are detected for Codex (#389;
    `engine/heartbeat_codex_auth_test.go`); the owner picks the harness per agent in config and
    the web UI (#425); the chat runs on app-server (#434); the how-to is `docs/getting-started.md`
    (#450). Drilled end to end with a throwaway daemon (#452, see Dogfood proof).
15. **Process hygiene: Not needed.** The app-server process is started with the same
    `sysproc.AgentEnv` as every other agent; no change to the allowlist was required.
16. **Cost: Not needed.** Codex reports tokens only and onett prices them from
    `harnesses.<n>.price`; the inflated input tokens that skewed it were fixed by #388.

## Dogfood proof

- **#452** drilled the app-server chat on a throwaway daemon (codex-cli 0.172.0), with the chief of
  staff and a worker role both on a `codex.app_server: true` harness. Nine items passed:
  1. `onett status` runs from the sandbox (loopback works).
  2. The second message reuses the same app-server pid and thread.
  3. A message sent during a long command is steered into the running turn.
  4. Model and effort changed in the chat settings reach the next `turn/start`, pid unchanged.
  5. Stopping and restarting the daemon between turns leaves the shim and idle app-server running;
     the next message reuses them with history intact.
  6. A refused write ends the run as `denied`; the next message `thread/resume`s in a new process.
  7. The context ring and tool rows update during a turn.
  8. A one-shot task run finishes with a result, token usage and context numbers.
  9. An image attachment arrives as a `localImage` item.

  It found and fixed two defects (ANSI colour codes in stderr lines; a declined tool card left open).
- **Task 01a23eda-5d77** was a real onett docs task run by the codex `senior-engineer` role, and
  produced #450 (how to run any role on Codex).

## Remaining follow-ups (none blocks the goal)

- Owner-only routes have no CLI helper, so a throwaway daemon cannot drive those pages from the
  command line (#426).
- An owner-initiated `turn/interrupt` stop (row 10) is a refinement, not a parity gap.
