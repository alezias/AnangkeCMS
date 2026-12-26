// Browser. What a click on the page leaves in the bar and over the frame: the field it opens, washed once, the other
// fields under it, and the note of a click that leads nowhere. The texts are the English ones of cms-editor/src/strings/en.ts;
// this test does not import cms-editor.
import {
  type Browser,
  type BrowserContext,
  chromium,
  type Frame,
  type Locator,
  type Page,
} from 'playwright';
import { expect as browserExpect } from 'playwright/test';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { waitForChoice } from './clicks-choice.ts';
import { clickInFrame } from './frame-click.ts';
import { withRig } from './rig.ts';

const HOMEPAGE = 'homepage/-index';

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

/** Opens the editor on the home page, once the positions of the page's fields are known. */
async function openHome(
  page: Page,
  cmsOrigin: string,
  previewOrigin: string,
): Promise<Frame> {
  await page.goto(`${cmsOrigin}/editor/`);
  await page
    .locator('footer p[data-level="ok"]')
    .filter({ hasText: /^Page \/ rendered in / })
    .waitFor({ state: 'attached' });
  const frame = page
    .frames()
    .find((item) => item.url().startsWith(previewOrigin));
  if (frame === undefined) throw new Error('no preview frame');
  await page.locator(`aside li[data-key="${HOMEPAGE}"] > button`).click();
  await page.locator(`section.form[data-document="${HOMEPAGE}"]`).waitFor();
  await page
    .locator('section.form')
    .getByRole('button', { name: 'Show in preview' })
    .first()
    .waitFor();
  await waitForChoice(page, 'Edit');
  return frame;
}

/** Counts, from now on, each time a card is given the arrival wash. */
async function countWashes(page: Page): Promise<() => Promise<number>> {
  await page.evaluate(() => {
    const store = window as unknown as { washes: number };
    store.washes = 0;
    new MutationObserver((records) => {
      for (const record of records)
        if ((record.target as Element).hasAttribute('data-arrival'))
          store.washes += 1;
    }).observe(document.body, {
      subtree: true,
      attributes: true,
      attributeFilter: ['data-arrival'],
    });
  });
  return () =>
    page.evaluate(() => (window as unknown as { washes: number }).washes);
}

/** Where the editor draws the middle of an element of the preview, whose frame may be scaled. */
async function drawnMiddleOf(
  page: Page,
  target: Locator,
): Promise<{ x: number; y: number }> {
  const inside = await target.evaluate((element) => {
    const box = element.getBoundingClientRect();
    return { x: box.left + box.width / 2, y: box.top + box.height / 2 };
  });
  return page.evaluate(({ x, y }) => {
    const iframe = document.querySelector<HTMLIFrameElement>('#preview');
    if (iframe === null) throw new Error('no preview');
    const box = iframe.getBoundingClientRect();
    const scale = box.width / iframe.offsetWidth;
    return { x: box.left + (x + 1) * scale, y: box.top + (y + 1) * scale };
  }, inside);
}

