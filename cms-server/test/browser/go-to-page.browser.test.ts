// Browser. "Go to this page" in the editor on the sample site, in Edit mode: a click on the menu's Home in the preview opens
// the Name of that item in the Menu document, and the Address of the item goes to the home page with the document still
// open. The texts are the English ones of cms-editor/src/strings/en.ts; this test does not import cms-editor.
import {
  type Browser,
  type BrowserContext,
  chromium,
  type Frame,
  type Page,
} from 'playwright';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { waitForChoice } from './clicks-choice.ts';
import { clickInFrame } from './frame-click.ts';
import { withRig } from './rig.ts';

const BUNDLE = inject('bundleDir');
const MENU = 'data:src/config/menu.json';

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
function statusLine(page: Page, text: RegExp) {
  return page.locator('footer p[data-level="ok"]').filter({ hasText: text });
}

/** Opens the editor and moves the preview frame to `path`, waiting for its render. */
async function openPage(
  page: Page,
  cmsOrigin: string,
  previewOrigin: string,
  path: string,
): Promise<Frame> {
  await page.goto(`${cmsOrigin}/editor/`);
  await statusLine(page, /^Page \/ rendered in /).waitFor({
    state: 'attached',
  });
  const frame = frameOf(page, previewOrigin);
  await frame.evaluate((next) => {
    location.assign(next);
  }, path);
  await frame.waitForURL(`**${path}`);
  await statusLine(page, new RegExp(`^Page ${path} rendered in `)).waitFor({
    state: 'attached',
  });
  return frame;
}

describe('Go to this page, on the sample site', () => {
  it('opens the Name of the menu item clicked in the preview, and goes to the item address with the Menu document still open', async () => {
    await withRig(BUNDLE, async ({ cmsOrigin, previewOrigin }) => {
      const context: BrowserContext = await browserOf().newContext();
      try {
        const page = await context.newPage();
        const frame = await openPage(page, cmsOrigin, previewOrigin, '/faq');
        await clickInFrame(page, frame.locator('#nav-menu a[href="/"]'));
        await page.waitForFunction(
          () => document.activeElement?.id === 'field-main-0-name',
        );
        const menu = page.locator(`section.form[data-document="${MENU}"]`);
        await menu.waitFor();

        const address = page.locator('.field', {
          has: page.locator('#field-main-0-url'),
        });
        await address
          .getByRole('button', { name: 'Go to this page', exact: true })
          .click();
        await statusLine(page, /^Page \/ rendered in /).waitFor({
          state: 'attached',
        });
        expect(frameOf(page, previewOrigin).url()).toBe(`${previewOrigin}/`);
        await menu.waitFor();
        await waitForChoice(page, 'Edit');
      } finally {
        await context.close();
      }
    });
  }, 180_000);
});
