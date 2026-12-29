// Browser. A section added to a page, as the preview shows it: a line where it would go while the site refuses it, a light
// tint and a tag while it lacks something, a light tint alone once nothing is missing, and nothing after the save. The
// preview goes to it. The texts are those of cms-editor/src/strings/en.ts and es.ts; this test does not import cms-editor.
import { type Browser, chromium, type Frame, type Page } from 'playwright';
import { expect as browserExpect } from 'playwright/test';
import { afterAll, beforeAll, describe, it } from 'vitest';
import { chooseClicks } from './clicks-choice.ts';
import {
  add,
  control,
  list,
  openFromTree,
  rendered,
  save,
  withEditor,
} from './strict-page.ts';

const PAGE = '/fixtures/sections';
const KEY = 'fixtures-sections/sections';
/** A page of blocks whose last one has a script right after its element. */
const BLOCKS = '/fixtures/blocks';
const BLOCKS_KEY = 'fixtures-sections/blocks';

const WORDS = {
  'en-US': {
    line: 'New: Sección nueva, 2 fields to fill in',
    open: 'New · 1 to fill in',
  },
  'es-ES': {
    line: 'Nuevo: Sección nueva, faltan 2 campos',
    open: 'Nuevo · Falta 1',
  },
} as const;

/** The background of an item added since the last save: the orange at 18 %. */
const TINT = 'rgba(242, 140, 40, 0.18)';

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

/** Moves the preview to the page of sections, or to another, and opens its document. */
async function opened(
  page: Page,
  previewOrigin: string,
  path = PAGE,
  key = KEY,
): Promise<Frame> {
  const frame = page
    .frames()
    .find((item) => item.url().startsWith(previewOrigin));
  if (frame === undefined) throw new Error('no preview frame');
  await frame.evaluate((next) => {
    location.assign(next);
  }, path);
  await frame.waitForURL(`**${path}`);
  await rendered(page, path);
  await openFromTree(page, key);
  return frame;
}

