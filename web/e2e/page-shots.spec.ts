// Screenshots of every page, with realistic mocked data, for PR descriptions (npm run shots). It
// shoots each route in src/App.tsx (plus a detail page per :param route) as the signed-in owner,
// at desktop and phone width in light and dark, into
// e2e-results/shots/<route>-<desktop|phone>-<dark|light>.png (the naming of scripts/shoot-live.mjs,
// which needs a daemon and a token that worker agents do not have). Data: e2e/page-fixtures.ts.
// The clock is frozen and animations are off, so two runs of one commit give identical PNGs.
// SHOTS_FULL=1 captures the whole scrolling page instead of the first screen (into
// e2e-results/shots-full/); the default shots stay viewport-sized.
import { expect, test, type Page } from '@playwright/test';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { mockBackend } from './mock';
import * as d from './page-fixtures';

const FULL = !!process.env.SHOTS_FULL && process.env.SHOTS_FULL !== '0';
const OUT = FULL ? 'e2e-results/shots-full' : 'e2e-results/shots';

const VIEWPORTS = [
  { name: 'desktop', width: 1440, height: 900, mobile: false },
  { name: 'phone', width: 390, height: 844, mobile: true },
] as const;
const SCHEMES = ['dark', 'light'] as const;

type Variant = 'default' | 'emptyTasks' | 'emptyRuns' | 'oneProject' | 'overviewFresh' | 'overviewBusy' | 'overviewPaused' | 'overviewBad' | 'overviewStress' | 'emptyTriggers' | 'viewer' | 'overviewDown' | 'overviewLoading' | 'rateLimited' | 'tasksDown' | 'deploysEmpty' | 'deploysLoading' | 'deploysError';

