// Browser. A section added to a page, as the preview shows it: a line where it would go while the site refuses it, a tint
// and a tag while it lacks something, the tag alone until it is saved, and nothing after. The preview goes to it. The texts
// are those of cms-editor/src/strings/en.ts and es.ts; this test does not import cms-editor.
import { type Browser, chromium, type Frame, type Page } from 'playwright';
import { expect as browserExpect } from 'playwright/test';
import { afterAll, beforeAll, describe, it } from 'vitest';
import { chooseClicks } from './clicks-choice.ts';
import {
  add,
  control,
  openFromTree,
  rendered,
  save,
  withEditor,
} from './strict-page.ts';

const PAGE = '/fixtures/sections';
const KEY = 'fixtures-sections/sections';

const WORDS = {
  'en-US': {
    line: 'New: Sección nueva, 2 fields to fill in',
    open: 'New · 1 to fill in',
    unsaved: 'New · Save to keep',
  },
  'es-ES': {
    line: 'Nuevo: Sección nueva, faltan 2 campos',
    open: 'Nuevo · Falta 1',
    unsaved: 'Nuevo · Falta guardar',
  },
} as const;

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

/** Moves the preview to the page of sections and opens its document. */
async function opened(page: Page, previewOrigin: string): Promise<Frame> {
  const frame = page
    .frames()
    .find((item) => item.url().startsWith(previewOrigin));
  if (frame === undefined) throw new Error('no preview frame');
  await frame.evaluate((next) => {
    location.assign(next);
  }, PAGE);
  await frame.waitForURL(`**${PAGE}`);
  await rendered(page, PAGE);
  await openFromTree(page, KEY);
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

          await control(page, 'sections', 2, 'note').fill(
            'Un párrafo de la sección nueva.',
          );
          await browserExpect(tag).toHaveText(words.unsaved);

          await save(page);
          await browserExpect(tag).toHaveCount(0);
        },
        { locale },
      );
    }, 180_000);
  }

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
    });
  }, 180_000);
});
