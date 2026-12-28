// Browser. What scrolls in the editor on the CMS origin, on the landing/long page: the form and the lists scroll in their pane
// and the page of the editor never does, the breadcrumbs follow a row that moves, a list starts at its top, and a text area at
// its cap keeps its caret in sight. The texts are the English ones of cms-editor/src/strings/en.ts; this test does not import
// cms-editor.
import {
  type Browser,
  type BrowserContext,
  chromium,
  type Page,
} from 'playwright';
import { expect as browserExpect } from 'playwright/test';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { renderedAt } from './rendered-at.ts';
import { withRig } from './rig.ts';

const PAGE = 'landing/long';
const PATH = '/landing/long';

let browser: Browser | undefined;

beforeAll(async () => {
  browser = await chromium.launch({
    headless: true,
    executablePath:
      process.env.CHROME_PATH ??
      'C:/Program Files/Google/Chrome/Application/chrome.exe',
  });
}, 120_000);

afterAll(async () => {
  await browser?.close();
});

/** Opens the editor in a window of the given size, on the long landing page with its document open in the form. */
async function withForm(
  viewport: { width: number; height: number },
  run: (page: Page) => Promise<void>,
): Promise<void> {
  await withRig(inject('bundleDir'), async ({ cmsOrigin, previewOrigin }) => {
    if (browser === undefined) throw new Error('Chromium did not start');
    const context: BrowserContext = await browser.newContext({
      viewport,
      permissions: ['clipboard-read', 'clipboard-write'],
    });
    try {
      const page = await context.newPage();
      await page.goto(`${cmsOrigin}/editor/`);
      await renderedAt(page, '/').waitFor({ state: 'attached' });
      const frame = page
        .frames()
        .find((item) => item.url().startsWith(previewOrigin));
      if (frame === undefined) throw new Error('no preview frame');
      await frame.evaluate((next) => {
        location.assign(next);
      }, PATH);
      await renderedAt(page, PATH).waitFor({ state: 'attached' });
      await openDocument(page);
      await run(page);
    } finally {
      await context.close();
    }
  });
}

async function openDocument(page: Page): Promise<void> {
  await page.locator('aside li', { hasText: PAGE }).getByRole('button').click();
  await page.locator(`section.form[data-document="${PAGE}"]`).waitFor();
}

/** Opens every closed row of the form, the rows inside them too. */
async function openRows(page: Page): Promise<void> {
  await page.evaluate(() => {
    for (const toggle of document.querySelectorAll<HTMLElement>(
      'section.form .row-toggle[aria-expanded="false"]',
    ))
      toggle.click();
  });
  await browserExpect(
    page.locator('section.form .row-toggle[aria-expanded="false"]'),
  ).toHaveCount(0);
}

/** How much taller the page is than the window, and how far it is scrolled. */
function pageOverflow(page: Page) {
  return page.evaluate(() => ({
    over:
      document.documentElement.scrollHeight -
      document.documentElement.clientHeight,
    scrolled: window.scrollY,
  }));
}

