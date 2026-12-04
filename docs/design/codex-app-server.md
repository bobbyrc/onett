# Codex app-server session client

Design for follow-up **A** (and 11, 12) of `codex-harness-gap-matrix.md`: drive Codex through
`codex app-server` so a Codex chat has a long-lived process, steering, a live context ring and
structured denials. It changes no code. Written 2026-12-03 against `codex-cli 0.172.0` and `main`
at `f0c0fc7`. Where a claim comes from a real run it is marked **[V]** and the output is quoted;
anything I could not exercise is marked **[U]** and collected in "Unverified" at the end.

Read the matrix first, especially "The one finding that shapes everything". This page does not
repeat it.

## Decisions in one screen

1. **One new field on `harness.ProcSpec`, `Respond`**, that returns bytes to write to stdin as well
   as events. Claude sets only `ParseLine` and never sees it. The shim and replay paths pass a
   `replay` flag so a replayed line can never produce a reply.
2. **One new optional field on `harness.ConvStart`, `Steer`**, because `Encode` cannot tell "next
   turn" from "steer this turn" (JSON-RPC needs `turn/start` for one and `turn/steer` for the
   other). Claude leaves it nil.
3. The Codex client is an **event-driven state machine inside the parser** (`appSession` in
   `internal/harness/codex/appserver_session.go`). Nothing blocks waiting for a response: each
   server line moves the machine and may return the next request to send. This is what makes shim
   replay work, because the whole state can be rebuilt by feeding `stream.log` through it.
4. Request ids are **strings that name their kind** (`i-1`, `t-2`, `u-3`, `s-4`). The log holds only
   stdout, so on replay the machine could not otherwise tell which request a `result` answers
   **[V string ids are echoed]**.
5. **Every approval-shaped server request is declined and emitted as `LogDenial`**; the existing
   rule in `supervise.go:143` then cancels the run. Thread policy is `on-request` with
   `approvalsReviewer: "user"`, so the decisions reach onett instead of Codex's automatic reviewer.
   This is stricter than the `--approve-for-me` exec path today, on purpose.
6. **Cancel = kill the process group** (denial, stall, timeout), exactly as for Claude. `turn/interrupt`
   is a later, optional owner-stop refinement.
7. **Retune = values on the next `turn/start`** (model, effort, `sandboxPolicy`, `approvalPolicy`).
   No control channel exists or is needed **[V]**.
8. Off by default behind `harnesses.<n>.codex.app_server: true`. Falls back to `codex exec` when the
   flag is off, when the installed Codex is not a tested version, or when `isolate` is on and the
   owner's MCP server names cannot be read with certainty (see "Isolate" below).
9. The protocol is `[experimental]`, so the guard is: a version allow-list checked before the
   process starts, a lock file of the generated schema for the messages onett uses, recorded real
   traffic replayed offline in CI, and one opt-in test that regenerates the schema from the
   installed Codex and diffs it against the lock.

## What I verified against 0.172.0

All probes ran in `/tmp` with a small Python driver (JSON-RPC over the child's stdio, no
`"jsonrpc"` field, one JSON object per line). Output is trimmed; `…` marks cut text.

**Handshake and a turn [V].** `initialize` → `initialized` notification → `thread/start` →
`turn/start`. The `turn/start` response arrives *before* `turn/started`.

```
-> {"id":1,"method":"initialize","params":{"clientInfo":{"name":"onett-probe","version":"0"},"capabilities":{"experimentalApi":true}}}
<- {"id":1,"result":{"userAgent":"onett-probe/0.172.0 (Mac OS 27.2.1; arm64) unknown (onett-probe; 0)","codexHome":"/Users/bcraig/.codex",…}}
-> {"method":"initialized"}
-> {"id":2,"method":"thread/start","params":{"cwd":"/tmp/cxs/work","approvalPolicy":"never","sandbox":"workspace-write","ephemeral":true,"developerInstructions":"You are a terse probe. Obey exactly."}}
<- {"id":2,"result":{"thread":{"id":"01a23e17-82fa-71a3-b072-fdf996a84fcf",…,"ephemeral":true,…}}}
<- {"method":"thread/started",…}
-> {"id":3,"method":"turn/start","params":{"threadId":"01a23e17-82fa-…","input":[{"type":"text","text":"Run the shell command `echo hi` and then reply with exactly: done"}]}}
<- {"id":3,"result":{"turn":{"id":"01a23e17-8532-73b3-a368-e6ab2530b06e",…,"status":"inProgress",…}}}
<- {"method":"turn/started","params":{"threadId":…,"turn":{"id":"01a23e17-8532-…",…}}}
<- {"method":"item/started","params":{"item":{"type":"commandExecution","id":"exec-e996a54a-…","command":"/bin/zsh -lc 'echo hi'","status":"inProgress",…}}}
<- {"method":"item/completed","params":{"item":{"type":"commandExecution",…,"status":"completed",…}}}
<- {"method":"thread/tokenUsage/updated","params":{…,"tokenUsage":{"total":{"inputTokens":36688,…},"last":{…},"modelContextWindow":475000}}}
<- {"method":"account/rateLimits/updated","params":{"rateLimits":{"limitId":"codex","primary":{"usedPercent":0,"windowDurationMins":10080,"resetsAt":1796888366},…}}}
<- {"method":"item/completed","params":{"item":{"type":"agentMessage","text":"done","phase":"final_answer",…}}}
<- {"method":"turn/completed","params":{"threadId":…,"turn":{"id":"01a23e17-8532-…","status":"completed",…}}}
```

