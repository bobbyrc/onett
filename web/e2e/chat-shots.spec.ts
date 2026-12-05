// Chat screenshots for PR descriptions (npm run shots:chat). Every scene is taken in four variants
// (desktop/iPhone x light/dark) and written to e2e-results/chat-shots/<scene>-<variant>.png. The data
// is defined here, not in fixtures.ts, so the shots read like a real conversation and stay stable
// when other fixtures change. scripts/pr-shots.sh publishes the PNGs.
import { expect, test, type Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { deflateSync } from 'node:zlib';
import type { AgentConversation, ChatMessage, Conversation, LogLine, TaskConversation } from '../src/types';
import { CHAT_TASK_ID, CONV_ID, RUN_ID, tasks, runs, stats } from './fixtures';
import { mockBackend } from './mock';

const OUT = 'e2e-results/chat-shots';

const VARIANTS = [
  { name: 'desktop-light', scheme: 'light', viewport: { width: 1440, height: 900 }, dpr: 1, mobile: false },
  { name: 'desktop-dark', scheme: 'dark', viewport: { width: 1440, height: 900 }, dpr: 1, mobile: false },
  { name: 'iphone-light', scheme: 'light', viewport: { width: 390, height: 844 }, dpr: 2, mobile: true },
  { name: 'iphone-dark', scheme: 'dark', viewport: { width: 390, height: 844 }, dpr: 2, mobile: true },
] as const;

// The clock is frozen a few minutes after the newest message, so "5m ago" never drifts.
const FROZEN = '2026-11-05T12:05:00Z';
const T1 = '2026-11-05T11:50:00Z';
const T2 = '2026-11-05T11:52:00Z';
const T3 = '2026-11-05T11:58:00Z';

const msg = (n: number, conv: string, role: 'user' | 'assistant', text: string, time: string, run?: string): ChatMessage => ({
  id: `shot-msg-${n}`,
  conversation_id: conv,
  role,
  text,
  created_at: time,
  run_id: run,
});

const log = (seq: number, kind: LogLine['kind'], text: string, time: string, tool_id?: string): LogLine => ({
  run_id: RUN_ID,
  seq,
  time,
  kind,
  text,
  tool_id,
});

// A 640x400 gradient PNG, built here so the shot shows a real thumbnail (the mock's default
// download is 1x1). Each scanline starts with filter byte 0.
function gradientPng(w: number, h: number): Buffer {
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) {
    const row = y * (w * 3 + 1);
    for (let x = 0; x < w; x++) {
      raw[row + 1 + x * 3] = Math.round((x / w) * 255);
      raw[row + 2 + x * 3] = Math.round((y / h) * 255);
      raw[row + 3 + x * 3] = 160;
    }
  }
  const crcTable = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc = (b: Buffer) => {
    let c = 0xffffffff;
    for (const x of b) c = crcTable[(c ^ x) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const sum = Buffer.alloc(4);
    sum.writeUInt32BE(crc(body));
    return Buffer.concat([len, body, sum]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // RGB
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}
const SHOT_PNG = gradientPng(640, 400);

// A short thread whose first message carries a screenshot, a PDF and an SVG: the screenshot is a
// thumbnail, the others file tiles.
const ATTACHED: ChatMessage[] = [
  {
    ...msg(40, CONV_ID, 'user', 'Here is the failing dashboard, and the notes I was working from.', T1),
    attachments: [
      { id: 'shot-att-1', conversation_id: CONV_ID, name: 'screenshot.png', mime: 'image/png', size: 84_000, created_at: T1 },
      { id: 'shot-att-3', conversation_id: CONV_ID, name: 'shepherd-notes.pdf', mime: 'application/pdf', size: 2_400_000, created_at: T1 },
      { id: 'shot-att-4', conversation_id: CONV_ID, name: 'diagram.svg', mime: 'image/svg+xml', size: 3_100, created_at: T1 },
    ],
  },
  msg(41, CONV_ID, 'assistant', 'Thanks, I can see the screenshot. The table overflows at narrow widths; I will open a task for it.', T2),
];

const THREAD: ChatMessage[] = [
  msg(1, CONV_ID, 'user', 'Why does the shepherd loop retry a failed merge every tick? Can you show me where it decides?', T1, RUN_ID),
  msg(3, CONV_ID, 'user', 'Thanks. Open a task to cap that backoff at 10 minutes.', T3),
];

// Tool calls between the first user message and the answer, so the tool run sits mid-thread.
const ANSWER =
  'The retry comes from `shepherdPR`: it re-reads the PR state each tick and only backs off for a **denied** merge.\n\n' +
  '```go\nif pr.State == scm.StateOpen && !pr.Mergeable {\n\treturn s.requeue(task, backoff(task.Attempts))\n}\n```\n\n' +
  'A conflicted PR is `Mergeable == false`, so it takes the requeue path with a growing backoff rather than a fixed one.';

// The run's log: the reply is its last text line (the transcript shows it, not the message).
const THREAD_LOGS: LogLine[] = [
  log(1, 'tool_use', 'Grep: {"pattern":"func (e \\*Engine) shepherdPR"}', '2026-11-05T11:51:00Z', 'a1'),
  log(2, 'tool_result', 'internal/engine/loop_shepherd.go:112', '2026-11-05T11:51:01Z', 'a1'),
  log(3, 'tool_use', 'Read: {"file_path":"internal/engine/loop_shepherd.go"}', '2026-11-05T11:51:02Z', 'a2'),
  log(4, 'tool_result', 'package engine ...', '2026-11-05T11:51:03Z', 'a2'),
  log(5, 'tool_use', 'Bash: go test ./internal/engine -run TestShepherd', '2026-11-05T11:51:30Z', 'a3'),
  log(6, 'tool_result', 'ok  github.com/bobbyrc/onett/internal/engine 0.8s', '2026-11-05T11:51:40Z', 'a3'),
  log(7, 'text', ANSWER, T2),
];

// The task thread's run log. Seqs are unique (they make the entry ids), and the follow-up is an
// owner line in the log, as the agent sees it, so the message rail has two user turns to tick.
const TASK_LOGS: LogLine[] = [
  log(1, 'prompt', 'Cap the shepherd backoff at 10 minutes and add a test.', T1),
  ...THREAD_LOGS.slice(0, 6).map((l) => ({ ...l, seq: l.seq + 1 })),
  log(8, 'text', 'Done: `backoff` now returns `min(d, 10*time.Minute)`, with `TestBackoffCapped` covering it.', T2),
  log(9, 'owner', 'Also log when the cap kicks in.', T3),
  log(10, 'tool_use', 'Edit: {"file_path":"internal/engine/loop_shepherd.go"}', '2026-11-05T11:58:30Z', 'c1'),
  log(11, 'tool_result', 'ok', '2026-11-05T11:58:40Z', 'c1'),
  log(12, 'tool_use', 'Bash: go test ./internal/engine', '2026-11-05T11:59:00Z', 'c2'),
  log(13, 'tool_result', 'ok  github.com/bobbyrc/onett/internal/engine 0.9s', '2026-11-05T11:59:10Z', 'c2'),
  log(14, 'text', 'Added a log line when `backoff` hits the cap.', '2026-11-05T12:00:00Z'),
];

const RUNNING_LOGS: LogLine[] = [
  log(1, 'tool_use', 'Read: {"file_path":"internal/engine/loop_shepherd.go"}', '2026-11-05T12:03:00Z', 'b1'),
  log(2, 'tool_result', 'package engine ...', '2026-11-05T12:03:01Z', 'b1'),
  log(3, 'text', 'Reading the backoff helper to see where the cap belongs', '2026-11-05T12:04:30Z'),
  // A call still running, with the agent's progress heartbeat reporting how long it has gone.
  log(4, 'tool_use', 'Bash: go test -race ./internal/engine', '2026-11-05T12:04:40Z', 'b2'),
  log(5, 'system', '{"type":"tool_progress","tool_use_id":"b2","tool_name":"Bash","elapsed_time_seconds":47}', '2026-11-05T12:05:27Z'),
];

const conv = (over: Partial<Conversation>): Conversation => ({
  id: CONV_ID,
  title: 'Shepherd retry backoff',
  project: 'onett',
  busy: false,
  created_at: T1,
  updated_at: T3,
  ...over,
});

const taskConv: TaskConversation = {
  task: tasks[0],
  conversation: conv({ id: 'shot-task-conv', task_id: tasks[0].id, title: 'Cap the shepherd backoff' }),
  tasks: [tasks[0]],
  runs: runs.slice(0, 1),
  messages: [
    msg(11, 'shot-task-conv', 'user', 'Cap the shepherd backoff at 10 minutes and add a test.', T1),
  ],
  can_send: true,
};

// One orchestrator row per state of the list (see conversationRowState), then one agent per
// lamp. A quiet row has no lamp; the daemon-started rows carry their muted origin word.
const lastTurn = (status: string, rate_limited = false) => ({ run_id: RUN_ID, status, rate_limited });
const LIST_STATES: Conversation[] = [
  conv({ id: 'ls-1', title: 'Why does the shepherd retry?', busy: true, active_run_id: RUN_ID, updated_at: T3 }),
  conv({ id: 'ls-2', title: 'Summarise last night\'s deploys', last_turn: lastTurn('failed', true), updated_at: '2026-11-05T11:58:00Z' }),
  conv({ id: 'ls-3', title: 'Fix the flaky merge test', last_turn: lastTurn('stalled'), updated_at: '2026-11-05T11:55:00Z' }),
  conv({ id: 'ls-4', title: 'Draft the release notes', queued: 2, updated_at: '2026-11-05T11:50:00Z' }),
  conv({ id: 'ls-5', title: 'Cap the shepherd backoff', goal_id: 'ls-goal', updated_at: '2026-11-05T11:07:00Z' }),
  conv({ id: 'ls-6', title: 'Trigger: new issue on bobbyrc/onett', kind: 'trigger', updated_at: '2026-11-05T11:40:00Z' }),
  conv({ id: 'ls-7', title: 'Heartbeat', kind: 'operations', updated_at: '2026-11-05T11:30:00Z' }),
  conv({ id: 'ls-8', title: 'How do I add a project?', last_turn: lastTurn('succeeded'), updated_at: '2026-11-05T10:05:00Z' }),
];
const agent = (n: number, task_status: AgentConversation['task_status'], over: Partial<AgentConversation>): AgentConversation => ({
  task_id: `shot-agent-${n}`,
  title: `Task ${n}: cap the backoff`,
  project: 'onett',
  role: 'implementer',
  task_status,
  live: false,
  closed: false,
  updated_at: T3,
  ...over,
});
const LIST_AGENTS: AgentConversation[] = [
  agent(1, 'running', { live: true }),
  agent(2, 'awaiting_approval', {}),
  agent(3, 'blocked', { role: 'reviewer' }),
  agent(4, 'done', { closed: true }),
];

const json = (page: Page, glob: string, body: unknown) =>
  page.route(glob, (route) =>
    route.request().method() === 'GET'
      ? route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
      : route.fallback(),
  );

type Scene = { name: string; path: string; setup: (page: Page) => Promise<void>; ready: string; /** Scroll up before the shot, so the Jump to latest pill shows. */ away?: boolean; /** Open every "Worked for" fold and the first tool run, so the quiet tool lines show. */ open?: boolean; /** Click the button with this name prefix before the shot. */ pick?: string; /** Take the shot from the top of the page, whole page, instead of scrolled to the bottom. */ top?: boolean; /** Focus the composer: 'click' clicks into the field and types, 'key' then tabs to the next control (keyboard focus). */ focus?: 'click' | 'key' };

const SCENES: Scene[] = [
  {
    name: 'chat-thread',
    path: `/chat/${CONV_ID}`,
    ready: '.composer',
    setup: async (page) => {
      await json(page, '**/api/v1/conversations/*', { conversation: conv({}), messages: THREAD });
      await json(page, '**/api/v1/runs/*/logs*', THREAD_LOGS);
    },
  },
  {
    // Image attachments in a sent message: thumbnails for images, tiles for other files.
    name: 'chat-attachments',
    path: `/chat/${CONV_ID}`,
    ready: '.composer',
    setup: async (page) => {
      await json(page, '**/api/v1/conversations/*', { conversation: conv({}), messages: ATTACHED });
      // A real-sized image instead of the mock's 1x1.
      await page.route('**/api/v1/conversations/*/attachments/*', (route) =>
        route.fulfill({ status: 200, contentType: 'image/png', body: SHOT_PNG }),
      );
    },
  },
  {
    name: 'chat-thread-open',
    path: `/chat/${CONV_ID}`,
    ready: '.composer',
    open: true,
    setup: async (page) => {
      await json(page, '**/api/v1/conversations/*', { conversation: conv({}), messages: THREAD });
      await json(page, '**/api/v1/runs/*/logs*', THREAD_LOGS);
    },
  },
  {
    // A long thread read from the top: the Jump to latest pill floats above the composer.
    name: 'chat-jump',
    path: `/chat/${CONV_ID}`,
    ready: '.composer',
    away: true,
    setup: async (page) => {
      const long = Array.from({ length: 6 }, (_, i) => msg(20 + i, CONV_ID, 'user', `Question ${i + 1}: ${THREAD[0].text}`, T1));
      await json(page, '**/api/v1/conversations/*', { conversation: conv({}), messages: [...long, ...THREAD] });
      await json(page, '**/api/v1/runs/*/logs*', THREAD_LOGS);
    },
  },
  {
    // A turn cut short by a rate limit: the note, the yellow "Rate limited after" line, a disabled
    // Try again that names the reset time, and the line above the composer. No "Run ended:" line.
    name: 'chat-ratelimited',
    path: `/chat/${CONV_ID}`,
    ready: '.tr-turn-error',
    setup: async (page) => {
      const until = '2026-11-05T13:00:00Z';
      const stopped = {
        ...msg(30, CONV_ID, 'assistant', '_(The claude harness hit its rate limit: claude held: rate limit, resets 13:00 (55m left). Send your message again after that.)_', T2, RUN_ID),
        kind: 'turn_error',
        hold_until: until,
      };
      await json(page, '**/api/v1/conversations/*', { conversation: conv({}), messages: [{ ...THREAD[0], run_id: RUN_ID }, stopped] });
      await json(page, '**/api/v1/runs/*/logs*', THREAD_LOGS.slice(0, 2));
      await json(page, '**/api/v1/runs/*', {
        ...runs[0], harness: 'claude', status: 'cancelled', ended_at: '2026-11-05T11:50:40Z', started_at: T1,
        error: 'rate limited: claude held: rate limit, resets 13:00 (55m left)',
      });
      await json(page, '**/api/v1/stats', { ...stats, holds: [{ harness: 'claude', until, hits: 1 }] });
    },
  },
  {
    // A run that failed: the note with Details closed, and an enabled Try again.
    name: 'chat-failed',
    path: `/chat/${CONV_ID}`,
    ready: '.tr-turn-error',
    setup: async (page) => {
      const stopped = {
        ...msg(30, CONV_ID, 'assistant', "_(The orchestrator run ended: failed: agent exited with code 1)_", T2, RUN_ID),
        kind: 'turn_error',
      };
      await json(page, '**/api/v1/conversations/*', { conversation: conv({}), messages: [{ ...THREAD[0], run_id: RUN_ID }, stopped] });
      await json(page, '**/api/v1/runs/*/logs*', THREAD_LOGS.slice(0, 2));
      await json(page, '**/api/v1/runs/*', {
        ...runs[0], harness: 'claude', status: 'failed', ended_at: '2026-11-05T11:50:40Z', started_at: T1,
        error: 'agent exited with code 1',
      });
      await json(page, '**/api/v1/stats', { ...stats, holds: [] });
    },
  },
  {
    name: 'chat-running',
    path: `/chat/${CONV_ID}`,
    ready: '.composer',
    setup: async (page) => {
      const live = conv({ busy: true, active_run_id: RUN_ID });
      await json(page, '**/api/v1/conversations', [live]);
      await json(page, '**/api/v1/conversations/*', { conversation: live, messages: THREAD.slice(0, 1) });
      await json(page, '**/api/v1/runs/*/logs*', RUNNING_LOGS);
    },
  },
  {
    // The stream is down and POSTs fail while the cached conversation says a turn is running: the
    // line says it lost contact instead of ticking Working.
    name: 'chat-offline',
    path: `/chat/${CONV_ID}`,
    ready: '.activity-lost',
    setup: async (page) => {
      await page.addInitScript((id) => localStorage.setItem(`onett.chat.draft.${id}`, 'unsent stale-view draft'), CONV_ID);
      const live = conv({ busy: true, active_run_id: RUN_ID });
      await json(page, '**/api/v1/conversations', [live]);
      await json(page, '**/api/v1/conversations/*', { conversation: live, messages: Array.from({ length: 24 }, (_, i) => ({
        ...THREAD[0]!,
        id: `offline-message-${i}`,
        text: `Offline thread history ${i + 1}: the transcript remains available while updates reconnect.`,
      })) });
      await json(page, '**/api/v1/runs/*/logs*', RUNNING_LOGS);
      await page.routeWebSocket(/\/api\/v1\/ws/, (ws) => void ws.close());
      await page.route('**/api/v1/**', (route) => (route.request().method() === 'GET' ? route.fallback() : route.abort()));
      await page.addInitScript(({ key }) => localStorage.setItem(key, 'unsent draft'), { key: `onett.chat.draft.${CONV_ID}` });
    },
  },
  {
    // The conversation request itself cannot reach onett: the "Cannot reach onett" state with Retry.
    name: 'chat-offline-load',
    path: `/chat/${CONV_ID}`,
    ready: '.chat-state',
    setup: async (page) => {
      await page.route('**/api/v1/conversations/*', (route) => (route.request().method() === 'GET' ? route.abort() : route.fallback()));
    },
  },
  {
    // Every state a row in the list can show, orchestrator rows first, then agents.
    name: 'chat-list-states',
    path: '/chat',
    ready: '.conv-item',
    top: true,
    setup: async (page) => {
      await json(page, '**/api/v1/conversations', LIST_STATES);
      await json(page, '**/api/v1/agent-conversations', LIST_AGENTS);
    },
  },
  {
    name: 'task-thread',
    path: `/chat/task/${CHAT_TASK_ID}`,
    ready: '.composer',
    setup: async (page) => {
      await json(page, '**/api/v1/tasks/*/conversation*', taskConv);
      await json(page, '**/api/v1/runs/*/logs*', TASK_LOGS);
    },
  },
  {
    name: 'task-thread-open',
    path: `/chat/task/${CHAT_TASK_ID}`,
    ready: '.composer',
    open: true,
    setup: async (page) => {
      await json(page, '**/api/v1/tasks/*/conversation*', taskConv);
      await json(page, '**/api/v1/runs/*/logs*', TASK_LOGS);
    },
  },
  {
    // The model and effort picker open above the composer footer.
    name: 'composer-picker',
    path: `/chat/${CONV_ID}`,
    ready: '.composer',
    pick: 'Model and effort',
    setup: async () => {},
  },
  {
    // The composer while the owner types: the card's focused edge.
    name: 'composer-focus',
    path: `/chat/${CONV_ID}`,
    ready: '.composer',
    focus: 'click',
    setup: async (page) => {
      await json(page, '**/api/v1/conversations/*', { conversation: conv({}), messages: THREAD });
      await json(page, '**/api/v1/runs/*/logs*', THREAD_LOGS);
    },
  },
  {
    // A control inside the composer reached with Tab: its keyboard ring.
    name: 'composer-keyfocus',
    path: `/chat/${CONV_ID}`,
    ready: '.composer',
    focus: 'key',
    setup: async (page) => {
      await json(page, '**/api/v1/conversations/*', { conversation: conv({}), messages: THREAD });
      await json(page, '**/api/v1/runs/*/logs*', THREAD_LOGS);
    },
  },
  {
    name: 'task-thread-focus',
    path: `/chat/task/${CHAT_TASK_ID}`,
    ready: '.composer',
    focus: 'click',
    setup: async (page) => {
      await json(page, '**/api/v1/tasks/*/conversation*', taskConv);
      await json(page, '**/api/v1/runs/*/logs*', TASK_LOGS);
    },
  },
  {
    name: 'chat-empty-focus',
    path: '/chat',
    ready: '.composer',
    focus: 'click',
    setup: async (page) => {
      await json(page, '**/api/v1/conversations', []);
    },
  },
  {
    name: 'chat-empty',
    path: '/chat',
    ready: '.composer',
    setup: async (page) => {
      await json(page, '**/api/v1/conversations', []);
    },
  },
  {
    name: 'chat-error',
    path: `/chat/${CONV_ID}`,
    ready: '.chat-state',
    setup: async (page) => {
      await page.route('**/api/v1/conversations/*', (route) =>
        route.request().method() === 'GET'
          ? route.fulfill({ status: 422, contentType: 'application/json', body: JSON.stringify({ error: 'The daemon could not read this conversation.' }) })
          : route.fallback(),
      );
    },
  },
  {
    // The request never answers, so the skeleton stays up (the shot waits past its 150ms delay).
    name: 'chat-loading',
    path: `/chat/${CONV_ID}`,
    ready: '.chat-skel',
    setup: async (page) => {
      await page.route('**/api/v1/conversations/*', () => new Promise(() => {}));
    },
  },
];

test.describe.configure({ mode: 'parallel' });

for (const v of VARIANTS) {
  test.describe(v.name, () => {
    test.use({
      viewport: v.viewport,
      colorScheme: v.scheme,
      deviceScaleFactor: v.dpr,
      isMobile: v.mobile,
      hasTouch: v.mobile,
    });

    for (const scene of SCENES) {
      test(scene.name, async ({ page }) => {
        // Freeze Date so relative times ("5m ago") are the same on every run.
        await page.clock.install({ time: new Date(FROZEN) });
        await mockBackend(page);
        await scene.setup(page);
        await page.goto(scene.path);
        await page.locator('main.main').waitFor();
        await page.locator(scene.ready).first().waitFor();
        if (scene.name === 'chat-offline') {
          await page.getByLabel('Message the orchestrator').fill('unsent offline draft');
          await page.context().setOffline(true);
          const warning = page.locator('.connection-warning');
          await expect(warning).toContainText('Reconnecting…');
          await expect(warning).toContainText('Updates may be out of date.');
          await expect(page.getByLabel('Message the orchestrator')).toHaveValue('unsent offline draft');
          const bounds = await page.evaluate(() => {
            const warning = document.querySelector('.connection-warning')!.getBoundingClientRect();
            const composer = document.querySelector('.composer-dock')!.getBoundingClientRect();
            const messages = document.querySelector('.messages-scroll')!.getBoundingClientRect();
            const messageScroller = document.querySelector('.messages-scroll')!;
            return {
              documentHeight: document.documentElement.scrollHeight,
              viewportHeight: window.innerHeight,
              warningTop: warning.top,
              warningBottom: warning.bottom,
              messagesTop: messages.top,
              messagesBottom: messages.bottom,
              messagesOverflow: messageScroller.scrollHeight > messageScroller.clientHeight,
              composerTop: composer.top,
              composerBottom: composer.bottom,
            };
          });
          expect(bounds.documentHeight).toBeLessThanOrEqual(bounds.viewportHeight + 1);
          expect(bounds.warningTop).toBeGreaterThanOrEqual(0);
          expect(bounds.messagesTop).toBeGreaterThanOrEqual(bounds.warningBottom);
          expect(bounds.messagesBottom).toBeLessThanOrEqual(bounds.composerTop + 1);
          expect(bounds.messagesOverflow).toBe(true);
          expect(bounds.composerTop).toBeGreaterThanOrEqual(0);
          expect(bounds.composerBottom).toBeLessThanOrEqual(bounds.viewportHeight + 1);
        }
        if (scene.name !== 'chat-loading') await page.waitForLoadState('networkidle');
        await expect(page.getByText('Loading…')).toHaveCount(0);
        // No animations, transitions or blinking caret.
        await page.addStyleTag({
          content: '*,*::before,*::after{animation:none!important;transition:none!important;caret-color:transparent!important}',
        });
        if (scene.open) {
          await page.getByRole('button', { name: /^Worked/ }).first().waitFor();
          for (const fold of await page.getByRole('button', { name: /^Worked/ }).all()) {
            // The task fixture lists one run twice, so two folds share a key: open each only if still shut.
            if ((await fold.getAttribute('aria-expanded')) === 'false') await fold.click();
          }
          const head = page.locator('.tl-head').first();
          if (await head.count()) await head.click();
        }
        // Long code lines otherwise scroll horizontally and appear cut off in phone captures.
        if (v.mobile) {
          const wrap = page.getByRole('button', { name: /^Wrap long lines in / }).first();
          if (await wrap.count()) {
            await wrap.click();
            await expect(wrap).toHaveAttribute('aria-pressed', 'true');
            await wrap.evaluate((button) => button.blur());
            await expect
              .poll(() => page.locator('.code-block-wrap pre code').first().evaluate((code) => code.scrollWidth <= code.clientWidth))
              .toBe(true);
          }
        }
        if (scene.pick) await page.getByRole('button', { name: new RegExp(`^${scene.pick}`) }).click();
        // Threads open at the bottom; make sure of it before the shot.
        await page.evaluate(() => {
          for (const el of document.querySelectorAll<HTMLElement>('*')) {
            if (el.scrollHeight > el.clientHeight + 1 && /(auto|scroll)/.test(getComputedStyle(el).overflowY)) el.scrollTop = el.scrollHeight;
          }
        });
        if (v.mobile && scene.name === 'chat-thread-open') {
          const codeBlock = page.locator('.code-block-wrap').first();
          const toolbar = codeBlock.locator('.code-block-bar');
          const copy = toolbar.getByRole('button', { name: /^Copy/ });
          const wrap = toolbar.getByRole('button', { name: /^Wrap long lines in / });
          await codeBlock.scrollIntoViewIfNeeded();
          await expect(toolbar.locator('.code-block-lang')).toBeInViewport();
          await expect(copy).toBeInViewport();
          await expect(wrap).toBeInViewport();
          await expect
            .poll(() => codeBlock.locator('pre').evaluate((pre) => {
              const rect = pre.getBoundingClientRect();
              return rect.top >= 0 && rect.bottom <= window.innerHeight;
            }))
            .toBe(true);
        }
        if (scene.focus) {
          const field = page.locator('.composer textarea').first();
          await field.click();
          if (scene.focus === 'click') await field.pressSequentially('Also log when the cap kicks in');
          else await page.keyboard.press('Tab');
        }
        if (scene.away) {
          await page.evaluate(() => {
            for (const el of document.querySelectorAll<HTMLElement>('*')) {
              if (el.scrollHeight > el.clientHeight + 1 && /(auto|scroll)/.test(getComputedStyle(el).overflowY)) el.scrollTop = 0;
            }
            window.scrollTo(0, 0);
          });
          await page.locator('.jump-latest').waitFor();
        }
        if (scene.top) {
          // The phone list is a capped scroll box; lift the cap so every row is in the shot.
          await page.addStyleTag({ content: '.chat-page .conv-list { max-height: none !important; overflow: visible !important; } .chat-page .thread { display: none !important; }' });
          await page.evaluate(() => {
            for (const el of document.querySelectorAll<HTMLElement>('*')) el.scrollTop = 0;
            window.scrollTo(0, 0);
          });
        }
        mkdirSync(OUT, { recursive: true });
        await page.screenshot({ path: `${OUT}/${scene.name}-${v.name}.png`, animations: 'disabled', fullPage: !!scene.top });
      });
    }
  });
}
