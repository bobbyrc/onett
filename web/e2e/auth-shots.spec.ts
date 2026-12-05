// Setup recovery states are part of the owner-facing sign-in page, so capture them alongside the
// other page shots at the same viewport sizes and colour schemes.
import { expect, test } from '@playwright/test';
import { mkdirSync } from 'node:fs';

const VIEWPORTS = [
  { name: 'desktop', width: 1440, height: 900, mobile: false },
  { name: 'phone', width: 390, height: 844, mobile: true },
] as const;
const SCHEMES = ['dark', 'light'] as const;
const OUT = 'e2e-results/shots';
const BASELINE = process.env.AUTH_SHOTS_BASELINE === '1';

for (const vp of VIEWPORTS) {
  for (const scheme of SCHEMES) {
    test.describe(`${vp.name}-${scheme}-owner-setup`, () => {
      test.use({
        viewport: { width: vp.width, height: vp.height },
        colorScheme: scheme,
        deviceScaleFactor: 1,
        timezoneId: 'UTC',
        locale: 'en-US',
        isMobile: vp.mobile,
        hasTouch: vp.mobile,
      });

      test('missing, rejected, and replacement links', async ({ page }) => {
        await page.route('**/api/v1/auth/state', (route) =>
          route.fulfill({ status: 200, contentType: 'application/json', body: '{"setup_required":true,"user":null}' }),
        );
        await page.route('**/api/v1/auth/setup', (route) =>
          route.fulfill({ status: 403, contentType: 'application/json', body: '{"error":"setup link rejected"}' }),
        );
        await page.goto('/');
        if (!BASELINE) await expect(page.getByText(/On the machine running onett/)).toBeVisible();

        mkdirSync(OUT, { recursive: true });
        const shot = async (name: string) => {
          await page.screenshot({
            path: `${OUT}/sign_in_${name}-${vp.name}-${scheme}.png`,
            animations: 'disabled',
          });
        };
        await shot('missing_link');

        await page.evaluate(() => { window.location.hash = '#setup=0a1b2c'; });
        if (!BASELINE) await expect(page.getByRole('button', { name: 'Create account' })).toBeVisible();
        await page.getByLabel(/^Username/).fill('owner');
        await page.getByLabel(/^Password/).fill('a-long-password-123');
        await page.getByLabel('Confirm password').fill('a-long-password-123');
        await page.getByRole('button', { name: 'Create account' }).click();
        await expect(page.getByRole('alert')).toBeVisible();
        if (!BASELINE) await expect(page.getByRole('alert')).toContainText('This setup link didn’t work.');
        await shot('rejected_link');

        await page.evaluate(() => { window.location.hash = '#setup=1a2b3c'; });
        if (!BASELINE) {
          await expect(page.getByText('Setup link received. Select Create account to continue.')).toBeVisible();
          await expect(page.getByRole('alert')).toHaveCount(0);
        }
        await expect(page).not.toHaveURL(/#setup=/);
        await expect(page.getByLabel(/^Username/)).toHaveValue('owner');
        await shot('replacement_link');
      });
    });
  }
}
