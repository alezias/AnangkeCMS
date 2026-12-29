// Browser. Pressing Move up or Move down again with the pointer at rest moves the same row, also where the form has no
// room to scroll and the pointer is left on the arrow of the row beside it. Uses the sections of the long landing page,
// and a list of texts in a short form.
import { type Browser, chromium, type Locator, type Page } from 'playwright';
import { expect as browserExpect } from 'playwright/test';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { renderedAt } from './rendered-at.ts';
import { withRig } from './rig.ts';

/** The last of the page's sections, counted from 0. */
const LAST = 43;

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

/** Opens the editor with the long landing page's document in the form, its sections closed. */
async function withForm(
  run: (page: Page) => Promise<void>,
  { height = 1000, path = '/landing/long', document = 'landing/long' } = {},
): Promise<void> {
  await withRig(inject('bundleDir'), async ({ cmsOrigin, previewOrigin }) => {
    if (browser === undefined) throw new Error('Chromium did not start');
    const context = await browser.newContext({
      viewport: { width: 1700, height },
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
      }, path);
      await renderedAt(page, path).waitFor({ state: 'attached' });
      await page
        .locator('aside li', { hasText: document })
        .getByRole('button')
        .click();
      await page.locator(`section.form[data-document="${document}"]`).waitFor();
      // The notes under the fields come from the preview, after the form is drawn, and push the rows down.
      await page.locator('section.form .field-mark').first().waitFor();
      await run(page);
    } finally {
      await context.close();
    }
  });
}

/** The row at a place of the list at `list`. */
function row(page: Page, list: readonly (string | number)[], at: number) {
  return page.locator(
    `section.form .list-row[data-field-path='${JSON.stringify([...list, at])}']`,
  );
}

/** The arrow of a row's own, not of a row inside it. */
function arrow(of: Locator, direction: 'up' | 'down') {
  return of
    .locator(`:scope > .row-head .row-${direction}`)
    .or(of.locator(`:scope > .field .row-${direction}`));
}

/** Marks a row and returns a reader of the place it is at now: a row keeps its element when it moves. */
async function follow(
  of: Locator,
  name: string,
): Promise<() => Promise<number>> {
  await of.evaluate((element, mark) => element.setAttribute(mark, ''), name);
  const marked = of.page().locator(`[${name}]`);
  return async () => {
    const path = await marked.getAttribute('data-field-path');
    return Number((JSON.parse(path ?? '[]') as unknown[]).at(-1));
  };
}

/** Puts the pointer on the middle of an element and presses there. */
async function pressOn(target: Locator): Promise<void> {
  await target.scrollIntoViewIfNeeded();
  const box = await target.boundingBox();
  if (box === null) throw new Error('nothing to press');
  await target
    .page()
    .mouse.click(box.x + box.width / 2, box.y + box.height / 2);
}

/** Presses again without moving the pointer. */
async function pressAgain(page: Page): Promise<void> {
  await page.mouse.down();
  await page.mouse.up();
}

/** Waits until what a press did is drawn, for a press that must move nothing. */
function drawn(page: Page) {
  return page.evaluate(
    () =>
      new Promise((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(resolve)),
      ),
  );
}

async function scrollPane(page: Page, to: number): Promise<void> {
  await page.locator('.pane-scroll').evaluate((element, top) => {
    element.scrollTop = top;
  }, to);
}

describe('pressing a move arrow again with the pointer at rest', () => {
  it('moves the same section up at the top of the panel, quickly or slowly, and no further than the start', async () => {
    await withForm(async (page) => {
      await scrollPane(page, 0);
      const place = await follow(row(page, ['blocks'], 6), 'data-first');
      await pressOn(arrow(row(page, ['blocks'], 6), 'up'));
      await pressAgain(page);
      await pressAgain(page);
      await browserExpect.poll(place).toBe(3);

      // Slow presses are the same: time does not end it.
      await page.waitForTimeout(1500);
      await pressAgain(page);
      await browserExpect.poll(place).toBe(2);
      await page.waitForTimeout(1500);
      await pressAgain(page);
      await browserExpect.poll(place).toBe(1);

      await pressAgain(page);
      await browserExpect.poll(place).toBe(0);
      await pressAgain(page);
      await pressAgain(page);
      await drawn(page);
      expect(await place()).toBe(0);
    });
  }, 240_000);

  it('moves the same section down at the end of the panel, and no further than the end', async () => {
    await withForm(
      async (page) => {
        await scrollPane(page, 100_000);
        const place = await follow(
          row(page, ['blocks'], LAST - 4),
          'data-first',
        );
        await pressOn(arrow(row(page, ['blocks'], LAST - 4), 'down'));
        await pressAgain(page);
        await pressAgain(page);
        await browserExpect.poll(place).toBe(LAST - 1);
        await pressAgain(page);
        await browserExpect.poll(place).toBe(LAST);
        // The arrow that is used up hands the focus to the other one, and a press at rest does not take it away.
        await pressAgain(page);
        await drawn(page);
        expect(await place()).toBe(LAST);
        await browserExpect(
          arrow(row(page, ['blocks'], LAST), 'up'),
        ).toBeFocused();
        // Tall enough to show some sections above the buttons that end the panel.
      },
      { height: 1600 },
    );
  }, 240_000);

  it('acts on the row under the pointer after the pointer has moved', async () => {
    await withForm(async (page) => {
      await scrollPane(page, 0);
      const first = await follow(row(page, ['blocks'], 6), 'data-first');
      await pressOn(arrow(row(page, ['blocks'], 6), 'up'));
      await browserExpect.poll(first).toBe(5);
      const other = await follow(row(page, ['blocks'], 3), 'data-other');
      await pressOn(arrow(row(page, ['blocks'], 3), 'down'));
      await browserExpect.poll(other).toBe(4);
      expect(await first()).toBe(5);

      // Moved off and back to the same point: the row that is there now is the one pressed.
      await scrollPane(page, 0);
      const third = await follow(row(page, ['blocks'], 2), 'data-third');
      await pressOn(arrow(row(page, ['blocks'], 2), 'up'));
      await browserExpect.poll(third).toBe(1);
      const there = await follow(row(page, ['blocks'], 2), 'data-there');
      const at = await arrow(row(page, ['blocks'], 2), 'up').boundingBox();
      if (at === null) throw new Error('no arrow');
      await page.mouse.move(at.x - 60, at.y);
      await page.mouse.move(at.x + at.width / 2, at.y + at.height / 2);
      await pressAgain(page);
      await browserExpect.poll(there).toBe(1);
      expect(await third()).toBe(2);
    });
  }, 240_000);

  it('moves the same row of a list of texts, in a form with nothing to scroll', async () => {
    await withForm(
      async (page) => {
        const list = ['data', 'info', 'contacts'];
        await row(page, list, 2).waitFor();
        expect(
          await page
            .locator('.pane-scroll')
            .evaluate((pane) => pane.scrollHeight - pane.clientHeight),
        ).toBe(0);

        const place = await follow(row(page, list, 2), 'data-first');
        await pressOn(arrow(row(page, list, 2), 'up'));
        await pressAgain(page);
        await browserExpect.poll(place).toBe(0);
        await pressAgain(page);
        await drawn(page);
        expect(await place()).toBe(0);
      },
      // Tall enough that the whole form is in view.
      { path: '/contact', document: 'contact/-index', height: 1800 },
    );
  }, 240_000);
});