Also seen: `item/agentMessage/delta` per token, `hook/*` and `mcpServer/startupStatus/updated` (the
owner's `~/.codex` hooks and MCP servers load into the app-server exactly as they do for `exec`),
`turn/moderationMetadata`, `thread/status/changed`, `thread/readState/changed`. `turn/completed` was
the last line of a turn in every run. Closing the child's stdin ends it with exit code 0
(`exit code after stdin EOF: 0`), the same lifecycle as Claude's closed stdin.

**Initialization is enforced; the experimental capability is not needed [V].**
`thread/start before initialize -> {"error":{"code":-32600,"message":"Not initialized"},"id":1}`.
`initialize` without `capabilities.experimentalApi`, then `thread/start` with
`developerInstructions`, `turn/start` with `sandboxPolicy`, all succeeded. A stray response with an
unknown id (`{"id":999,"result":…}`) is ignored and the server keeps answering. An unknown method
returns `-32600 "Invalid request: unknown variant …"`.

**Approval round trip [V].** Thread `approvalPolicy:"on-request"`, `sandbox:"read-only"`, prompt asks
for a file to be written:

```
<- {"method":"item/started","params":{"item":{"type":"commandExecution","id":"exec-46b5e617-…","command":"/bin/zsh -lc \"printf '%s\\\\n' hello > /tmp/cxs/work/probe_a.txt\"","status":"inProgress",…}}}
<- {"method":"item/commandExecution/requestApproval","id":0,"params":{"kind":"command","threadId":"01a23e17-bf40-…","turnId":"01a23e17-bfda-…","itemId":"exec-46b5e617-…","reason":"Allow the shell command to create probe_a.txt containing hello?","command":"…","cwd":"/tmp/cxs/work",…}}
-> {"id":0,"result":{"decision":"decline"}}
<- {"method":"serverRequest/resolved","params":{"threadId":"01a23e17-bf40-…","requestId":0}}
<- {"method":"item/completed","params":{"item":{"type":"commandExecution",…,"status":"declined",…}}}
<- {"method":"item/completed","params":{"item":{"type":"agentMessage","text":"REFUSED",…}}}
<- {"method":"turn/completed",…}
file created? False
```

So: the server request id is a number in the server's own id space (`0` here; ours are strings);
the reply echoes it exactly; `serverRequest/resolved` follows with `requestId`; `decline` makes the
item `declined` and the agent *continues the turn*. Decision values come from the generated schema
(`CommandExecutionApprovalDecision`): `accept`, `acceptForSession`, `acceptWithExecpolicyAmendment`,
`applyNetworkPolicyAmendment`, `decline` ("The agent will continue the turn") and `cancel` ("The turn
will also be immediately interrupted"). `FileChangeApprovalDecision` has the same four plain values.
`PermissionsRequestApprovalResponse` is different: `{permissions, scope?, strictAutoReview?}`, no
decision string (see "Unverified").

**Steering a stdio-started turn [V].** Turn: `sleep 20; echo finished` then reply `ORIGINAL`. While
the command ran:

```
-> {"id":5,"method":"turn/steer","params":{"threadId":"01a23e18-0b71-…","expectedTurnId":"01a23e18-0cd0-7cf0-845f-25abad1687fd","input":[{"type":"text","text":"Change of plan: when done, reply with exactly the word STEERED instead of ORIGINAL."}]}}
<- {"id":5,"result":{"turnId":"01a23e18-0cd0-7cf0-845f-25abad1687fd"}}
<- item/started userMessage  (the steer text, echoed as a new user item)
<- item/completed agentMessage  STEERED
<- {"method":"turn/completed",…}
```

Error shapes, both `code -32600`:

```
no turn running:        {"error":{"code":-32600,"message":"no active turn to steer"},"id":3}
wrong expectedTurnId:   {"error":{"code":-32600,"message":"expected active turn id `bogus` but found `01a23e19-19e6-7630-bab2-fbb30691f044`"},"id":6}
after the turn ended:   {"error":{"code":-32600,"message":"no active turn to steer"},"id":6}
```

**Interrupt [V].** `{"id":8,"method":"turn/interrupt","params":{"threadId":…,"turnId":…}}` →
`{"id":8,"result":{}}`, then `turn/completed` with `"status":"interrupted"`.

**Resume across processes [V].** Process A: `thread/start` (non-ephemeral, `developerInstructions`
"end every reply with ZETA"), one turn "remember 4417", stdin EOF, exit 0. Process B:
`thread/resume {threadId, cwd, approvalPolicy, sandbox, excludeTurns:true}`, then `turn/start`: the
agent answered with the remembered number and still ended with ZETA, so **`developerInstructions`
persist in the thread**. The resume response keys are `thread, model, modelProvider, serviceTier,
cwd, approvalPolicy, approvalsReviewer, sandbox, reasoningEffort, …`. `thread/resume` with a
*different* `developerInstructions` did **not** replace them (`reply after resume w/ new
instructions: Hi again! ZETA.`).

**Resume after a kill [V].** `SIGTERM` to the app-server mid-command: exit code 0. A new process
`thread/resume`d the thread and listed `turns: [('657811', 'interrupted')]`; the next turn worked
(`reply: 9931 ZETA`). So "kill the process, resume next message" is safe.

**Exec ↔ app-server interop [V].** A thread created by `codex exec --json` (`thread_id`
`01a23e1d-a51b-7a91-8f23-9314838899d5`) resumed in app-server with `thread/resume` and remembered
its word (`reply: PELICAN`). So flipping `app_server` on mid-conversation keeps the session id.
Resuming an unknown id: `{"error":{"code":-32600,"message":"no rollout found for thread id …"}}`.
Exec resuming an app-server thread is **[U]** (the rollout format is shared, so I expect it works).

**Per-turn sandbox policy is real [V].** Same thread, loopback HTTP server on `127.0.0.1:47199`:

```
turn/start … "sandboxPolicy":{"type":"workspaceWrite","networkAccess":true}   -> curl output: `200`
turn/start … "sandboxPolicy":{"type":"workspaceWrite","networkAccess":false}  -> `000`  (item status "failed")
```

This replaces `-c sandbox_workspace_write.network_access=true` (PR #393) and, because it applies "for
this turn and subsequent turns", it is also how retune works.

**Tokens [V].** `thread/tokenUsage/updated` carries `total` (thread running total) and `last` (the
request just made) plus `modelContextWindow`. Resumed thread, three requests:
`last.in=29240 total.in=57341` → `last.in=29364 total.in=86705` → (next turn) `last.in=40644
total.in=127349`. `last.inputTokens` is the prompt size of one request, i.e. the context fill, and
`modelContextWindow` is `475000`, so the rollout read in `rollout.go` is not needed on this path. A
`tokenUsage` notification carrying the *previous* turn's numbers appeared right after
`thread/resume … excludeTurns:true`, before `turn/start`; I did not capture its `turnId`, so the
client must ignore any update whose `turnId` is not the turn in flight.

**String ids [V].** `{"id":"i-1","method":"initialize",…}` → `{"id":"i-1","result":…}`;
`{"id":"t-2",…}` → `"id":"t-2"`.

**Flags [V].** `codex app-server --help` has `-c key=value`, `--enable/--disable`, `--listen`,
`--strict-config`, `--startup-client-info`. It has **no `--ignore-user-config`**.

## 1. Shared layer: `ProcSpec.Respond`

### Problem

`ProcSpec.ParseLine func(line string) []Event` is one-way: `readStdout` (`proc.go:218`) and
`readShim` (`shim.go:155`) feed lines in and emit events. JSON-RPC needs the parser to answer on
stdin (`initialized` + `thread/start` after `initialize`, a decline after an approval request).

### Frozen signature

```go
// internal/harness/proc.go, new field on ProcSpec, after ParseLine.

// Respond is ParseLine for a process that has to be answered on stdin (a JSON-RPC server). Set it
// instead of ParseLine; setting both is an error from StartProcess, and so is setting it without
// KeepStdinOpen. It is called from the same single goroutine, in line order. It returns the line's
// events and, optionally, bytes (whole, newline-terminated messages) to write to the process's
// stdin in answer.
//
// replay is true when the line is only being parsed to rebuild the parser's state: it lies before
// the reattach offset of a shim, or it comes from ReplayProcessLog, where no process exists. A
// reply returned for a replayed line is discarded, but the parser should still update its state
// as for a live line.
//
// The reply is written (WriteStdin) before the line's events are emitted. So an event that has
// been stored with its Offset implies the reply to that line was written, and a reattach that
// resumes from that offset does not answer it twice.
Respond func(line string, replay bool) (events []Event, reply []byte)
```

### How it plugs in (no exported signature of a function changes)

- New unexported adapter in `proc.go`:

  ```go
  // lineFunc is the per-line callback readStdout and readShim use: ParseLine, or Respond with its
  // reply written to proc. proc is nil during ReplayProcessLog.
  type lineFunc func(line string, replay bool) []Event
  func (p ProcSpec) lineFunc(proc *Proc) lineFunc
  ```
  When only `ParseLine` is set it returns `func(l string, _ bool) []Event { return p.ParseLine(l) }`:
  byte-for-byte the old behaviour. With `Respond` it calls it, then `proc.WriteStdin(reply)` unless
  `replay`, ignoring `ErrInputClosed` (the process is going away; its events still matter).
- `readStdout(r, parse)` passes `replay=false`. `readShim(stream, client, line lineFunc, from)` passes
  `replay = m.Offset < from` and keeps its existing `skipped.note/carry` logic. `ReplayProcessLog`
  uses `p.lineFunc(nil)` and always `replay=true`; its guard `p.ParseLine == nil` becomes
  `p.ParseLine == nil && p.Respond == nil`.
- Both `StartProcess` branches (direct and `startShimProcess`) and `attachShim` already receive the
  whole `ProcSpec`, so they take `p.lineFunc(proc)` where they take `p.ParseLine` today.

### Why a synchronous write from the reader goroutine is safe

Replies are a few hundred bytes and rare (one per request). `Proc.WriteStdin` already serialises
with other writers (`stdinMu`) and `Cancel` closes stdin, which fails a stuck write. Behind a shim
`Client.Replay` uses its **own connection** (`client.go:310`), and `WriteStdin` goes over the control
connection with its own `readLoop`, so a reply cannot wait on the stream the reader is draining. A
child that stopped reading stdin while we block writing it would need >64 KiB of unread replies; the
machine sends at most one message per server message. Not a deadlock risk in practice, and
`Cancel` is the escape hatch.

### Compatibility with Claude

`claude.go` only sets `ParseLine`. Its code path is the `lineFunc` wrapper that ignores `replay`. The
existing tests (`persistent_conv_test.go`, `shim_test.go`, `replay_log_test.go`) are the regression
proof and must pass unchanged. No Claude file is edited.

### `ConvStart.Steer`

```go
// internal/harness/conv.go, new field on ConvStart, after Encode.

// Steer sends text to the process as another message of the turn in progress and returns
// ErrInputClosed when no turn is running. Nil means a steer is Encode(text) written to stdin, as for
// claude-code (a second user line is read at the next step).
Steer func(text string) error
```

`convProc` gains `steer func(string) error` (set from `cs.Steer` where `encode` is set, in
`StartConvTurn` and `reattachConv`); `convTurn.Send` becomes: if `t.c.steer != nil { return
t.c.steer(text) }`, else the current body. The `select { case <-t.done: return ErrInputClosed }`
check stays first. Needed because `Encode` is also called for the *next* turn; reusing it for steering
would, in the window between `turn/completed` and `endTurn`, start a new turn from a steer.

## 2. The client: files and types

New files, all in `internal/harness/codex/` (package `codex`), none of them touching
`parse.go` (the exec parser):

| File | Contents |
|---|---|
| `appserver_proto.go` | wire structs, `rpcID`, `encodeRequest/Notification/Response`, id scheme |
| `appserver_session.go` | `appSession` state machine and its `respond(line, replay)` |
| `appserver_items.go` | `ThreadItem` → `harness.Event` mapping, tool ids, truncation |
| `appserver_requests.go` | server-request handling: approvals, unsupported requests |
| `appserver_limits.go` | rate limits, error classification, heartbeats |
| `appserver_policy.go` | `buildAppServerArgs`, permission mode → `sandbox`/`sandboxPolicy`/`approvalPolicy` |
| `appserver_conv.go` | `runner.startAppServerTurn` (StartConvTurn wiring), session registry |
| `appserver_version.go` | version parse/allow-list/cache |
| `testdata/appserver/*.jsonl`, `schema.lock.json` | recorded traffic, schema lock |

### Wire layer (`appserver_proto.go`)

```go
// rpcID is a JSON-RPC id exactly as it appeared on the wire: a string for ours, a number for the
// server's. Server request ids are echoed back verbatim.
type rpcID = json.RawMessage

// rpcMsg is any one line from the server. A line with Method and ID is a server request; Method
// without ID a notification; ID without Method a response (Result or Error).
type rpcMsg struct {
    ID     rpcID           `json:"id,omitempty"`
    Method string          `json:"method,omitempty"`
    Params json.RawMessage `json:"params,omitempty"`
    Result json.RawMessage `json:"result,omitempty"`
    Error  *rpcError       `json:"error,omitempty"`
}
type rpcError struct {
    Code    int    `json:"code"`
    Message string `json:"message"`
}

// Our request ids are "<kind>-<n>", n increasing. The kind is how a replay (which sees only the
// responses) knows what a result answers.
const (
    idInit      = "i" // initialize
    idThread    = "t" // thread/start or thread/resume
    idTurn      = "u" // turn/start
    idSteer     = "s" // turn/steer
    idInterrupt = "x" // turn/interrupt
    idLimits    = "r" // account/rateLimits/read
)
```

Messages are built with `json.Marshal` of small typed structs, one line each. Onett only decodes
the fields it uses (`json.Unmarshal` ignores unknown ones, so additive server changes are free);
**removed or renamed fields are what the schema lock exists to catch**.

### The state machine (`appserver_session.go`)

```go
// appSession is the client side of one app-server process. All of it is rebuilt by feeding the
// process's stdout log through respond, so it holds no state the log does not imply.
type appSession struct {
    mu   sync.Mutex // respond runs on the reader goroutine; encode/steer run on callers'
    cfg  harness.Config
    spec harness.Spec          // the spec of the turn that created the process
    live liveSettings          // model, effort, permission mode as of the next turn/start
    next int                   // next request number
    proc *harness.Proc         // set after start/attach; used by steer to write

    state    sessState         // stNew, stInitializing, stThreadStarting, stIdle, stTurn, stDead
    threadID string
    turnID   string            // the turn in flight, "" when idle
    queued   *queuedTurn       // first prompt, held until the thread exists
    pending  map[string]pendingReq // our requests awaiting a response, by id
    asked    map[string]struct{}   // server request ids seen and not yet "resolved"
    turn     turnAcc           // per-turn accumulation: final text, usage base, items, denials
    // … lastBeat (heartbeat throttle), limits snapshot, announced (session id sent)
}

func newAppSession(cfg harness.Config, spec harness.Spec) *appSession
func (s *appSession) respond(line string, replay bool) ([]harness.Event, []byte) // = ProcSpec.Respond
func (s *appSession) encodeTurn(prompt string) ([]byte, error)                    // = ConvStart.Encode
func (s *appSession) steer(text string) error                                     // = ConvStart.Steer
func (s *appSession) retune(prev string, live liveSettings) ([]byte, bool)        // = ConvStart.Retune
```

#### First turn (fresh thread)

`StartConvTurn` calls `cs.Encode(prompt)` then `cs.Start(first)`. For a new session `encodeTurn`
stores the prompt in `queued` and returns the **initialize** line, which `Start` passes as
`ProcSpec.Stdin` (with `KeepStdinOpen`). From there everything is driven by the server's lines:

| Server line | Machine does | Sends |
|---|---|---|
| response to `i-1` | state `stThreadStarting`; remember `userAgent` (logged once) | `initialized` notification, then `thread/start` (`t-2`) |
| response to `t-2` | `threadID = result.thread.id`; emit `session started (thread …)` with `SessionID` | `turn/start` (`u-3`) with the queued prompt |
| response to `u-3` | `turnID = result.turn.id`, state `stTurn` | – |
| `turn/started` | confirms `turnID`; resets `turnAcc` | – |
| `item/*`, deltas, `tokenUsage` | map to events (below) | – |
| `turn/completed` | build `Result`; state `stIdle`, `turnID=""` | – |

`thread/start` params, frozen:

```json
{"cwd": spec.Workdir, "model": spec.Model (omitted if empty),
 "approvalPolicy": "on-request" | "never", "approvalsReviewer": "user",
 "sandbox": "read-only" | "workspace-write" | "danger-full-access",
 "developerInstructions": spec.Instructions (omitted if empty), "serviceName": "onett"}
```

`approvalPolicy` is `never` only for the two full-access modes (nothing can be asked there), else
`on-request`. `ephemeral` is left unset: the thread must persist so `thread/resume` works.

`turn/start` params, frozen:

```json
{"threadId": …, "input": [{"type":"text","text": prompt}],
 "model": live.Model, "effort": live.Effort,
 "approvalPolicy": …, "sandboxPolicy": {…}, "cwd": spec.Workdir}
```

(`model`/`effort` omitted when empty. `sandboxPolicy` per "Env and sandbox" below.) Every
`turn/start` carries all of these, not only the changed ones: they apply "to this turn and
subsequent turns" and stating them each time makes a resumed or adopted process correct without
tracking what the previous turn set.

#### Resumed thread (`spec.ResumeSessionID != ""` on a new process)

Same table with `t-2` = `thread/resume {threadId, cwd, approvalPolicy, approvalsReviewer, sandbox,
excludeTurns:true}`. `developerInstructions` are **not** sent: probes show they are ignored on resume
**[V]**. The thread keeps the ones it was created with; `Spec.Instructions` is prepended to the
text of the *first* `turn/start` of a process that resumed (the same `instructionSeparator` as
`stdinText`), so an edited role prompt still takes effect after a restart. (Cost: the prompt appears
twice in context after a resume; acceptable, and exec re-sends it every turn today.) A resume error
(`no rollout found …`) ends the turn as an error with the server's message and does not silently
start a new thread, the same as `codex exec resume` fails today.

#### Later turns on a live process

`encodeTurn(prompt)` with state `stIdle` returns one `turn/start` line (`u-N`) built from the
session's current `live` settings; `StartConvTurn.write` sends it. Nothing else is sent.

#### Turn completion → `TurnResult`

On `turn/completed` the machine returns, as the **last event of that line**, `Event{TurnResult:
&Result{…}}`. `convProc.route` ends the turn on it. Result fields:

| Field | Source |
|---|---|
| `SessionID` | `threadID` |
| `FinalText` | last `agentMessage` of the turn with `phase:"final_answer"`, else the last agentMessage, else `turn.error.message` |
| `InputTokens`, `CachedInputTokens`, `CacheWriteTokens`, `OutputTokens` | this turn's own usage: `final.total − (first.total − first.last)` over the `tokenUsage` updates of the turn (the base is the total before the turn's first request, so a resume or a restart cannot double count) |
| `ContextTokens` | `last.inputTokens` of the turn's last update |
| `ContextWindow` | `tokenUsage.modelContextWindow` |
| `IsError` | `turn.status == "failed"` (and `interrupted`: `FinalText` "turn interrupted") |
| `Denials` | one string per declined approval (also emitted as `LogDenial` events) |
| `RateLimit` | see "Rate limits" |
| `Billing` | `r.billing(spec)`, as today |
| `ExitCode` | 0 (the process did not exit) |

`CostUSD` stays 0: Codex reports tokens, `config.Harness.Price` makes dollars (matrix row 16).

#### Mapping of items to events (`appserver_items.go`)

`item.id` becomes `Event.ToolID` on both halves, which fixes matrix row 6 on this path.

| Server message | Event |
|---|---|
| `item/started` `commandExecution` | `LogToolUse` `shell: <command>` (≤500 chars), `ToolID=id` |
| `item/completed` `commandExecution` | `LogToolResult` `exit N` + `aggregatedOutput` (≤2000 chars), `ToolID=id`; `status:"declined"` → text `declined (not run)` |
| `item/started` `fileChange` | `LogToolUse` `edit: <paths>`, `ToolID=id` |
| `item/completed` `fileChange` | `LogToolResult` `applied` / `failed` / `declined`, `ToolID=id` |
| `item/started` `mcpToolCall` | `LogToolUse` `mcp: <server>.<tool> <args ≤300>`, `ToolID=id` |
| `item/completed` `mcpToolCall` | `LogToolResult` status and result/error (≤2000), `ToolID=id` |
| `item/started` `dynamicToolCall`, `webSearch` | `LogToolUse` `tool: <name>` / `search: <query>` |
| `item/completed` `agentMessage` | `LogText` (text), remembered per `phase` for `FinalText` |
| `item/completed` `userMessage` | nothing (our own echo; `deliverToRunAs` already logs the owner line) |
| `reasoning`, `plan`, `contextCompaction`, `sleep`, others | `LogSystem` one line on completion (`harness.Truncate(…, 500)`), none for `reasoning` |
| `thread/tokenUsage/updated` for the turn in flight | `Event{ContextTokens: last.inputTokens}` (empty `Kind`), also feeds `turnAcc` |
| `item/agentMessage/delta`, `item/commandExecution/outputDelta`, `item/mcpToolCall/progress`, reasoning deltas | no log line; a **heartbeat**: at most one `LogSystem` `still running: <what>` per item per 60 s, so the stall clock (15 min default) stays fresh without flooding the log |
| `hook/*`, `mcpServer/*`, `turn/moderationMetadata`, `thread/status/*`, `thread/readState/*`, `account/updated`, `remoteControl/*`, `thread/settings/updated`, `thread/goal/*`, `thread/started`, `turn/started` | dropped (state only) |
| anything unrecognised | `LogSystem` raw line ≤500 chars, as `parse.go` does; never fails |

`Event.SessionID` is set once, on the "session started" event, so `droppedSession` carries it across a
reattach offset exactly as for exec (`shim.go:254`).

### Rate limits and errors (`appserver_limits.go`)

- `account/rateLimits/updated` keeps the latest `RateLimitSnapshot` in the session (no event).
- `error` notification `{error, willRetry}`: `willRetry:true` → `LogSystem "retrying: …"`;
  `false` → `LogError`.
- `turn/completed` with `status:"failed"` reads `turn.error.codexErrorInfo` (**structured**, from the
  schema: `usageLimitExceeded`, `rateLimitExceeded`, `apiKeySpendLimitExceeded`, … and
  `unauthorized`). A usage/rate/spend value, or `harness.LooksRateLimited(message)`, or a snapshot
  with `rateLimitReachedType != null`, sets `Result.RateLimit{Message, ResetAt}`; `ResetAt` is the
  latest `resetsAt` (unix seconds) of a snapshot window at `usedPercent >= 100`, else
  `harness.ResetFromText`. `unauthorized` ends the turn with message text containing `401
  Unauthorized` so `engine/heartbeat.go`'s `runAuthFailure` recognises it (matrix row 14).
- Optional later: `account/rateLimits/read` (`r-N`) when a limit error has no reset time.

## 3. Approvals: decline everything, emit `LogDenial`

Handled in `appserver_requests.go`. Every message with both `id` and `method` is a server request
and **must be answered or the turn hangs**. The generated `ServerRequest` schema lists ten:

| Method | Reply | Denial? |
|---|---|---|
| `item/commandExecution/requestApproval` | `{"decision":"decline"}` **[V]** | yes |
| `item/fileChange/requestApproval` | `{"decision":"decline"}` (schema) | yes |
| `item/permissions/requestApproval` | `{"permissions":{}}` (a grant of nothing; shape from schema) **[U]** | yes |
| `applyPatchApproval`, `execCommandApproval` (legacy) | `{"decision":"denied"}` (`ReviewDecision` enum in the legacy schema) **[U]** | yes |
| `item/tool/requestUserInput` | JSON-RPC error `-32601 "onett does not answer user-input requests"` | yes (the agent is asking the owner something nobody can answer: stuck) |
| `mcpServer/elicitation/request` | `{"action":"decline"}` (schema enum `accept`/`decline`/`cancel`) **[U]** | yes |
| `item/tool/call` (dynamic tool) | error `-32601` | no (log `LogSystem`) |
| `account/chatgptAuthTokens/refresh`, `attestation/generate` | error `-32601` | no |
| unknown method | error `-32601` | no |

Each denial returns `LogDenial` with text `"<kind>: <command|paths|reason>"` (≤300 chars,
passed through the existing redaction like every log line) on the request line's events, and
appends to `turnAcc.Denials`. `supervise.go:143` sets `ar.reason = "denied: …"` and cancels the run
(invariant 4: terminal, no retry). `convTurn.Cancel` then kills the process (state untrusted after a
denial).

`decline` rather than `cancel` because the doc says `decline` lets the agent continue and the run is
killed anyway; `cancel` would also interrupt the turn but the kill makes that moot, and `decline`
keeps the rollout tidy if the kill is slow. The reply is written *before* the events (the `Respond`
contract), so the process is never left waiting if onett dies after emitting the denial.

Why this is **stricter than today**: exec runs with `--approve-for-me`, where Codex's own auto
reviewer approves or denies escalations and onett sees neither. Here `approvalsReviewer:"user"`
routes the decision to onett, which always says no. Consequence to watch in the first real runs:
a model that asks to escalate (e.g. to reach the network from a read-only turn) now stops the run
instead of being quietly reviewed. Under `approvalPolicy:"never"` (the two full-access modes) no
request exists, so there is nothing to deny; those modes are already owner-chosen and labelled
`Dangerous` in `choices.go`.

`serverRequest/resolved` removes the id from `asked`. The map exists so replay can tell an answered
request from an unanswered one (section 5).

## 4. Steering, cancel, retune

**Steer.** `ConvStart.Steer = s.steer`. `steer(text)`: lock; if `state != stTurn` return
`harness.ErrInputClosed` (engine then queues the message for the next turn, as it does today). Else
write `turn/steer {threadId, expectedTurnId: s.turnID, input:[{type:text,text}]}` (`s-N`) and
**wait up to 5 s for its response** on a per-request channel that `respond` closes: `result` → nil;
`error` whose message contains `no active turn` or `expected active turn id` → `ErrInputClosed`
(the race where the turn finished between our check and the server's, so the engine queues rather
than loses the message **[V]** error texts); timeout → `fmt.Errorf("steer: no answer")`. A steer
error never reaches the log; the successful steer is logged by `deliverToRunAs` as today. The echoed
`userMessage` item is dropped.

**Cancel.** Unchanged from the Claude conv path: `convTurn.Cancel` → `proc.Cancel()` → SIGTERM to
the group, SIGKILL after 10 s. Verified SIGTERM mid-command gives exit 0 and a resumable thread
**[V]**. Used for denial, stall and timeout. **Owner stop** may later use `turn/interrupt`
**[V]** to keep the process and its prompt cache: optional `harness.Interrupter` interface
(`Interrupt() error`, `ErrInputClosed` when no turn) and a branch in the engine's owner-cancel path.
Not part of the first cut.

**Retune.** `Live` is `model|effort|permissionMode|network`, as a string. `ConvStart.Retune(prev)`
parses the new `Live` (from the *current* spec), stores it in the session (found through the
registry below) and returns `(nil, true)`: no bytes are written ahead of the prompt because the
values travel on the next `turn/start`. Changing anything in the fingerprint (argv, cwd, env,
instruction hash) replaces the process; `thread/resume` then continues the conversation.

Because `StartConvTurn` keeps `c.encode`/`c.steer` from the call that created the process, but
`Retune` comes from the current call, the settings must reach the live session by key:

```go
// appserver_conv.go
var appSessions sync.Map // harness.ConvRunID(conversationID) -> *appSession

func sessionFor(convID string) *appSession          // nil if none
func registerSession(convID string, s *appSession)
func unregisterSession(convID string, s *appSession) // only if the entry is still s
```

`OnExit` of the process unregisters. `Encode`, `Steer` and `Retune` closures all go through
`sessionFor` so a reattached or replaced process is always the one addressed.

## 5. Shim reattach and replay

The shim's `stream.log` holds **stdout only** (`runshim/protocol.go`: stderr is not logged; stdin is
never logged). Everything the machine needs is recoverable from stdout:

| State | Where it is in the log |
|---|---|
| initialized, `userAgent` | response to `i-N` |
| `threadID` | response to `t-N` (`result.thread.id`) |
| in-flight `turnID` | response to `u-N`, `turn/started`; cleared by `turn/completed` |
| request counter | highest `N` seen in any of our ids |
| pending server requests | request lines without a later `serverRequest/resolved` |
| `live` settings | **not in the log**: read from the shim's `conv.live` file, which `StartConvTurn` already writes and `reattachConv` reads (`conv.go:280`) |

`respond(line, replay=true)` updates this state and returns no reply. A response whose id kind is
`i`/`t`/`u` is interpreted by its kind prefix; that is the reason for the id scheme.

**Adopting an idle process after a daemon restart: yes**, through the existing `reattachConv`, with
no change to it:

1. `cs.Replay` parses the whole log with a fresh `appSession` and returns events; `reattachConv`
   requires the last event to be a `TurnResult` ending at the log's size (`conv.go:268`). `turn/completed`
   was the last line of a turn in all my runs **[V]**; if Codex ever appends lines after it, the
   codex `Replay` closure must restamp the final event's `Offset` to the log size when the machine is
   idle, so a trailing silent line cannot make an idle process look busy (adapter-local; add a test).
2. If the fingerprint matches, `cs.Reattach(size)` dials the shim with a *new* `appSession` and feeds
   it the log (all `replay=true`, since every line is before `size`) so it knows `threadID` and is in
   `stIdle`; the registry maps the conversation to it.
3. The next turn's `encodeTurn` returns a bare `turn/start`; no initialize, no thread call.

A process **busy** when onett died (turn in flight) is not adopted; `reattachConv` stops it and the
next message `thread/resume`s the thread in a new process. Verified safe: the interrupted turn is
recorded and the thread resumes **[V]**.

For a **one-shot run** (follow-up task G) a reattach resumes from the stored `Event.Offset`. Lines at
or after it are live (`replay=false`), so a still-pending approval request in them is declined now
and the run is denied. The reply-before-events rule means a request line before the stored offset
was already answered. A crash between writing the reply and storing the offset can answer a request
twice on reattach; a stray response with an unknown id is ignored by the server **[V]**.

`ReplayLog` for a dead shim parses with a fresh machine, `replay=true` throughout (no process), and
returns events from the offset on; the session id carry-over in `ReplayProcessLog` already works.

## 6. Config

```yaml
harnesses:
  codex:
    type: codex
    codex:
      full_access: false
      app_server: true      # default false
```

- `config.CodexOptions` gains `AppServer bool \`yaml:"app_server" json:"app_server" default:"false"\``
  and `func (h Harness) CodexAppServer() bool`. Validation already rejects a `codex:` block on other
  harness types (`validate.go:39`); `known fields` strictness covers the new key (invariant 10).
- `harness.Config` gains `AppServer bool`, set where `CodexFullAccess()` is mapped into
  `FullAccess` (engine harness construction). `onett.example.yaml`, `web/src/types.ts`
  (`codex.app_server`), the README config table and `docs/design.md` "Known limits" change with it;
  `TestExampleFileLoads` and `config-ui-coverage` guard the doc sync. **Do not** edit
  `internal/config/defaults.go`: it is a high-risk path and the `default:"false"` tag suffices.
- **Fallback.** `runner.Start` chooses the path:

  ```go
  func (r *runner) useAppServer(ctx context.Context, spec harness.Spec) (bool, string)
  ```
  returns false (and a reason, logged once per process as a `LogSystem` line of the run) when the flag
  is off, when `cfg.Isolate` is on, when `codex --version` is not on the allow-list, or when the
  version could not be read. In those cases the call goes to today's exec path unchanged, so a run
  can always start. A conversation whose `ResumeSessionID` came from either path resumes on the
  other **[V one direction]**.
- Scope of the first cut: **conversation turns only** (`ConversationID != "" && KeepAlive > 0`). A
  plain `Start` stays on exec until follow-up task G, which runs workers on the same client.

### Isolate

`--ignore-user-config` has no app-server equivalent **[V from `--help`]**: the owner's `~/.codex`
hooks and MCP servers load into the app-server. So `isolate: true` is a **denylist** here, not the
wholesale ignore exec gets (`appserver_isolate.go`):

- `--disable hooks` and, for each `[mcp_servers.<name>]` table in `$CODEX_HOME/config.toml`,
  `-c mcp_servers.<name>.enabled=false` go on the command line before the profile's extras. Probed on
  codex-cli 0.172.0 **[V]**: `hooks/list` comes back empty and the disabled server lists 0 tools. They
  are process-wide, so a resumed thread gets them too; `thread/resume` needs no `config`.
- The same keys are also sent in `thread/start`'s `config` (`features.hooks`,
  `mcp_servers.<name>.enabled`). **[V]** The server accepts them; but `hooks/list` and
  `mcpServerStatus/list` do not reflect them (they read the process config), so only the command-line
  flags are proven to switch anything off.
