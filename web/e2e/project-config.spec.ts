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
      await page.route('**/api/v1/config/document', async (route) => {
        if (route.request().method() === 'GET') {
          await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(storedConfigDocument) });
          return;
        }
        const request = route.request().postDataJSON() as { changes: ConfigChange[] };
        storedConfigDocument = { ...storedConfigDocument, version: 'v2', document: applyChanges(storedConfigDocument.document, request.changes) };
        await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ version: 'v2', restart_required: [] }) });
      });

      await page.goto('/config?section=projects');
      await page.locator('.project-entry').first().waitFor();
      await expect(page.locator('.project-entry')).toHaveCount(2);
      await expect(page.locator('.project-entry').first()).toContainText('bobbyrc/onett · main · Run a command · 1 check');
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
      await homeLab.getByRole('button', { name: 'Yes', exact: true }).click();
      await page.getByRole('button', { name: 'Save', exact: true }).click();
      await expect(page.locator('.project-entry')).toHaveCount(1);
      await expect(page.locator('.project-entry')).not.toContainText('home-lab');

      await page.getByRole('link', { name: /Add project/ }).click();
      await expect(page.getByRole('dialog', { name: 'Add project' })).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(viewport.width);
    });
  });
}
