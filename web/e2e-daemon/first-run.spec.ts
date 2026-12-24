// The first-run journey against a real daemon: `onett serve` with a throwaway HOME, then a
// browser doing what a new owner would do, from creating the account to a fully set up factory.
// The test makes no file writes and no API calls of its own; it only reads state back to assert.
//
// Run with `npm run test:daemon` (builds the UI first; see playwright.daemon.config.ts).
import { expect, test, type Page, type Response } from '@playwright/test';
import { mkdirSync, readFileSync, statSync } from 'node:fs';
import { startDaemon, startStub, type Daemon, type Stub } from './daemon';

const SCREENSHOTS = 'e2e-results/daemon-screenshots';
const PASSWORD = 'correct horse battery staple';
// Long and distinctive, so a leak anywhere (page text, a response body) is unmistakable.
const NTFY_TOKEN = 'tk_e2e_9f3c1d77a2b84e65b0c1d2e3f4a5b6c7';
const TOPIC = 'onett-e2e-topic';

test.describe.configure({ mode: 'serial' });

let daemon: Daemon;
let stub: Stub;
let page: Page;
/** Every API response body the browser received, to prove the token never comes back. */
const responseBodies: { url: string; body: string }[] = [];

test.beforeAll(async ({ browser }) => {
  stub = await startStub();
  daemon = await startDaemon();
  page = await browser.newPage();
  page.on('response', (res: Response) => {
    const url = res.url();
    if (!url.includes('/api/') || url.includes('/events')) return; // the event stream never ends
    res
      .text()
      .then((body) => responseBodies.push({ url, body }))
      .catch(() => undefined); // a navigation can cancel a body; nothing to check then
  });
  mkdirSync(SCREENSHOTS, { recursive: true });
});

// A failing step is hard to debug from the browser side alone: attach what the daemon printed.
test.afterEach(async ({}, testInfo) => {
  if (testInfo.status === testInfo.expectedStatus || !daemon) return;
  console.log(`--- daemon log (after "${testInfo.title}" failed) ---\n${daemon.log()}`);
  await testInfo.attach('daemon.log', { body: daemon.log(), contentType: 'text/plain' });
});

test.afterAll(async () => {
  await page?.close();
  await daemon?.stop();
  await stub?.close();
});

/** Saves the visual editor and waits for the "Saved and reloaded." note. No restart notice may appear. */
async function saveVisualEditor() {
  await page.getByRole('region', { name: 'Unsaved changes' }).getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('Saved and reloaded.')).toBeVisible();
  await expect(page.getByText(/take effect after onett restarts/)).toHaveCount(0);
}

test('create the owner account and see the unfinished checklist', async () => {
  await page.goto(daemon.setupUrl);
  await page.locator('input[name=username]').fill('owner');
  await page.locator('input[name=password]').fill(PASSWORD);
  await page.locator('input[name=confirm]').fill(PASSWORD);
  await page.getByRole('button', { name: 'Create account' }).click();

  // With no project the steps are a row of stations, named by a heading only screen readers see.
  const card = page.getByRole('region', { name: 'Finish setting up onett' });
  await expect(card).toBeVisible();
  // By the step's own label: another step's detail may mention it ("Add a project first; …").
  const step = (label: string) => card.locator('li').filter({ has: page.getByText(label, { exact: true }) });
  // Needing a person: a project (the next step), a policy for it (which waits for the project),
  // and a way to reach the owner.
  await expect(step('Add a project')).toContainText('next');
  await expect(step('Choose a policy')).toContainText('waits for a project');
  await expect(step('Reach me')).toContainText('to do');
  // Whether an agent command is found depends on the host: the defaults need claude or codex on
  // PATH. The step is still visible, and the fake agent added below makes it done on any host.
  await expect(step('Agent setup')).toBeVisible();
  // No config refers to a secret yet, so none can be missing.
  await expect(step('Secrets set')).toContainText('done');
  await page.screenshot({ path: `${SCREENSHOTS}/overview-before.png`, fullPage: true });
});

test('add a project from Projects', async () => {
  // Projects is a page of the Work section: its link is in the row under the top bar.
  await page.getByRole('link', { name: 'Work', exact: true }).click();
  await page.getByRole('link', { name: 'Projects', exact: true }).click();
  await page.getByRole('button', { name: 'Add project' }).click();
  const dialog = page.getByRole('dialog', { name: 'Add project' });
  // The project is a local repository because this job has no network: onett copies it into its
  // data directory, and nothing is guessed, so the owner chooses no setup or checks.
  await dialog.getByRole('textbox', { name: 'Repository', exact: true }).fill(daemon.repoDir);
  await dialog.getByRole('button', { name: 'Check', exact: true }).click();
  await expect(dialog.getByText('Copied the repository')).toBeVisible({ timeout: 60_000 });
  await expect(dialog.getByText('Needs you')).toBeVisible();
  await dialog.getByRole('radio', { name: /No setup or checks/ }).check();
  await dialog.getByRole('button', { name: 'Add widgets' }).click();
  const ready = page.getByRole('dialog', { name: 'widgets is added' });
  await expect(ready.getByText('Ready for work')).toBeVisible();
  await ready.getByRole('button', { name: 'Done' }).click();
  await expect(ready).toBeHidden();
  const sheet = page.locator('article.project-row', { hasText: 'widgets' });
  await expect(sheet).toContainText(daemon.repoDir);
  await expect(sheet).toContainText('idle');
});

