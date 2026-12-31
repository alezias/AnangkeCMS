// Browser. The header of a list row in a narrow and in a wider panel, in both of the editor's languages: the name of a row
// always has room, so its block's tag and its count go together to a second line when they do not fit beside it, and a list
// of one row has no arrows and leaves them no room. The label of a Markdown body is in the editor's language. The texts are
// the ones of cms-editor/src/strings; this test does not import cms-editor (a cms-server test never does).
import { type Browser, chromium, type Locator, type Page } from 'playwright';
import { expect as browserExpect } from 'playwright/test';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { renderedAt } from './rendered-at.ts';
import { withRig } from './rig.ts';

/** The least a name keeps: 6rem. */
const NAME_WIDTH = 96;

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

function browserOf(): Browser {
  if (browser === undefined) throw new Error('Chromium did not start');
  return browser;
}

/** Takes the preview to a page and opens one of its documents in the form. */
async function openDocument(
  page: Page,
  { cmsOrigin, previewOrigin }: { cmsOrigin: string; previewOrigin: string },
  path: string,
  key: string,
): Promise<void> {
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
    .locator('aside li', { hasText: key })
    .getByRole('button')
    .first()
    .click();
  await page.locator(`section.form[data-document="${key}"]`).waitFor();
}

const rowsOf = (list: Locator) =>
  list.locator(':scope > .list-rows > .list-row');
const toggleOf = (row: Locator) =>
  row.locator(':scope > .row-head > .row-toggle');

/** Adds a block of a type at the end of the list of blocks, and gives its row. */
async function addBlock(blocks: Locator, type: string): Promise<Locator> {
  const before = await rowsOf(blocks).count();
  await blocks
    .locator(':scope > button')
    .filter({ hasText: new RegExp(`\\b${type}\\b`, 'i') })
    .click();
  await browserExpect(rowsOf(blocks)).toHaveCount(before + 1);
  return rowsOf(blocks).nth(before);
}

/** Where the parts of each row header in sight stand. */
function headersOf(page: Page) {
  return page.evaluate(() =>
    [...document.querySelectorAll('.row-toggle')]
      .filter((toggle) => toggle.getClientRects().length > 0)
      .map((toggle) => {
        const text = toggle.querySelector('.row-text') as HTMLElement;
        const name = text.querySelector('.row-title') as HTMLElement;
        const extras = text.querySelector<HTMLElement>('.row-extras');
        const box = name.getBoundingClientRect();
        const after = extras?.getBoundingClientRect();
        const wrapped = after !== undefined && after.top >= box.bottom - 1;
        const parts = [...(extras?.children ?? [])];
        return {
          name: name.textContent,
          // What the tag and the count take side by side, with the gap between them.
          side: parts.reduce(
            (sum, part) => sum + part.getBoundingClientRect().width,
            8 * Math.max(0, parts.length - 1),
          ),
          width: box.width,
          full: name.scrollWidth,
          wrapped,
          extras: after === undefined ? 0 : after.width,
          room: text.getBoundingClientRect().width,
          // The tag's text is cut only where the tag and the count have a line of their own.
          cut: [...(extras?.querySelectorAll('.row-block') ?? [])].some(
            (tag) => tag.scrollWidth > tag.clientWidth,
          ),
          overflows: toggle.scrollWidth > toggle.clientWidth,
        };
      }),
  );
}