- `-c mcp_servers={}` does not work; `--disable plugins` was not probed.
- The names come from a line scan of `config.toml` (no TOML library is vendored). A missing file means no
  servers. An inline or dotted `mcp_servers` key, or a name that is not `[A-Za-z0-9_-]+`, cannot be
  listed with certainty, so the turn **fails closed to exec**, which can honour `--ignore-user-config`.
- Not covered, and still loaded: MCP servers brought by plugins, the `codex_apps` connectors, skills,
  `AGENTS.md`, `model_providers`, and a project's own `.codex/config.toml`. A server added to
  `config.toml` changes the command line and so replaces the process (it is in the fingerprint).

## 7. Version guard

1. **Allow-list before start.** `appserver_version.go`:

   ```go
   var supportedAppServer = []string{"0.172."} // prefixes of `codex --version`: "codex-cli 0.172.0"
   func (r *runner) codexVersion(ctx context.Context) (string, bool) // runs `<command> --version`, 5-minute cache like billing.go
   func appServerSupported(version string) bool
   ```
   Unknown or unreadable → exec fallback with a visible reason. A new Codex release therefore never
   breaks a chat; it just loses the app-server features until someone verifies it and adds the
   prefix (a one-line change plus the contract test below).
2. **`onett doctor`** reports `codex app-server: supported / not verified (0.173.0)` when the flag is on
   (`cmd/onett/doctor.go`, beside the Codex login line).
