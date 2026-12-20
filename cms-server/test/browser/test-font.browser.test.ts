// Browser. Every spec's editor page uses the fixed wide test font, so text widths are the same on every machine: the top page's
// computed font is the test font and it is loaded, the bold face is loaded when something is bold, and the preview frame keeps
// the site's own fonts. With BROWSER_TEST_FONT=off the page keeps the real fonts and no test font is declared.
import { type Browser, chromium, type Page } from 'playwright';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import {
  TEST_FONT_FAMILY,
  testFontEnabled,
} from '../helpers/browser-test-font.ts';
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

function browserOf(): Browser {
  if (browser === undefined) throw new Error('Chromium did not start');
  return browser;
}

async function openEditor(page: Page, cmsOrigin: string): Promise<void> {
  await page.goto(`${cmsOrigin}/editor/`);
  await page
    .locator('footer p[data-level="ok"]')
    .filter({ hasText: /^Page \/ rendered in / })
    .waitFor({ state: 'attached' });
}

describe('the browser test font', () => {
  it('is applied to the editor page, or absent when BROWSER_TEST_FONT is off', async () => {
    const enabled = testFontEnabled();
    await withRig(BUNDLE, async ({ cmsOrigin }) => {
      const context = await browserOf().newContext();
      try {
        const page = await context.newPage();
        await openEditor(page, cmsOrigin);

        const seen = await page.evaluate(async (family) => {
          const element = document.querySelector('#editor-pane');
          if (element === null) throw new Error('no editor pane');
          const bold = document.createElement('b');
          bold.textContent = 'Guardar cambios';
          element.append(bold);
          await document.fonts.ready;
          return {
            editorFamily: getComputedStyle(element).fontFamily,
            buttonFamily: getComputedStyle(
              document.querySelector('button') as Element,
            ).fontFamily,
            boldFamily: getComputedStyle(bold).fontFamily,
            regularLoaded: document.fonts.check(`400 16px '${family}'`),
            boldLoaded: document.fonts.check(`700 16px '${family}'`),
            declared: [...document.fonts].filter((face) =>
              face.family.includes(family),
            ).length,
          };
        }, TEST_FONT_FAMILY);

        if (enabled) {
          expect(seen.editorFamily).toContain(TEST_FONT_FAMILY);
          expect(seen.buttonFamily).toContain(TEST_FONT_FAMILY);
          expect(seen.boldFamily).toContain(TEST_FONT_FAMILY);
          expect(seen.declared).toBe(2);
          expect(seen.regularLoaded).toBe(true);
          expect(seen.boldLoaded).toBe(true);
        } else {
          expect(seen.editorFamily).not.toContain(TEST_FONT_FAMILY);
          expect(seen.buttonFamily).not.toContain(TEST_FONT_FAMILY);
          expect(seen.declared).toBe(0);
        }

        const frame = page
          .frames()
          .find((candidate) => candidate !== page.mainFrame());
        if (frame === undefined) throw new Error('no preview frame');
        const frameHasTestFont = await frame.evaluate(
          (family) =>
            [...document.fonts].some((face) => face.family.includes(family)) ||
            getComputedStyle(document.body).fontFamily.includes(family),
          TEST_FONT_FAMILY,
        );
        expect(frameHasTestFont).toBe(false);
      } finally {
        await context.close();
      }
    });
  });
});