describe.each([
  ['en', 325],
  ['en', 520],
  ['es', 325],
  ['es', 520],
] as const)('a row header in %s, in a panel of %i px', (locale, width) => {
  it('keeps room for the name, wraps the tag and the count together, and gives a list of one no arrows', async () => {
    await withRig(inject('bundleDir'), async (rig) => {
      const context = await browserOf().newContext({
        viewport: { width: 1280, height: 900 },
      });
      try {
        await context.addInitScript(
          ([language, panel]) => {
            localStorage.setItem('avc:v1:locale', language as string);
            localStorage.setItem('avc:v1:panel-width', panel as string);
          },
          [locale, String(width)],
        );
        const page = await context.newPage();
        const pageErrors: string[] = [];
        page.on('pageerror', (error) => pageErrors.push(error.message));
        await openDocument(page, rig, '/landing/product', 'landing/product');
        const blocks = page
          .locator('section.form fieldset[data-path=\'["blocks"]\']')
          .first();
        await blocks.waitFor();

        const added = await addBlock(blocks, 'testimonials');
        // Its title takes the focus, and a long one shows that the name is cut and never pushed away.
        await page.keyboard.type('What the people who use it say about it');
        await browserExpect(toggleOf(added).locator('.row-chip')).toHaveCount(
          1,
        );

        const features = await addBlock(blocks, 'features');
        const items = features.locator('fieldset[data-path$=\'"items"]\']');
        await items.locator(':scope > button').click();
        const only = rowsOf(items);
        await browserExpect(only).toHaveCount(1);
        const arrows = only.locator(
          ':scope > .row-head > .row-actions > :is(.row-up, .row-down)',
        );
        await browserExpect(arrows).toHaveCount(2);
        for (const at of [0, 1])
          expect(
            await arrows.nth(at).evaluate((arrow) => ({
              display: getComputedStyle(arrow).display,
              boxes: arrow.getClientRects().length,
            })),
          ).toEqual({ display: 'none', boxes: 0 });
        // With a second row the arrows have their column again, the ones at the ends hidden in it.
        await items.locator(':scope > button').click();
        await browserExpect(only).toHaveCount(2);
        for (const at of [0, 1])
          await browserExpect(
            only.nth(at).locator(':scope > .row-head > .row-actions > button'),
          ).toHaveCount(3);
        expect(
          await only
            .nth(0)
            .locator(':scope > .row-head > .row-actions > .row-up')
            .evaluate((arrow) => [
              getComputedStyle(arrow).visibility,
              arrow.getClientRects().length,
            ]),
        ).toEqual(['hidden', 1]);

        const headers = await headersOf(page);
        for (const header of headers) {
          // The name has its least width: less only when its own is less, or when it has the whole line and that is less.
          expect(header.width, header.name ?? '').toBeGreaterThanOrEqual(
            Math.min(NAME_WIDTH, header.full, header.room) - 1,
          );
          expect(header.overflows, header.name ?? '').toBe(false);
          // They wrap only when they do not fit beside the name, and a tag is cut only on a line of its own.
          if (header.wrapped)
            expect(
              Math.min(NAME_WIDTH, header.full) + 8 + header.side,
              header.name ?? '',
            ).toBeGreaterThan(header.room - 1);
          else expect(header.cut, header.name ?? '').toBe(false);
        }
        // In the narrow panel the added block's tag and count have no room beside its name; in the wider one the short
        // rows stay on one line.
        const long = headers.find((header) =>
          header.name?.startsWith('What the people'),
        );
        if (width === 325) expect(long?.wrapped).toBe(true);
        else
          expect(
            headers.some((header) => header.side > 0 && !header.wrapped),
          ).toBe(true);
        expect(pageErrors).toEqual([]);
      } finally {
        await context.close();
      }
    });
  }, 240_000);
});

describe('the label of a Markdown body', () => {
  it('is in the language of the editor, and follows a change of it with the form open', async () => {
    await withRig(inject('bundleDir'), async (rig) => {
      const context = await browserOf().newContext();
      try {
        const page = await context.newPage();
        await openDocument(page, rig, '/blog/blog-1', 'blog/blog-1');
        const label = page.locator('label[for="body-field"]');
        await browserExpect(label).toHaveText(/^Content/);
        await page.getByLabel('Language').selectOption('es');
        await browserExpect(label).toHaveText(/^Contenido/);
      } finally {
        await context.close();
      }
    });
  }, 240_000);
});
