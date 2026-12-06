// The board sentence names the needs after the first as links; tapping one scrolls its row into view.
// Data: the overview_bad fixture (e2e/page-fixtures.ts), served by a small router of its own.
import { expect, test } from '@playwright/test';
import { mockBackend } from './mock';
import * as d from './page-fixtures';

test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

test('overview: tapping a need in the sentence puts its row in the viewport', async ({ page }) => {
  await mockBackend(page);
  await page.route('**/api/v1/**', async (route) => {
    const req = route.request();
    if (req.method() !== 'GET') return route.fallback();
    const url = new URL(req.url());
    const [head, a] = url.pathname.replace(/^\/api\/v1/, '').split('/').filter(Boolean);
    const o = d.overviewBad;
    const body =
      head === 'control' && o.control ? o.control
      : head === 'problems' ? o.problems
      : head === 'projects' ? o.projects
      : head === 'stats' ? o.stats
      : head === 'approvals' ? o.approvals
      : head === 'loops' ? o.loops
      : head === 'deployments' ? o.deployments
      : head === 'events' ? o.events
      : head === 'runs' && !a ? o.runs
      : head === 'tasks' && !a ? o.tasks
      : undefined;
    if (body === undefined) return route.fallback();
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
  });
  await page.goto('/');
  const sentence = page.locator('.ov-verdict-text');
  const verdictLinks = sentence.locator('.ov-verdict-link');
  await expect(verdictLinks).toHaveCount(5);
  await expect(verdictLinks).toHaveText([
    'Go to first item',
    '2 loops failing on widgets',
    'Goal blocked on widgets',
    'Blocked on onett',
    'Merge approval on onett: Show elapsed time on running tool rows from tool_progress (#297)',
  ]);
  const firstLink = sentence.getByRole('link', { name: 'Go to first item' });
  const link = sentence.getByRole('link', { name: 'Merge approval on onett' });
  const row = page.locator('[id^="need-approval:"]');
  const firstRow = page.locator('[id^="need-blocked_tasks:"]').first();
  await expect(row).not.toBeInViewport();
  await firstLink.tap();
  await expect(firstRow).toBeInViewport();
  await expect(firstRow.locator('.ov-need-title a')).toBeFocused();
  await link.tap();
  await expect(row).toBeInViewport();
  await expect(row.locator('.ov-need-title a')).toBeFocused();
});
