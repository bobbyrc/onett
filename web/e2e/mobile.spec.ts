// Mobile layout check: every route at two phone sizes, against a fully mocked backend.
//
//   overflow  the page is no wider than the viewport (no sideways scrolling)
//   content   <main> starts inside the viewport at the top and ends inside it at the bottom
//   nav       with the menu open every nav item is the topmost element at its centre
//             (once per viewport: the shell is shared)
//
// Run with `npm run test:mobile`. Screenshots of every route land in e2e-results/screenshots.
import { expect, test, type Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { CHAT_TASK_ID, CONV_ID, GOAL_ID, RUN_ID, TASK_ID, TRIGGER_ID, chatMessages, conversations, longChatMessages, runs } from './fixtures';
import { mockBackend } from './mock';

const VIEWPORTS = [
  { name: 'iphone-390x844', width: 390, height: 844, isMobile: true, hasTouch: true, deviceScaleFactor: 2 },
  { name: 'android-360x800', width: 360, height: 800, isMobile: true, hasTouch: true, deviceScaleFactor: 2 },
] as const;

const ROUTES = [
  '/',
  '/projects',
  '/chat',
  `/chat/${CONV_ID}`,
  `/chat/task/${CHAT_TASK_ID}`,
  '/goals',
  `/goals/${GOAL_ID}`,
  '/tasks',
  `/tasks/${TASK_ID}`,
  '/runs',
  `/runs/${RUN_ID}`,
  '/approvals',
  '/deploys',
  '/signals',
  '/friction',
  '/loops',
  '/triggers',
  '/triggers?tab=firings',
  `/triggers/${TRIGGER_ID}`,
  '/agents',
  '/config',
  '/config?section=channels',
  '/users',
];

type Check = 'overflow' | 'content' | 'nav';

// The one list of known mobile bugs. Each route/assertion pair here is skipped with test.fixme
// (not test.fail), so a parallel fix that makes one pass never breaks CI. Remove the entry in
// the same PR that fixes the bug. Keys are ROUTES entries; a key may also list a viewport name
// to limit it, as 'overflow@android-360x800'.
const KNOWN_MOBILE_FAILURES: Record<string, string[]> = {};

const isKnown = (route: string, check: Check, viewport: string) => {
  const entries = KNOWN_MOBILE_FAILURES[route] ?? [];
  return entries.includes(check) || entries.includes(`${check}@${viewport}`);
};

/** Opens a route and waits until it has rendered and its data has loaded. */
async function open(page: Page, route: string) {
  await mockBackend(page);
  await page.goto(route);
  await page.locator('main.main').waitFor();
  await page.waitForLoadState('networkidle');
  await expect(page.getByText('Loading…')).toHaveCount(0);
  await page.evaluate(() => document.fonts.ready);
}

const slug = (route: string) => (route === '/' ? 'overview' : route.slice(1).replace(/[^a-zA-Z0-9]+/g, '-'));

/** Opens the drawer and polls until every nav item is the topmost element at its centre. */
async function expectNavReachable(page: Page) {
  await page.getByRole('button', { name: 'Menu' }).click();
  await expect(page.locator('#sidebar')).toHaveClass(/open/);
  const items = page.locator('nav[aria-label="Main"] .nav-item');
  expect(await items.count()).toBeGreaterThan(10);
  // Poll: the drawer slides in, so the first reads may still be mid-transition.
  await expect
    .poll(
      () =>
        page.evaluate(() => {
          const blocked: string[] = [];
          for (const el of Array.from(document.querySelectorAll('nav[aria-label="Main"] .nav-item'))) {
            const r = el.getBoundingClientRect();
            const cx = r.left + r.width / 2;
            const cy = r.top + r.height / 2;
            const top = document.elementFromPoint(cx, cy);
            if (!top || !(top === el || el.contains(top))) {
              const t = top ? `${top.tagName.toLowerCase()}.${String(top.className)}` : 'nothing';
              blocked.push(`"${el.textContent?.trim()}" at (${Math.round(cx)},${Math.round(cy)}) is covered by ${t}`);
            }
          }
          return blocked;
        }),
      { timeout: 5_000 },
    )
    .toEqual([]);
}

for (const vp of VIEWPORTS) {
  test.describe(vp.name, () => {
    test.use({
      viewport: { width: vp.width, height: vp.height },
      isMobile: vp.isMobile,
      hasTouch: vp.hasTouch,
      deviceScaleFactor: vp.deviceScaleFactor,
    });

    for (const route of ROUTES) {
      test.describe(route, () => {
        test('screenshot', async ({ page }) => {
          await open(page, route);
          mkdirSync(`e2e-results/screenshots/${vp.name}`, { recursive: true });
          await page.screenshot({ path: `e2e-results/screenshots/${vp.name}/${slug(route)}.png`, fullPage: true });
        });

        test('no horizontal overflow', async ({ page }) => {
          test.fixme(isKnown(route, 'overflow', vp.name), 'known mobile bug: see KNOWN_MOBILE_FAILURES');
          await open(page, route);
          const result = await page.evaluate(() => {
            const root = document.documentElement;
            const vw = root.clientWidth;
            const name = (el: Element) => {
              const cls = typeof el.className === 'string' && el.className ? `.${el.className.trim().split(/\s+/).join('.')}` : '';
              return `${el.tagName.toLowerCase()}${el.id ? `#${el.id}` : ''}${cls}`;
            };
            const all = Array.from(document.body.querySelectorAll('*'));
            // Elements whose box sticks out past the right edge...
            const offenders = all
              .map((el) => ({ el, r: el.getBoundingClientRect() }))
              .filter(({ r }) => r.width > 0 && r.right > vw + 0.5)
              .slice(0, 12)
              .map(({ el, r }) => `${name(el)} (right=${Math.round(r.right)})`);
            // ...and boxes inside the viewport whose own content (unbroken text) spills out.
            for (const el of all) {
              if (offenders.length >= 16) break;
              if (el.scrollWidth > el.clientWidth + 1 && el.clientWidth > 0 && el.getBoundingClientRect().right <= vw + 0.5) {
                offenders.push(`${name(el)} (content ${el.scrollWidth}px in a ${el.clientWidth}px box)`);
              }
            }
            return { scrollWidth: root.scrollWidth, clientWidth: vw, offenders };
          });
          expect(
            result.scrollWidth,
            `page is ${result.scrollWidth}px wide in a ${result.clientWidth}px viewport. Elements past the right edge:\n  ${result.offenders.join('\n  ')}`,
          ).toBeLessThanOrEqual(result.clientWidth);
        });

        test('main content stays in the viewport', async ({ page }) => {
          test.fixme(isKnown(route, 'content', vp.name), 'known mobile bug: see KNOWN_MOBILE_FAILURES');
          await open(page, route);
          const measure = (where: 'top' | 'end') =>
            page.evaluate((w) => {
              const main = document.querySelector('main.main') as HTMLElement;
              if (w === 'top') {
                window.scrollTo(0, 0);
                main.scrollTop = 0;
              } else {
                window.scrollTo(0, document.documentElement.scrollHeight);
                main.scrollTop = main.scrollHeight;
              }
              const r = main.getBoundingClientRect();
              return { top: r.top, bottom: r.bottom, vh: window.innerHeight };
            }, where);
          const top = await measure('top');
          expect(top.top, `main top is ${top.top}px at scroll top (viewport ${top.vh}px high)`).toBeGreaterThanOrEqual(-0.5);
          expect(top.top, `main top is ${top.top}px at scroll top (viewport ${top.vh}px high)`).toBeLessThan(top.vh);
          const end = await measure('end');
          expect(end.bottom, `main bottom is ${end.bottom}px at scroll end (viewport ${end.vh}px high)`).toBeGreaterThan(0);
          expect(end.bottom, `main bottom is ${end.bottom}px at scroll end (viewport ${end.vh}px high)`).toBeLessThanOrEqual(end.vh + 0.5);
        });
      });
    }

    test('deploy release log opens by keyboard and Escape restores focus', async ({ page }) => {
      await open(page, '/deploys');
      const trigger = page.getByRole('button', { name: 'View release log' }).first();
      await trigger.focus();
      await page.keyboard.press('Enter');
      await expect(page.getByRole('dialog', { name: 'Release 0123456 log' })).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(page.getByRole('dialog')).toHaveCount(0);
      await expect(trigger).toBeFocused();
    });

    test('deploy destinations follow the release log in keyboard order', async ({ page }) => {
      await open(page, '/deploys');
      const failed = page.locator('.table tbody tr').filter({ hasText: 'failed' }).first();
      const log = failed.getByRole('button', { name: 'View release log' });
      await log.focus();
      await page.keyboard.press('Tab');
      await expect(failed.getByRole('link', { name: 'Open incident task' })).toBeFocused();
      await page.keyboard.press('Tab');
      await expect(failed.getByRole('link', { name: 'Open merged task' })).toBeFocused();
    });

    // Stacked cards: a title cell with a second line (the task's kind and origin) must sit under
    // the title at full card width, not squeeze into a column beside it.
    test('tasks: the title cell stacks its meta line under the title', async ({ page }) => {
      await open(page, '/tasks');
      const cell = page.locator('.table .cell-stack').first();
      const link = await cell.locator('a').boundingBox();
      const meta = await cell.locator('.muted.small').boundingBox();
      expect(meta!.y).toBeGreaterThanOrEqual(link!.y + link!.height - 1);
      expect(meta!.width).toBeGreaterThan(150);
    });

    // A goal with no controls left (done) would otherwise show a bare "Controls" label.
    test('goals: a done goal shows no empty Controls row', async ({ page }) => {
      await open(page, '/goals');
      const card = page.locator('.table tbody tr').filter({ hasText: 'Short goal' });
      await expect(card).toHaveCount(1);
      await expect(card.locator('td[data-label="Controls"]')).toBeHidden();
    });

    test('mobile menu: every nav item is reachable', async ({ page }) => {
      test.fixme(isKnown('menu', 'nav', vp.name), 'known mobile bug: see KNOWN_MOBILE_FAILURES');
      await open(page, '/');
      await expectNavReachable(page);
    });

    // Chromium reports env(safe-area-inset-top) as 0, so the plain check above cannot see the
    // notch bug (the top bar growing taller than the drawer's offset). Setting --topbar-h to what
    // a 47px notch gives makes the real top bar that tall; a drawer with a fixed offset would
    // start under the bar and cover the first item.
    test('mobile menu: every nav item is reachable under a 47px notch', async ({ page }) => {
      await open(page, '/');
      await page.addStyleTag({ content: ':root { --topbar-h: calc(56px + 47px) !important; }' });
      const bar = await page.locator('.topbar').boundingBox();
      expect(bar?.height).toBeCloseTo(103, 0);
      await expectNavReachable(page);
      const side = await page.locator('#sidebar').boundingBox();
      expect(side?.y).toBeCloseTo(103, 0);
    });

    // The top bar sits flush under the status bar in both colour schemes: its colour is the
    // theme-color Safari tints its own bar with, it stays at the top edge while the page scrolls,
    // and its top padding is the safe-area inset (faked through --topbar-h, as above).
    for (const scheme of ['light', 'dark'] as const) {
      test(`top bar matches theme-color and sits at the safe-area inset (${scheme})`, async ({ page }) => {
        await page.emulateMedia({ colorScheme: scheme });
        await open(page, '/tasks');
        await page.addStyleTag({ content: ':root { --topbar-h: calc(56px + 47px) !important; }' });
        const bar = page.locator('.topbar');
        const bg = await bar.evaluate((el) => getComputedStyle(el).backgroundColor);
        const themeColor = await page.evaluate((s) => {
          const metas = [...document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]')];
          const m = metas.find((x) => matchMedia(x.media || 'all').matches && x.media.includes(s));
          const probe = document.createElement('i');
          probe.style.color = m?.content ?? '';
          document.body.append(probe);
          const c = getComputedStyle(probe).color;
          probe.remove();
          return c;
        }, scheme);
        expect(bg).toBe(themeColor);
        expect(await bar.evaluate((el) => getComputedStyle(el).paddingTop)).toBe('47px');
        await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
        expect((await bar.boundingBox())?.y).toBeCloseTo(0, 0);
        mkdirSync(`e2e-results/screenshots/${vp.name}`, { recursive: true });
        await page.screenshot({ path: `e2e-results/screenshots/${vp.name}/topbar-${scheme}.png` });
      });
    }

    // Same trick for the home indicator: the chat composer is sticky to the bottom edge, so on a
    // notched iPhone its lower ~34px sits under the indicator. --composer-inset stands in for
    // env(safe-area-inset-bottom), which Chromium reports as 0.
    // Several pending files, some with very long names: the chips wrap inside the composer, the
    // page stays no wider than the screen, and every composer control is at least 32px to tap.
    test('chat composer with several pending attachments fits and is tappable', async ({ page }) => {
      await open(page, `/chat/${CONV_ID}`);
      const long = 'a-very-long-file-name-that-must-be-cut-with-an-ellipsis-instead-of-pushing-the-page-wider.txt';
      const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
      await page.getByTestId('attach-input').setInputFiles([
        { name: 'photo-1.png', mimeType: 'image/png', buffer: png },
        { name: 'photo-2.png', mimeType: 'image/png', buffer: png },
        { name: long, mimeType: 'text/plain', buffer: Buffer.from('hello') },
        { name: 'notes.md', mimeType: 'text/markdown', buffer: Buffer.from('# hi') },
      ]);
      const chips = page.locator('.composer .att-chip');
      await expect(chips).toHaveCount(4);
      await expect(page.locator('.composer progress')).toHaveCount(0);
      const vw = page.viewportSize()!.width;
      for (const box of await Promise.all((await chips.all()).map((c) => c.boundingBox()))) {
        expect(box!.x).toBeGreaterThanOrEqual(0);
        expect(box!.x + box!.width).toBeLessThanOrEqual(vw);
      }
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(vw);
      for (const button of await page.locator('.composer .att-remove, .composer .icon-btn').all()) {
        const box = await button.boundingBox();
        expect(box!.width).toBeGreaterThanOrEqual(32);
        expect(box!.height).toBeGreaterThanOrEqual(32);
      }
      await expect(page.getByRole('button', { name: 'Add a photo' })).toBeVisible();
      mkdirSync(`e2e-results/screenshots/${vp.name}`, { recursive: true });
      await page.screenshot({ path: `e2e-results/screenshots/${vp.name}/chat-composer-attachments.png` });
    });

    // The chip under the turn that created a goal carries a long title and two links: it wraps
    // inside the screen and the page gets no wider.
    test('chat: a goal chip with a long title wraps without overflow', async ({ page }) => {
      await open(page, `/chat/${CONV_ID}`);
      const chip = page.locator('.tr-chip', { hasText: 'Goal:' });
      await expect(chip).toBeVisible();
      await expect(chip.getByRole('link', { name: 'open goal' })).toBeVisible();
      await expect(chip.getByRole('link', { name: 'conversation' })).toBeVisible();
      const vw = page.viewportSize()!.width;
      const box = (await chip.boundingBox())!;
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(vw);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(vw);
    });

    // A long title in a stacked card must wrap whole (or end in an ellipsis), never be cut mid-word
    // by the cell: every title line sits inside its cell and the cell hides no overflow.
    test('stacked cards wrap long titles instead of clipping them', async ({ page }) => {
      await open(page, '/signals');
      const cells = page.locator('td[data-label="Title"]');
      expect(await cells.count()).toBeGreaterThan(0);
      for (const cell of await cells.all()) {
        const { clipped, hidden } = await cell.evaluate((el) => ({
          clipped: el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1,
          hidden: getComputedStyle(el).overflow !== 'visible' && getComputedStyle(el).textOverflow !== 'ellipsis',
        }));
        expect(clipped).toBe(false);
        expect(hidden).toBe(false);
      }
    });

    test('chat code blocks: no page overflow, copy and wrap are tappable', async ({ page }) => {
      await open(page, `/chat/${CONV_ID}`);
      const blocks = page.locator('.code-block');
      await expect(blocks).toHaveCount(2);
      const vw = page.viewportSize()!.width;
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(vw);
      const coarse = await page.evaluate(() => matchMedia('(pointer: coarse)').matches);
      for (const button of await page.locator('.code-block-btn').all()) {
        await button.scrollIntoViewIfNeeded();
        const box = await button.boundingBox();
        expect(box!.x + box!.width).toBeLessThanOrEqual(vw);
        if (coarse) {
          expect(box!.width).toBeGreaterThanOrEqual(44);
          expect(box!.height).toBeGreaterThanOrEqual(44);
        }
      }
      const go = blocks.nth(0);
      const goPre = go.locator('pre');
      expect(await goPre.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true);
      await go.getByRole('button', { name: /^Wrap/ }).tap();
      await expect(go.getByRole('button', { name: /^Wrap/ })).toHaveAttribute('aria-pressed', 'true');
      expect(await goPre.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(vw);
      await go.scrollIntoViewIfNeeded();
      mkdirSync(`e2e-results/screenshots/${vp.name}`, { recursive: true });
      await page.screenshot({ path: `e2e-results/screenshots/${vp.name}/chat-code-blocks.png` });
    });

    test('chat composer clears a 34px home indicator', async ({ page }) => {
      await open(page, `/chat/${CONV_ID}`);
      await page.addStyleTag({ content: ':root { --composer-inset: 34px !important; }' });
      await page.evaluate(() => {
        window.scrollTo(0, 0);
        const main = document.querySelector('main.main') as HTMLElement;
        main.scrollTop = 0;
      });
      const box = await page.locator('.chat-page .composer').boundingBox();
      const vh = page.viewportSize()!.height;
      expect(box, 'composer is rendered').not.toBeNull();
      expect(vh - (box!.y + box!.height), `composer bottom is ${box!.y + box!.height}px in a ${vh}px viewport`).toBeGreaterThanOrEqual(33.5);
    });

    // An open thread's header folds into two 44px rows, so the transcript starts high on the screen:
    // its top is at most 180px down (top bar included). The back link, Close and each view switch
    // segment take a 44px tap (a segment draws 36px and takes taps 4px past each edge).
    for (const route of [`/chat/${CONV_ID}`, `/chat/task/${CHAT_TASK_ID}`]) {
      test(`chat thread header is two short rows (${route})`, async ({ page }) => {
        await open(page, route);
        const top = await page.locator('.chat-page .messages-scroll').evaluate((el) => el.getBoundingClientRect().top);
        expect(top, `the transcript starts ${top}px down`).toBeLessThanOrEqual(180);
        const vw = page.viewportSize()!.width;
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(vw);

        const boxed = [page.getByRole('link', { name: 'Conversations' })];
        if (route.includes('/task/')) boxed.push(page.getByRole('button', { name: 'Close', exact: true }));
        for (const control of boxed) {
          await expect(control).toBeVisible();
          const box = (await control.boundingBox())!;
          expect(box.width).toBeGreaterThanOrEqual(44);
          expect(box.height).toBeGreaterThanOrEqual(44);
          expect(box.x + box.width).toBeLessThanOrEqual(vw);
        }
        const segments = page.getByRole('group', { name: 'Transcript view' }).getByRole('button');
        await expect(segments).toHaveCount(2);
        for (const segment of await segments.all()) {
          const box = (await segment.boundingBox())!;
          expect(box.width).toBeGreaterThanOrEqual(44);
          expect(box.x + box.width).toBeLessThanOrEqual(vw);
          const hits = await segment.evaluate((el) => {
            const r = el.getBoundingClientRect();
            const x = r.left + r.width / 2;
            // The topmost element 22px either side of the centre is the segment (or its ::after).
            return [r.top + r.height / 2 - 21.5, r.top + r.height / 2 + 21.5].map((y) => {
              const at = document.elementFromPoint(x, y);
              return !!at && (at === el || el.contains(at));
            });
          });
          expect(hits, 'the segment takes a tap 22px above and below its centre').toEqual([true, true]);
        }
      });
    }

    // Touch devices have no hover, so the per-message copy button is always shown, 44px or more,
    // and inside the screen.
    // A stopped turn's note: the sentence wraps, Try again sits under it, and nothing pushes the page wider.
    test('chat turn-stopped note fits and its button is tappable', async ({ page }) => {
      await mockBackend(page);
      const at = '2026-01-01T00:00:00Z';
      await page.route('**/api/v1/conversations/*', (route) =>
        route.request().method() === 'GET'
          ? route.fulfill({
              status: 200,
              contentType: 'application/json',
              body: JSON.stringify({
                conversation: conversations[0],
                messages: [
                  { id: 'mob-u', conversation_id: conversations[0].id, role: 'user', text: 'go', created_at: at },
                  {
                    id: 'mob-a', conversation_id: conversations[0].id, role: 'assistant', kind: 'turn_error',
                    text: `I can't run: ${'x'.repeat(200)}`, created_at: at,
                  },
                ],
              }),
            })
          : route.fallback(),
      );
      await page.goto(`/chat/${CONV_ID}`);
      const note = page.locator('.tr-turn-error');
      await note.waitFor();
      await page.getByText('Details').click();
      const vw = page.viewportSize()!.width;
      const button = note.getByRole('button', { name: 'Try again' });
      const box = await button.boundingBox();
      expect(box!.height).toBeGreaterThanOrEqual(44);
      expect(box!.x).toBeGreaterThanOrEqual(0);
      expect(box!.x + box!.width).toBeLessThanOrEqual(vw);
      const noteBox = await note.boundingBox();
      expect(noteBox!.x + noteBox!.width).toBeLessThanOrEqual(vw);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(vw);
    });

    test('chat message copy buttons are visible and tappable without hover', async ({ page }) => {
      await open(page, `/chat/${CONV_ID}`);
      const buttons = page.getByRole('button', { name: 'Copy message' });
      await expect(buttons.first()).toBeVisible();
      const vw = page.viewportSize()!.width;
      for (const b of await buttons.all()) {
        // toBeVisible ignores opacity, so check the wrapper that fades in on hover.
        expect(await b.evaluate((el) => getComputedStyle(el.parentElement!).opacity)).toBe('1');
        const box = await b.boundingBox();
        expect(box!.width).toBeGreaterThanOrEqual(44);
        expect(box!.height).toBeGreaterThanOrEqual(44);
        expect(box!.x).toBeGreaterThanOrEqual(0);
        expect(box!.x + box!.width).toBeLessThanOrEqual(vw);
      }
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(vw);
    });

    // A 5-call run (long command, edit, error): collapsed and expanded it stays inside the screen
    // and the run header and every call row are at least 44px tall on touch.
    test('chat tool run: no overflow, header and call rows are tappable', async ({ page }) => {
      await open(page, `/chat/task/${CHAT_TASK_ID}`);
      const vw = page.viewportSize()!.width;
      // A finished turn's work starts collapsed under its "Worked for" line.
      const worked = page.getByRole('button', { name: /^Worked/ }).first();
      await worked.scrollIntoViewIfNeeded();
      await worked.click();
      const head = page.getByRole('button', { name: /Ran 2 commands, read 1 file, edited 1 file, searched 1 time/ }).first();
      await head.scrollIntoViewIfNeeded();
      await expect(head).toHaveAttribute('aria-expanded', 'false');
      const coarse = await page.evaluate(() => matchMedia('(pointer: coarse)').matches);
      const check = async (button: ReturnType<Page['locator']>) => {
        const box = await button.boundingBox();
        expect(box!.x).toBeGreaterThanOrEqual(0);
        expect(box!.x + box!.width).toBeLessThanOrEqual(vw);
        if (coarse) expect(box!.height).toBeGreaterThanOrEqual(44);
      };
      await check(head);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(vw);
      await head.tap();
      await expect(head).toHaveAttribute('aria-expanded', 'true');
      const rows = page.locator('.tl-calls').first().locator('.tl-row');
      await expect(rows).toHaveCount(5);
      for (const row of await rows.all()) await check(row);
      await rows.nth(4).tap();
      await expect(rows.nth(4)).toHaveAttribute('aria-expanded', 'true');
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(vw);
      mkdirSync(`e2e-results/screenshots/${vp.name}`, { recursive: true });
      await page.screenshot({ path: `e2e-results/screenshots/${vp.name}/chat-tool-run.png` });
    });

    // A long chat opens at the end. Scrolling up shows the Jump to latest pill: inside the screen,
    // clear of the composer, 32px tall; tapping it returns to the end and hides it.
    test('chat Jump to latest pill is visible, tappable and returns to the bottom', async ({ page }) => {
      // Same steps as open(), with the long conversation routed after the mock so it wins.
      await mockBackend(page);
      await page.route(`**/api/v1/conversations/${CONV_ID}`, (route) =>
        route.fulfill({ json: { conversation: conversations[0], messages: longChatMessages } }),
      );
      await page.goto(`/chat/${CONV_ID}`);
      await page.locator('main.main').waitFor();
      await page.waitForLoadState('networkidle');
      const distanceFromEnd = () =>
        page.evaluate(() => {
          // The message list scrolls inside a one-screen page; the window never does.
          const r = document.querySelector('.messages-scroll') as HTMLElement;
          return r.scrollHeight - r.scrollTop - r.clientHeight;
        });
      await expect.poll(distanceFromEnd).toBeLessThan(2);
      const pill = page.getByRole('button', { name: /jump to latest/i });
      await expect(pill).toHaveCount(0);

      // A late layout pass can re-pin the view to the end after we scroll away (the hook still counts
      // the reader as following until its scroll event lands), so retry until the pill sticks.
      await expect(async () => {
        await page.evaluate(() => ((document.querySelector('.messages-scroll') as HTMLElement).scrollTop = 0));
        await expect(pill).toBeVisible({ timeout: 1000 });
      }).toPass({ timeout: 10_000 });
      const box = (await pill.boundingBox())!;
      const composer = (await page.locator('.chat-page .composer').boundingBox())!;
      const vw = page.viewportSize()!.width;
      expect(box.height).toBeGreaterThanOrEqual(32);
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(vw);
      expect(box.y + box.height).toBeLessThanOrEqual(composer.y);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(vw);
      mkdirSync(`e2e-results/screenshots/${vp.name}`, { recursive: true });
      await page.screenshot({ path: `e2e-results/screenshots/${vp.name}/chat-jump-to-latest.png` });

      await pill.tap();
      await expect.poll(distanceFromEnd).toBeLessThan(2);
      await expect(pill).toHaveCount(0);
    });

    // A long draft stops growing at 40% of the screen and scrolls inside the field, so the
    // composer stays on screen; Send and Attach stay 32px tappable.
    test('chat composer caps a 30-line draft and keeps Send tappable', async ({ page }) => {
      await open(page, `/chat/${CONV_ID}`);
      await page.addStyleTag({ content: ':root { --composer-inset: 34px !important; }' });
      const field = page.getByLabel('Message the orchestrator');
      await field.fill(Array.from({ length: 30 }, (_, i) => `line ${i + 1}`).join('\n'));
      const vh = page.viewportSize()!.height;
      const vw = page.viewportSize()!.width;
      const fieldBox = (await field.boundingBox())!;
      expect(fieldBox.height).toBeLessThanOrEqual(vh * 0.4 + 1);
      expect(fieldBox.height, 'grows to the cap, not one line').toBeGreaterThanOrEqual(vh * 0.4 - 2);
      expect(await field.evaluate((el) => el.scrollHeight > el.clientHeight)).toBe(true);
      const box = (await page.locator('.chat-page .composer').boundingBox())!;
      expect(box.y).toBeGreaterThanOrEqual(0);
      expect(vh - (box.y + box.height)).toBeGreaterThanOrEqual(33.5);
      for (const name of ['Send', 'Attach files']) {
        const b = (await page.getByRole('button', { name, exact: true }).boundingBox())!;
        expect(b.width, name).toBeGreaterThanOrEqual(32);
        expect(b.height, name).toBeGreaterThanOrEqual(32);
        expect(b.x + b.width, name).toBeLessThanOrEqual(vw);
      }
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(vw);
      mkdirSync(`e2e-results/screenshots/${vp.name}`, { recursive: true });
      await page.screenshot({ path: `e2e-results/screenshots/${vp.name}/chat-composer-long-draft.png` });
    });

    test('chat activity line: fits without overflow, link is tappable', async ({ page }) => {
      const vw = page.viewportSize()!.width;
      // The mock resolves this task id to the awaiting-approval task, so the thread shows
      // "Waiting for you". The other wordings are covered by ActivityLine*.test.tsx.
      await open(page, `/chat/task/${CHAT_TASK_ID}`);
      const line = page.locator('.chat-page .activity-line');
      await line.scrollIntoViewIfNeeded();
      await expect(line).toContainText(/Waiting for you/);
      const box = await line.boundingBox();
      expect(box!.x).toBeGreaterThanOrEqual(0);
      expect(box!.x + box!.width).toBeLessThanOrEqual(vw);
      expect(box!.height).toBeLessThanOrEqual(56);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(vw);
      mkdirSync(`e2e-results/screenshots/${vp.name}`, { recursive: true });
      await page.screenshot({ path: `e2e-results/screenshots/${vp.name}/chat-activity.png` });
    });

    test('chat list rows fit without overflow and the meta line ellipses', async ({ page }) => {
      const vw = page.viewportSize()!.width;
      await mockBackend(page);
      const long = 'A very long conversation title that keeps going well past the edge of a phone screen';
      const rows = [
        { ...conversations[0], id: 'ml-1', title: long, busy: true },
        { ...conversations[0], id: 'ml-2', title: long, last_turn: { run_id: RUN_ID, status: 'failed', rate_limited: true } },
        { ...conversations[0], id: 'ml-3', title: long, goal_id: GOAL_ID, queued: 12 },
        { ...conversations[0], id: 'ml-4', title: long, kind: 'trigger', last_turn: { run_id: RUN_ID, status: 'stalled', rate_limited: false } },
      ];
      await page.route('**/api/v1/conversations', (route) => route.fulfill({ json: rows }));
      await page.goto('/chat');
      await page.locator('.chat-page .conv-meta').first().waitFor();
      for (const meta of await page.locator('.chat-page .conv-meta').all()) {
        const box = (await meta.boundingBox())!;
        expect(box.x).toBeGreaterThanOrEqual(0);
        expect(box.x + box.width).toBeLessThanOrEqual(vw);
      }
      const text = page.locator('.chat-page .conv-meta-text').first();
      expect(await text.evaluate((el) => getComputedStyle(el).textOverflow)).toBe('ellipsis');
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(vw);
    });

    test('chat lost-contact line fits without overflow', async ({ page }) => {
      const vw = page.viewportSize()!.width;
      await mockBackend(page);
      const live = { ...conversations[0], busy: true, active_run_id: RUN_ID };
      await page.route('**/api/v1/conversations', (route) => route.fulfill({ json: [live] }));
      await page.route('**/api/v1/conversations/*', (route) =>
        route.request().method() === 'GET' ? route.fulfill({ json: { conversation: live, messages: chatMessages } }) : route.fallback(),
      );
      // The stream never comes up, so after 5 seconds the working turn reads as lost contact.
      await page.routeWebSocket(/\/api\/v1\/ws/, (ws) => void ws.close());
      await page.goto(`/chat/${CONV_ID}`);
      const line = page.locator('.chat-page .activity-lost');
      await line.scrollIntoViewIfNeeded();
      await expect(line).toHaveText('Lost contact with onett. Reconnecting…');
      const box = (await line.boundingBox())!;
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(vw);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(vw);
    });

    test('chat shell and draft stay visible through an offline reconnect', async ({ page }) => {
      await mockBackend(page);
      let dropSocket: (() => void) | undefined;
      await page.routeWebSocket(/\/api\/v1\/ws/, (ws) => {
        dropSocket = () => ws.close();
        ws.onMessage((raw) => {
          const msg = JSON.parse(String(raw)) as { kind: string; run_id?: string; conversation_id?: string };
          if (msg.kind === 'subscribe') ws.send(JSON.stringify({ kind: 'subscribed', run_id: msg.run_id, conversation_id: msg.conversation_id }));
        });
      });
      await page.goto(`/chat/${CONV_ID}`);
      const announcer = page.locator('main.main [role="status"].sr-only');
      await expect(announcer).toBeAttached();
      await announcer.evaluate((el) => el.setAttribute('data-announcer-probe', 'same-node'));
      const draft = page.getByLabel('Message the orchestrator');
      await expect(draft).toBeVisible();
      await draft.fill('keep this draft');
      await page.context().setOffline(true);
      dropSocket?.();
      const warning = page.locator('.connection-warning');
      await expect(warning).toContainText('Reconnecting…');
      await expect(warning).toContainText('Updates may be out of date.');
      await expect(announcer).toHaveText('Connection interrupted. Updates may be out of date.');
      await expect(page.getByText("You're offline. Your draft is still here.")).toBeVisible();
      await expect(page.getByRole('button', { name: 'Send', exact: true })).toBeDisabled();
      await expect(page.getByRole('button', { name: 'Menu' })).toHaveAttribute('aria-expanded', 'false');
      await expect(warning).toHaveCount(1);
      if (vp.width === 390) {
        await page.locator('.chat-page').evaluate((el) => el.style.setProperty('--composer-inset', '34px'));
        const bounds = await page.evaluate(() => {
          const composer = document.querySelector('.composer-dock')!.getBoundingClientRect();
          return { documentHeight: document.documentElement.scrollHeight, viewportHeight: window.innerHeight, composerBottom: composer.bottom };
        });
        expect(bounds.documentHeight).toBeLessThanOrEqual(bounds.viewportHeight + 1);
        expect(bounds.composerBottom).toBeLessThanOrEqual(bounds.viewportHeight - 33);
      }

      await page.context().setOffline(false);
      await expect(warning).toHaveCount(0);
      await expect(announcer).toHaveText('Connection restored.');
      await expect(announcer).toHaveAttribute('data-announcer-probe', 'same-node');
      await expect(draft).toHaveValue('keep this draft');
      await expect(page).toHaveURL(`/chat/${CONV_ID}`);
      await expect(page.getByRole('button', { name: 'Menu' })).toHaveAttribute('aria-expanded', 'false');
    });

    test('an older reconnect refresh cannot clear a newer outage', async ({ page }) => {
      await mockBackend(page);
      const held: Array<{ release: () => Promise<void> }> = [];
      const sockets: Array<{ drop: () => void }> = [];
      await page.route(`**/api/v1/conversations/${CONV_ID}`, async (route) => {
        if (sockets.length < 2) return route.fallback();
        await new Promise<void>((resolve) => {
          held.push({
            release: async () => {
              await route.fallback();
              resolve();
            },
          });
        });
      });
      await page.routeWebSocket(/\/api\/v1\/ws/, (ws) => {
        sockets.push({ drop: () => ws.close() });
        ws.onMessage((raw) => {
          const msg = JSON.parse(String(raw)) as { kind: string; run_id?: string; conversation_id?: string };
          if (msg.kind === 'subscribe') ws.send(JSON.stringify({ kind: 'subscribed', run_id: msg.run_id, conversation_id: msg.conversation_id }));
        });
      });
      await page.goto(`/chat/${CONV_ID}`);
      await expect.poll(() => sockets.length).toBe(1);
      const announcer = page.locator('main.main [role="status"].sr-only');
      await announcer.evaluate((el) => el.setAttribute('data-announcer-probe', 'same-node'));
      sockets[0]!.drop();
      const warning = page.locator('.connection-warning');
      await expect(warning).toContainText('Updates may be out of date.');
      await expect.poll(() => sockets.length, { timeout: 10_000 }).toBe(2);
      await expect.poll(() => held.length).toBe(1);
      sockets[1]!.drop();
      await expect(warning).toBeVisible();
      await expect.poll(() => sockets.length, { timeout: 10_000 }).toBe(3);
      await expect.poll(() => held.length, { timeout: 10_000 }).toBe(2);
      await held[0]!.release();
      await expect(warning).toBeVisible();
      await held[1]!.release();
      await expect(warning).toHaveCount(0);
      await expect(announcer).toHaveText('Connection restored.');
      await expect(announcer).toHaveAttribute('data-announcer-probe', 'same-node');
    });

    test('a newly opened route can satisfy the latest reconnect refresh', async ({ page }) => {
      await mockBackend(page);
      const held: Array<() => Promise<void>> = [];
      const heldUsers: Array<() => Promise<void>> = [];
      const sockets: Array<{ drop: () => void }> = [];
      await page.route(`**/api/v1/conversations/${CONV_ID}`, async (route) => {
        if (sockets.length < 2) return route.fallback();
        await new Promise<void>((resolve) => {
          held.push(async () => {
            await route.fallback();
            resolve();
          });
        });
      });
      await page.route('**/api/v1/users', async (route) => {
        if (sockets.length < 2) return route.fallback();
        await new Promise<void>((resolve) => {
          heldUsers.push(async () => {
            await route.fallback();
            resolve();
          });
        });
      });
      await page.routeWebSocket(/\/api\/v1\/ws/, (ws) => {
        sockets.push({ drop: () => ws.close() });
        ws.onMessage((raw) => {
          const msg = JSON.parse(String(raw)) as { kind: string; run_id?: string; conversation_id?: string };
          if (msg.kind === 'subscribe') ws.send(JSON.stringify({ kind: 'subscribed', run_id: msg.run_id, conversation_id: msg.conversation_id }));
        });
      });
      await page.goto(`/chat/${CONV_ID}`);
      await expect.poll(() => sockets.length).toBe(1);
      sockets[0]!.drop();
      const warning = page.locator('.connection-warning');
      await expect(warning).toBeVisible();
      await expect.poll(() => sockets.length, { timeout: 10_000 }).toBe(2);
      await expect.poll(() => held.length).toBe(1);

      await page.getByRole('button', { name: 'Menu' }).click();
      await page.getByRole('link', { name: 'Users' }).click();
      await expect(page.getByRole('heading', { name: 'Users' })).toBeVisible();
      await expect.poll(() => heldUsers.length).toBe(1);
      await expect(warning).toBeVisible();
      await heldUsers[0]!();
      await expect(warning).toHaveCount(0);
      expect(held).toHaveLength(1);
    });

    test('leaving Chat does not wait for its held reconnect log read', async ({ page }) => {
      await mockBackend(page);
      const sockets: Array<{ drop: () => void }> = [];
      const heldLogs: Array<() => Promise<void>> = [];
      await page.route(`**/runs/${RUN_ID}/logs*`, async (route) => {
        if (sockets.length < 2) return route.fallback();
        await new Promise<void>((resolve) => {
          heldLogs.push(async () => {
            await route.fallback();
            resolve();
          });
        });
      });
      await page.routeWebSocket(/\/api\/v1\/ws/, (ws) => {
        sockets.push({ drop: () => ws.close() });
        ws.onMessage((raw) => {
          const msg = JSON.parse(String(raw)) as { kind: string; run_id?: string; conversation_id?: string };
          if (msg.kind === 'subscribe') ws.send(JSON.stringify({ kind: 'subscribed', run_id: msg.run_id, conversation_id: msg.conversation_id }));
        });
      });
      await page.goto(`/chat/${CONV_ID}`);
      await expect.poll(() => sockets.length).toBe(1);
      sockets[0]!.drop();
      const warning = page.locator('.connection-warning');
      await expect(warning).toBeVisible();
      await expect.poll(() => sockets.length, { timeout: 10_000 }).toBe(2);
      await expect.poll(() => heldLogs.length).toBeGreaterThan(0);

      await page.getByRole('button', { name: 'Menu' }).click();
      await page.getByRole('link', { name: 'Users' }).click();
      await expect(page.getByRole('heading', { name: 'Users' })).toBeVisible();
      await expect(warning).toHaveCount(0);
      expect(heldLogs.length).toBeGreaterThan(0);
    });

    test('a completed reconnect log catch-up satisfies a run revealed by its conversation', async ({ page }) => {
      await mockBackend(page);
      const discoveredRun = 'run-already-catching-up';
      const sockets: Array<() => void> = [];
      let holdConversation = false;
      const releaseConversation: Array<() => Promise<void>> = [];
      const releaseLogs: Array<() => Promise<void>> = [];
      await page.route(`**/api/v1/conversations/${CONV_ID}`, async (route) => {
        if (!holdConversation) return route.fulfill({ json: {
          conversation: { ...conversations[0]!, busy: true, active_run_id: discoveredRun },
          messages: [...chatMessages, { ...chatMessages[0]!, id: 'message-reconnect-run', run_id: discoveredRun }],
        } });
        await new Promise<void>((resolve) => {
          releaseConversation.push(async () => {
            await route.fulfill({ json: {
              conversation: { ...conversations[0]!, busy: true, active_run_id: discoveredRun },
              messages: [...chatMessages, { ...chatMessages[0]!, id: 'message-reconnect-run', run_id: discoveredRun }],
            } });
            resolve();
          });
        });
      });
      await page.route(`**/api/v1/runs/${discoveredRun}/logs*`, async (route) => {
        if (sockets.length < 2) return route.fulfill({ json: [] });
        await new Promise<void>((resolve) => {
          releaseLogs.push(async () => {
            await route.fulfill({ json: [] });
            resolve();
          });
        });
      });
      await page.routeWebSocket(/\/api\/v1\/ws/, (ws) => {
        sockets.push(() => ws.close());
        ws.onMessage((raw) => {
          const msg = JSON.parse(String(raw)) as { kind: string; run_id?: string; conversation_id?: string };
          if (msg.kind === 'subscribe') ws.send(JSON.stringify({ kind: 'subscribed', run_id: msg.run_id, conversation_id: msg.conversation_id }));
        });
      });
      await page.goto(`/chat/${CONV_ID}`);
      await expect.poll(() => sockets.length).toBe(1);
      const warning = page.locator('.connection-warning');
      holdConversation = true;
      sockets[0]!();
      await expect(warning).toBeVisible();
      await expect.poll(() => sockets.length, { timeout: 10_000 }).toBe(2);
      await expect.poll(() => releaseConversation.length).toBe(1);
      await expect.poll(() => releaseLogs.length).toBeGreaterThan(0);
      for (const release of releaseLogs) await release();
      await expect(warning).toBeVisible();
      await releaseConversation[0]!();
      await expect(warning).toHaveCount(0);
    });

    test('finished log refresh stays pending after the same run was read live', async ({ page }) => {
      await mockBackend(page);
      const discoveredRun = 'run-finishes-during-reconnect';
      const sockets: Array<() => void> = [];
      const releaseConversation: Array<() => Promise<void>> = [];
      const releaseLiveLogs: Array<() => Promise<void>> = [];
      const releaseFinishedLogs: Array<() => Promise<void>> = [];
      let logRequests = 0;
      await page.route(`**/api/v1/conversations/${CONV_ID}`, async (route) => {
        if (sockets.length < 2) return route.fulfill({ json: {
          conversation: { ...conversations[0]!, busy: true, active_run_id: discoveredRun },
          messages: [...chatMessages, { ...chatMessages[0]!, id: 'message-finished-run', run_id: discoveredRun }],
        } });
        await new Promise<void>((resolve) => {
          releaseConversation.push(async () => {
            await route.fulfill({ json: {
              conversation: { ...conversations[0]!, busy: false, active_run_id: discoveredRun },
              messages: [...chatMessages, { ...chatMessages[0]!, id: 'message-finished-run', run_id: discoveredRun }],
            } });
            resolve();
          });
        });
      });
      await page.route(`**/api/v1/runs/${discoveredRun}/logs*`, async (route) => {
        logRequests += 1;
        if (logRequests === 1) return route.fulfill({ json: [] });
        if (logRequests === 2) {
          await new Promise<void>((resolve) => {
            releaseLiveLogs.push(async () => {
              await route.fulfill({ json: [] });
              resolve();
            });
          });
          return;
        }
        await new Promise<void>((resolve) => {
          releaseFinishedLogs.push(async () => {
            await route.fulfill({ json: [] });
            resolve();
          });
        });
      });
      await page.routeWebSocket(/\/api\/v1\/ws/, (ws) => {
        sockets.push(() => ws.close());
        ws.onMessage((raw) => {
          const msg = JSON.parse(String(raw)) as { kind: string; run_id?: string; conversation_id?: string };
          if (msg.kind === 'subscribe') ws.send(JSON.stringify({ kind: 'subscribed', run_id: msg.run_id, conversation_id: msg.conversation_id }));
        });
      });
      await page.goto(`/chat/${CONV_ID}`);
      await expect.poll(() => sockets.length).toBe(1);
      const warning = page.locator('.connection-warning');
      sockets[0]!();
      await expect(warning).toBeVisible();
      await expect.poll(() => sockets.length, { timeout: 10_000 }).toBe(2);
      await expect.poll(() => releaseLiveLogs.length).toBe(1);
      await releaseLiveLogs[0]!();
      await expect.poll(() => releaseConversation.length).toBe(1);
      await releaseConversation[0]!();
      await expect.poll(() => releaseFinishedLogs.length).toBeGreaterThan(0);
      await expect(warning).toBeVisible();
      for (const release of releaseFinishedLogs) await release();
      await expect(warning).toHaveCount(0);
    });

    test('Chat waits for logs of a run discovered during reconnect', async ({ page }) => {
      await mockBackend(page);
      const discoveredRun = 'run-discovered-on-reconnect';
      const sockets: Array<() => void> = [];
      const releaseConversation: Array<() => Promise<void>> = [];
      const releaseLogs: Array<() => Promise<void>> = [];
      await page.route(`**/api/v1/conversations/${CONV_ID}`, async (route) => {
        if (sockets.length < 2) return route.fallback();
        await new Promise<void>((resolve) => {
          releaseConversation.push(async () => {
            await route.fulfill({ json: {
              conversation: { ...conversations[0]!, busy: true, active_run_id: discoveredRun },
              messages: [...chatMessages, { ...chatMessages[0]!, id: 'message-reconnect-run', run_id: discoveredRun }],
            } });
            resolve();
          });
        });
      });
      await page.route(`**/api/v1/runs/${discoveredRun}/logs*`, async (route) => {
        await new Promise<void>((resolve) => {
          releaseLogs.push(async () => {
            await route.fulfill({ json: [] });
            resolve();
          });
        });
      });
      await page.routeWebSocket(/\/api\/v1\/ws/, (ws) => {
        sockets.push(() => ws.close());
        ws.onMessage((raw) => {
          const msg = JSON.parse(String(raw)) as { kind: string; run_id?: string; conversation_id?: string };
          if (msg.kind === 'subscribe') ws.send(JSON.stringify({ kind: 'subscribed', run_id: msg.run_id, conversation_id: msg.conversation_id }));
        });
      });
      await page.goto(`/chat/${CONV_ID}`);
      await expect.poll(() => sockets.length).toBe(1);
      const warning = page.locator('.connection-warning');
      sockets[0]!();
      await expect(warning).toBeVisible();
      await expect.poll(() => sockets.length, { timeout: 10_000 }).toBe(2);
      await expect.poll(() => releaseConversation.length).toBe(1);
      await releaseConversation[0]!();
      await expect.poll(() => releaseLogs.length).toBe(1);
      await expect(page.getByText('Loading…')).toHaveCount(0);
      await expect(warning).toBeVisible();
      sockets[1]!();
      await expect.poll(() => sockets.length, { timeout: 10_000 }).toBe(3);
      await expect.poll(() => releaseConversation.length).toBe(2);
      await releaseConversation[1]!();
      await releaseLogs[0]!();
      await expect(warning).toBeVisible();
      await expect.poll(() => releaseLogs.length).toBeGreaterThanOrEqual(2);
      await releaseLogs[1]!();
      await expect(warning).toHaveCount(0);
    });

    test('Run Detail keeps the reconnect warning until its visible log refresh succeeds', async ({ page }) => {
      await mockBackend(page);
      const sockets: Array<() => void> = [];
      const heldLogs: Array<() => Promise<void>> = [];
      const delayedAcks: Array<() => void> = [];
      await page.route(`**/api/v1/runs/${RUN_ID}/logs*`, async (route) => {
        if (sockets.length < 2) return route.fallback();
        await new Promise<void>((resolve) => {
          heldLogs.push(async () => {
            await route.fallback();
            resolve();
          });
        });
      });
      await page.routeWebSocket(/\/api\/v1\/ws/, (ws) => {
        sockets.push(() => ws.close());
        ws.onMessage((raw) => {
          const msg = JSON.parse(String(raw)) as { kind: string; run_id?: string; conversation_id?: string };
          if (msg.kind !== 'subscribe') return;
          const acknowledge = () => ws.send(JSON.stringify({ kind: 'subscribed', run_id: msg.run_id, conversation_id: msg.conversation_id }));
          if (sockets.length > 1) delayedAcks.push(acknowledge);
          else acknowledge();
        });
      });
      await page.goto(`/runs/${RUN_ID}`);
      await expect(page.getByRole('heading', { name: /Log/ })).toBeVisible();
      await expect.poll(() => sockets.length).toBe(1);
      const warning = page.locator('.connection-warning');
      sockets[0]!();
      await expect(warning).toBeVisible();
      await expect.poll(() => sockets.length, { timeout: 10_000 }).toBe(2);
      await expect(warning).toBeVisible();
      await expect.poll(() => delayedAcks.length).toBeGreaterThan(0);
      await expect(warning).toBeVisible();
      delayedAcks[0]!();
      await expect.poll(() => heldLogs.length).toBeGreaterThan(0);
      await expect(warning).toBeVisible();
      for (const release of heldLogs) await release();
      await expect(warning).toHaveCount(0);
    });

    test('a late run A response cannot satisfy run B while B acknowledgement is held', async ({ page }) => {
      await mockBackend(page);
      const runA = 'run-A';
      const runB = 'run-B';
      const sockets: Array<{ drop: () => void; send: (message: string) => void }> = [];
      const heldA: Array<() => Promise<void>> = [];
      const heldConversation: Array<() => Promise<void>> = [];
      const heldB: Array<() => Promise<void>> = [];
      let aLogRequests = 0;
      let bLogRequests = 0;
      let conversationRequests = 0;
      const runALog = `**/api/v1/runs/${runA}/logs*`;
      const runBLog = `**/api/v1/runs/${runB}/logs*`;
      const conversation = (activeRun: string) => ({
        conversation: { ...conversations[0]!, busy: true, active_run_id: activeRun },
        messages: [...chatMessages, { ...chatMessages[0]!, id: `message-${activeRun}`, run_id: activeRun }],
      });
      await page.route(`**/api/v1/conversations/${CONV_ID}`, async (route) => {
        conversationRequests += 1;
        if (conversationRequests === 1) return route.fulfill({ json: conversation(runA) });
        await new Promise<void>((resolve) => heldConversation.push(async () => {
          await route.fulfill({ json: conversation(runB) });
          resolve();
        }));
      });
      await page.route(runALog, async (route) => {
        aLogRequests += 1;
        if (sockets.length < 2 || aLogRequests < 2) return route.fulfill({ json: [] });
        await new Promise<void>((resolve) => heldA.push(async () => {
          await route.fulfill({ json: [{ run_id: runA, seq: 1, time: '2026-11-05T12:00:00Z', kind: 'text', text: 'late run A' }] });
          resolve();
        }));
      });
      await page.route(runBLog, async (route) => {
        bLogRequests += 1;
        if (bLogRequests === 1) return route.fulfill({ json: [] });
        await new Promise<void>((resolve) => heldB.push(async () => {
          await route.fulfill({ json: [{ run_id: runB, seq: 1, time: '2026-11-05T12:00:00Z', kind: 'text', text: 'fresh run B' }] });
          resolve();
        }));
      });
      await page.routeWebSocket(/\/api\/v1\/ws/, (ws) => {
        const entry = { drop: () => ws.close(), send: (message: string) => ws.send(message) };
        sockets.push(entry);
        ws.onMessage((raw) => {
          const msg = JSON.parse(String(raw)) as { kind: string; run_id?: string; conversation_id?: string };
          if (msg.kind !== 'subscribe') return;
          if (sockets.length > 1 && msg.run_id === runB) return;
          ws.send(JSON.stringify({ kind: 'subscribed', run_id: msg.run_id, conversation_id: msg.conversation_id }));
        });
      });
      await page.goto(`/chat/${CONV_ID}`);
      await expect(page.locator('.chat-page')).toBeVisible();
      await expect.poll(() => sockets.length).toBe(1);
      sockets[0]!.drop();
      const warning = page.locator('.connection-warning');
      await expect(warning).toBeVisible();
      await expect.poll(() => sockets.length, { timeout: 10_000 }).toBe(2);
      await expect.poll(() => heldA.length).toBeGreaterThan(0);
      await expect.poll(() => heldConversation.length).toBe(1);
      await heldConversation[0]!();
      await expect.poll(() => bLogRequests).toBeGreaterThan(0);
      expect(bLogRequests).toBe(1);
      await expect(warning).toBeVisible();

      await heldA[0]!();
      await expect(warning).toBeVisible();
      await expect(page.getByText('late run A', { exact: true })).toHaveCount(0);
      sockets[1]!.send(JSON.stringify({ kind: 'subscribed', run_id: runB }));
      await expect.poll(() => heldB.length).toBeGreaterThan(0);
      await expect(warning).toBeVisible();
      await heldB.at(-1)!();
      await expect(page.getByText('fresh run B', { exact: true })).toBeVisible();
      await expect(warning).toHaveCount(0);
    });

    test('Run Detail waits for the acknowledged catch-up and every log page', async ({ page }) => {
      await mockBackend(page);
      const sockets: Array<() => void> = [];
      const delayedAcks: Array<() => void> = [];
      const fallbackPolls: Array<() => Promise<void>> = [];
      const catchUpPages: Array<() => Promise<void>> = [];
      const catchUpCursors: number[] = [];
      let reconnectSocket: { send: (message: string) => void } | undefined;
      let reconnectRequestCount = 0;
      const pageOf = (start: number, count = 1_000) => Array.from({ length: count }, (_, index) => ({
        run_id: RUN_ID,
        seq: start + index,
        time: '2026-11-05T12:00:00Z',
        kind: 'text',
        text: `line ${start + index}`,
      }));
      await page.route(`**/api/v1/runs/${RUN_ID}/logs*`, async (route) => {
        if (sockets.length < 2) return route.fulfill({ json: [] });
        reconnectRequestCount += 1;
        catchUpCursors.push(Number(new URL(route.request().url()).searchParams.get('after') ?? 0));
        if (reconnectRequestCount === 1) {
          await new Promise<void>((resolve) => {
            fallbackPolls.push(async () => {
              await route.fulfill({ json: pageOf(1).slice(0, 1) });
              resolve();
            });
          });
          return;
        }
        const pageIndex = reconnectRequestCount - 2;
        await new Promise<void>((resolve) => {
          catchUpPages.push(async () => {
            await route.fulfill({ json: pageOf(pageIndex === 0 ? 2 : 1_002, pageIndex === 0 ? 1_000 : 5) });
            resolve();
          });
        });
      });
      await page.routeWebSocket(/\/api\/v1\/ws/, (ws) => {
        if (sockets.length > 0) reconnectSocket = ws;
        sockets.push(() => ws.close());
        ws.onMessage((raw) => {
          const msg = JSON.parse(String(raw)) as { kind: string; run_id?: string; conversation_id?: string };
          if (msg.kind !== 'subscribe') return;
          const acknowledge = () => ws.send(JSON.stringify({ kind: 'subscribed', run_id: msg.run_id, conversation_id: msg.conversation_id }));
          if (sockets.length > 1) delayedAcks.push(acknowledge);
          else acknowledge();
        });
      });
      await page.goto(`/runs/${RUN_ID}`);
      await expect(page.getByRole('heading', { name: /Log/ })).toBeVisible();
      await expect.poll(() => sockets.length).toBe(1);
      const warning = page.locator('.connection-warning');
      sockets[0]!();
      await expect(warning).toBeVisible();
      await expect.poll(() => sockets.length, { timeout: 10_000 }).toBe(2);
      await expect.poll(() => delayedAcks.length).toBeGreaterThan(0);

      // A successful offline fallback poll is still not proof that the acknowledged watch has
      // caught up. Its response ends at exactly one page, so the test can hold each catch-up page.
      await expect.poll(() => fallbackPolls.length).toBe(1);
      await fallbackPolls[0]!();
      await expect(warning).toBeVisible();
      // The socket can deliver a later line while an earlier stored line is still missing.
      // The following HTTP catch-up must continue from the confirmed stored cursor (1).
      reconnectSocket!.send(JSON.stringify({ kind: 'event', event: {
        id: 10, type: 'run.log', time: '2026-11-05T12:00:01Z',
        data: [{ run_id: RUN_ID, seq: 3, time: '2026-11-05T12:00:01Z', kind: 'text', text: 'line 3' }],
      } }));
      delayedAcks[0]!();
      await expect.poll(() => catchUpPages.length).toBe(1);
      expect(catchUpCursors.at(-1)).toBe(1);
      await expect(warning).toBeVisible();
      await catchUpPages[0]!();
      await expect.poll(() => catchUpPages.length).toBe(2);
      await expect(warning).toBeVisible();
      await catchUpPages[1]!();
      await expect(warning).toHaveCount(0);
      await expect(page.getByText('line 2', { exact: true })).toBeVisible();
      await expect(page.getByText('line 3', { exact: true })).toBeVisible();
    });

    test('Run Detail waits for finished logs after a live run ends during reconnect', async ({ page }) => {
      await mockBackend(page);
      const sockets: Array<() => void> = [];
      const heldLogs: Array<() => Promise<void>> = [];
      const heldRuns: Array<() => Promise<void>> = [];
      let disconnected = false;
      let logRequests = 0;
      await page.route(`**/api/v1/runs/${RUN_ID}`, async (route) => {
        if (!disconnected) return route.fallback();
        const finished = { ...runs[0]!, status: 'succeeded', ended_at: '2026-11-05T12:00:00Z', exit_code: 0 };
        await new Promise<void>((resolve) => {
          heldRuns.push(async () => {
            await route.fulfill({ json: finished });
            resolve();
          });
        });
      });
      await page.route(`**/api/v1/runs/${RUN_ID}/logs*`, async (route) => {
        logRequests += 1;
        if (logRequests === 1) return route.fulfill({ json: [] });
        await new Promise<void>((resolve) => {
          const request = logRequests;
          heldLogs.push(async () => {
            await route.fulfill({ json: request === 2
              ? [{ run_id: RUN_ID, seq: 2, time: '2026-11-05T12:00:00Z', kind: 'text', text: 'live catch-up line' }]
              : [{ run_id: RUN_ID, seq: 3, time: '2026-11-05T12:00:01Z', kind: 'text', text: 'finished log line' }] });
            resolve();
          });
        });
      });
      await page.routeWebSocket(/\/api\/v1\/ws/, (ws) => {
        sockets.push(() => { disconnected = true; ws.close(); });
        ws.onMessage((raw) => {
          const msg = JSON.parse(String(raw)) as { kind: string; run_id?: string; conversation_id?: string };
          if (msg.kind === 'subscribe') ws.send(JSON.stringify({ kind: 'subscribed', run_id: msg.run_id, conversation_id: msg.conversation_id }));
        });
      });
      await page.goto(`/runs/${RUN_ID}`);
      await expect(page.getByRole('heading', { name: /Log/ })).toBeVisible();
      await expect.poll(() => sockets.length).toBe(1);
      const warning = page.locator('.connection-warning');
      sockets[0]!();
      await expect(warning).toBeVisible();
      await expect.poll(() => sockets.length, { timeout: 10_000 }).toBe(2);
      await expect.poll(() => heldLogs.length).toBeGreaterThan(0);
      await expect.poll(() => heldRuns.length).toBeGreaterThan(0);
      // Let live catch-up succeed before the run response changes the visible log mode.
      const liveCatchUp = page.waitForResponse((response) => response.url().includes(`/api/v1/runs/${RUN_ID}/logs`) && response.status() === 200);
      await heldLogs[0]!();
      await liveCatchUp;
      await expect(warning).toBeVisible();
      await heldRuns[0]!();
      await expect.poll(() => page.getByText('Exit code').count()).toBe(1);
      await expect.poll(() => heldLogs.length).toBeGreaterThanOrEqual(2);
      await expect(warning).toBeVisible();
      await heldLogs.at(-1)!();
      await expect(warning).toHaveCount(0);
    });

    test('run log: scrolling up shows a tappable Jump to latest that returns to the end', async ({ page }) => {
      await mockBackend(page);
      const many = Array.from({ length: 120 }, (_, n) => ({ run_id: RUN_ID, seq: n + 1, time: '2026-11-05T12:00:00Z', kind: 'text', text: `line ${n + 1}` }));
      await page.route('**/api/v1/runs/*/logs*', (route) => route.fulfill({ json: many }));
      await page.goto(`/runs/${RUN_ID}`);
      const log = page.locator('.log');
      await expect(log.getByText('line 120')).toBeVisible();
      // Wait until the initial pin has settled, then scroll as a reader would. Verify the
      // browser moved the log before checking the follow control.
      await expect.poll(() => log.evaluate((el) => el.scrollHeight - el.scrollTop - el.clientHeight)).toBeLessThanOrEqual(24);
      await log.hover();
      await page.mouse.wheel(0, -10000);
      await expect.poll(() => log.evaluate((el) => el.scrollHeight - el.scrollTop - el.clientHeight)).toBeGreaterThan(24);
      const pill = page.getByRole('button', { name: /Jump to latest/ });
      await expect(pill).toBeVisible();
      const pb = (await pill.boundingBox())!;
      const lb = (await log.boundingBox())!;
      expect(pb.height).toBeGreaterThanOrEqual(44);
      expect(pb.x).toBeGreaterThanOrEqual(lb.x);
      expect(pb.x + pb.width).toBeLessThanOrEqual(lb.x + lb.width);
      expect(pb.y).toBeGreaterThanOrEqual(lb.y);
      expect(pb.y + pb.height).toBeLessThanOrEqual(lb.y + lb.height);
      await pill.click();
      await expect(pill).toBeHidden();
      expect(await log.evaluate((el) => el.scrollHeight - el.scrollTop - el.clientHeight)).toBeLessThanOrEqual(24);
    });

    test('chat error and loading states fit, and Retry is tappable', async ({ page }) => {
      const vw = page.viewportSize()!.width;
      await mockBackend(page);
      await page.route('**/api/v1/conversations/*', (route) =>
        route.request().method() === 'GET'
          ? route.fulfill({ status: 422, contentType: 'application/json', body: JSON.stringify({ error: 'The daemon could not read this conversation, and the reason is long enough to wrap onto a second line.' }) })
          : route.fallback(),
      );
      await page.goto(`/chat/${CONV_ID}`);
      await page.locator('.chat-state').waitFor();
      const retry = page.getByRole('button', { name: 'Retry' });
      const rb = (await retry.boundingBox())!;
      expect(rb.height).toBeGreaterThanOrEqual(44);
      expect(rb.x).toBeGreaterThanOrEqual(0);
      expect(rb.x + rb.width).toBeLessThanOrEqual(vw);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(vw);
      mkdirSync(`e2e-results/screenshots/${vp.name}`, { recursive: true });
      await page.screenshot({ path: `e2e-results/screenshots/${vp.name}/chat-error.png` });

      // Loading: a request that never answers keeps the skeleton up.
      await page.unroute('**/api/v1/conversations/*');
      await page.route('**/api/v1/conversations/*', () => new Promise(() => {}));
      await page.reload();
      await page.locator('.chat-skel').first().waitFor();
      await expect(page.locator('.chat-skeleton[aria-busy="true"]').first()).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(vw);
      await page.screenshot({ path: `e2e-results/screenshots/${vp.name}/chat-loading.png` });
    });

    // The owner's sheet stays inside 90% of the width, timestamps and copy show without hover, and a
    // long message folds behind a 44px Show more button that opens and closes.
    test('chat messages: sheet width, timestamps and the fold button on touch', async ({ page }) => {
      await open(page, `/chat/${CONV_ID}`);
      const vw = page.viewportSize()!.width;
      for (const sheet of await page.locator('.tr-you').all()) {
        const box = (await sheet.boundingBox())!;
        expect(box.width).toBeLessThanOrEqual(vw * 0.9 + 1);
        expect(box.x + box.width).toBeLessThanOrEqual(vw);
      }
      const times = page.locator('time.tr-time');
      expect(await times.count()).toBeGreaterThan(1);
      for (const t of await times.all()) {
        expect(await t.evaluate((el) => getComputedStyle(el.parentElement!).opacity)).toBe('1');
        await expect(t).toBeVisible();
      }
      const more = page.getByRole('button', { name: 'Show more' });
      await expect(more).toBeVisible();
      expect((await more.boundingBox())!.height).toBeGreaterThanOrEqual(44);
      await more.tap();
      await expect(page.getByRole('button', { name: 'Show less' })).toHaveAttribute('aria-expanded', 'true');
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(vw);
      mkdirSync(`e2e-results/screenshots/${vp.name}`, { recursive: true });
      await page.screenshot({ path: `e2e-results/screenshots/${vp.name}/chat-messages.png` });
    });
  });
}
