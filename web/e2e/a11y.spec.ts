// Keyboard and screen-reader checks in a real browser, against the mocked backend (part of
// `npm run test:mobile`): a dialog holds keyboard focus, a field's hint is its description, each
// page names its tab, the first Tab stop skips the navigation, and small controls take a tap.
import { expect, test, type Locator } from '@playwright/test';
import { CONV_ID, RUN_ID, TASK_ID } from './fixtures';
import { mockBackend } from './mock';

test.beforeEach(async ({ page }) => {
  await mockBackend(page);
});

test.describe('keyboard, desktop', () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test('a dialog takes focus, keeps Tab inside, and gives focus back', async ({ page }) => {
    await page.goto('/tasks');
    const opener = page.getByRole('button', { name: 'New task' });
    await opener.focus();
    await page.keyboard.press('Enter');
    const dialog = page.getByRole('dialog', { name: 'New task' });
    await expect(dialog.getByLabel('Project')).toBeFocused();

    // More presses than the dialog has controls, so Tab wraps at least twice.
    for (let i = 0; i < 25; i++) {
      await page.keyboard.press('Tab');
      expect(await dialog.evaluate((el) => el.contains(document.activeElement)), `Tab press ${i + 1}`).toBe(true);
    }
    for (let i = 0; i < 12; i++) {
      await page.keyboard.press('Shift+Tab');
      expect(await dialog.evaluate((el) => el.contains(document.activeElement)), `Shift+Tab press ${i + 1}`).toBe(true);
    }

    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(opener).toBeFocused();
  });

  test("a field's hint is its description, not part of its name", async ({ page }) => {
    await page.goto('/tasks');
    await page.getByRole('button', { name: 'New task' }).click();
    const body = page.getByRole('textbox', { name: 'Body', exact: true });
    await expect(body).toHaveAccessibleDescription('Markdown is supported.');
    await expect(page.getByRole('spinbutton', { name: 'Priority', exact: true })).toHaveAccessibleDescription('Higher runs first.');
  });

  test('each page names its tab', async ({ page }) => {
    await page.goto('/tasks');
    await expect(page).toHaveTitle('Tasks · onett');
    await page.goto('/');
    await expect(page).toHaveTitle('Overview · onett');
    // A run has no title of its own, so its tab carries the short ID.
    await page.goto(`/runs/${RUN_ID}`);
    await expect(page).toHaveTitle(`Run ${RUN_ID.slice(-8)} · onett`);
    // A task's tab carries the task's title once it has loaded.
    await page.goto(`/tasks/${TASK_ID}`);
    await expect(page).toHaveTitle(/^Make the dashboard handle absurdly long task .* · onett$/);
    // Moving between pages without a reload renames the tab too.
    // (Operations opens on Deploys, the first page of that section.)
    await page.getByRole('link', { name: 'Operations', exact: true }).click();
    await expect(page).toHaveTitle('Deploys · onett');
  });

  test('Deploys reports an offline paused request and recovers when reconnected', async ({ page }) => {
    await page.goto('/deploys');
    await expect(page.locator('tbody tr').first()).toBeVisible();
    await page.context().setOffline(true);
    await page.locator('.filter-bar select').selectOption('onett');
    await expect(page.getByText('Cannot reach onett.')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible();
    await expect(page.getByText('Loading deploys…')).toHaveCount(0);
    await page.context().setOffline(false);
    await expect(page.locator('tbody tr').first()).toBeVisible();
    await expect(page.getByText('Cannot reach onett.')).toHaveCount(0);
  });

  test('Deploys keeps a recovered session notice when returning to a denied filter offline', async ({ page }) => {
    let allProjectCalls = 0;
    await page.route('**/api/v1/deployments*', async (route) => {
      const url = new URL(route.request().url());
      const project = url.searchParams.get('project') ?? '';
      if (project === 'onett') {
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([
          { id: 'fresh', project: 'onett', ref: 'fresh-ref-123456', provider_id: 'local', state: 'healthy', log: 'fresh release log', started_at: '2026-12-01T00:00:00Z', updated_at: '2026-12-01T00:00:00Z' },
        ]) });
      }
      allProjectCalls++;
      if (allProjectCalls === 1) return route.fulfill({ status: 403, contentType: 'application/json', body: '{"error":"forbidden"}' });
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([
        { id: 'recovered', project: 'onett', ref: 'recovered-ref-1234', provider_id: 'local', state: 'deploying', started_at: '2026-12-01T00:00:00Z', updated_at: '2026-12-01T00:00:00Z' },
      ]) });
    });
    await page.goto('/deploys');
    await expect(page.getByText('You don’t have access to deploys.')).toBeVisible();
    await page.locator('.filter-bar select').selectOption('onett');
    await expect(page.getByText('healthy', { exact: true })).toBeVisible();
    await expect(page.getByText('You don’t have access to deploys.')).toHaveCount(0);

    await page.context().setOffline(true);
    await page.locator('.filter-bar select').selectOption('');
    await expect(page.getByText('Cannot reach onett.')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible();
    await expect(page.getByText('You don’t have access to deploys.')).toHaveCount(0);
    await expect(page.getByText('healthy')).toHaveCount(0);
    await expect(page.getByText('fresh release log')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'View release log' })).toHaveCount(0);
    const retry = page.getByRole('button', { name: 'Try again' });
    await retry.focus();
    await expect(retry).toBeFocused();
    await page.keyboard.press('Enter');

    await page.context().setOffline(false);
    await expect(page.getByText('deploying')).toBeVisible();
    await expect(page.getByText('Cannot reach onett.')).toHaveCount(0);
  });

  test('Deploys recovers a filter after its pre-denial request settles late on a phone', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    let releaseOld!: () => void;
    let oldRequestSeen!: () => void;
    const oldSeen = new Promise<void>((resolve) => { oldRequestSeen = resolve; });
    const oldReleased = new Promise<void>((resolve) => { releaseOld = resolve; });
    let allCalls = 0;
    await page.route('**/api/v1/projects', (route) => route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify([{ name: 'denied', repo: 'owner/denied' }, { name: 'recovered', repo: 'owner/recovered' }]),
    }));
    await page.route('**/api/v1/deployments*', async (route) => {
      const project = new URL(route.request().url()).searchParams.get('project') ?? '';
      if (project === '' && ++allCalls === 1) {
        oldRequestSeen();
        await oldReleased;
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([
          { id: 'stale', project: 'denied', ref: 'stale-ref-123456', provider_id: 'local', state: 'failed', log: 'stale private log', started_at: '2026-12-01T00:00:00Z', updated_at: '2026-12-01T00:00:00Z' },
        ]) });
      }
      if (project === 'denied') return route.fulfill({ status: 403, contentType: 'application/json', body: '{"error":"forbidden"}' });
      if (project === 'recovered') return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([
        { id: 'recovered', project: 'recovered', ref: 'fresh-ref-123456', provider_id: 'local', state: 'deploying', started_at: '2026-12-01T00:00:00Z', updated_at: '2026-12-01T00:00:00Z' },
      ]) });
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([
        { id: 'current', project: 'current', ref: 'current-ref-123456', provider_id: 'local', state: 'healthy', started_at: '2026-12-01T00:00:00Z', updated_at: '2026-12-01T00:00:00Z' },
      ]) });
    });
    await page.goto('/deploys');
    await oldSeen;
    const picker = page.locator('.filter-bar select');
    await picker.selectOption('denied');
    await expect(page.getByText('You don’t have access to deploys.')).toBeVisible();
    await picker.selectOption('recovered');
    await expect(page.getByText('deploying')).toBeVisible();
    await picker.selectOption('');
    releaseOld();
    await expect(page.getByText('Could not load deploys.')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible();
    await expect(page.getByText('failed')).toHaveCount(0);
    await expect(page.getByText('stale private log')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'View release log' })).toHaveCount(0);
    const retry = page.getByRole('button', { name: 'Try again' });
    await retry.focus();
    await expect(retry).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page.getByText('healthy', { exact: true })).toBeVisible();
    await expect(page.getByText('Could not load deploys.')).toHaveCount(0);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
    expect(overflow).toBe(false);
  });

  test('the first Tab stop skips to the page content', async ({ page }) => {
    await page.goto('/tasks');
    await page.locator('main.main').waitFor();
    const skip = page.getByRole('link', { name: 'Skip to content' });
    await page.keyboard.press('Tab');
    await expect(skip).toBeFocused();
    await expect(skip).toBeInViewport();
    await page.keyboard.press('Enter');
    await expect(page.locator('main#main')).toBeFocused();
    expect(new URL(page.url()).hash).toBe('');
  });
});