test('Config → Agents & routing: add a fake harness and an agent that uses it', async () => {
  await page.goto(`${daemon.url}/config?section=agents`);
  await page.getByLabel('New harness name').fill('fake');
  await page.getByRole('button', { name: 'Add harness' }).click();
  await page.getByLabel('New agent name').fill('tester');
  await page.getByRole('button', { name: 'Add agent' }).click();
  // Fields of the new entries.
  // The harness type is an enum, so the editor renders a dropdown. The agent's harness is free text.
  await page.getByRole('combobox', { name: 'Type', exact: true }).selectOption('fake');
  await page.getByRole('textbox', { name: 'Harness', exact: true }).fill('fake');
  await page.getByRole('textbox', { name: 'Prompt text', exact: true }).fill('You are a test agent.');
  await saveVisualEditor();
});

test('Config → project policy: change it and see it reload live', async () => {
  await page.goto(`${daemon.url}/config?section=projects`);
  await page.getByRole('button', { name: 'Edit', exact: true }).first().click();
  const policy = page.getByRole('combobox', { name: 'Who merges', exact: true });
  await expect(policy).toHaveValue('supervised');
  await policy.selectOption('default');
  await expect(policy).toHaveValue('default');
  await saveVisualEditor();
  await page.screenshot({ path: `${SCREENSHOTS}/policy-saved.png` });
  await page.reload();
  await page.getByRole('button', { name: 'Edit', exact: true }).first().click();
  await expect(page.getByRole('combobox', { name: 'Who merges', exact: true })).toHaveValue('default');
});

test('Config → Setup → ntfy: save with a token and send a test notification', async () => {
  await page.goto(`${daemon.url}/config?mode=setup`);
  await page.getByRole('button', { name: 'ntfy', exact: true }).click();
  const flow = page.getByRole('region', { name: 'ntfy setup' });
  await flow.getByRole('textbox', { name: 'Topic' }).fill(TOPIC);
  await flow.getByRole('textbox', { name: /^Server/ }).fill(stub.url);
  await flow.getByLabel('ntfy access token').fill(NTFY_TOKEN);
  await flow.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(flow.getByRole('status').filter({ hasText: 'Saved.' })).toBeVisible();

  await flow.getByRole('button', { name: 'Send test notification' }).click();
  await expect(flow.getByRole('status').filter({ hasText: 'Sent. Check that it arrived.' })).toBeVisible();
  expect(stub.requests).toHaveLength(1);
  const [req] = stub.requests;
  expect(req.method).toBe('POST');
  expect(req.path).toBe(`/${TOPIC}`);
  expect(req.headers.authorization).toBe(`Bearer ${NTFY_TOKEN}`);
  expect(req.body.length).toBeGreaterThan(0);
  expect(req.body.toLowerCase()).toContain('test');
});

test('Config → Secrets: the token is set and appears nowhere', async () => {
  await page.goto(`${daemon.url}/config?mode=secrets`);
  const row = page.getByRole('row', { name: /NTFY_TOKEN/ });
  await expect(row.getByRole('cell').nth(1)).toHaveText('set');
  expect(await page.content()).not.toContain(NTFY_TOKEN);
  expect(await page.locator('body').innerText()).not.toContain(NTFY_TOKEN);
  // Every input on the page, including password fields, is empty.
  for (const value of await page.locator('input').evaluateAll((els) => els.map((e) => (e as HTMLInputElement).value))) {
    expect(value).not.toContain(NTFY_TOKEN);
  }
  expect(responseBodies.length).toBeGreaterThan(5);
  const leaks = responseBodies.filter((r) => r.body.includes(NTFY_TOKEN)).map((r) => r.url);
  expect(leaks, 'API responses that contained the token').toEqual([]);
});

test('Inbox: the checklist is complete', async () => {
  // The card also hides while its data loads, so wait for all three requests it reads first.
  const loaded = ['/stats', '/projects', '/secrets'].map((end) =>
    page.waitForResponse((res) => new URL(res.url()).pathname.endsWith(end) && res.ok()),
  );
  await page.goto(`${daemon.url}/`);
  await Promise.all(loaded);
  await expect(page.getByRole('heading', { level: 1, name: /Inbox/ })).toBeVisible();
  // The card hides itself when every step is done.
  await expect(page.getByRole('heading', { name: 'Finish setting up onett' })).toHaveCount(0);
  await page.screenshot({ path: `${SCREENSHOTS}/overview-after.png`, fullPage: true });
});

test('on disk: onett.yaml and secrets.env hold the setup', async () => {
  const yaml = readFileSync(daemon.configPath, 'utf8');
  expect(yaml).toMatch(/^projects:\s*$/m);
  expect(yaml).toContain('widgets:');
  expect(yaml).toMatch(new RegExp(`repo: ["']?${daemon.repoDir.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}["']?`));
  expect(yaml).toMatch(/policy: default/);
  expect(yaml).toContain('type: ntfy');
  expect(yaml).toContain(`topic: ${TOPIC}`);
  expect(yaml).toContain('token_env: NTFY_TOKEN');
  expect(yaml).toContain('type: fake');
  expect(yaml, 'the config names the variable, never the value').not.toContain(NTFY_TOKEN);

  const secrets = readFileSync(daemon.secretsPath, 'utf8');
  expect(secrets.split('\n')).toContain(`NTFY_TOKEN=${NTFY_TOKEN}`);
  expect(statSync(daemon.secretsPath).mode & 0o777).toBe(0o600);
});
