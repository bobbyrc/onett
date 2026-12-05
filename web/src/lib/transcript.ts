// Turns stored chat messages and agent run logs into an ordered list of transcript entries.
// Pure logic: no React, no fetching. The UI renders the entries like a coding-agent transcript.
import type { Attachment, ChatMessage, Conversation, LogLine, RunStatus, TaskConversation } from '../types';
import { stopCause, type StopCause } from './stopNote';

export interface ToolSummary {
  name: string;
  arg: string;
  added?: number;
  removed?: number;
}

/**
 * Every entry has a stable `id` (React key) and, when it came from a run's log, the `runId`.
 * `afterRun` in the Transcript uses `runId` to put a chip after the last entry of a run.
 */
interface EntryBase {
  id: string;
  runId?: string;
  time: string;
}

export type Entry = EntryBase &
  (
    | { kind: 'owner'; text: string; queued?: boolean; messageId?: string; attachments?: Attachment[]; author?: string }
    | { kind: 'prompt'; text: string; label: string }
    | { kind: 'text'; text: string }
    | { kind: 'tool'; tool: ToolSummary; input: string; result?: string; resultError?: boolean; elapsedSeconds?: number }
    | { kind: 'denial' | 'error' | 'system' | 'stderr'; text: string }
    | {
        kind: 'turn_error';
        /** The raw error, for the note's Details. */
        text: string;
        cause: StopCause;
        /** "orchestrator", or the task agent's role in lower case. */
        agent: string;
        harness?: string;
        holdUntil?: string;
        messageId?: string;
        /** Set in a task's thread, where the note links to the task instead of offering Try again. */
        taskId?: string;
      }
    | { kind: 'divider'; text: string }
  );

const ARG_KEYS = ['command', 'file_path', 'path', 'pattern', 'url', 'query', 'description'];

function countLines(s: unknown): number {
  if (typeof s !== 'string' || s === '') return 0;
  return s.replace(/\n$/, '').split('\n').length;
}

function argText(v: unknown): string {
  return typeof v === 'string' ? v : JSON.stringify(v);
}