/** The fixture body for a GET path (without /api/v1), or undefined to fall back to mock.ts. */
function respond(path: string, variant: Variant, query: URLSearchParams): unknown {
  // The pages ask for lists by status ("starting,running"); honour it like the daemon does.
  const byStatus = <T extends { status: string }>(rows: T[]) => {
    const want = query.get('status')?.split(',').filter(Boolean);
    return want?.length ? rows.filter((r) => want.includes(r.status)) : rows;
  };
  const [head, a, b] = path.split('/').filter(Boolean);
  if (head === 'tasks' && a && b === 'change') return d.taskChange(a);
  if (head === 'deployments' && variant === 'deploysEmpty') return [];
  // The Overview states answer from their own state; anything not listed falls through.
  if (variant === 'overviewFresh' || variant === 'overviewBusy' || variant === 'overviewPaused' || variant === 'overviewBad' || variant === 'overviewStress') {
    const o = d[variant];
    if (head === 'control' && o.control) return o.control;
    if (head === 'problems') return o.problems;
    if (head === 'projects') return o.projects;
    if (head === 'stats') return o.stats;
    if (head === 'secrets') return { secrets: o.secrets };
    if (head === 'approvals') return byStatus(o.approvals);
    if (head === 'loops') return o.loops;
    if (head === 'deployments') return o.deployments;
    if (head === 'events') return o.events;
    if (head === 'runs' && !a) return byStatus(o.runs);
    if (head === 'tasks' && !a) return byStatus(o.tasks);
    if (head === 'tasks' && a && !b) {
      const children = a === d.T_ELAPSED.id ? [d.T_ELAPSED_REVIEW] : [];
      return { task: o.tasks.find((t) => t.id === a) ?? o.tasks[0] ?? d.tasks[0], runs: [], approvals: o.approvals.filter((x) => x.task_id === a), children };
    }
  }
  switch (head) {
    case 'auth':
      return a === 'state' ? { setup_required: false, user: variant === 'viewer' ? d.viewer : d.owner } : undefined;
    case 'stats':
      return variant === 'rateLimited' ? d.endingStats : d.stats;
    case 'users':
      return d.users;
    case 'secrets':
      return { secrets: d.secrets };
    case 'projects':
      return variant === 'oneProject' ? d.oneProject : d.projects;
    case 'github':
      return a === 'repos' ? d.githubRepos : undefined;
    case 'tasks':
      if (!a) return variant === 'emptyTasks' ? [] : byStatus(d.tasks);
      if (b === 'conversation') return d.taskConversation;
      return {
        task: [...d.tasks, d.gaveUpTask, d.cancelledTask, d.lastAttemptTask, ...d.endingTasks].find((t) => t.id === a) ?? d.tasks[0],
        runs: [...d.runs, ...d.endingRuns].filter((r) => r.task_id === a),
        approvals: d.approvals.filter((x) => x.task_id === a),
        children: a === d.IDS.task ? d.tasks.filter((task) => task.parent_id === a) : a === d.T_ELAPSED.id ? [d.T_ELAPSED_REVIEW] : [],
      };
    case 'goals':
      return a
        ? { goal: d.goals.find((g) => g.id === a) ?? d.goals[0], tasks: d.tasks.filter((t) => t.goal_id === a) }
        : d.goals;
    case 'triggers':
      if (!a) return variant === 'emptyTriggers' ? [] : d.triggers;
      if (b === 'firings') return d.triggerFirings.filter((f) => f.trigger_id === a);
      return d.triggers.find((t) => t.id === a) ?? d.triggers[0];
    case 'trigger-firings':
      return variant === 'emptyTriggers' ? [] : d.triggerFirings;
    case 'runs':
      if (!a) return variant === 'emptyRuns' ? [] : byStatus([...d.runs, ...d.endingRuns]);
      if (b === 'logs') return d.endingLogs[a] ?? (a === d.IDS.chatRun ? d.chatRunLogs : a === d.IDS.goalRun ? d.goalRunLogs : d.runLogs);
      return [...d.runs, ...d.endingRuns].find((r) => r.id === a) ?? d.runs[0];
    case 'problems':
      return d.problems;
    case 'approvals':
      return byStatus(d.approvals);
    case 'deployments':
      return d.deployments;
    case 'signals':
      return d.signals;
    case 'friction':
      return d.friction;
    case 'loops':
      return d.loops;
    case 'agents':
      return d.agents;
    case 'agent-conversations':
      return [{ task_id: d.IDS.chatTask, title: d.tasks[1].title, project: 'onett', role: 'senior-engineer', task_status: 'running', live: true, closed: false, updated_at: d.conversations[5].updated_at }];
    case 'conversations':
      if (!a) return d.conversations;
      if (b) return undefined;
      return {
        conversation: d.conversations.find((c) => c.id === a) ?? d.conversations[0],
        messages: a === d.IDS.goalChat ? d.goalChatMessages : d.chatMessages,
      };
    case 'events':
      return d.events;
    case 'config':
      if (a === 'document') return d.configDocument;
      if (a === 'file') return d.configText;
      return d.config;
    default:
      return undefined;
  }
}

// A small picture for the chat's image attachment (the shared mock serves a 1x1 PNG).
const SCREENSHOT_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" width="640" height="400"><rect width="640" height="400" fill="#eef1f6"/>' +
  '<rect width="640" height="36" fill="#2b3a55"/><g fill="#8aa0c8"><rect x="24" y="64" width="592" height="40" rx="6"/>' +
  '<rect x="24" y="120" width="592" height="40" rx="6"/><rect x="24" y="176" width="592" height="40" rx="6"/>' +
  '<rect x="24" y="232" width="400" height="40" rx="6"/></g></svg>';

