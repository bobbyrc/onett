import { expect, test } from '@playwright/test';
import { mockBackend } from './mock';
import { agents } from './page-fixtures';

test('an expanded prompt stops spanning the desktop grid when role details close', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await mockBackend(page);
  const prompt = Array.from({ length: 12 }, (_, i) => `# Instruction ${i + 1}`).join('\n');
  await page.route('**/api/v1/agents', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([{ ...agents[0], prompt_text: prompt }]) }),
  );

  await page.goto('/agents');
  const card = page.locator('article.agent-card').first();
  const details = card.locator('details.agent-role-details');
  await details.locator('summary').click();
  await card.getByRole('button', { name: 'Show full prompt' }).click();
  await expect(card).toHaveClass(/agent-card--wide/);

  await details.locator('summary').click();
  await expect(card).not.toHaveClass(/agent-card--wide/);
});
