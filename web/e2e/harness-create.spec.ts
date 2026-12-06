import { expect, test } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { mockBackend } from './mock';
import { configDocument } from './page-fixtures';
import { agents } from './fixtures';

const CHOICES = {
  models: [{ value: 'gpt-6.2-sol', label: 'GPT-6.2-Sol' }],
  efforts: [{ value: 'medium', label: 'Medium' }, { value: 'xhigh', label: 'Extra high' }],
  permission_modes: [{ value: 'danger-full-access', label: 'Full access', dangerous: true }],
};

test('create a Codex app-server harness from the role editor', async ({ page }) => {
  await mockBackend(page);
  let patch: { changes: Array<{ path: string[]; value: Record<string, unknown> }> } | undefined;
  let saved = false;
  await page.route('**/api/v1/config/document', async (route) => {
    if (route.request().method() === 'PATCH') {
      patch = route.request().postDataJSON();
      saved = true;
      await route.fulfill({ status: 200, contentType: 'application/json', body: '{"version":"v2"}' });
      return;
    }
    const harnesses = { claude: { type: 'claude-code' }, ...(saved ? { 'codex-app-server': { type: 'codex', codex: { app_server: true } } } : {}) };
    const body = { ...configDocument, document: { ...(configDocument.document as object), harnesses }, harness_choices: { codex: CHOICES } };
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
  });
  await page.route('**/api/v1/agents', async (route) => {
    if (!saved) return route.fallback();
    const updated = agents.map((agent) => agent.name === 'implementer' ? { ...agent, harness: 'codex-app-server', harness_type: 'codex', model: 'gpt-6.2-sol', harness_cli_found: true } : agent);
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(updated) });
  });

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.emulateMedia({ colorScheme: 'light' });
  await page.goto('/agents');
  await page.locator('main.main').waitFor();
  await page.getByRole('button', { name: 'Edit', exact: true }).first().click();
  const out = 'e2e-results/harness-create';
  mkdirSync(out, { recursive: true });
  await page.screenshot({ path: join(out, 'before-desktop-light.png'), fullPage: true, animations: 'disabled' });
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.screenshot({ path: join(out, 'before-desktop-dark.png'), fullPage: true, animations: 'disabled' });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ colorScheme: 'light' });
  await page.screenshot({ path: join(out, 'before-phone-light.png'), fullPage: true, animations: 'disabled' });
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.screenshot({ path: join(out, 'before-phone-dark.png'), fullPage: true, animations: 'disabled' });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.emulateMedia({ colorScheme: 'light' });
  await page.getByRole('combobox', { name: 'Harness' }).selectOption('action:new-harness');
  await page.getByRole('combobox', { name: 'Runs on' }).selectOption('codex');
  await expect(page.getByRole('combobox', { name: 'Effort' })).toContainText('Extra high');
  await page.getByLabel('Model').fill('gpt-6.2-sol');
  await page.getByLabel('Effort').selectOption('medium');
  await page.getByRole('checkbox', { name: /Keep one Codex process per chat/ }).check();
  await expect(page.getByLabel('Name')).toHaveValue('codex-app-server');
  await page.evaluate(() => window.scrollTo(0, 0));

  await page.screenshot({ path: join(out, 'agents-editor-desktop-light.png'), fullPage: true, animations: 'disabled' });
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.screenshot({ path: join(out, 'agents-editor-desktop-dark.png'), fullPage: true, animations: 'disabled' });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ colorScheme: 'light' });
  await page.screenshot({ path: join(out, 'agents-editor-phone-light.png'), fullPage: true, animations: 'disabled' });
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.screenshot({ path: join(out, 'agents-editor-phone-dark.png'), fullPage: true, animations: 'disabled' });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await expect(page.getByRole('button', { name: 'Save agent' })).toBeVisible();

  await page.getByRole('button', { name: 'Save agent' }).click();
  await expect.poll(() => patch).toBeDefined();
  const implementer = page.locator('.agent-card').filter({ hasText: 'implementer' });
  await expect(implementer.locator('.agent-diagnostics')).toContainText('codex-app-server (codex)');
  await expect(implementer.locator('.agent-diagnostics')).toContainText('gpt-6.2-sol');
  expect(patch!.changes).toEqual([
    { op: 'set', path: ['harnesses', 'codex-app-server'], value: { type: 'codex', codex: { full_access: false, app_server: true } } },
    expect.objectContaining({ path: ['agents', 'implementer'], value: expect.objectContaining({ harness: 'codex-app-server' }) }),
  ]);
  await page.reload();
  const reloadedImplementer = page.locator('.agent-card').filter({ hasText: 'implementer' });
  await expect(reloadedImplementer.locator('.agent-diagnostics')).toContainText('codex-app-server (codex)');
  await expect(reloadedImplementer.locator('.agent-diagnostics')).toContainText('gpt-6.2-sol');
});