async function install(page: Page, variant: Variant) {
  const mockUsers: { username: string; role: string; created_at: string; updated_at: string }[] = [...d.users];
  await mockBackend(page);
  // The stream stays "reconnecting…" until a chat or run watch is confirmed, so answer subscribes.
  await page.routeWebSocket(/\/api\/v1\/ws/, (ws) => {
    ws.onMessage((raw) => {
      const msg = JSON.parse(String(raw)) as { kind: string; run_id?: string; conversation_id?: string };
      if (msg.kind === 'subscribe') ws.send(JSON.stringify({ kind: 'subscribed', run_id: msg.run_id, conversation_id: msg.conversation_id }));
    });
  });
  await page.route('**/api/v1/**', async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const path = url.pathname.replace(/^\/api\/v1/, '');
    if (req.method() === 'POST' && path === '/users') {
      const body = req.postDataJSON() as { username: string; role: string };
      const user = { username: body.username, role: body.role, created_at: d.FROZEN, updated_at: d.FROZEN };
      mockUsers.push(user);
      return route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify(user) });
    }
    if (req.method() !== 'GET') return route.fallback();
    if ((variant === 'overviewDown' || variant === 'tasksDown') && path !== '/auth/state') return route.abort('connectionrefused');
    if (variant === 'deploysLoading' && path === '/deployments') return new Promise<void>(() => {});
    if (variant === 'deploysError' && path === '/deployments') return route.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"server error"}' });
    // The Overview lists stay pending for good; the page is shot while it waits.
    if (variant === 'overviewLoading' && /^\/(projects|problems|approvals|stats|control)(\/|$)/.test(path)) return new Promise<void>(() => {});
    if (/^\/conversations\/[^/]+\/attachments\//.test(path)) {
      return route.fulfill({ status: 200, contentType: 'image/svg+xml', body: SCREENSHOT_SVG });
    }
    const body = path === '/users' ? mockUsers : respond(path, variant, url.searchParams);
    if (body === undefined) return route.fallback();
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
  });
}

// The routes App.tsx declares, minus catch-alls and plain redirects (as scripts/shoot-live.mjs does).
function appRoutes(): string[] {
  const out: string[] = [];
  for (const line of readFileSync('src/App.tsx', 'utf8').split('\n')) {
    const m = line.match(/<Route path="([^"]+)"/);
    if (m && m[1] !== '*' && !line.includes('<Navigate')) out.push(m[1]);
  }
  return out;
}

const PARAMS: Record<string, string> = {
  '/chat/task/:taskId': d.IDS.chatTask,
  '/chat/:id': d.IDS.chat,
  '/goals/:id': d.IDS.goal,
  '/tasks/:id': d.IDS.task,
  '/runs/:id': d.IDS.run,
  '/triggers/:id': d.IDS.trigger,
};

// `press` names a button to press once the page has loaded, for a shot of the dialog it opens.
type Scene = { route: string; variant: Variant; name?: string; press?: string };