3. **Contract lock.** `testdata/appserver/schema.lock.json`: for each message onett reads or sends,
   the sha256 of its generated schema file from `codex app-server generate-json-schema`
   (about 30 files: `ThreadStartParams/Response`, `ThreadResumeParams/Response`,
   `TurnStartParams/Response`, `TurnSteerParams/Response`, `TurnInterruptParams`, the
   `Turn{Started,Completed}`, `Item{Started,Completed}`, `ThreadTokenUsageUpdated`,
   `AccountRateLimitsUpdated`, `Error`, `ServerRequestResolved` notifications, the three approval
   params/responses, `ServerRequest.json`) plus the Codex version the lock was cut at. I do not
   vendor the 4.8 MB generated tree (the used subset is ~900 KB) and there is no JSON Schema
   library in `go.mod`, so the lock is hashes plus a **contract list**: `contract.json` states what
   the code depends on in plain data: required property names per message, the `decision` enum
   values (`decline`, `accept`, …), the `ServerRequest` method list, the `TurnStatus` values.
4. **Tests**:
   - Offline, always run in CI: replay `testdata/appserver/*.jsonl` (the probe transcripts above,
     secrets and paths scrubbed) through `appSession` and assert events, replies, `TurnResult`, and
     that every reply onett writes is a message the contract list allows. A fake app-server script
     (`testdata/fake_appserver.sh`, a tiny scripted JSON-RPC responder in Go test code rather than
     shell, so it can answer by request id) drives the end-to-end process tests, including shim
     detach/reattach.
   - Opt-in `TestAppServerSchemaMatchesLock`: skipped unless `codex` is on PATH; runs
     `codex app-server generate-json-schema --out t.TempDir()`, hashes the used files, and fails
     naming the changed ones and the contract entries that no longer hold. Run by a person after a
     Codex upgrade (`go test -run SchemaMatchesLock ./internal/harness/codex/`). Tests never touch
     real machine state, so it is not run in CI.

