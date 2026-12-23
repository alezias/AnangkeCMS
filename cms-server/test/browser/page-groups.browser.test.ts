// Browser. The side panel groups the documents by the page: a document of the page is under This page, a changed document of
// another page is under Unsaved changes with its Discard, and the breadcrumb's root names the page and returns to its list.
// The texts are the English ones of cms-editor/src/strings/en.ts; this test does not import cms-editor (a cms-server test never does).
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
const HOME = 'homepage/-index';
const CONTACT = 'contact/-index';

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

/** Moves the frame to a page of the site, and waits for its render to be reported. */
async function goTo(
  page: Page,
  previewOrigin: string,
  path: string,
): Promise<void> {
  await frameOf(page, previewOrigin).evaluate((next) => {
    location.assign(next);
  }, path);
  await frameOf(page, previewOrigin).waitForURL(`**${path}`);
  await statusLine(page, new RegExp(`^Page ${path} rendered in `)).waitFor({
    state: 'attached',
  });
}

describe('the side panel groups the documents of the page, and the breadcrumb names it', () => {
  it('lists a changed document of another page under Unsaved changes only, and the root of the breadcrumb returns to the list', async () => {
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
        const thisPage = page.locator(
          'section[aria-labelledby="list-group-this-page"]',
        );
        const unsaved = page.locator(
          'section[aria-labelledby="list-group-unsaved"]',
        );

        // The home page's document is a document of this page: changed, and then left by a Back, with its draft kept.
        await thisPage.locator(`li[data-key="${HOME}"] > button`).click();
        await page.locator(`section.form[data-document="${HOME}"]`).waitFor();
        await page
          .locator('section.form input[type="text"]')
          .first()
          .fill('Draft home title');
        await page.locator('.panel-back').click();
        await browserExpect(thisPage).toBeVisible();

        // On the contact page the home page's document is not this page's: it is listed under Unsaved changes, with Discard.
        await goTo(page, previewOrigin, '/contact');
        await browserExpect(unsaved).toContainText('Unsaved changes (1)');
        await browserExpect(
          unsaved.locator(`li[data-key="${HOME}"]`),
        ).toHaveCount(1);
        await browserExpect(
          unsaved
            .locator(`li[data-key="${HOME}"]`)
            .getByRole('button', { name: 'Discard' }),
        ).toBeVisible();
        await browserExpect(
          thisPage.locator(`li[data-key="${HOME}"]`),
        ).toHaveCount(0);

        // The contact document opens from This page; the bar names the page by the document's name.
        await thisPage.locator(`li[data-key="${CONTACT}"] > button`).click();
        await page
          .locator(`section.form[data-document="${CONTACT}"]`)
          .waitFor();
        const nav = page.getByRole('navigation', { name: 'Breadcrumb' });
        await browserExpect(nav.locator('.crumb-root')).toHaveText(
          'Contact Us',
        );
        await browserExpect(page.locator('#list-tab-page')).toHaveText(
          'Contact Us',
        );

        // The root of the breadcrumb goes back to the list of the page.
        await nav.locator('.crumb-root').click();
        await browserExpect(page.locator('section.form')).toHaveCount(0);
        await browserExpect(page.locator('#list-view')).toBeVisible();
        await browserExpect(page.locator('#list-tab-page')).toHaveAttribute(
          'aria-selected',
          'true',
        );
        expect(pageErrors).toEqual([]);
      } finally {
        await context.close();
      }
    });
  }, 180_000);
});
