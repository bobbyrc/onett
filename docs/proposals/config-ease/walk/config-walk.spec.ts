// Config ease audit walk (docs/proposals/config-ease/audit.md). Drives each common config job
// against the in-browser mock with the real config schema and a dogfood-like onett.yaml, and
// shoots each step at desktop and phone width into e2e-results/walk/.
import { test, type Page } from '@playwright/test';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { mockBackend } from './mock';
import * as d from './page-fixtures';

const OUT = 'e2e-results/walk';
const real = JSON.parse(readFileSync('e2e/config-walk-schema.json', 'utf8'));
const PATH = '/Users/owner/.config/onett/onett.yaml';
const DOC = {
  server: { addr: '127.0.0.1:7777', data_dir: '/Users/owner/.local/share/onett' },
  limits: { max_concurrent_runs: 2, max_runs_per_project: 2, stall_timeout: '15m', run_timeout: '90m', max_attempts: 3, daily_budget_usd: 25 },
  harnesses: { claude: { type: 'claude-code', claude: { full_access: true } } },
  routing: { feature: 'senior-engineer' },
  policies: { default: { require_checks: true, extra_rules: [{ risk: 'high', reason: 'release pipeline', paths: ['deploy/**'] }] } },
  projects: {
    onett: {
      repo: 'bobbyrc/onett',
      default_branch: 'main',
      env: { GOFLAGS: '-mod=readonly', GOPROXY: 'off' },
      instructions: 'Read README.md first. Run go vet and go test before reporting success.\n',
      deploy: { type: 'command', options: { deploy: './deploy.sh "$ONETT_REF"', rollback: './deploy.sh "$ONETT_ROLLBACK_REF"', timeout: '10m' }, health_url: 'http://127.0.0.1:7798/api/v1/health', verify_for: '2m' },
      observe: [{ name: 'sentry', type: 'sentry', options: { org: 'acme', project: 'onett', token_env: 'SENTRY_AUTH_TOKEN' } }],
      checks: [{ name: 'go vet', run: 'go vet ./...' }],
      loops: { issue_intake: { enabled: true, every: '1m' } },
    },
    'home-lab': { repo: 'bobbyrc/home-lab', default_branch: 'main', policy: 'default' },
  },
  notify: [{ type: 'log' }],
};
const AGENTS = [
  ['chief-of-staff', 'Chief of Staff', 'claude', 'claude-code', 'opus', 'Turns what you ask for into goals and tasks for the other roles; never edits code.', ['chat']],
  ['senior-engineer', 'Senior Engineer', 'codex', 'codex', '', 'Writes and tests the code change for a feature, bug fix, issue or chore.', ['feature', 'bugfix', 'chore', 'issue']],
  ['code-reviewer', 'Code Reviewer', 'claude', 'claude-code', 'sonnet', 'Reads each pull request cold for defects, missing tests and risk.', ['review']],
  ['tech-lead', 'Tech Lead', 'claude', 'claude-code', 'sonnet', 'Answers questions about the codebase and triages bug reports.', ['question']],
].map(([name, title, harness, type, model, description, kinds]) => ({
  name: name as string, title: title as string, origin: 'builtin', disabled: false, harness: harness as string, harness_type: type as string,
  harness_cli_found: true, model: model as string, effort: '', prompt: `builtin:${name}`, prompt_text: `You are the ${title}.`, prompt_updates: true,
  description: description as string, args: [], kinds: kinds as string[], uses: [],
}));

type Scene = { name: string; route: string; full?: boolean; steps?: (page: Page) => Promise<void>; patch?: { status: number; body: unknown } };

async function install(page: Page, scene: Scene) {
  await mockBackend(page);
  await page.route('**/api/v1/**', async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname.replace(/^\/api\/v1/, '');
    const json = (body: unknown, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
    if (req.method() !== 'GET') {
      if (path === '/config/document' && scene.patch) return json(scene.patch.body, scene.patch.status);
      if (path === '/config/document') return json({ version: 'v2', restart_required: [] });
      return route.fallback();
    }
    if (path === '/auth/state') return json({ setup_required: false, user: d.owner });
    if (path === '/config/document') return json({ path: PATH, version: 'v1', document: DOC, ...real });
    if (path === '/config') return json({ ...d.config, path: PATH, harnesses: { claude: { type: 'claude-code' }, codex: { type: 'codex' } }, projects: { onett: { name: 'onett', repo: 'bobbyrc/onett', default_branch: 'main', policy: 'default' }, 'home-lab': { name: 'home-lab', repo: 'bobbyrc/home-lab', default_branch: 'main', policy: 'default' } } });
    if (path === '/agents') return json(AGENTS);
    if (path === '/secrets') return json({ secrets: [
      { name: 'SENTRY_AUTH_TOKEN', set: true, source: 'file', referenced_by: ['projects.onett.observe[0].options.token_env'] },
      { name: 'TELEGRAM_BOT_TOKEN', set: false, source: '', referenced_by: [] },
    ] });
    if (path === '/users') return json(d.users);
    if (path === '/loops') return json(d.loops);
    if (path === '/projects') return json(d.projects);
    if (path === '/stats') return json(d.stats);
    if (path === '/triggers') return json(d.triggers);
    if (path === '/trigger-firings') return json(d.triggerFirings);
    if (path === '/problems') return json(d.problems);
    if (path === '/approvals') return json(d.approvals);
    if (path === '/tasks') return json(d.tasks);
    if (path === '/runs') return json(d.runs);
    if (path === '/events') return json(d.events);
    if (path === '/deployments') return json(d.deployments);
    return route.fallback();
  });
}

