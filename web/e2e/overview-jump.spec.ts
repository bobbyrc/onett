// On a phone the Inbox shows one thing at a time: tapping a queue row opens that decision alone,
// and "← Inbox" brings the queue back. Data: the overview_bad fixture (e2e/page-fixtures.ts),
// served by a small router of its own.
import { expect, test } from '@playwright/test';
import { mockBackend } from './mock';
import * as d from './page-fixtures';

test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

test('inbox: tapping a row opens its decision alone, and "← Inbox" brings the queue back', async ({ page }) => {
  await mockBackend(page);
  await page.route('**/api/v1/**', async (route) => {
    const req = route.request();
    if (req.method() !== 'GET') return route.fallback();
    const url = new URL(req.url());
    const [head, a, b] = url.pathname.replace(/^\/api\/v1/, '').split('/').filter(Boolean);
    const o = d.overviewBad;
    const body =
      head === 'tasks' && a && b === 'change' ? d.taskChange(a)
      : head === 'control' && o.control ? o.control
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
  const queue = page.locator('.inbox-queue');
  const pane = page.locator('.pane');
  const row = page.locator('[id^="need-approval:"] .q-row');
  await expect(row).toBeVisible();
  await expect(queue).toBeVisible();
  // The first need is a problem, so the pane shows it and not the merge approval.
  await row.tap();
  await expect(page).toHaveURL(/need=approval/);
  await expect(queue).toBeHidden();
  await expect(pane).toBeInViewport();
  await expect(pane.locator('.dec-title')).toHaveText(d.overviewBad.approvals[0].title);
  await expect(pane.locator('.dec-title')).toBeFocused();
  await pane.getByRole('link', { name: '← Inbox' }).tap();
  await expect(page).not.toHaveURL(/need=/);
  await expect(queue).toBeVisible();
  await expect(row).toBeInViewport();
  // The row tap and "← Inbox" are two history entries: back twice leaves without a need parameter.
  await page.goBack();
  await page.goBack();
  await expect(page).not.toHaveURL(/need=/);
});
