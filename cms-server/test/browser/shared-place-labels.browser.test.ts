// Browser. The side panel's shared group on the sample site's home page: a row names the landmark elements where the page
// shows its document, after the document's name, on the same line. The Social row, a data document the footer shows, reads
// "footer". The texts are the English ones of cms-editor/src/strings/en.ts; this test does not import cms-editor.
import {
  type Browser,
  type BrowserContext,
  chromium,
  type Page,
} from 'playwright';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { withRig } from './rig.ts';

const BUNDLE = inject('bundleDir');
const SOCIAL = 'data:src/config/social.json';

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

/** The status line of the footer whose text matches (its `ok` level). */
function statusLine(page: Page, text: RegExp) {
  return page.locator('footer p[data-level="ok"]').filter({ hasText: text });
}

/** The button of a row of the shared group. */
function sharedRow(page: Page, key: string) {
  return page.locator(
    `.list-group-shared > ul > li[data-key="${key}"] > button`,
  );
}

describe('the shared group of the side panel names the places of its documents', () => {
  it('reads the footer after the Social row name, on the name line, and keeps the name whole', async () => {
    await withRig(BUNDLE, async ({ cmsOrigin }) => {
      const context: BrowserContext = await browserOf().newContext();
      try {
        const page = await context.newPage();
        await page.goto(`${cmsOrigin}/editor/`);
        await statusLine(page, /^Page \/ rendered in /).waitFor({
          state: 'attached',
        });
        const row = sharedRow(page, SOCIAL);
        await row.waitFor();
        expect(
          await row.evaluate((button) => {
            const name = button.querySelector<HTMLElement>('.row-name');
            const place = button.querySelector<HTMLElement>('.row-place');
            if (name === null || place === null)
              throw new Error('the row has no name or no place');
            return {
              text: button.textContent,
              name: name.textContent,
              place: place.textContent,
              nameCut: name.scrollWidth > name.clientWidth,
              sameLine:
                Math.abs(
                  name.getBoundingClientRect().top -
                    place.getBoundingClientRect().top,
                ) < 1,
            };
          }),
        ).toStrictEqual({
          text: 'Social · footer',
          name: 'Social',
          place: '· footer',
          nameCut: false,
          sameLine: true,
        });
      } finally {
        await context.close();
      }
    });
  }, 180_000);
});
