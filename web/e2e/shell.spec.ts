// The shell in a real browser, against the mocked backend (part of `npm run test:mobile`): the
// keyboard path through the top bar and the account menu, the theme switch (light, dark, system,
// remembered across a reload and applied before the app's own script runs), the top bar at the
// widths between a phone and a wide desktop, and the reduced-motion forms.
import { expect, test } from '@playwright/test';
import { mockBackend } from './mock';

test.beforeEach(async ({ page }) => {
  await mockBackend(page);
});

const theme = (page: import('@playwright/test').Page) => page.evaluate(() => document.documentElement.dataset.theme);

test.describe('desktop', () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test('Tab walks the top bar in reading order, then the row of pages, then the page', async ({ page }) => {
    await page.goto('/tasks');
    await page.locator('main.main').waitFor();
    const seen: string[] = [];
    for (let i = 0; i < 14; i++) {
      await page.keyboard.press('Tab');
      seen.push(
        await page.evaluate(() => {
          const el = document.activeElement as HTMLElement;
          const where = el.closest('.subnav') ? 'sub' : el.closest('.top') ? 'top' : el.closest('main') ? 'main' : 'other';
          return `${where}:${(el.getAttribute('aria-label') ?? el.textContent ?? '').trim().replace(/\s+/g, ' ')}`;
        }),
      );
      // Every stop shows where focus is.
      const ring = await page.evaluate(() => getComputedStyle(document.activeElement!).outlineStyle);
      expect(ring, `focus ring on stop ${i + 1} (${seen[i]})`).not.toBe('none');
    }
    const top = seen.filter((s) => s.startsWith('top:')).map((s) => s.slice(4));
    expect(top.slice(0, 6)).toEqual(['onett, home', expect.stringMatching(/^Inbox/), expect.stringMatching(/^Work/), 'Chat', 'Operations', 'Settings']);
    expect(top[top.length - 1]).toMatch(/^Account: /);
    expect(seen.filter((s) => s.startsWith('sub:')).map((s) => s.slice(4).replace(/\d.*$/, ''))).toEqual(['Tasks', 'Goals', 'Runs', 'Projects']);
    // The order never goes back up: skip link, top bar, row of pages, page.
    const order = seen.map((s) => ['other', 'top', 'sub', 'main'].indexOf(s.split(':')[0]));
    expect(order).toEqual([...order].sort((a, b) => a - b));
  });

  test('the account menu opens from the keyboard, Escape closes it and gives focus back', async ({ page }) => {
    await page.goto('/tasks');
    const button = page.locator('.account summary');
    await button.focus();
    await page.keyboard.press('Enter');
    const menu = page.locator('.account .menu');
    await expect(menu).toBeVisible();
    await page.keyboard.press('Tab');
    await expect(page.getByRole('button', { name: 'Light', exact: true })).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(menu).toBeHidden();
    await expect(button).toBeFocused();
  });

  test('theme: follows the system until a choice is made, then keeps the choice across a reload', async ({ page }) => {
    await page.emulateMedia({ colorScheme: 'dark' });
    await page.goto('/tasks');
    expect(await theme(page)).toBe('dark');
    await page.locator('.account summary').click();
    const group = page.getByRole('group', { name: 'Theme' });
    await expect(group.getByRole('button', { name: 'System' })).toHaveAttribute('aria-pressed', 'true');

    await group.getByRole('button', { name: 'Light' }).click();
    expect(await theme(page)).toBe('light');
    await expect(group.getByRole('button', { name: 'Light' })).toHaveAttribute('aria-pressed', 'true');
    expect(await page.evaluate(() => getComputedStyle(document.body).backgroundColor)).toBe('rgb(241, 243, 249)');

    // After a reload the theme is on <html> before the app's module script has run: hold the
    // app's script back and look.
    await page.route('**/assets/*.js', (route) => new Promise((resolve) => setTimeout(() => resolve(route.fallback()), 400)));
    await page.reload({ waitUntil: 'commit' });
    await page.waitForFunction(() => document.documentElement.dataset.theme !== undefined);
    expect(await page.locator('#root > *').count()).toBe(0);
    expect(await theme(page)).toBe('light');
    await page.unroute('**/assets/*.js');

    // Back to System: the stored choice goes, and the system's change is followed live.
    await page.locator('main.main').waitFor();
    await page.locator('.account summary').click();
    await page.getByRole('group', { name: 'Theme' }).getByRole('button', { name: 'System' }).click();
    expect(await theme(page)).toBe('dark');
    expect(await page.evaluate(() => localStorage.getItem('onett-theme'))).toBeNull();
    await page.emulateMedia({ colorScheme: 'light' });
    await expect.poll(() => theme(page)).toBe('light');
  });

  test('reduced motion: the live dot and the menu do not move', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/tasks');
    const dot = page.locator('.live-on .beat');
    await expect(dot).toBeVisible();
    expect(await dot.evaluate((el) => getComputedStyle(el).animationName)).toBe('none');
    await page.locator('.account summary').click();
    // The menu fades in place: no travel.
    expect(await page.locator('.account .menu').evaluate((el) => getComputedStyle(el).animationName)).toBe('fade-in');
  });
});

for (const width of [320, 360, 760, 820, 900, 1024]) {
  test(`the top bar fits a ${width}px window`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await page.goto('/tasks');
    await page.locator('main.main').waitFor();
    await page.waitForLoadState('networkidle');
    await page.evaluate(() => document.fonts.ready);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    const bar = (await page.locator('.top').boundingBox())!;
    for (const part of await page.locator('.top .brand, .top .nav-item, .top-right > *').all()) {
      if (!(await part.isVisible())) continue;
      const box = (await part.boundingBox())!;
      expect(box.x, await part.evaluate((el) => el.className)).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width, await part.evaluate((el) => el.className)).toBeLessThanOrEqual(width + 0.5);
    }
    // Nothing in the bar sits on top of anything else in it.
    const overlaps = await page.evaluate(() => {
      const wide = matchMedia('(min-width: 760px)').matches;
      const sel = wide ? '.top .brand, .top .nav-item, .top-right > *' : '.top .brand, .top-right > *';
      const boxes = [...document.querySelectorAll(sel)].map((el) => el.getBoundingClientRect()).filter((r) => r.width > 0);
      return boxes.some((a, i) => boxes.some((b, j) => i < j && a.left < b.right - 0.5 && b.left < a.right - 0.5));
    });
    expect(overlaps).toBe(false);
    expect(bar.width).toBeLessThanOrEqual(width);
  });
}