const SCENES: Scene[] = [
  ...appRoutes().map((r) => {
    const route = r.includes(':') ? PARAMS[r] && r.replace(/:\w+/, PARAMS[r]) : r;
    if (!route) throw new Error(`page-shots: no fixture id for route ${r}; add it to PARAMS`);
    return { route, variant: 'default' as Variant };
  }),
  { route: '/deploys', variant: 'default', name: 'deploys_release_log', press: 'View release log' },
  { route: '/deploys', variant: 'deploysLoading', name: 'deploys_loading' },
  { route: '/deploys', variant: 'deploysEmpty', name: 'deploys_empty' },
  { route: '/deploys', variant: 'deploysError', name: 'deploys_error' },
  // App.tsx guards /users with a redirect on the same line, so the scan above skips it.
  { route: '/users', variant: 'default' },
  { route: '/users', variant: 'default', name: 'users_add', press: 'Add user' },
  { route: '/config?section=projects&entry=onett', variant: 'default', name: 'config_project_entry' },
  { route: '/config?section=projects&entry=onett', variant: 'default', name: 'config_project_entry_custom_default' },
  { route: '/config?section=projects&entry=onett', variant: 'default', name: 'config_project_advanced', press: 'Advanced' },
  { route: '/config?section=channels', variant: 'default', name: 'config_channels' },
  // Settings: the other Config views, a plain group, what a viewer sees, and the named confirmation.
  { route: '/config?section=limits', variant: 'default', name: 'config_limits' },
  { route: '/config?section=limits&find=timeout', variant: 'default', name: 'config_find' },
  { route: '/config?mode=setup', variant: 'default', name: 'config_setup' },
  { route: '/config?mode=yaml', variant: 'default', name: 'config_yaml' },
  { route: '/config?mode=secrets', variant: 'default', name: 'config_secrets' },
  { route: '/config?mode=visual', variant: 'viewer', name: 'config_readonly' },
  { route: '/agents', variant: 'viewer', name: 'agents_readonly' },
  { route: '/users', variant: 'default', name: 'users_remove', press: 'Remove' },
  // Extra shots for data shapes and empty states the plain routes do not show.
  { route: `/tasks/${d.IDS.gaveUpTask}`, variant: 'default', name: 'task_detail_gave_up' },
  { route: `/tasks/${d.IDS.gaveUpTask}`, variant: 'viewer', name: 'task_detail_gave_up_viewer' },
  { route: `/tasks/${d.IDS.cancelledTask}`, variant: 'default', name: 'task_detail_cancelled' },
  { route: `/tasks/${d.IDS.lastAttemptTask}`, variant: 'default', name: 'task_detail_last_attempt' },
  { route: `/tasks/${d.IDS.waitingTask}`, variant: 'default', name: 'task_detail_waiting' },
  { route: `/runs/${d.IDS.chatRun}`, variant: 'default' },
  // Run detail: how each run ended. The rate-limited scene answers /stats with a hold on its harness.
  { route: `/runs/${d.ENDING_IDS.denied}`, variant: 'default', name: 'run_ending_denied' },
  { route: `/runs/${d.ENDING_IDS.stalled}`, variant: 'default', name: 'run_ending_stalled' },
  { route: `/runs/${d.ENDING_IDS.rateLimited}`, variant: 'rateLimited', name: 'run_ending_rate_limited' },
  { route: `/runs/${d.ENDING_IDS.interrupted}`, variant: 'default', name: 'run_ending_interrupted' },
  { route: `/runs/${d.ENDING_IDS.cancelled}`, variant: 'default', name: 'run_ending_cancelled' },
  { route: `/runs/${d.ENDING_IDS.failedLong}`, variant: 'default', name: 'run_ending_failed_long' },
  { route: `/chat/${d.IDS.goalChat}`, variant: 'default' },
  { route: `/goals/${d.IDS.doneGoal}`, variant: 'default' },
  { route: '/', variant: 'oneProject', name: 'overview_one_project' },
  { route: '/', variant: 'overviewFresh', name: 'overview_fresh' },
  { route: '/', variant: 'overviewBusy', name: 'overview_busy' },
  { route: '/', variant: 'overviewPaused', name: 'overview_paused' },
  { route: '/', variant: 'overviewBad', name: 'overview_bad' },
  // onett does not answer: every GET but the sign-in state aborts. The loading scene never answers.
  { route: '/', variant: 'overviewDown', name: 'overview_down' },
  { route: '/', variant: 'overviewLoading', name: 'overview_loading' },
  // The Inbox: under load, the opened track, a stage's list, one problem's decision and Approvals.
  { route: '/', variant: 'overviewStress', name: 'inbox_stress' },
  { route: '/?track=1', variant: 'overviewBusy', name: 'inbox_track' },
  { route: '/?track=1', variant: 'overviewStress', name: 'inbox_track_stress' },
  // overviewBusy holds no task at CI; "run" is a stage with tasks in it.
  { route: '/?stage=run', variant: 'overviewBusy', name: 'inbox_stage_list' },
  { route: '/?need=blocked_tasks:onett:5b7d9e01', variant: 'overviewBad', name: 'inbox_problem' },
  { route: '/approvals', variant: 'overviewBusy', name: 'approvals_pending' },
  { route: '/approvals?scope=all', variant: 'default', name: 'approvals_all' },
  { route: '/tasks', variant: 'emptyTasks', name: 'tasks_empty' },
  // Tasks pages while onett does not answer: the first-load lines, not the raw "Failed to fetch".
  { route: '/tasks', variant: 'tasksDown', name: 'tasks_down' },
  { route: `/tasks/${d.IDS.task}`, variant: 'tasksDown', name: 'task_down' },
  { route: '/runs', variant: 'emptyRuns', name: 'runs_empty' },
  // Triggers: an issue trigger's page, the states the plain routes do not show, the phone's
  // second tab and the dialog.
  { route: `/triggers/${d.IDS.issueTrigger}`, variant: 'default' },
  { route: '/triggers', variant: 'emptyTriggers', name: 'triggers_empty' },
  { route: '/triggers', variant: 'viewer', name: 'triggers_readonly' },
  { route: `/triggers/${d.IDS.trigger}`, variant: 'viewer', name: 'trigger_readonly' },
  { route: '/triggers?tab=firings', variant: 'default', name: 'triggers_firings' },
  { route: '/triggers', variant: 'default', name: 'triggers_new', press: 'New trigger' },
  { route: '/triggers', variant: 'default', name: 'triggers_edit_schedule', press: 'Edit Weekday dependency check' },
  { route: '/triggers', variant: 'default', name: 'triggers_edit_issue', press: 'Edit Bug reports' },
  { route: '/projects?add=1', variant: 'default', name: 'projects_add_repository_picker' },
  { route: '/projects?add=1', variant: 'default', name: 'projects_add_policy_summary' },
  { route: '/projects?add=1', variant: 'default', name: 'projects_add_policy_picker' },
];