describe('what a click on the page leaves', () => {
  it('opens Pricing from the top menu, washes it once and offers its address; a click with no field gets a note there', async () => {
    await withRig(inject('bundleDir'), async ({ cmsOrigin, previewOrigin }) => {
      const context: BrowserContext = await (browser as Browser).newContext();
      try {
        const page = await context.newPage();
        const frame = await openHome(page, cmsOrigin, previewOrigin);
        await page.locator('.pane-scroll').evaluate((pane) => {
          pane.scrollTop = pane.scrollHeight;
        });
        const washes = await countWashes(page);
        await clickInFrame(
          page,
          frame.locator('header a[href="/pricing"]').first(),
        );
        const name = page.locator('#field-main-2-name');
        await browserExpect(name).toBeFocused();
        await browserExpect(name).toHaveValue('Pricing');
        await browserExpect(name).toBeInViewport();
        await browserExpect(page.locator('.also')).toHaveText('Also:Address');
        await expect.poll(washes).toBe(1);
        await browserExpect(page.locator('[data-arrival]')).toHaveCount(0);

        // A field focused by hand is not washed, and the line stays under the field the click opened.
        await page.locator('#field-main-2-url').focus();
        await page.keyboard.press('End');
        await page.keyboard.type('x');
        await page.keyboard.press('Backspace');
        expect(await washes()).toBe(1);

        // The entry opens its field, washed like any arrival, and then offers the one left behind.
        await page.locator('.also button').click();
        await browserExpect(page.locator('#field-main-2-url')).toBeFocused();
        await browserExpect(page.locator('.also')).toHaveText('Also:Name');
        await expect.poll(washes).toBe(2);

        // A picture that stands for no field. Every picture of the home page has one, so the page is given one that the site
        // could have written in its own markup, at the end where it moves no other element.
        await frame.evaluate(() => {
          const added = document.createElement('img');
          added.id = 'decoration';
          added.src = '/images/banner-art.png';
          added.width = 300;
          document.body.append(added);
        });
        const picture = frame.locator('#decoration');
        await clickInFrame(page, picture);
        const note = page.locator('.click-note');
        await browserExpect(note).toHaveText('Not editable');
        const noteBox = await note.boundingBox();
        if (noteBox === null) throw new Error('no box');
        // The note's arrow is on the middle of the picture, where the click was: just under it, or just over it where the
        // frame has no room under it.
        const clicked = await drawnMiddleOf(page, picture);
        const gap =
          (await note.getAttribute('data-side')) === 'below'
            ? noteBox.y - clicked.y
            : clicked.y - (noteBox.y + noteBox.height);
        expect(gap).toBeGreaterThan(8);
        expect(gap).toBeLessThan(16);
        expect(noteBox.x).toBeLessThanOrEqual(clicked.x);
        expect(noteBox.x + noteBox.width).toBeGreaterThan(clicked.x);
        await browserExpect(note).toHaveCount(0, { timeout: 10_000 });

        // A click that a script of the site makes reports the point 0,0: the note takes the corner of the frame.
        await picture.evaluate((element) => (element as HTMLElement).click());
        await browserExpect(note).toBeVisible();
        const [corner, shown] = await Promise.all([
          note.boundingBox(),
          page.locator('.preview-box').boundingBox(),
        ]);
        expect((corner?.x ?? 0) - (shown?.x ?? 0)).toBeLessThan(2);
        expect((corner?.y ?? 0) - (shown?.y ?? 0)).toBeLessThan(20);
      } finally {
        await context.close();
      }
    });
  }, 240_000);

  it('follows the mark that a script writes on a text, and says which place the site works out', async () => {
    await withRig(inject('bundleDir'), async ({ cmsOrigin, previewOrigin }) => {
      const context: BrowserContext = await (browser as Browser).newContext();
      try {
        const page = await context.newPage();
        const frame = await openHome(page, cmsOrigin, previewOrigin);
        // The top menu opens Pricing's name, so a mark on it has to win over the field the page knows.
        const link = frame.locator('header a[href="/pricing"]').first();
        const mark = (value: string) =>
          link.evaluate(
            (element, text) => element.setAttribute('data-cms', text),
            value,
          );

        await mark('data:src/config/menu.json#main[2].url');
        await clickInFrame(page, link);
        await browserExpect(page.locator('#field-main-2-url')).toBeFocused();

        // A mark that names nothing is as if it were not there.
        await mark('data:src/config/menu.json#main[99].url');
        await clickInFrame(page, link);
        await browserExpect(page.locator('#field-main-2-name')).toBeFocused();

        await mark(HOMEPAGE);
        await clickInFrame(page, link);
        await page
          .locator(`section.form[data-document="${HOMEPAGE}"]`)
          .waitFor();
        await expect
          .poll(() =>
            page.locator('.pane-scroll').evaluate((pane) => pane.scrollTop),
          )
          .toBe(0);

        await mark('none');
        await clickInFrame(page, link);
        await browserExpect(page.locator('.click-note')).toHaveText(
          'Calculated by the site',
        );
      } finally {
        await context.close();
      }
    });
  }, 240_000);
});
