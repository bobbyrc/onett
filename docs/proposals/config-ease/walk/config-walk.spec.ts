// Config ease audit walk (docs/proposals/config-ease/audit.md). Drives each common config job
// against the in-browser mock with the real config schema and a dogfood-like onett.yaml, and
// shoots each step at desktop and phone width into e2e-results/walk/.
import { expect, test, type Page } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { mockBackend } from './mock';
import type { ConfigChange, User } from '../src/types';
import * as d from './page-fixtures';

const OUT = 'e2e-results/walk';
const schema = JSON.parse(readFileSync('e2e/config-walk-schema.json', 'utf8'));
const PATH = '/Users/owner/.config/onett/onett.yaml';
const DOC = {
  server: { addr: '127.0.0.1:7777', data_dir: '/Users/owner/.local/share/onett' },
  limits: { max_concurrent_runs: 2, max_runs_per_project: 2, stall_timeout: '15m', run_timeout: '90m', max_attempts: 3, daily_budget_usd: 25 },
  self_project: 'onett',
  harnesses: { claude: { type: 'claude-code', claude: { full_access: true } } },
  routing: { feature: 'senior-engineer' },
  policies: { default: { require_checks: true, gates: { high: { auto_merge: true, require_review: true, require_ci: true } }, extra_rules: [{ risk: 'high', reason: 'release pipeline', paths: ['deploy/**'] }] } },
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

type Scene = {
  name: string;
  route: string;
  full?: boolean;
  steps?: (page: Page, capture: (name: string) => Promise<void>) => Promise<void>;
};

async function install(page: Page) {
  let doc = structuredClone(DOC);
  let document = doc as unknown as Record<string, unknown>;
  let revision = 1;
  let projects = d.projects.filter((p) => p.name in doc.projects);
  const users: User[] = d.users.map((user) => ({ ...user }));
  let triggers = structuredClone(d.triggers);
  const secrets = new Map([['SENTRY_AUTH_TOKEN', false]]);
  const name = 'audit-demo';
  const repo = 'example-org/audit-demo';
  const version = () => String(revision);
  const saved = (restart_required: string[] = []) => ({ version: version(), restart_required });

  await mockBackend(page);
  await page.route('**/api/v1/**', async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname.replace(/^\/api\/v1/, '');
    const json = (body: unknown, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
    if (req.method() !== 'GET') {
      if (path === '/projects/inspect') {
        const result = { repo, name, github: true, private: false, copy: { ok: true, error: '' },
          default_branch: 'main', branch_from: 'github', pull_requests: { ok: true, gh_user: 'owner', error: '' },
          guess: { setup: [], checks: [], top_files: ['README.md'] }, suggest: '' };
        const lines = ['copy', 'branch', 'pull_requests', 'guess'].map((step) =>
          JSON.stringify({ step: { name: step, state: 'done' } }));
        return route.fulfill({ contentType: 'application/x-ndjson', body: [...lines, JSON.stringify({ result })].join('\n') + '\n' });
      }
      if (path === '/projects') {
        const body = req.postDataJSON();
        const { branch, policy, instructions, setup, checks } = body;
        const project = { name, repo, default_branch: branch || 'main', policy: policy || 'default' };
        Object.assign(doc.projects, { [name]: { ...project, instructions, setup, checks } });
        const view = {
          ...projects[0], ...project, deploy: null, observe: [], paused: false,
          counts: { queued: 0, running: 0, review: 0, awaiting_approval: 0, blocked: 0 },
        };
        projects = [...projects, view];
        revision++;
        return json({ ...view, ...saved() });
      }
      if (path.startsWith('/projects/') && req.method() === 'DELETE') {
        const project = path.split('/')[2];
        delete (doc.projects as Record<string, unknown>)[project];
        projects = projects.filter((p) => p.name !== project);
        revision++;
        return json(saved());
      }
      if (path === '/config/document') {
        const { changes, version: base } = req.postDataJSON() as { changes: ConfigChange[]; version: string };
        expect(base).toBe(version());
        const next = structuredClone(document);
        for (const change of changes) {
          let parent = next;
          for (const key of change.path.slice(0, -1)) parent = (parent[key] ??= {}) as Record<string, unknown>;
          const key = change.path.at(-1)!;
          if (change.op === 'set') parent[key] = change.value;
          else delete parent[key];
        }
        let restart: string[] = [];
        if (changes.some((c) => c.path[0] === 'server' || c.path[0] === 'limits')) {
          const feedback = saveFeedback(document, next);
          if (feedback.problems) return json({ error: 'the config is not valid', problems: feedback.problems }, 422);
          restart = feedback.restart_required ?? [];
        }
        document = next;
        doc = next as unknown as typeof DOC;
        revision++;
        return json(saved(restart));
      }
      if (path.startsWith('/secrets/')) {
        const key = path.split('/').at(-1)!;
        secrets.set(key, true);
        return json({ name: key, set: true, shadowed: false });
      }
      if (path === '/channels/test' || path === '/notify/test') {
        const entries = document[path.split('/')[1]] as unknown[] | undefined;
        expect(entries?.[req.postDataJSON().index]).toBeDefined();
        return json({ ok: true });
      }
      if (path === '/users') {
        const { username, role } = req.postDataJSON();
        const user: User = { username, role, created_at: d.FROZEN, updated_at: d.FROZEN };
        users.push(user);
        return json(user, 201);
      }
      if (path.endsWith('/role') && path.startsWith('/users/')) {
        const user = users.find((u) => u.username === path.split('/')[2])!;
        user.role = req.postDataJSON().role;
        return json(user);
      }
      if (path.startsWith('/triggers/') && req.method() === 'PATCH') {
        const id = path.split('/')[2];
        const patch = req.postDataJSON();
        triggers = triggers.map((t) => {
          if (t.id !== id) return t;
          const saved = { ...t, ...patch };
          if (saved.name === 'Friday release notes' && saved.cron === '0 15 * * 5') {
            // The fixture clock is on Thursday, and the rule uses New York time.
            saved.next_run_at = saved.enabled ? '2026-11-06T20:00:00Z' : undefined;
          }
          return saved;
        });
        return json(triggers.find((t) => t.id === id));
      }
      return route.fallback();
    }
    if (path === '/auth/state') return json({ setup_required: false, user: d.owner });
    if (path === '/github/repos') return json({ gh: { signed_in: true, user: 'owner', host: 'fixture' }, repos: [
      { full_name: repo, private: false, description: 'Sample repository', default_branch: 'main', pushed_at: d.FROZEN, project: null },
    ] });
    if (path === '/config/document') return json({ path: PATH, version: version(), document: doc, ...schema });
    const harnesses: Record<string, { type: string }> = { codex: { type: 'codex' }, ...doc.harnesses };
    if (path === '/config') return json({ ...d.config, path: PATH, harnesses, projects: doc.projects });
    if (path === '/agents') {
      const entries = document.agents as Record<string, { harness?: string }> | undefined;
      return json(AGENTS.map((agent) => {
        const entry = entries?.[agent.name];
        const harness = entry?.harness ?? agent.harness;
        return { ...agent, ...entry, harness_type: harnesses[harness]?.type ?? agent.harness_type };
      }));
    }
    if (path === '/secrets') return json({ secrets: [...secrets].map(([name, set]) => ({
      name, set, source: set ? 'file' : '', referenced_by: name === 'SENTRY_AUTH_TOKEN' ? ['projects.onett.observe[0].options.token_env'] : [],
    })) });
    if (path === '/users') return json(users);
    if (path === '/loops') return json(preview(document).loops);
    if (path === '/projects') return json(projects);
    if (path === '/triggers') return json(triggers);
    if (path === '/stats') return json(d.stats);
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

type Preview = {
  loops: import('../src/types').LoopView[];
  high_risk: { auto_merge: boolean; require_approval: boolean; require_review: boolean; require_ci: boolean };
};

// The local preview needs no deployer, observer, provider token or executable harness.
function preview(document: Record<string, unknown>): Preview {
  const projects = Object.fromEntries(Object.entries(document.projects as Record<string, Record<string, unknown>>)
    .map(([name, { repo, default_branch, policy, loops }]) => [name, { repo, default_branch, policy, loops }]));
  return JSON.parse(execFileSync('e2e-results/config-walk-preview', ['preview'], {
    input: JSON.stringify({ projects, policies: document.policies, loops: document.loops, self_project: document.self_project }),
    encoding: 'utf8',
  }));
}

function saveFeedback(before: Record<string, unknown>, after: Record<string, unknown>): {
  restart_required?: string[]; problems?: { path: string; message: string }[];
} {
  const settings = ({ server, limits }: Record<string, unknown>) => ({ server, limits });
  return JSON.parse(execFileSync('e2e-results/config-walk-preview', ['save-feedback'], {
    input: JSON.stringify({ before: settings(before), after: settings(after) }),
    encoding: 'utf8',
  }));
}

async function readPreview(page: Page) {
  const response = await page.evaluate(async () => {
    const res = await fetch('/api/v1/config/document');
    return res.json();
  });
  return preview(response.document);
}

const click = (name: string | RegExp) => async (page: Page) => {
  await page.getByRole('button', { name, exact: typeof name === 'string' }).first().click();
};

function configField(page: Page, path: string) {
  return page.locator('.config-field').filter({ has: page.getByText(path, { exact: true }) });
}

async function saveConfig(p: Page) {
  await click('Save')(p);
  await expect(p.getByText('Saved and reloaded.', { exact: true })).toBeVisible();
}

async function saveAndReopenChiefOfStaff(p: Page, harness: string, model: string, effort: string) {
  const role = p.locator('.agent-card', { has: p.getByRole('heading', { name: 'Chief of Staff', exact: true }) });
  const edit = role.getByRole('button', { name: 'Edit', exact: true });
  const editor = p.getByRole('form', { name: 'Edit chief-of-staff' });
  const harnessInput = editor.getByRole('combobox', { name: 'Harness', exact: true });
  const modelInput = editor.getByRole('combobox', { name: 'Model', exact: true });
  const effortInput = editor.getByRole('combobox', { name: 'Effort', exact: true });
  await expect(role.locator('.agent-runs-with')).toHaveText('claude (claude-code) · opus');
  await edit.click();
  await harnessInput.selectOption(harness);
  await modelInput.fill(model);
  await effortInput.selectOption(effort);
  await editor.getByRole('button', { name: 'Save agent', exact: true }).click();
  await expect(editor).toBeHidden();
  await expect(role.locator('.agent-runs-with')).toHaveText(`${harness} (codex) · ${model}`);
  await expect(role.getByText('Effort', { exact: true }).locator('+ dd')).toHaveText(effort);

  await p.reload();
  await edit.click();
  await expect(harnessInput).toHaveValue(harness);
  await expect(modelInput).toHaveValue(model);
  await expect(effortInput).toHaveValue(effort);
  await harnessInput.scrollIntoViewIfNeeded();
}

async function addProject(p: Page) {
  await click('Add project')(p);
  await p.getByRole('textbox', { name: 'Repository', exact: true }).fill('example-org/audit-demo');
  await click('Check')(p);
  await p.getByRole('radio', { name: /^No setup or checks/ }).check();
  await click('Add audit-demo')(p);
}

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
  ...([
    { name: 'j4-save-saved', key: 'max_concurrent_runs', role: 'spinbutton', before: '2', after: '4' },
    { name: 'j4-timeout-saved', key: 'run_timeout', role: 'textbox', before: '90m', after: '2h' },
    { name: 'j4-budget-saved', key: 'daily_budget_usd', role: 'spinbutton', before: '25', after: '42.5' },
  ] as const).map(({ name, key, role, before, after }): Scene => ({
    name, route: '/config?section=limits', steps: async (p) => {
      const input = configField(p, `limits.${key}`).getByRole(role);
      await expect(input).toHaveValue(before);
      await input.fill(after);
      await saveConfig(p);
      await expect(p.getByRole('button', { name: 'Restart now' })).toHaveCount(0);
      await p.reload();
      await expect(input).toHaveValue(after);
      await input.scrollIntoViewIfNeeded();
    },
  })),
  { name: 'j4-save-error', route: '/config?section=limits', steps: async (p) => {
    await p.getByRole('spinbutton').first().fill('-1');
    await click('Save')(p);
    await expect(p.getByText('must be greater than 0', { exact: false }).first()).toBeVisible();
  } },
  { name: 'j1-role-existing-reopened', route: '/agents', steps: async (p) => {
    await saveAndReopenChiefOfStaff(p, 'codex', 'gpt-6.2-sol', 'medium');
  } },
  { name: 'j1-role-saved', route: '/config?section=agents', steps: async (p, capture) => {
    await p.getByPlaceholder('harness name').fill('codex-chat');
    await click('Add harness')(p);
    const card = p.getByText('codex-chat', { exact: true }).locator('..').locator('..');
    await card.getByRole('combobox', { name: /^Type/ }).selectOption('codex');
    const appServer = card.getByRole('checkbox', { name: /^App server/ });
    await appServer.check();
    await saveConfig(p);
    await p.reload();
    await expect(appServer).toBeChecked();
    await appServer.scrollIntoViewIfNeeded();
    await capture('j1-app-server-reopened');
    await p.goto('/agents');
    await saveAndReopenChiefOfStaff(p, 'codex-chat', 'gpt-6.2-astra', 'high');
  } },
  { name: 'j2-project-added', route: '/projects', steps: async (p) => {
    await addProject(p);
    const ready = p.getByText('Ready for work', { exact: true });
    await expect(ready).toBeVisible();
    await ready.scrollIntoViewIfNeeded();
  } },
  { name: 'j2-project-repository-saved', route: '/projects', steps: async (p) => {
    const project = p.locator('.project-sheet', { hasText: 'bobbyrc/onett' });
    await project.getByRole('link', { name: 'Edit settings' }).click();
    const repo = configField(p, 'projects.onett.repo').getByRole('textbox');
    const relatedFields = [
      [configField(p, 'projects.onett.default_branch').getByRole('textbox'), 'main'],
      [configField(p, 'projects.onett.deploy.health_url').getByRole('textbox'), DOC.projects.onett.deploy.health_url],
      [p.locator('input[id="projects.onett.env.GOPROXY"]'), 'off'],
      [configField(p, 'projects.onett.policy').getByRole('textbox'), ''],
    ] as const;
    await expect(repo).toHaveValue(DOC.projects.onett.repo);
    for (const [field, value] of relatedFields) await expect(field).toHaveValue(value);

    await repo.fill('example-org/onett-fork');
    const patch = p.waitForRequest((req) =>
      req.method() === 'PATCH' && new URL(req.url()).pathname === '/api/v1/config/document');
    await saveConfig(p);
    expect((await patch).postDataJSON().changes).toEqual([
      { op: 'set', path: ['projects', 'onett', 'repo'], value: 'example-org/onett-fork' },
    ]);
    await p.reload();
    await expect(repo).toHaveValue('example-org/onett-fork');
    for (const [field, value] of relatedFields) await expect(field).toHaveValue(value);
    await repo.scrollIntoViewIfNeeded();
  } },
  { name: 'j2-project-edited', route: '/projects', steps: async (p) => {
    await p.getByRole('link', { name: 'Edit settings' }).first().click();
    const branch = p.getByLabel(/^Default branch/).first();
    const health = p.getByLabel(/^Health url/i).first();
    const env = p.locator('input[id="projects.onett.env.GOPROXY"]');
    const policy = p.getByLabel('Policy', { exact: true }).first();
    await branch.fill('release');
    await health.fill('http://127.0.0.1:7910/health');
    await env.fill('direct');
    await policy.fill('supervised');
    await saveConfig(p);
    await p.reload();
    await expect(branch).toHaveValue('release');
    await expect(health).toHaveValue('http://127.0.0.1:7910/health');
    await expect(env).toHaveValue('direct');
    await expect(policy).toHaveValue('supervised');
    await policy.scrollIntoViewIfNeeded();
  } },
  { name: 'j2-project-removed', route: '/projects', steps: async (p) => {
    await addProject(p);
    await click('Done')(p);
    const project = p.locator('.project-sheet', { hasText: 'audit-demo' });
    await expect(project).toBeVisible();
    p.once('dialog', (dialog) => dialog.accept());
    await project.getByRole('button', { name: 'Remove', exact: true }).click();
    await expect(project).toHaveCount(0);
  } },
  ...['Telegram', 'Discord', 'ntfy'].map((provider): Scene => ({
    name: `j3-${provider.toLowerCase()}-tested`, route: '/config?mode=setup', steps: async (p) => {
      await click(provider)(p);
      if (provider === 'ntfy') {
        await p.getByLabel('Topic', { exact: true }).fill('audit-fixture');
        await p.getByLabel('ntfy access token').fill('fixture-only');
        await click('Save')(p);
      } else {
        await p.getByLabel(`${provider} bot token`).fill('fixture-only');
        await p.getByLabel(`Your ${provider} user ID`).fill(provider === 'Telegram' ? '123456789' : '123456789012345678');
        await click('Save & connect')(p);
      }
      await click(/^Send test/)(p);
      const sent = p.getByText('Sent. Check that it arrived.');
      await expect(sent).toBeVisible();
      await sent.scrollIntoViewIfNeeded();
    },
  })),
  { name: 'j4-restart', route: '/config?section=server', steps: async (p) => {
    await p.getByLabel(/^Addr/).fill('127.0.0.1:7888');
    await click('Save')(p);
    const restart = p.getByRole('button', { name: 'Restart now' });
    await expect(restart).toBeVisible();
    await restart.scrollIntoViewIfNeeded();
  } },
  { name: 'j4-policy-saved', route: '/config?section=policies', steps: async (p) => {
    const gate = configField(p, 'policies.default.gates.high.auto_merge').getByRole('checkbox', { name: 'Auto merge' });
    await expect(gate).toBeChecked();
    expect((await readPreview(p)).high_risk).toMatchObject({ auto_merge: true, require_approval: false });
    await gate.uncheck();
    await saveConfig(p);
    await p.reload();
    await expect(gate).not.toBeChecked();
    await expect(configField(p, 'policies.default.gates.high.require_review').getByRole('checkbox', { name: 'Require review' })).toBeChecked();
    await expect(configField(p, 'policies.default.gates.high.require_ci').getByRole('checkbox', { name: 'Require ci' })).toBeChecked();
    expect((await readPreview(p)).high_risk).toMatchObject({
      auto_merge: false, require_approval: true, require_review: true, require_ci: true,
    });
    await gate.scrollIntoViewIfNeeded();
  } },
  { name: 'j5-secret-set', route: '/config?mode=secrets', steps: async (p) => {
    await click('Set')(p);
    await p.getByLabel('New value for SENTRY_AUTH_TOKEN').fill('fixture-only');
    await click('Save')(p);
    await expect(p.getByRole('button', { name: 'Replace', exact: true })).toBeVisible();
  } },
  { name: 'j6-user-saved', route: '/users', steps: async (p) => {
    await click('Add user')(p);
    await p.getByLabel('Username').fill('audit-user');
    await p.getByLabel('Password', { exact: true }).fill('fixture-only-password');
    await p.getByRole('combobox', { name: 'Role', exact: true }).selectOption('operator');
    await click('Create user')(p);
    const row = p.getByRole('row', { name: /audit-user/ });
    await row.getByRole('combobox').selectOption('viewer');
    await expect(row.getByRole('combobox')).toHaveValue('viewer');
    await expect(row.getByRole('combobox')).toBeEnabled();
    await p.reload();
    await expect(row.getByRole('combobox')).toHaveValue('viewer');
    await row.scrollIntoViewIfNeeded();
  } },
  ...[false, true].map((turnBackOn): Scene => ({
    name: turnBackOn ? 'j7-loop-saved' : 'j7-loop-off', route: '/loops', steps: async (p) => {
      const row = (project: string) => p.locator('tbody, .loop-sheet')
        .filter({ hasText: 'issue_intake' }).filter({ visible: true })
        .locator('tr, li').filter({ has: p.getByText(project, { exact: true }) });
      await expect(row('home-lab')).toContainText('OK');
      await expect(row('home-lab')).toContainText('every 5m');

      await p.goto('/config?section=loops');
      const enabled = configField(p, 'loops.issue_intake.enabled').getByRole('checkbox', { name: 'Enabled' });
      const every = configField(p, 'loops.issue_intake.every').getByRole('textbox', { name: 'Every' });
      // Unset is drawn unchecked despite inheriting On. Save explicit On before switching Off.
      await expect(enabled).not.toBeChecked();
      await enabled.check();
      await saveConfig(p);
      await enabled.uncheck();
      await every.fill('12m');
      await saveConfig(p);

      await p.goto('/loops');
      await expect(row('home-lab')).toContainText('Off');
      await expect(row('home-lab')).toContainText('every 12m');
      await expect(row('onett')).toContainText('OK');
      await expect(row('onett')).toContainText('every 1m');
      if (turnBackOn) {
        await p.goto('/config?section=loops');
        await enabled.check();
        await saveConfig(p);
        await p.goto('/loops');
        await expect(row('home-lab')).toContainText('OK');
        await expect(row('home-lab')).toContainText('every 12m');
        await expect(row('onett')).toContainText('OK');
        await expect(row('onett')).toContainText('every 1m');
      }
      await row('home-lab').scrollIntoViewIfNeeded();
    },
  })),
  ...[false, true].map((turnBackOn): Scene => ({
    name: turnBackOn ? 'j7-trigger-saved' : 'j7-trigger-off',
    route: '/triggers',
    steps: async (p) => {
      const card = p.getByRole('article').filter({
        has: p.getByRole('heading', { name: /Friday release notes/ }),
      });
      const state = card.locator('.trg-rule-state');
      const edit = card.getByRole('button', { name: 'Edit Friday release notes' });
      const turnOff = card.getByRole('button', { name: 'Turn off Friday release notes' });
      const turnOn = card.getByRole('button', { name: 'Turn on Friday release notes' });
      const dialog = p.getByRole('dialog');
      const time = dialog.getByRole('textbox', { name: 'At' });

      await edit.click();
      await expect(time).toHaveValue('16:00');
      await time.fill('15:00');
      await dialog.getByRole('button', { name: 'Save', exact: true }).click();
      await expect(dialog).toHaveCount(0);
      await expect(card.getByText(/Friday.*15:00/)).toBeVisible();
      await turnOff.click();
      await expect(state).toHaveText('Off');
      await expect(turnOn).toBeVisible();
      if (turnBackOn) {
        await turnOn.click();
        await expect(state).toContainText('On');
        await expect(turnOff).toBeVisible();
        await p.reload();
        await expect(state).toContainText('On');
        await expect(turnOff).toBeVisible();
        await edit.click();
        await expect(time).toHaveValue('15:00');
        await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
      }
      await expect(card.getByText(/Friday.*15:00/)).toBeVisible();
      await card.scrollIntoViewIfNeeded();
    },
  })),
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
        await install(page);
        await page.goto(scene.route);
        await page.locator('main.main').waitFor();
        await page.waitForLoadState('networkidle');
        await page.waitForTimeout(300);
        const capture = async (name: string, fullPage = false) => {
          await page.waitForLoadState('networkidle');
          await page.waitForTimeout(300);
          await page.addStyleTag({ content: '*,*::before,*::after{animation:none!important;transition:none!important;caret-color:transparent!important}' });
          mkdirSync(OUT, { recursive: true });
          const h = await page.evaluate(() => document.documentElement.scrollHeight);
          const heads = await page.evaluate(() => [...document.querySelectorAll('main h1,main h2,main h3,main legend')].map((e) => e.textContent?.trim()).slice(0, 80).join(' | '));
          writeFileSync(`${OUT}/${name}-${vp.name}.txt`, `height=${h}\n${heads}\n`);
          writeFileSync(`${OUT}/${name}-${vp.name}.png`, await page.screenshot({ fullPage }));
        };
        await scene.steps?.(page, capture);
        await capture(scene.name, scene.full);
      });
    }
  });
}
