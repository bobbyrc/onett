import { expect, test } from '@playwright/test';
import { applyChanges } from '../src/lib/configDoc';
import type { ConfigDocument, ConfigChange } from '../src/types';
import { mockBackend } from './mock';
import * as d from './page-fixtures';

for (const viewport of [
  { name: 'desktop', width: 1440, height: 900 },
  { name: 'phone', width: 390, height: 844 },
]) {
  test.describe(`project Config ${viewport.name}`, () => {
    test.use({ viewport: { width: viewport.width, height: viewport.height } });

    test('keeps two projects compact and preserves edit, save, remove and add navigation', async ({ page }) => {
      await mockBackend(page);
      let storedConfigDocument = structuredClone(d.configDocument) as ConfigDocument;
      const configRoot = storedConfigDocument.document as Record<string, unknown>;
      const projects = configRoot.projects as Record<string, Record<string, unknown>>;
      projects.onett.observe = [{ name: 'observer'.repeat(12), type: 'exec' }];
      await page.route('**/api/v1/config/document', async (route) => {
        if (route.request().method() === 'GET') {
          await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(storedConfigDocument) });
          return;
        }
        const request = route.request().postDataJSON() as { changes: ConfigChange[] };
        storedConfigDocument = { ...storedConfigDocument, version: 'v2', document: applyChanges(storedConfigDocument.document, request.changes) };
        await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ version: 'v2', restart_required: [] }) });
      });
      await page.route('**/api/v1/github/repos', async (route) => {
        await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(d.githubRepos) });
      });
      await page.route('**/api/v1/projects/inspect', async (route) => {
        const result = {
          name: 'tiny-weather', repo: 'bobbyrc/tiny-weather', github: true, private: false,
          copy: { ok: true, error: '' }, default_branch: 'main', branch_from: 'github',
          pull_requests: { ok: true, gh_user: 'bobbyrc', error: '' },
          guess: { setup: [], checks: [], top_files: ['README.md'] }, suggest: '',
        };
        const lines = [
          { step: { name: 'copy', state: 'done' } },
          { step: { name: 'branch', state: 'done' } },
          { step: { name: 'pull_requests', state: 'done' } },
          { step: { name: 'guess', state: 'done' } },
          { result },
        ];
        await route.fulfill({ status: 200, contentType: 'application/x-ndjson', body: `${lines.map((line) => JSON.stringify(line)).join('\n')}\n` });
      });
      await page.route('**/api/v1/projects', async (route) => {
        if (route.request().method() !== 'POST') return route.fallback();
        const request = route.request().postDataJSON() as { repo: string; name?: string; branch?: string; policy?: string; instructions?: string };
        const projectName = request.name ?? request.repo.split('/').at(-1)!;
        storedConfigDocument = {
          ...storedConfigDocument,
          version: 'v3',
          document: applyChanges(storedConfigDocument.document, [{
            op: 'set', path: ['projects', projectName],
            value: { repo: request.repo, default_branch: request.branch ?? 'main', policy: request.policy ?? 'default', instructions: request.instructions ?? '' },
          }]),
        };
        await route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify({ name: projectName }) });
      });

      await page.goto('/config?section=projects');
      await page.locator('.project-entry').first().waitFor();
      await expect(page.locator('.project-entry')).toHaveCount(2);
      await expect(page.locator('.project-entry').first()).toContainText('bobbyrc/onett · main · All risk levels can merge automatically · Run a command · 1 check');
      await expect(page.locator('.project-entry').first().getByRole('button', { name: 'Edit' })).toBeVisible();
      if (viewport.name === 'phone') {
        await expect(page.getByRole('combobox', { name: 'Settings group' })).toBeVisible();
        await expect(page.locator('nav[aria-label="Config sections"]')).toBeHidden();
        expect(await page.evaluate(() => document.documentElement.scrollHeight)).toBeLessThanOrEqual(1700);
      }
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(viewport.width);

      await page.goto('/config?section=projects&entry=onett');
      const project = page.locator('#config-entry-onett');
      await expect(page.getByLabel('Repo', { exact: true })).toHaveValue('bobbyrc/onett');
      await expect(project.getByRole('button', { name: 'Basics' })).toHaveAttribute('aria-expanded', 'true');
      await expect(project.getByRole('button', { name: /Before every task/ })).toHaveAttribute('aria-expanded', 'false');
      await expect(project.getByRole('button', { name: /Watch production/ })).toContainText('observer'.repeat(12));
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(viewport.width);
      if (viewport.name === 'phone') {
        expect(await page.evaluate(() => document.documentElement.scrollHeight)).toBeLessThanOrEqual(3 * viewport.height);
      }
      if (viewport.name === 'phone') {
        await page.getByRole('combobox', { name: 'Settings group' }).selectOption('policies');
      } else {
        await page.getByRole('button', { name: 'Policies', exact: true }).click();
      }
      await expect(page).toHaveURL(/section=policies(?!.*entry=)/);

      await page.goto('/config?section=projects&entry=onett');
      await page.getByLabel('Repo', { exact: true }).fill('bobbyrc/onett-updated');
      await page.getByRole('button', { name: 'Save', exact: true }).click();
      await expect(page.getByLabel('Repo', { exact: true })).toHaveValue('bobbyrc/onett-updated');

      const homeLab = page.locator('.project-entry').filter({ hasText: 'bobbyrc/home-lab' });
      await homeLab.getByRole('button', { name: 'Remove', exact: true }).click();
      await homeLab.getByRole('button', { name: 'Remove', exact: true }).click();
      await page.getByRole('button', { name: 'Save', exact: true }).click();
      await expect(page.locator('.project-entry')).toHaveCount(1);
      await expect(page.locator('.project-entry')).not.toContainText('home-lab');

      await page.getByRole('link', { name: /Add project/ }).click();
      await expect(page.getByRole('dialog', { name: 'Add project' })).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(viewport.width);
      await page.getByRole('button', { name: /bobbyrc\/tiny-weather/ }).click();
      await page.getByRole('radio', { name: /No setup or checks/ }).check();
      await page.getByRole('button', { name: 'Add tiny-weather', exact: true }).click();
      await expect(page.getByText('Saved to onett.yaml and loaded.')).toBeVisible();
      await page.getByRole('button', { name: 'Done', exact: true }).click();
      await page.goto('/config?section=projects');
      await expect(page.locator('.project-entry')).toHaveCount(2);
      await expect(page.locator('.project-entry').filter({ hasText: 'bobbyrc/tiny-weather · main' })).toBeVisible();
    });
  });
}
