// Browser. A section added to a page, as the preview shows it: a line where it would go while the site refuses it, a tint
// and a tag while it lacks something, the tag alone until it is saved, and nothing after. The preview goes to it. The texts
// are those of cms-editor/src/strings/en.ts and es.ts; this test does not import cms-editor.
import { type Browser, chromium, type Frame, type Page } from 'playwright';
import { expect as browserExpect } from 'playwright/test';
import { afterAll, beforeAll, describe, it } from 'vitest';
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
});