## 8. Env, sandbox and network

- The app-server process is started by `harness.StartProcess` like any agent, so it gets
  `sysproc.AgentEnv(cfg.InheritEnv, env)` and no onett credentials (invariant 3). `CODEX_HOME`,
  `OPENAI_API_KEY`, `OPENAI_BASE_URL` are already on the allowlist. Command lines (`buildAppServerArgs`):
  `[<cfg.Command or "codex">, "app-server"] + (-c project_doc_max_bytes=0 when NoProjectConfig) +
  cfg.Args + spec.Args` and nothing else; **sandbox and approval policy do not go on the command
  line**, they go in `thread/start` and every `turn/start`.
- `Fingerprint` = JSON of `{argv, Dir, env without ONETT_RUN_ID, sha256(Instructions)}`. Model,
  effort, permission mode and network are in `Live`. `ONETT_RUN_ID` changes each turn and a running
  process cannot be told, the same limitation as the Claude conversation process (`claude.go:fingerprint`).
- **Permission mode → thread/turn parameters** (`appserver_policy.go`, one table, one test):

  | Mode (`choices.go`) | `sandbox` (thread) | `sandboxPolicy` (turn) | `approvalPolicy` |
  |---|---|---|---|
  | default / `approve-for-me` / `workspace-write` | `workspace-write` | `{type:workspaceWrite, networkAccess: net}` | `on-request` |
  | `read-only` | `read-only` | `{type:readOnly, networkAccess: net}` | `on-request` |
  | `danger-full-access`, `dangerously-bypass-approvals-and-sandbox`, `full_access: true` | `danger-full-access` | `{type:dangerFullAccess}` | `never` |

  `net` is **`slices.Contains(spec.AllowedTools, chatCLIRule)`**, the rule PR #393 keys on, now
  carried as `networkAccess:true` **[V: 200 vs 000]**. Every other `AllowedTools` rule stays ignored
  (Codex has no per-tool allowlist). A `spec.Args`/`cfg.Args` sandbox flag
  (`hasSandboxFlag`) still wins over the default, as in `buildArgs`; the mapping reads it so the two
  paths cannot disagree.