describe('a section added to a page', () => {
  for (const [locale, words] of Object.entries(WORDS)) {
    it(`is marked in the preview until it is saved (${locale})`, async () => {
      if (browser === undefined) throw new Error('Chromium did not start');
      await withEditor(
        browser,
        async ({ page, previewOrigin }) => {
          const frame = await opened(page, previewOrigin);
          const tag = frame.locator('avc-new avc-tag');
          const added = frame.locator('section#seccion-3');

          await add(page, ['sections']);
          // Focused before the site has refused the section, so the preview hears of the field.
          await control(page, 'sections', 2, 'title').focus();
          // The line is the only mark of a left-out section: no box for its field, and no tag of it on the corner.
          await browserExpect(tag).toHaveText(/^(New|Nuevo): /);
          await browserExpect(frame.locator('avc-outline')).toBeHidden();
          await browserExpect(frame.locator(':root > avc-tag')).toBeHidden();
          await control(page, 'sections', 2, 'title').fill('Sección nueva');
          await browserExpect(tag).toHaveText(words.line);
          await browserExpect(added).toHaveCount(0);
          await browserExpect(tag).toBeInViewport();

          await control(page, 'sections', 2, 'tone').selectOption('light');
          await control(page, 'sections', 2, 'anchor').fill('nueva');
          await browserExpect(added).toBeInViewport();
          // The tint shows as the item takes the place of its line, and fades.
          const tint = frame.locator('avc-moved');
          await browserExpect(tint).toHaveCount(1);
          await browserExpect(tint).toHaveCount(0);
          await browserExpect(tag).toHaveText(words.open);

          // Nothing is missing: the tint stays, with no tag and no outline, until the save.
          await control(page, 'sections', 2, 'note').fill(
            'Un párrafo de la sección nueva.',
          );
          await browserExpect(tag).toHaveCount(0);
          await browserExpect(frame.locator('avc-new')).toHaveCSS(
            'background-color',
            TINT,
          );
          await browserExpect(frame.locator('avc-new')).toHaveCSS(
            'border-top-style',
            'none',
          );

          await save(page);
          await browserExpect(frame.locator('avc-new')).toHaveCount(0);
          await browserExpect(added).toBeVisible();
        },
        { locale },
      );
    }, 180_000);
  }

  it('is marked alone, not with the whole list, after a block that has a script after it', async () => {
    if (browser === undefined) throw new Error('Chromium did not start');
    await withEditor(browser, async ({ page, previewOrigin }) => {
      const frame = await opened(page, previewOrigin, BLOCKS, BLOCKS_KEY);
      await add(page, ['sections']);
      // The field that the site refuses, and not one that the page shows: the mark alone takes the page to the block.
      await control(page, 'sections', 2, 'anchor').fill('nueva');
      const added = frame.locator('section#block-3');
      await browserExpect(added).toBeInViewport();
      const mark = frame.locator('avc-new');
      await browserExpect(mark).toHaveText('New · 2 to fill in');
      const heights = () =>
        frame.evaluate(() =>
          ['avc-new', '#block-3'].map((selector) =>
            Math.round(
              document.querySelector(selector)?.getBoundingClientRect()
                .height ?? 0,
            ),
          ),
        );
      // The tint is the block's own box, with the block's corners.
      await browserExpect
        .poll(async () => {
          const [outer = 0, inner = 0] = await heights();
          return outer - inner;
        })
        .toBe(0);
    });
  }, 180_000);

  it('has no mark while the preview is in Browse, and is gone to all the same', async () => {
    if (browser === undefined) throw new Error('Chromium did not start');
    await withEditor(browser, async ({ page, previewOrigin }) => {
      const frame = await opened(page, previewOrigin);
      const tag = frame.locator('avc-new avc-tag, :root > avc-tag');
      const marked = frame.locator('avc-new avc-tag');
      const scrolled = () => frame.evaluate(() => window.scrollY);

      await chooseClicks(page, 'Browse');
      await frame.evaluate(() => window.scrollTo(0, 0));
      // The new section is left out: the preview goes to where it would be.
      await add(page, ['sections']);
      await browserExpect.poll(scrolled).toBeGreaterThan(0);
      await browserExpect(marked).toHaveCount(1);
      await browserExpect(tag.first()).toBeHidden();

      await control(page, 'sections', 2, 'anchor').fill('nueva');
      await browserExpect(frame.locator('section#seccion-3')).toBeInViewport();
      await browserExpect(marked).toHaveText('New · 2 to fill in');
      await browserExpect(marked).toBeHidden();
      await browserExpect(frame.locator('avc-moved')).toHaveCount(0);

      await chooseClicks(page, 'Edit');
      await browserExpect(marked).toBeVisible();
      await chooseClicks(page, 'Browse');
      await browserExpect(marked).toBeHidden();
      await browserExpect(frame.locator('avc-new')).toBeHidden();
    });
  }, 180_000);

  it('is tinted until the save on a dark and on a light section, and the tag shows while it misses something', async () => {
    if (browser === undefined) throw new Error('Chromium did not start');
    await withEditor(browser, async ({ page, previewOrigin }) => {
      const frame = await opened(page, previewOrigin);
      const tint = frame.locator('avc-new');
      const tag = frame.locator('avc-new avc-tag');
      for (const [index, tone] of [
        [2, 'dark'],
        [3, 'light'],
      ] as const) {
        await add(page, ['sections']);
        await control(page, 'sections', index, 'title').fill(
          `Sección ${index}`,
        );
        await control(page, 'sections', index, 'tone').selectOption(tone);
        await control(page, 'sections', index, 'anchor').fill(`ancla-${tone}`);
        await browserExpect(tag).toHaveText(WORDS['en-US'].open);
        await control(page, 'sections', index, 'note').fill('Un párrafo.');
        await browserExpect(tag).toHaveCount(0);
      }
      // Both are finished and tinted, one beside the other, until the save.
      await browserExpect(tint).toHaveCount(2);
      await browserExpect(tint.first()).toHaveCSS('background-color', TINT);
      await browserExpect(tint.last()).toHaveCSS('background-color', TINT);
      await save(page);
      await browserExpect(tint).toHaveCount(0);
    });
  }, 180_000);

  it('loses the tint and the tag of an item that is undone, and of none that was saved', async () => {
    if (browser === undefined) throw new Error('Chromium did not start');
    await withEditor(browser, async ({ page, previewOrigin }) => {
      const frame = await opened(page, previewOrigin);
      const tint = frame.locator('avc-new');
      const tag = frame.locator('avc-new avc-tag');
      await add(page, ['sections']);
      await control(page, 'sections', 2, 'title').fill('Sección deshecha');
      await control(page, 'sections', 2, 'anchor').fill('deshecha');
      await browserExpect(tag).toHaveText(WORDS['en-US'].open);
      await browserExpect(tint).toHaveCSS('background-color', TINT);

      await list(page, 'sections')
        .getByRole('button', { name: /^Undo all changes in this list: / })
        .click();
      await browserExpect(tint).toHaveCount(0);
      await browserExpect(tag).toHaveCount(0);
      await browserExpect(frame.locator('section#seccion-3')).toHaveCount(0);
    });
  }, 180_000);
});
