// Frame-rate check for the Inbox's opened track (not part of CI). Run `npm run build` first, then
// `node scripts/line-perf.mjs` from web/. It serves the built UI with `vite preview` on a free port,
// mocks the API in the browser, opens /?track=1 at 1440x900 and, for 10 seconds, moves 6 random
// tasks one status along every 400 ms (and tells the page through the live stream, so it refetches)
// while a requestAnimationFrame loop records every frame. Exits 1 under 55 fps on average or when
// more than 5% of frames take over 20 ms. Headless Chromium caps at 60 fps.
import { chromium } from '@playwright/test';
import { spawn } from 'node:child_process';
import net from 'node:net';

const RUN_MS = 10_000;
const STEP_MS = 400;
const FLOW = ['queued', 'running', 'review', 'awaiting_approval', 'merged', 'deploying', 'done'];
const PROJECTS = ['onett', 'widgets', 'home-lab', 'dotfiles'];

const freePort = () =>
  new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.once('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });

const now = new Date().toISOString();
const tasks = Array.from({ length: 30 }, (_, i) => ({
  id: `01PERF${String(i).padStart(20, '0')}`,
  project: PROJECTS[i % 4],
  kind: 'feature',
  title: `Perf task ${i + 1}`,
  body: '',
  role: 'senior-engineer',
  status: FLOW[i % 6],
  priority: 2,
  risk: 'low',
  source: 'api',
  attempts: 1,
  max_attempts: 3,
  created_at: now,
  updated_at: now,
  ...(i % 6 >= 3 ? { pr_number: 100 + i } : {}),
}));
const projects = PROJECTS.map((name) => ({
  name, repo: `acme/${name}`, path: `/tmp/${name}`, default_branch: 'main', policy: 'default', deploy: null,
  observe: [], paused: false, paused_by: '', counts: { queued: 0, running: 0, review: 0, awaiting_approval: 0, blocked: 0 },
}));
const stats = {
  tasks_by_status: {}, active_runs: 0, approvals_pending: 0, cost_today_usd: 0, subscription_cost_today_usd: 0, paused: false,
  pause: null, preflight: [], holds: [], owner_unreachable: false, blocked_goals: [], awaiting_owner: 0,
};
const owner = { username: 'perf', role: 'owner', created_at: now, updated_at: now };

function body(path, query) {
  const [head, a] = path.split('/').filter(Boolean);
  switch (head) {
    case 'auth': return a === 'state' ? { setup_required: false, user: owner } : undefined;
    case 'stats': return stats;
    case 'control': return { paused: false, pause: null };
    case 'projects': return projects;
    case 'secrets': return { secrets: [] };
    case 'tasks': {
      if (a) return undefined;
      const want = query.get('status')?.split(',').filter(Boolean);
      return want?.length ? tasks.filter((t) => want.includes(t.status)) : tasks;
    }
    default: return [];
  }
}

const port = await freePort();
const server = spawn(process.execPath, ['node_modules/vite/bin/vite.js', 'preview', '--host', '127.0.0.1', '--port', String(port), '--strictPort'], { stdio: 'ignore' });
const stop = () => { if (server.exitCode === null) process.kill(server.pid); };
process.on('exit', stop);

let exit = 1;
let browser;
try {
  for (let i = 0; ; i++) {
    try { if ((await fetch(`http://127.0.0.1:${port}/`)).ok) break; } catch { /* not up yet */ }
    if (i > 100) throw new Error('vite preview did not start');
    await new Promise((r) => setTimeout(r, 100));
  }
  browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await page.route('**/api/v1/**', (route) => {
    const url = new URL(route.request().url());
    const out = route.request().method() === 'GET' ? body(url.pathname.replace(/^\/api\/v1/, ''), url.searchParams) : undefined;
    return route.fulfill({ status: out === undefined ? 404 : 200, contentType: 'application/json', body: JSON.stringify(out ?? { error: 'not mocked' }) });
  });
  let socket;
  let taskReads = 0;
  page.on('request', (r) => { if (/\/api\/v1\/tasks\?/.test(r.url())) taskReads++; });
  await page.routeWebSocket(/\/api\/v1\/ws/, (ws) => { socket = ws; });
  await page.goto(`http://127.0.0.1:${port}/?track=1`);
  await page.waitForFunction(() => document.querySelectorAll('.tk').length >= 30, null, { timeout: 15_000 });
  await page.evaluate(() => {
    window.__frames = [];
    let last = performance.now();
    const tick = (t) => { window.__frames.push(t - last); last = t; window.__raf = requestAnimationFrame(tick); };
    window.__raf = requestAnimationFrame(tick);
  });
  let id = 1;
  const end = Date.now() + RUN_MS;
  while (Date.now() < end) {
    for (const t of [...tasks].sort(() => Math.random() - 0.5).slice(0, 6)) {
      t.status = FLOW[(FLOW.indexOf(t.status) + 1) % FLOW.length];
      t.updated_at = new Date().toISOString();
      // The stream tells the page the task changed; the page refetches its lists.
      socket?.send(JSON.stringify({ kind: 'event', event: { id: id++, time: t.updated_at, type: 'task.updated', message: '', project: t.project, task_id: t.id } }));
    }
    await new Promise((r) => setTimeout(r, STEP_MS));
  }
  const frames = (await page.evaluate(() => { cancelAnimationFrame(window.__raf); return window.__frames; })).slice(1);
  const sorted = [...frames].sort((a, b) => a - b);
  const pct = (p) => sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))];
  const total = frames.reduce((s, f) => s + f, 0);
  const fps = (frames.length / total) * 1000;
  const over20 = frames.filter((f) => f > 20).length;
  const over33 = frames.filter((f) => f > 33).length;
  console.log(`frames ${frames.length}, average ${fps.toFixed(1)} fps, p95 ${pct(95).toFixed(1)} ms, p99 ${pct(99).toFixed(1)} ms, over 20 ms: ${over20} (${((over20 / frames.length) * 100).toFixed(1)}%), over 33 ms: ${over33}`);
  console.log(`refresh by: stream event (task.updated over the mocked WebSocket); socket ${socket ? 'connected' : 'NOT connected'}; task list reads ${taskReads}`);
  exit = fps >= 55 && over20 / frames.length <= 0.05 ? 0 : 1;
  if (exit) console.log('FAIL: under 55 fps on average, or more than 5% of frames over 20 ms');
} catch (err) {
  console.error(err);
} finally {
  await browser?.close();
  stop();
}
process.exit(exit);