- `approve-for-me` means "auto reviewed" in exec. On this path it means the workspace-write sandbox
  with approvals going to onett (and declined). The label in the UI stays; `docs/design.md` says what
  it means per path.

## 9. Risks and open questions

- **Escalation denials may be more frequent than the owner expects** (section 3). Mitigation: it is
  flag-gated, the denial reason names the command, and full access is one setting away.
- **Trailing lines after `turn/completed`** would defeat idle adoption (section 5); handled adapter
  side with a test, but the real frequency is unobserved.
- **Schema drift** is guarded (section 7) but only after a person runs the opt-in test or the
  allow-list rejects the new version; the allow-list is the real safety net.
- **Instruction changes after thread creation** cannot be applied in place **[V]**; they are
  prepended on the first turn of a resumed process (duplicate context).
- **Owner hooks and MCP servers load into the server** (seen in every probe: ~2 s before the first
  token, per thread start). They load per process now instead of per turn, so chat gets cheaper.
  With `isolate`, the owner's hooks and the MCP servers named in `config.toml` are switched off (see
  "Isolate"); plugin-provided ones still load.
- App-server on `unix://`/`ws://` is irrelevant here (stdio is what the shim wraps).

## Unverified

- `item/permissions/requestApproval` reply (`{"permissions":{}}`) and the legacy
  `applyPatchApproval`/`execCommandApproval` reply shape: from the schema only; I could not make
  Codex 0.172.0 emit them. The implementation should treat any approval-shaped request it cannot map
  as: reply with a JSON-RPC error, emit `LogDenial`. (A malformed reply to an approval request is
  safe because the denial cancels the run regardless.)