/** True when a tap `dy` pixels above the control's top edge, and below its bottom edge, lands on it. */
async function takesTapBeyondEdges(control: Locator, dy: number): Promise<boolean> {
  await control.scrollIntoViewIfNeeded();
  return control.evaluate((el, dy) => {
    const box = el.getBoundingClientRect();
    const x = box.left + box.width / 2;
    const hit = (y: number) => {
      const at = document.elementFromPoint(x, y);
      return !!at && (at === el || el.contains(at));
    };
    return hit(box.top - dy) && hit(box.bottom + dy);
  }, dy);
}

test.describe('tap targets, phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

  test('an ID chip and a text link take a tap at least 24px high', async ({ page }) => {
    await page.goto(`/tasks/${TASK_ID}`);
    const chip = page.locator('.id-chip').first();
    await chip.waitFor();
    const chipBox = await chip.boundingBox();
    // The chip keeps its 17px look; the area that takes the tap reaches 3.5px past each edge.
    expect(chipBox!.height).toBeLessThan(24);
    expect(chipBox!.height + 2 * 3.5).toBeGreaterThanOrEqual(24);
    expect(await takesTapBeyondEdges(chip, 3.5)).toBe(true);

    await page.goto('/users');
    const link = page.getByRole('button', { name: 'Set password' }).first();
    await link.waitFor();
    expect(await takesTapBeyondEdges(link, 3.5)).toBe(true);
  });
});

test.describe('chat thread, phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

  // With a thread open the "Chat" heading is hidden from sight to save the screen, but it is still
  // the page's h1 for a screen reader, and the tab is still named after it.
  test('the Chat heading stays the h1 while hidden', async ({ page }) => {
    await page.goto(`/chat/${CONV_ID}`);
    await page.locator('.chat-page .composer').waitFor();
    const h1 = page.getByRole('heading', { level: 1, name: 'Chat' });
    await expect(h1).toHaveCount(1);
    const box = (await page.locator('.chat-page > .page-header').boundingBox())!;
    expect(box.width).toBeLessThanOrEqual(1);
    expect(box.height).toBeLessThanOrEqual(1);
    await expect(page).toHaveTitle('Chat · onett');
  });
});
