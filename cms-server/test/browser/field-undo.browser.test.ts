// Browser. The Undo button of a changed field, in the real editor on the sample site: the form and the preview go back to the
// saved text and the unsaved drawer empties, Redo gives the change again, nothing in the form moves when the button appears,
// and a rearranged list has the one button. The texts are the English ones of cms-editor/src/strings/en.ts; this test does
// not import cms-editor.
import { type Browser, chromium, type Page } from 'playwright';
import { expect as browserExpect } from 'playwright/test';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { withRig } from './rig.ts';

const BUNDLE = inject('bundleDir');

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

/** Opens the editor on a page of the preview, with that page's document open in the form. */
async function opened(
  page: Page,
  cmsOrigin: string,
  previewOrigin: string,
  key: string,
) {
  const rendered = (at: string) =>
    page
      .locator('footer p[data-level="ok"]')
      .filter({ hasText: new RegExp(`^Page ${at} rendered in `) })
      .waitFor({ state: 'attached' });
  await page.goto(`${cmsOrigin}/editor/`);
  await rendered('/');
  const frame = page
    .frames()
    .find((item) => item.url().startsWith(previewOrigin));
  if (frame === undefined) throw new Error('no preview frame');
  await frame.evaluate((next) => {
    location.assign(next);
  }, `/${key}`);
  await frame.waitForURL(`**/${key}`);
  await rendered(`/${key}`);
  await page.locator(`aside li[data-key="${key}"] > button`).first().click();
  await page.locator(`section.form[data-document="${key}"]`).waitFor();
  return frame;
}

/** Where every control and group of the form stands: left, top, width and height of each. */
function placesOf(page: Page): Promise<number[]> {
  return page.evaluate(() =>
    [
      ...document.querySelectorAll(
        'section.form :is(legend, input, textarea, select, fieldset)',
      ),
    ].flatMap((node) => {
      const box = node.getBoundingClientRect();
      return [box.x, box.y, box.width, box.height];
    }),
  );
}

/** The places once the form has stopped loading: two readings in a row that agree. */
async function settledPlaces(page: Page): Promise<number[]> {
  let last: number[] = [];
  await browserExpect
    .poll(
      async () => {
        const before = String(last);
        last = await placesOf(page);
        return String(last) === before;
      },
      { intervals: [500] },
    )
    .toBe(true);
  return last;
}

describe('the Undo button, on the sample site', () => {
  it('puts a title back in the form and in the page, gives it again with Redo, and moves nothing when it appears', async () => {
    await withRig(BUNDLE, async ({ cmsOrigin, previewOrigin }) => {
      const context = await browser?.newContext({
        viewport: { width: 1400, height: 900 },
      });
      if (context === undefined) throw new Error('Chromium did not start');
      try {
        const page = await context.newPage();
        const errors: string[] = [];
        page.on('pageerror', (error) => errors.push(error.message));
        const frame = await opened(
          page,
          cmsOrigin,
          previewOrigin,
          'blog/blog-1',
        );
        const title = page.getByRole('textbox', { name: /^Title/ }).first();
        const saved = await title.inputValue();
        const edited = `${saved} now`;
        const heading = frame.locator('h1').first();
        const buttons = page.locator('section.form button.undo');
        const drawer = page.locator('.drawer-unsaved .drawer-toggle');
        await browserExpect(buttons).toHaveCount(0);
        const before = await settledPlaces(page);

        await title.fill(edited);
        await browserExpect(heading).toHaveText(edited);
        await browserExpect(buttons).toHaveCount(1);
        await browserExpect(drawer).toHaveCount(1);
        expect(await placesOf(page)).toStrictEqual(before);

        await page
          .getByRole('button', { name: 'Undo the change in Title' })
          .click();
        await browserExpect(title).toHaveValue(saved);
        await browserExpect(heading).toHaveText(saved);
        await browserExpect(drawer).toHaveCount(0);
        const redo = page.getByRole('button', {
          name: 'Redo: Title',
        });
        await browserExpect(redo).toBeFocused();
        expect(await placesOf(page)).toStrictEqual(before);

        await redo.click();
        await browserExpect(title).toHaveValue(edited);
        await browserExpect(heading).toHaveText(edited);
        await browserExpect(drawer).toHaveCount(1);
        expect(errors).toStrictEqual([]);
      } finally {
        await context.close();
      }
    });
  }, 180_000);

  it('leaves the saved value and offers Redo after a double click', async () => {
    await withRig(BUNDLE, async ({ cmsOrigin, previewOrigin }) => {
      const context = await browser?.newContext({
        viewport: { width: 1400, height: 900 },
      });
      if (context === undefined) throw new Error('Chromium did not start');
      try {
        const page = await context.newPage();
        await opened(page, cmsOrigin, previewOrigin, 'blog/blog-1');
        const title = page.getByRole('textbox', { name: /^Title/ }).first();
        const saved = await title.inputValue();
        await title.fill(`${saved} now`);

        await page
          .getByRole('button', { name: 'Undo the change in Title' })
          .dblclick();
        await browserExpect(
          page.getByRole('button', { name: 'Redo: Title' }),
        ).toBeVisible();
        await browserExpect(title).toHaveValue(saved);
      } finally {
        await context.close();
      }
    });
  }, 180_000);

  it('gives a list with a moved row the one button, which puts the order back', async () => {
    await withRig(BUNDLE, async ({ cmsOrigin, previewOrigin }) => {
      const context = await browser?.newContext({
        viewport: { width: 1400, height: 900 },
      });
      if (context === undefined) throw new Error('Chromium did not start');
      try {
        const page = await context.newPage();
        await opened(page, cmsOrigin, previewOrigin, 'landing/product');
        await page
          .locator('section.form [data-field-path] > .row-head > .row-toggle')
          .nth(2)
          .click();
        const list = page.locator('section.form [data-path$=\'"plans"]\']');
        const rows = list.locator(':scope > .list-rows > .list-row');
        const titles = () => rows.locator('.row-toggle').allInnerTexts();
        const saved = await titles();
        const buttons = page.locator('section.form button.undo');

        await rows.first().getByRole('button', { name: /down$/ }).click();
        await browserExpect(rows.first().locator('.row-toggle')).toHaveText(
          saved[1] ?? '',
        );
        await browserExpect(buttons).toHaveCount(1);

        await list
          .getByRole('button', { name: /^Undo all changes in this list: / })
          .click();
        await browserExpect.poll(titles).toStrictEqual(saved);
        await browserExpect(
          page.locator('.drawer-unsaved .drawer-toggle'),
        ).toHaveCount(0);
      } finally {
        await context.close();
      }
    });
  }, 180_000);
});