- `mcpServer/elicitation/request` reply shape; `item/tool/requestUserInput` behaviour.
- A real rate-limit failure (`codexErrorInfo: usageLimitExceeded`, `rateLimitReachedType`, `resetsAt`
  at 100 %): I could not trigger one, so the mapping in "Rate limits and errors" is from the schema.
- `turnId` of the `tokenUsage` update that follows `thread/resume`.
- Pipelining `initialized` right behind `initialize` without waiting (I always waited; the machine
  waits too).
- `exec resume` of a thread that app-server created.
- Isolate: that a trusted hook really stops firing during a model turn under `--disable hooks` (only
  `hooks/list` going empty was seen; my hook-marker probe never fired in the baseline either, so it proved
  nothing), and whether `thread/start.config` alone changes what the model sees (status lists ignore it).
  `--disable plugins` is not probed. The opt-in `TestLiveIsolateDisablesHooksAndMCP` checks the list side.
- How the server treats a duplicate reply to an already-resolved approval id (a stray *response with
  an unknown id* is ignored **[V]**).

## Implementation tasks, in order

Each is one PR, sized at most 1–2 days. "Owns" lists files only that task edits while it runs.

1. **Shared hook `ProcSpec.Respond`** (feature, M). `internal/harness/proc.go`, `shim.go`; new
   `proc_respond_test.go`, `shim_respond_test.go` (direct and shim, replay flag, reply-before-event
   order, both set = error, reply dropped on replay, `ReplayProcessLog`). Owns `proc.go`, `shim.go`.
   Claude suites unchanged and green. **First.**
