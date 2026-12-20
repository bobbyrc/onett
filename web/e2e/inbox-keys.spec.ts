// The Inbox on a desktop: the keys (J K N A), the stamp and the next decision, with and without
// reduced motion, and no sideways scrolling under load. Data: the overview_bad and overview_stress
// fixtures (e2e/page-fixtures.ts), served by a small router of its own.
import { expect, test, type Page } from '@playwright/test';
import { mockBackend } from './mock';
import * as d from './page-fixtures';

test.use({ viewport: { width: 1440, height: 900 } });

/** Answers the Inbox's reads from one state. `decided` collects the approvals decided by POST. */
async function serve(page: Page, o: d.OverviewState) {
  await mockBackend(page);
  const posts: string[] = [];
  const decided = new Set<string>();
  await page.route('**/api/v1/**', async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const [head, a, b] = url.pathname.replace(/^\/api\/v1/, '').split('/').filter(Boolean);
    const json = (body: unknown) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
    if (req.method() === 'POST') {
      posts.push(`${req.method()} ${url.pathname}`);
      const approval = head === 'approvals' && b === 'decide' ? o.approvals.find((x) => x.id === a) : undefined;
      if (!approval) return route.fallback();
      decided.add(approval.id);
      return json({ ...approval, status: 'approved', decided_at: d.FROZEN });
    }
    if (req.method() !== 'GET') return route.fallback();
    const body =
      head === 'tasks' && a && b === 'change' ? d.taskChange(a)
      : head === 'control' && o.control ? o.control
      : head === 'problems' ? o.problems
      : head === 'projects' ? o.projects
      : head === 'stats' ? o.stats
      : head === 'approvals' ? o.approvals.filter((x) => !decided.has(x.id))
      : head === 'loops' ? o.loops
      : head === 'deployments' ? o.deployments
      : head === 'events' ? o.events
      : head === 'runs' && !a ? o.runs
      : head === 'tasks' && !a ? o.tasks
      : undefined;
    if (body === undefined) return route.fallback();
    return json(body);
  });
  return posts;
}

const open = (page: Page) => page.locator('[data-pane] [data-decision]');

async function walk(page: Page) {
  const posts = await serve(page, d.overviewBad);
  await page.goto('/');
  await expect(open(page)).toBeVisible();
  const first = await open(page).getAttribute('data-decision');

  // J opens the next decision and writes it to the URL; K goes back.
  await page.keyboard.press('j');
  await expect(page).toHaveURL(/need=/);
  await expect(open(page)).not.toHaveAttribute('data-decision', first!);
  const second = await open(page).getAttribute('data-decision');
  expect(new URL(page.url()).searchParams.get('need')).toBe(second);
  await page.keyboard.press('k');
  await expect(open(page)).toHaveAttribute('data-decision', first!);
  expect(new URL(page.url()).searchParams.get('need')).toBe(first);

  // N focuses the new-work bar, and a letter typed there is a letter, not a decision.
  await page.keyboard.press('n');
  const bar = page.getByLabel('What should onett do?');
  await expect(bar).toBeFocused();
  await page.keyboard.type('a');
  await expect(bar).toHaveValue('a');
  expect(posts).toEqual([]);

  // With focus on the page, A approves the merge that is open: the stamp covers the card, then the
  // decision before it opens (an approval is the last need, so there is no next).
  const approval = d.overviewBad.approvals[0];
  await page.goto(`/?need=${encodeURIComponent('approval:' + approval.id)}`);
  await expect(open(page)).toHaveAttribute('data-decision', approval.id);
  await page.keyboard.press('a');
  await expect(page.locator('.stamp')).toHaveText('Approved');
  expect(posts).toEqual([`POST /api/v1/approvals/${approval.id}/decide`]);
  await expect(page.locator('.stamp')).toHaveCount(0);
  await expect(open(page)).not.toHaveAttribute('data-decision', approval.id);
  expect(new URL(page.url()).searchParams.get('need')).not.toBe('approval:' + approval.id);
}

test('keys: J, K, N and A on the Inbox', async ({ page }) => {
  await walk(page);
});

test('keys: the same walk with reduced motion ends on the next decision', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await walk(page);
});

for (const width of [1440, 1100, 760, 390]) {
  test(`the Inbox under load, track open, does not scroll sideways at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await serve(page, d.overviewStress);
    await page.goto('/?track=1');
    // The track is for wide screens; narrower ones show each stage's tasks in its column.
    await expect(page.locator('[data-stage="queued"]')).toBeVisible();
    await page.waitForLoadState('networkidle');
    const { scrollWidth, clientWidth } = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      clientWidth: document.documentElement.clientWidth,
    }));
    expect(scrollWidth).toBeLessThanOrEqual(clientWidth);
  });
}
