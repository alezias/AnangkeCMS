// Browser. The picture of an image() field that holds a path relative to its document, in Chromium at /editor/: it loads
// under the editor's policy from GET /api/media/file, and a path with no file behind it leaves the file's name alone. The
// texts are the English ones of cms-editor/src/strings/en.ts; this test does not import cms-editor.
import {
  type Browser,
  type BrowserContext,
  chromium,
  type Frame,
  type Page,
} from 'playwright';
import { expect as browserExpect } from 'playwright/test';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { withRig } from './rig.ts';

const BUNDLE = inject('bundleDir');
const AUTHOR = 'authors/ana-torres';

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

/** The frame on the preview origin, whatever its path is now. */
function frameOf(page: Page, previewOrigin: string): Frame {
  const frame = page
    .frames()
    .find((item) => item.url().startsWith(previewOrigin));
  if (frame === undefined) throw new Error('no preview frame');
  return frame;
}

/** The status line of the footer whose text matches (its `ok` level). */
function statusLine(page: Page, text: string | RegExp) {
  return page.locator('footer p[data-level="ok"]').filter({ hasText: text });
}

/** Moves the frame to a page of the site, as a click inside it would: the frame keeps its preview cookie. */
async function goTo(
  page: Page,
  previewOrigin: string,
  path: string,
): Promise<void> {
  await frameOf(page, previewOrigin).evaluate((next) => {
    location.assign(next);
  }, path);
}

/** The field of the form whose label starts with `label`: its frame, with the controls inside. */
function fieldOf(page: Page, label: RegExp) {
  return page
    .locator('section.form .field')
    .filter({ has: page.locator('.label', { hasText: label }) });
}

describe('the picture of an image field that holds a path', () => {
  it('shows the picture with the name of its file under it', async () => {
    await withRig(BUNDLE, async ({ cmsOrigin, previewOrigin }) => {
      const context: BrowserContext = await browserOf().newContext();
      try {
        const page = await context.newPage();
        const pageErrors: string[] = [];
        page.on('pageerror', (error) => pageErrors.push(error.message));
        await page.goto(`${cmsOrigin}/editor/`);
        await statusLine(page, /^Page \/ rendered in /).waitFor({
          state: 'attached',
        });
        await goTo(page, previewOrigin, '/blog');
        await statusLine(page, /^Page \/blog rendered in /).waitFor({
          state: 'attached',
        });
        await page
          .locator('aside li', { hasText: AUTHOR })
          .getByRole('button')
          .click();
        await page.locator(`section.form[data-document="${AUTHOR}"]`).waitFor();
        const avatar = fieldOf(page, /^Avatar/);
        const picture = avatar.locator('img.thumbnail');
        await picture.scrollIntoViewIfNeeded();
        await browserExpect
          .poll(() =>
            picture.evaluate((image: HTMLImageElement) => image.naturalWidth),
          )
          .toBeGreaterThan(0);
        const name = avatar.locator('p.value');
        await browserExpect(name).toHaveText('ana-torres.png');
        await browserExpect(name).toHaveAttribute(
          'title',
          '../../assets/authors/ana-torres.png',
        );
        expect(pageErrors).toEqual([]);
      } finally {
        await context.close();
      }
    });
  });
});