const fileName = (s: Scene) =>
  s.name ?? (s.route === '/' ? 'overview' : s.route.replace(/^\//, '').replace(/[^\w-]+/g, '_')).slice(0, 80);

test.describe.configure({ mode: 'parallel' });

for (const vp of VIEWPORTS) {
  for (const scheme of SCHEMES) {
    test.describe(`${vp.name}-${scheme}`, () => {
      test.use({
        viewport: { width: vp.width, height: vp.height },
        colorScheme: scheme,
        deviceScaleFactor: 1,
        timezoneId: 'UTC',
        locale: 'en-US',
        isMobile: vp.mobile,
        hasTouch: vp.mobile,
      });

      for (const scene of SCENES) {
        test(fileName(scene), async ({ page }) => {
          await page.clock.setFixedTime(new Date(d.FROZEN));
          await install(page, scene.variant);
          if (scene.name === 'config_project_entry_custom_default') {
            const config = structuredClone(d.configDocument);
            (config.document as Record<string, unknown>).policies = {
              default: { gates: { low: { merge: true }, medium: { merge: false }, high: { merge: false } } },
            };
            await page.route('**/api/v1/config/document', (route) => route.fulfill({
              status: 200, contentType: 'application/json', body: JSON.stringify(config),
            }));
          }
          if (scene.name === 'projects_add_policy_summary' || scene.name === 'projects_add_policy_picker') {
            const config = structuredClone(d.configDocument);
            (config.document as Record<string, unknown>).policies = {
              supervised: { gates: { low: { merge: true }, medium: { merge: true }, high: { merge: true } } },
            };
            await page.route('**/api/v1/config/document', (route) => route.fulfill({
              status: 200, contentType: 'application/json', body: JSON.stringify(config),
            }));
            const inspected = {
              name: 'pimlo', repo: 'bobbyrc/pimlo', github: true, private: true,
              copy: { ok: true, error: '' }, default_branch: 'main', branch_from: 'github',
              pull_requests: { ok: true, gh_user: 'bobbyrc', error: '' },
              guess: { setup: [{ name: 'npm ci', run: 'npm ci', from: 'package-lock.json' }], checks: [{ name: 'npm test', run: 'npm test', from: 'package.json' }], top_files: ['package.json'] },
              suggest: '',
            };
            const stream = [
              ...['copy', 'branch', 'pull_requests', 'guess'].map((name) => ({ step: { name, state: 'done' } })),
              { result: inspected },
            ].map((line) => JSON.stringify(line)).join('\n') + '\n';
            await page.route('**/api/v1/projects/inspect', (route) => route.fulfill({
              status: 200, contentType: 'application/x-ndjson', body: stream,
            }));
          }
          if (scene.route === '/config') {
            expect(d.configDocument.schema.fields?.map((field) => field.key)).toHaveLength(12);
          }
          await page.goto(scene.route);
          await page.locator('main.main').waitFor();
          if (scene.route === '/agents') await expect(page.getByText('Command found', { exact: true }).first()).toBeVisible();
          // The sidebar's connection light starts on "reconnecting…" until the mocked socket opens.
          await page.locator('.live.live-on').first().waitFor({ state: 'attached' });
          // Chat threads fetch each run's log after the conversation loads, so settle twice.
          // (Requests that never answer keep the network from going idle, so the loading scene skips this.)
          const loadingScene = scene.variant === 'overviewLoading' || scene.variant === 'deploysLoading';
          const idle = !loadingScene;
          if (idle) await page.waitForLoadState('networkidle');
          await page.waitForTimeout(400);
          if (idle) await page.waitForLoadState('networkidle');
          // Fully loaded: no "Loading…" text and no chat skeleton.
          // The overview_loading scene is the one place that text is the point.
          if (loadingScene && process.env.SHOTS_BASELINE !== '1') await expect(page.getByText(/Loading/).first()).toBeVisible();
          else if (!loadingScene) await expect(page.getByText(/Loading/)).toHaveCount(0);
          if (scene.variant === 'deploysError') await expect(page.getByText('Could not load deploys.')).toBeVisible();
          await expect(page.locator('.chat-skel')).toHaveCount(0);
          if (scene.press) {
            await page.getByRole('button', { name: scene.press, exact: true }).first().click();
            if (scene.name === 'config_project_advanced') {
              await expect(page.getByText(/Leave blank to let onett keep its own copy/)).toBeVisible();
              await expect(page.getByText(/detached HEAD/)).toBeVisible();
            } else if (scene.name === 'users_add') {
              await page.locator('form.users-add').waitFor();
              const role = page.locator('form.users-add select');
              await expect(role).toHaveValue('operator');
              await expect(role.locator('option').first()).toHaveAttribute('value', 'viewer');
              await expect(role.locator('option').first()).toHaveText('Viewer');
              await expect(role.locator('option').nth(1)).toHaveAttribute('value', 'operator');
              await expect(role.locator('option').nth(1)).toHaveText('Operator');
              await expect(role.locator('option').nth(2)).toHaveAttribute('value', 'owner');
              await expect(role.locator('option').nth(2)).toHaveText('Owner');
              await expect(page.locator('form.users-add .field-hint').nth(1)).toHaveText('Operator — also approves merges, retries and cancels tasks, chats');
              await role.selectOption('viewer');
              await expect(page.locator('form.users-add .field-hint').nth(1)).toHaveText('Viewer — reads operational data and can change their own password');
              await role.selectOption('operator');
              await expect(page.locator('form.users-add input[name="password"]')).toHaveAttribute('type', 'password');
              await expect(page.getByText('At least 12 characters.')).toBeVisible();
            }
            else await page.getByRole('dialog').waitFor();
          }
          if (scene.name === 'projects_add_policy_summary' || scene.name === 'projects_add_policy_picker') {
            await page.getByRole('textbox', { name: 'Repository', exact: true }).fill('bobbyrc/pimlo');
            await page.getByRole('button', { name: 'Check', exact: true }).click();
            await expect(page.getByText('supervised · Custom policy.')).toBeVisible();
            await expect(page.getByText(/Review its risk gates in Policies/).first()).toBeVisible();
            if (scene.name === 'projects_add_policy_picker') {
              await page.locator('details.ap-adv > summary').click();
              const picker = page.getByRole('combobox', { name: 'Who merges', exact: true });
              await expect(picker).toHaveValue('supervised');
              await expect(picker.locator('option[value="supervised"]')).toHaveText('supervised · Custom policy');
              await picker.scrollIntoViewIfNeeded();
            } else {
              await page.locator('.ap-policy').scrollIntoViewIfNeeded();
            }
          }
          if (scene.name === 'config_project_entry' || scene.route === '/config') {
            await expect(page.locator('.project-entry')).toHaveCount(2);
            await expect(page.getByText('bobbyrc/onett · main · All risk levels can merge automatically · Run a command · 1 check')).toBeVisible();
            if (vp.mobile) await expect(page.getByRole('combobox', { name: 'Settings group' })).toBeVisible();
          }
          if (scene.name === 'config_project_entry_custom_default') {
            await expect(page.locator('.project-entry').first()).toContainText('default · Custom policy');
            await expect(page.locator('#config-entry-onett .config-field-help').nth(2)).toContainText('Projects without a policy use default · Custom policy.');
          }
          if (scene.name === 'projects_add_repository_picker') {
            await expect(page.getByRole('dialog', { name: 'Add project' })).toBeVisible();
            await expect(page.getByRole('button', { name: /bobbyrc\/retro-diffusion/ })).toBeVisible();
            await expect(page.getByText('added as home-lab')).toBeVisible();
          }
          if (scene.name === 'config_channels') {
            await expect(page.getByText('Setting up Telegram, Discord or ntfy? The Setup tab does it step by step, token included.')).toBeVisible();
            await expect(page.getByText('Telegram channel', { exact: true })).toBeVisible();
            await expect(page.getByText('Discord channel', { exact: true })).toBeVisible();
            await expect(page.getByText('ntfy notifier', { exact: true })).toBeVisible();
            await expect(page.getByText('Log notifier', { exact: true })).toBeVisible();
            await expect(page.getByRole('button', { name: 'Add channel', exact: true })).toHaveCount(1);
            await expect(page.getByRole('button', { name: 'Add allowed user id', exact: true })).toHaveCount(2);
            await expect(page.getByRole('button', { name: 'Add notifier', exact: true })).toHaveCount(1);
            await expect(page.locator('input[type="password"]')).toHaveCount(0);
            expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(vp.width);
            await page.getByRole('button', { name: 'Open Setup', exact: true }).click();
            await expect(page).toHaveURL(/mode=setup/);
            await expect(page.getByRole('group', { name: 'Setup flow' })).toBeVisible();
            await expect(page.getByRole('button', { name: 'Telegram', exact: true })).toBeVisible();
            await expect(page.getByRole('button', { name: 'Discord', exact: true })).toBeVisible();
            await expect(page.getByRole('button', { name: 'ntfy', exact: true })).toBeVisible();
            await page.getByRole('button', { name: 'Visual', exact: true }).click();
            await expect(page).not.toHaveURL(/mode=setup/);
            await expect(page.getByRole('button', { name: 'Open Setup', exact: true })).toBeVisible();
          }
          await page.addStyleTag({
            content: '*,*::before,*::after{animation:none!important;transition:none!important;caret-color:transparent!important;scroll-behavior:auto!important}',
          });
          // Chat threads open at the bottom; make sure of it before the shot.
          if (scene.route.startsWith('/chat')) {
            await page.evaluate(() => {
              for (const el of document.querySelectorAll<HTMLElement>('*')) {
                if (el.scrollHeight > el.clientHeight + 1 && /(auto|scroll)/.test(getComputedStyle(el).overflowY)) el.scrollTop = el.scrollHeight;
              }
            });
            await page.waitForTimeout(300);
            // The message rail marks the message at the reading line, and moves that mark from an
            // IntersectionObserver callback that can run late on a busy machine (it was the one
            // pixel difference between runs). Wait until the mark agrees with the scroll position.
            await page.waitForFunction(() => {
              const rows = [...document.querySelectorAll('.tr-row-you')];
              const ticks = [...document.querySelectorAll('.msg-tick')];
              if (rows.length < 2 || !ticks.length) return true;
              let want = 0;
              rows.forEach((r, i) => {
                if (r.getBoundingClientRect().top <= window.innerHeight * 0.4) want = i;
              });
              return ticks[want]?.classList.contains('current') ?? false;
            });
          }
          // Let images (the chat attachment) finish decoding.
          await page.waitForFunction(() => [...document.images].every((i) => i.complete));
          mkdirSync(OUT, { recursive: true });
          // A few pixels of anti-aliasing can still settle after the first paint, so shoot until
          // two consecutive frames are byte-identical.
          const shoot = () => page.screenshot({ animations: 'disabled', fullPage: FULL });
          let png = await shoot();
          for (let i = 0; i < 8; i++) {
            await page.waitForTimeout(150);
            const next = await shoot();
            if (next.equals(png)) break;
            png = next;
          }
          writeFileSync(`${OUT}/${fileName(scene)}-${vp.name}-${scheme}.png`, png);
          if (scene.name === 'users_add') {
            await page.getByLabel('Username').fill('new-viewer');
            await page.locator('form.users-add select').selectOption('viewer');
            await page.getByLabel('Password').fill('twelve chars!');
            await page.getByRole('button', { name: 'Create user' }).click();
            await expect(page.getByText('new-viewer', { exact: true })).toBeVisible();
            await expect(page.getByLabel('Role for new-viewer')).toHaveValue('viewer');
          }
        });
      }
    });
  }
}
