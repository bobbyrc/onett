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

      test('connection and sign-in states', async ({ page }) => {
        let connectionPending = false;
        let allowRetry = false;
        mkdirSync(OUT, { recursive: true });
        await page.route('**/api/v1/auth/state', (route) =>
          !connectionPending || allowRetry
            ? route.fulfill({ status: 200, contentType: 'application/json', body: '{"setup_required":false,"user":null}' })
            : new Promise(() => {}),
        );
        await page.goto('/');
        if (!BASELINE) await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
        await page.screenshot({ path: `${OUT}/sign_in_form-${vp.name}-${scheme}.png`, animations: 'disabled' });

        connectionPending = true;
        await page.reload();
        if (!BASELINE) await expect(page.getByRole('heading', { name: 'Connecting to onett' })).toBeVisible();
        if (!BASELINE) await expect(page.getByText('Checking whether you’re signed in…')).toBeVisible();
        if (!BASELINE) await expect(page.getByText('Retry connection')).toBeVisible({ timeout: 7_000 });
        await page.waitForTimeout(BASELINE ? 500 : 5_500);
        await page.screenshot({ path: `${OUT}/connection-${vp.name}-${scheme}.png`, animations: 'disabled' });
        if (!BASELINE) {
          allowRetry = true;
          const retry = page.getByRole('button', { name: 'Retry connection' });
          if (vp.mobile) await retry.tap();
          else {
            await retry.focus();
            await page.keyboard.press('Enter');
          }
          await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
        }
      });

      test('interrupted submissions explain the uncertain outcome', async ({ page }) => {
        let authState = { setup_required: true, user: null };
        let setupRequests = 0;
        await page.route('**/api/v1/auth/state', (route) =>
          route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(authState) }),
        );
        await page.route('**/api/v1/auth/setup', (route) => {
          setupRequests++;
          return route.fulfill({ status: 502, contentType: 'application/json', body: '{"error":"Bad Gateway"}' });
        });
        await page.goto('/');
        await page.evaluate(() => { window.location.hash = '#setup=0a1b2c'; });
        await page.getByLabel(/^Username/).fill('owner');
        await page.getByLabel(/^Password/).fill('a-long-password-123');
        await page.getByLabel('Confirm password').fill('a-long-password-123');
        await page.getByRole('button', { name: 'Create account' }).click();
        await expect(page.getByRole('alert')).toContainText('Couldn’t confirm that the account was created.');
        await expect(page.getByRole('button', { name: 'Create account' })).toBeDisabled();
        await page.getByRole('button', { name: 'Check connection' }).click();
        await expect(page.getByRole('alert')).toHaveCount(0);
        await expect(page.getByRole('button', { name: 'Create account' })).toBeEnabled();
        expect(setupRequests).toBe(1);

        authState = { setup_required: false, user: null };
        await page.reload();
        await page.route('**/api/v1/auth/login', (route) =>
          route.fulfill({ status: 502, contentType: 'application/json', body: '{"error":"Bad Gateway"}' }),
        );
        await page.getByLabel('Username').fill('owner');
        await page.getByLabel('Password').fill('password');
        await page.getByRole('button', { name: 'Sign in' }).click();
        await expect(page.getByRole('alert')).toContainText('Couldn’t finish signing in. Check your connection and try again.');
      });
    });
  }
}