2. **`ConvStart.Steer`** (feature, S). `internal/harness/conv.go`; new `conv_steer_test.go`.
   Owns `conv.go`. Parallel with 1 and 3.
3. **Config key and docs** (feature, S). `internal/config/config.go`, `onett.example.yaml`,
   `web/src/types.ts`, README config table, `docs/design.md` Known limits, `harness.Config.AppServer`
   in `internal/harness/harness.go` and its mapping at the point `FullAccess` is mapped. No behaviour
   yet. Not `defaults.go`. Parallel with 1 and 2.
4. **Version guard and schema contract** (feature, S). `appserver_version.go` + test,
   `testdata/appserver/schema.lock.json`, `contract.json`, `appserver_schema_test.go` (opt-in),
   `cmd/onett/doctor.go` line. Parallel with 1–3; needs 3 only for the flag name.
5. **App-server client core** (feature, L → keep to one PR by leaving 6–7 out).
   `appserver_proto.go`, `appserver_session.go`, `appserver_items.go`, `appserver_policy.go`,
   recorded `testdata/appserver/*.jsonl`, offline replay tests. First turn, resume, later turn,
   turn completion → `TurnResult`, usage and context math, item mapping, heartbeat. Needs 1.
   Owns `appserver_session.go`/`items.go`/`proto.go`/`policy.go`.
6. **Approvals and unsupported requests** (feature, S–M). `appserver_requests.go`, hook into
   `respond`, tests with the transcript of the verified decline round trip and one per row of the
   section 3 table. Serialise after 5 (same dispatcher in `appserver_session.go`).
7. **Rate limits, errors, auth** (feature, S). `appserver_limits.go`, tests with a recorded
   `error`/`willRetry` pair and a synthetic failed turn per `codexErrorInfo` value. Serialise after
   6 (same dispatcher).
8. **Chat on app-server: conversation wiring** (feature, M). `appserver_conv.go` (registry,
   `Fingerprint`, `Live`, `Retune`, `Encode`, `Steer`, `Replay`, `Reattach`), `runner.Start`
   branching with `useAppServer` in `codex.go`, a Go fake app-server for process tests, shim
   detach/adopt/replace tests, steer tests (running, idle race, wrong turn), retune test (network
   flag change reaches the next `turn/start`). Needs 1–7. Owns `codex.go` and `appserver_conv.go`.
9. **One-shot runs on app-server** (feature, M). `runner.Start` without a conversation: one turn per
   process, stdin closed at `TurnResult`, `OnExit` assembles the `Result` from the machine,
   `Reattach`/`ReplayLog` for runs, denial → `RunDenied` end-to-end test via the engine fake.
   Serialise after 8 (`codex.go`).
10. **Chief of staff on Codex end to end** (feature, M). The drill `tasks/lessons.md` asks for: a
    throwaway daemon on a spare port, `agents.chief-of-staff.harness: codex` with `app_server:
    true`, chat, steer a long command, restart the daemon and send another message (adoption),
    provoke a denial, change model/effort between turns; fix what it finds; update
    `docs/design.md`, `README.md`, `docs/ui.md`. Last; this is the matrix's follow-up 13.
11. **Optional: owner stop via `turn/interrupt`** (feature, S–M). `harness.Interrupter`, the engine
    owner-cancel branch, codex implementation. After 10.
12. **Spike: Isolate on app-server** (investigation, S). **Done**: a denylist, command-line flags
    plus `thread/start.config`; see "Isolate".

Serialisation in one line: **1 ∥ 2 ∥ 3 ∥ 4 → 5 → 6 → 7 → 8 → 9 → 10 → 11**; 12 free after 8.