describe('what scrolls at /editor/ on the CMS origin', () => {
  it('never makes the page taller than the window, with a long form, its rows open and a draft', async () => {
    await withForm({ width: 1215, height: 728 }, async (page) => {
      await openRows(page);
      const field = page.locator('section.form input[type="text"]').last();
      await field.fill('A changed line');
      await browserExpect(
        page.locator('section.form .draft-dot').first(),
      ).toBeAttached();
      expect(await pageOverflow(page)).toEqual({ over: 0, scrolled: 0 });

      // A wheel over the status strip scrolls nothing.
      await page.locator('footer').hover();
      await page.mouse.wheel(0, 2000);
      await page.evaluate(
        () =>
          new Promise((resolve) =>
            requestAnimationFrame(() => requestAnimationFrame(resolve)),
          ),
      );
      expect(await pageOverflow(page)).toEqual({ over: 0, scrolled: 0 });
    });
  }, 240_000);

  it('names a row by its new number in the breadcrumbs after it moves', async () => {
    await withForm({ width: 1215, height: 728 }, async (page) => {
      /** The row of the page's blocks at a place, counted from 0. */
      const row = (at: number) =>
        page.locator(`section.form .list-row[data-path='["blocks",${at}]']`);
      const trail = page.locator('nav.breadcrumbs li');
      const up = row(6).locator(':scope > .row-head .row-up');
      await up.click();
      // The button went with its row, and now says the row's new place.
      const moved = row(5).locator(':scope > .row-head .row-up');
      await browserExpect(moved).toBeFocused();
      await browserExpect(moved).toHaveAccessibleName('Move item 6 up');
      await browserExpect(trail).toHaveText(['Blocks', 'Item 6']);

      await row(5).locator(':scope > .row-head .row-down').click();
      await browserExpect(
        row(6).locator(':scope > .row-head .row-down'),
      ).toBeFocused();
      await browserExpect(trail).toHaveText(['Blocks', 'Item 7']);
    });
  }, 240_000);

  it('starts a list at its top when it takes the place of a scrolled form or of another list', async () => {
    await withForm({ width: 1200, height: 560 }, async (page) => {
      const pane = page.locator('.pane-scroll');
      const scrolled = () => pane.evaluate((element) => element.scrollTop);
      const scrollFar = () =>
        pane.evaluate((element) => {
          element.scrollTop = 100_000;
        });
      const goTo = async (path: string) => {
        const frame = page.frames().find((item) => item !== page.mainFrame());
        await frame?.evaluate((next) => {
          location.assign(next);
        }, path);
        await renderedAt(page, path).waitFor({ state: 'attached' });
      };

      // The page changes under a scrolled form, which closes: a longer list takes its place.
      await openRows(page);
      await scrollFar();
      await goTo('/blog');
      await browserExpect(page.locator('section.form')).toHaveCount(0);
      await browserExpect(
        page.locator('li[data-key="authors/ana-torres"]'),
      ).toBeVisible();
      expect(await scrolled()).toBe(0);

      // The form's own link back, from the end of a short form.
      await page.locator('li[data-key="authors/ana-torres"] > button').click();
      await page
        .locator('section.form[data-document="authors/ana-torres"]')
        .waitFor();
      await scrollFar();
      await page.locator('section.form .bar-back').click();
      await browserExpect(page.locator('#list-view')).toBeVisible();
      expect(await scrolled()).toBe(0);
      await browserExpect(
        page.locator('li[data-key="authors/ana-torres"] > button'),
      ).toBeFocused();

      // One page's list after another's.
      await scrollFar();
      await goTo(PATH);
      await browserExpect(
        page.locator('li[data-key="landing/long"]'),
      ).toBeVisible();
      expect(await scrolled()).toBe(0);
    });
  }, 240_000);

  it('keeps the caret of a text area at its cap in sight after a paste with line breaks into a field of one line', async () => {
    await withForm({ width: 1215, height: 728 }, async (page) => {
      await openRows(page);
      const area = page.locator('section.form textarea.grow').first();
      const lines = Array.from(
        { length: 30 },
        (_, at) => `line ${at} word word word word word word word word`,
      );
      const long = lines.join(' ');
      /** How far the area is scrolled short of its end. */
      const short = () =>
        area.evaluate(
          (element) =>
            element.scrollHeight - element.clientHeight - element.scrollTop,
        );
      const paste = async (text: string) => {
        await page.evaluate(
          (copied) => navigator.clipboard.writeText(copied),
          text,
        );
        await page.keyboard.press('Control+V');
        await browserExpect(area).toHaveValue(/ last$/);
      };

      // Into an empty area, which grows to its cap.
      await area.fill('');
      await paste(`${lines.join('\n')}\nlast`);
      // The caret is at the end: its line is in sight, at most the area's bottom padding short of the end.
      await browserExpect.poll(short).toBeLessThanOrEqual(8);

      // At the end of a text at its cap.
      await area.fill(long);
      await page.keyboard.press('Control+End');
      await paste(`\n${lines.join('\n')}\nlast`);
      await browserExpect.poll(short).toBeLessThanOrEqual(8);

      // At its start, from a view of its end: the area comes back to the caret.
      await area.fill(`${long} last`);
      await area.evaluate((element: HTMLTextAreaElement) => {
        element.setSelectionRange(0, 0);
        element.scrollTop = element.scrollHeight;
      });
      await paste('one\ntwo ');
      await browserExpect
        .poll(() => area.evaluate((element) => element.scrollTop))
        .toBeLessThanOrEqual(8);
    });
  }, 240_000);
});