/** The first known argument of truncated JSON input: its string value up to the closing quote or the end. */
function partialArg(raw: string): string | undefined {
  for (const key of ARG_KEYS) {
    const m = new RegExp(`"${key}"\\s*:\\s*"((?:[^"\\\\]|\\\\.)*)`).exec(raw);
    if (!m) continue;
    // A value cut off mid-escape ends in a lone backslash; drop it.
    const body = m[1].replace(/\\$/, '');
    return body.replace(/\\(["\\n]|.)/g, (_, c: string) => (c === 'n' ? '\n' : c));
  }
  return undefined;
}

/** Reads a tool_use line, which is `Name: <compact JSON input>` and may be truncated. */
export function parseTool(text: string): ToolSummary {
  const i = text.indexOf(': ');
  if (i < 0) return { name: text, arg: '' };
  const name = text.slice(0, i);
  const raw = text.slice(i + 2);
  let input: unknown;
  try {
    input = JSON.parse(raw);
  } catch {
    return { name, arg: partialArg(raw) ?? raw };
  }
  if (input === null || typeof input !== 'object' || Array.isArray(input)) return { name, arg: raw };
  const obj = input as Record<string, unknown>;
  const key = ARG_KEYS.find((k) => obj[k] !== undefined && obj[k] !== null && obj[k] !== '');
  const tool: ToolSummary = { name, arg: key ? argText(obj[key]) : '' };
  if (name === 'Edit') {
    tool.added = countLines(obj.new_string);
    tool.removed = countLines(obj.old_string);
  }
  return tool;
}

function linesToEntries(lines: LogLine[], skipPrompt: boolean, fallbackPrompt?: string, skipSystem = false): Entry[] {
  if (lines.length === 0) return [];
  const sorted = [...lines].sort((a, b) => a.seq - b.seq);
  const out: Entry[] = [];
  const byId = new Map<string, Extract<Entry, { kind: 'tool' }>>();
  const open: Extract<Entry, { kind: 'tool' }>[] = []; // calls still waiting for a result

  if (!sorted.some((l) => l.kind === 'prompt') && !skipPrompt && fallbackPrompt) {
    out.push({
      id: `${sorted[0].run_id}:prompt`,
      runId: sorted[0].run_id,
      kind: 'prompt',
      text: fallbackPrompt,
      time: sorted[0].time,
      label: 'Task (prompt not recorded)',
    });
  }

  for (const l of sorted) {
    // Daemon bookkeeping ("session started", "onett restarted; reattached ...") stays in the run
    // log; a chat thread is the conversation, and why a run ended is shown by endedEntries.
    // Progress heartbeats are the exception: they feed the running tool row, and add no row.
    if (skipSystem && l.kind === 'system' && !l.text.startsWith('{"type":"tool_progress"')) continue;
    const at = { id: `${l.run_id}:${l.seq}`, runId: l.run_id, time: l.time };
    switch (l.kind) {
      case 'prompt':
        if (!skipPrompt) out.push({ ...at, kind: 'prompt', text: l.text, label: 'Prompt' });
        break;
      case 'owner':
        out.push({ ...at, kind: 'owner', text: l.text });
        break;
      case 'text':
        out.push({ ...at, kind: 'text', text: l.text });
        break;
      case 'tool_use': {
        const call: Extract<Entry, { kind: 'tool' }> = { ...at, kind: 'tool', tool: parseTool(l.text), input: l.text };
        out.push(call);
        open.push(call);
        if (l.tool_id) byId.set(l.tool_id, call);
        break;
      }
      case 'tool_result': {
        let call = l.tool_id ? byId.get(l.tool_id) : undefined;
        if (!call || call.result !== undefined) call = open[0]; // oldest first: parallel calls finish in call order
        if (!call) {
          // A result with no call before it: show it on its own.
          call = { ...at, kind: 'tool', tool: { name: 'Result', arg: '' }, input: '' };
          out.push(call);
        } else {
          open.splice(open.indexOf(call), 1);
        }
        call.result = l.text;
        if (l.text.startsWith('error: ')) call.resultError = true;
        break;
      }
      default:
        if (l.kind === 'system' && isRawStreamEvent(l.text)) {
          const p = toolProgress(l.text);
          const call = p && byId.get(p.toolId);
          if (call && call.result === undefined) call.elapsedSeconds = p!.seconds;
          break;
        }
        out.push({ ...at, kind: l.kind, text: l.text });
    }
  }
  return out;
}

/**
 * Bookkeeping lines the harness and onett write into a run's log: a session starting and a restart
 * reattaching. They help when reading a log, but are noise in a conversation, so the Conversation
 * view drops them; the Terminal view and run logs keep them.
 */
export function isInternalLine(e: Entry): boolean {
  if (e.kind !== 'system') return false;
  return /^session started( \(.*\))?$/.test(e.text) || e.text.startsWith('onett restarted; reattached to the agent');
}

/**
 * True for a system line that is a raw agent stream event the parser did not recognise, such as
 * the `tool_progress` heartbeats a long command emits. They keep the run's stall clock fresh but
 * mean nothing to a reader, so the transcript hides them; the Terminal view still shows them.
 */
export function isRawStreamEvent(text: string): boolean {
  // A prefix test, not JSON.parse: the parser truncates long lines, which are then not valid JSON.
  return /^\{"type":"[a-z_]+"/.test(text);
}

/**
 * The call a `tool_progress` line reports on and how long it has run, or undefined for any other
 * line. A heartbeat's id is the call's id plus `-heartbeat-N`.
 */
function toolProgress(text: string): { toolId: string; seconds: number } | undefined {
  if (!text.startsWith('{"type":"tool_progress"')) return undefined;
  try {
    const p = JSON.parse(text) as { tool_use_id?: unknown; elapsed_time_seconds?: unknown };
    if (typeof p.tool_use_id !== 'string' || typeof p.elapsed_time_seconds !== 'number') return undefined;
    return { toolId: p.tool_use_id.replace(/-heartbeat-\d+$/, ''), seconds: p.elapsed_time_seconds };
  } catch {
    return undefined; // truncated by the parser
  }
}

/** One run's log as entries. `fallbackPrompt` (the task body) stands in when the run recorded no prompt line. */
export function runEntries(lines: LogLine[], fallbackPrompt?: string): Entry[] {
  return linesToEntries(lines, false, fallbackPrompt);
}

/** A user message as a transcript entry; its files, if any, ride along. */
type OwnerEntry = Extract<Entry, { kind: 'owner' }>;

function ownerEntry(m: ChatMessage): OwnerEntry {
  const e: OwnerEntry = { id: `m:${m.id}`, kind: 'owner', text: m.text, time: m.created_at, messageId: m.id };
  if (m.attachments?.length) e.attachments = m.attachments;
  if (m.author) e.author = m.author;
  return e;
}

function queuedEntries(messages: ChatMessage[]): Entry[] {
  return messages
    .filter((m) => m.queued && m.role === 'user')
    .map((m) => ({ ...ownerEntry(m), queued: true }));
}

/**
 * Cuts a tool result to `max` lines for a preview. A trailing newline ends the last line rather
 * than starting another, so "a\nb\n" is two lines. `all` shows every line but still reports
 * whether the preview would have clipped.
 */
export function clipLines(result: string, max: number, all = false): { lines: string[]; clipped: boolean } {
  const lines = result.replace(/\n$/, '').split('\n');
  const clipped = lines.length > max;
  return { lines: clipped && !all ? lines.slice(0, max) : lines, clipped };
}

/** What the transcript needs of a run to say why it ended. */
export interface RunOutcome {
  status: RunStatus;
  error?: string;
  harness?: string;
}

/** Whose thread a note is in. */
interface Speaker {
  agent: string;
  taskId?: string;
}

/**
 * The note saying why a run stopped, or nothing for a run that succeeded, is still live, is
 * unknown or was cancelled by a person. The agent's own last words do not say it: a stalled or
 * denied run has none.
 */
function endedEntries(runId: string, time: string, who: Speaker, run?: RunOutcome): Entry[] {
  if (!run) return [];
  const cause = stopCause(run.status, run.error);
  if (!cause) return [];
  return [
    {
      id: `end:${runId}`, runId, kind: 'turn_error', text: run.error || run.status, time, cause,
      agent: who.agent, harness: run.harness, taskId: who.taskId,
    },
  ];
}

function lastTime(entries: Entry[], fallback: string): string {
  return entries.length > 0 ? entries[entries.length - 1].time : fallback;
}

/** What started a turn the daemon began on its own, named by the kind of conversation it is in. */
export function autoDivider(c: Pick<Conversation, 'goal_id' | 'kind'>): string {
  if (c.goal_id) return 'Goal check-in';
  if (c.kind === 'operations') return 'Heartbeat check';
  if (c.kind === 'trigger') return 'Trigger fired';
  return 'Automatic follow-up: tasks finished';
}

/**
 * An orchestrator conversation: each message, then the log of the run it started and, for a run
 * that did not succeed, why it ended. `runs` holds the status of each run by id.
 */
export function orchestratorEntries(
  messages: ChatMessage[],
  logsByRun: Record<string, LogLine[]>,
  runs: Record<string, RunOutcome> = {},
  origin: Pick<Conversation, 'goal_id' | 'kind'> = {},
): Entry[] {
  const out: Entry[] = [];
  const who: Speaker = { agent: 'orchestrator' };
  // Runs whose note is the turn_error message onett wrote, which then covers the run's end too.
  const noted = new Set(messages.filter((m) => m.kind === 'turn_error' && m.run_id).map((m) => m.run_id));
  const ended = (runId: string, time: string) => (noted.has(runId) ? [] : endedEntries(runId, time, who, runs[runId]));
  // Messages already placed ahead of their run's log (see below).
  const placed = new Set<string>();
  // Runs whose log is already shown. A message delivered while the run was live names that same
  // run, so its log must not be shown again under the message.
  const shown = new Set<string>();
  for (const m of messages) {
    if (m.queued) continue;
    const logs = m.run_id ? logsByRun[m.run_id] : undefined;
    const hasLogs = !!logs && logs.length > 0;
    if (m.role === 'user') {
      if (m.run_id && shown.has(m.run_id)) {
        // The log carries a mid-run message as an owner line. One that rode the same turn's prompt
        // has no such line, so it still needs its own entry.
        if (logs?.some((l) => l.kind === 'owner' && l.text === m.text)) {
          // The log line shows the text; the files only live on the message, so keep them.
          if (m.attachments?.length) out.push({ ...ownerEntry(m), text: '' });
          continue;
        }
        if (placed.has(m.id)) continue;
        out.push(ownerEntry(m));
        continue;
      }
      out.push(ownerEntry(m));
      if (m.run_id && hasLogs) {
        shown.add(m.run_id);
        // Messages that rode this same turn's prompt came before the agent spoke, so they sit
        // between the first message and the run's output, not after it.
        for (const r of messages) {
          if (r === m || r.queued || r.role !== 'user' || r.run_id !== m.run_id) continue;
          if (logs.some((l) => l.kind === 'owner' && l.text === r.text)) continue;
          placed.add(r.id);
          out.push(ownerEntry(r));
        }
        const run = linesToEntries(logs, true, undefined, true);
        out.push(...run, ...ended(m.run_id, lastTime(run, m.created_at)));
      }
    } else if (m.role === 'assistant' && m.kind === 'turn_error') {
      // The note is onett's, not the agent's, so it never counts as the last line of the run's log.
      if (m.run_id && hasLogs && !shown.has(m.run_id)) {
        shown.add(m.run_id);
        out.push(...linesToEntries(logs, true));
      }
      const outcome = m.run_id ? runs[m.run_id] : undefined;
      // A run a person cancelled needs no note: the activity line says it was stopped.
      const stoppedByPerson = outcome && (outcome.status === 'cancelled' || outcome.status === 'interrupted') && !m.hold_until;
      const cause = stopCause(outcome?.status, outcome?.error, m.hold_until) ?? (stoppedByPerson ? undefined : 'failed');
      if (cause) {
        out.push({
          id: `m:${m.id}`, runId: m.run_id, kind: 'turn_error', text: outcome?.error || m.text, time: m.created_at,
          cause, agent: who.agent, harness: outcome?.harness, holdUntil: m.hold_until, messageId: m.id,
        });
      }
    } else if (m.role === 'assistant') {
      if (!hasLogs) {
        out.push({ id: `m:${m.id}`, runId: m.run_id, kind: 'text', text: m.text, time: m.created_at });
      } else if (m.run_id && !shown.has(m.run_id)) {
        // A turn the system started (a goal or heartbeat wake-up) has no owner message to hang its
        // log on, so the reply's own message does.
        shown.add(m.run_id);
        const run = linesToEntries(logs, true);
        out.push(...run, ...ended(m.run_id, lastTime(run, m.created_at)));
      }
      // Otherwise the reply is already the last text line of the run's log shown above.
    } else if (m.kind !== 'internal') {
      out.push({ id: `m:${m.id}`, kind: 'system', text: m.text, time: m.created_at });
    } else if (m.run_id) {
      // onett's own prompt is hidden, but the turn it started gets a short marker.
      out.push({ id: `m:${m.id}`, runId: m.run_id, kind: 'divider', text: autoDivider(origin), time: m.created_at });
    }
  }
  out.push(...queuedEntries(messages));
  return out;
}

/** A task agent's conversation: its runs in order, with a divider where a retry started a new session. */
export function taskEntries(conv: TaskConversation, logsByRun: Record<string, LogLine[]>, agent = 'agent'): Entry[] {
  const out: Entry[] = [];
  const who: Speaker = { agent, taskId: conv.task.id };
  conv.runs.forEach((run, i) => {
    const prev = conv.runs[i - 1];
    if (prev && run.session_id && run.session_id !== prev.session_id) {
      out.push({ id: `div:${run.id}`, kind: 'divider', text: 'New session', time: run.started_at });
    }
    const lines = linesToEntries(logsByRun[run.id] ?? [], false, conv.task.body);
    out.push(...lines, ...endedEntries(run.id, lastTime(lines, run.started_at), who, run));
  });
  out.push(...queuedEntries(conv.messages));
  return out;
}