const click = (name: string | RegExp) => async (page: Page) => {
  await page.getByRole('button', { name, exact: typeof name === 'string' }).first().click();
};

const SCENES: Scene[] = [
  // Job 1: switch a role's harness, model and effort.
  { name: 'j1-agents', route: '/agents' },
  { name: 'j1-agent-edit', route: '/agents', full: true, steps: async (p) => {
    await p.locator('.card', { hasText: 'Chief of Staff' }).getByRole('button', { name: 'Edit' }).click();
    await p.locator('form').first().scrollIntoViewIfNeeded();
  } },
  { name: 'j1-config-agents', route: '/config?section=agents', full: true },
  // Job 2: projects.
  { name: 'j2-projects', route: '/projects' },
  { name: 'j2-project-config', route: '/config?section=projects&entry=onett', full: true },
  // Job 3: notifications and channels.
  { name: 'j3-setup', route: '/config?mode=setup', full: true },
  { name: 'j3-channels', route: '/config?section=channels', full: true },
  // Job 4: limits and policy.
  { name: 'j4-limits', route: '/config?section=limits', full: true },
  { name: 'j4-policies', route: '/config?section=policies', full: true },
  // Job 5: secrets.
  { name: 'j5-secrets', route: '/config?mode=secrets', full: true },
  // Job 6: users.
  { name: 'j6-users', route: '/users', full: true },
  // Job 7: loops and triggers.
  { name: 'j7-loops', route: '/loops', full: true },
  { name: 'j7-config-loops', route: '/config?section=loops', full: true },
  // Nav and entry points.
  { name: 'nav-config', route: '/config' },
  { name: 'j2-project-config-top', route: '/config?section=projects&entry=onett' },
  { name: 'j1-add-harness', route: '/config?section=agents', steps: async (p) => {
    await p.getByPlaceholder('harness name').fill('codex-chat');
    await p.getByRole('button', { name: 'Add harness' }).click();
    await p.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  } },
  { name: 'j2-add-project', route: '/projects?add=1' },
  { name: 'j3-setup-telegram', route: '/config?mode=setup', full: true, steps: async (p) => {
    const b = p.getByRole('button', { name: /Telegram/ }).first();
    if (await b.count()) await b.click();
  } },
  { name: 'j4-save-bar', route: '/config?section=limits', steps: async (p) => {
    const box = p.getByRole('spinbutton').first();
    await box.fill('4');
  } },
  { name: 'j4-save-saved', route: '/config?section=limits', patch: { status: 200, body: { version: 'v2', restart_required: ['server.addr'] } }, steps: async (p) => {
    await p.getByRole('spinbutton').first().fill('4');
    await p.getByRole('button', { name: 'Save', exact: true }).click();
  } },
  { name: 'j4-save-error', route: '/config?section=limits', patch: { status: 422, body: { error: 'invalid config', problems: [{ path: 'limits.max_concurrent_runs', message: 'must be at least 1' }] } }, steps: async (p) => {
    await p.getByRole('spinbutton').first().fill('0');
    await p.getByRole('button', { name: 'Save', exact: true }).click();
  } },
  { name: 'j6-add-user', route: '/users', steps: click('Add user') },
];

const VIEWPORTS = [
  { name: 'desktop', width: 1440, height: 900, mobile: false },
  { name: 'phone', width: 390, height: 844, mobile: true },
] as const;

test.describe.configure({ mode: 'parallel' });
for (const vp of VIEWPORTS) {
  test.describe(vp.name, () => {
    test.use({ viewport: { width: vp.width, height: vp.height }, colorScheme: 'light', deviceScaleFactor: 1, timezoneId: 'UTC', locale: 'en-US', isMobile: vp.mobile, hasTouch: vp.mobile });
    for (const scene of SCENES) {
      test(scene.name, async ({ page }) => {
        await page.clock.setFixedTime(new Date(d.FROZEN));
        await install(page, scene);
        await page.goto(scene.route);
        await page.locator('main.main').waitFor();
        await page.waitForLoadState('networkidle');
        await page.waitForTimeout(300);
        if (scene.steps) {
          await scene.steps(page);
          await page.waitForLoadState('networkidle');
          await page.waitForTimeout(300);
        }
        await page.addStyleTag({ content: '*,*::before,*::after{animation:none!important;transition:none!important;caret-color:transparent!important}' });
        mkdirSync(OUT, { recursive: true });
        const h = await page.evaluate(() => document.documentElement.scrollHeight);
        const heads = await page.evaluate(() => [...document.querySelectorAll('main h1,main h2,main h3,main legend')].map((e) => e.textContent?.trim()).slice(0, 80).join(' | '));
        writeFileSync(`${OUT}/${scene.name}-${vp.name}.txt`, `height=${h}\n${heads}\n`);
        writeFileSync(`${OUT}/${scene.name}-${vp.name}.png`, await page.screenshot({ fullPage: !!scene.full }));
      });
    }
  });
}
