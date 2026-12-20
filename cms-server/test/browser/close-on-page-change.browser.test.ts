// Browser. A document left open does not follow the user to the next page. Chromium opens a post's form, and the
// frame moves to a page that does not read it: a clean form closes, the list view returns and focus moves to the row that
// opened it (or the tab when that row is gone); a form with a draft stays, says it is not on this page, and Close keeps the
// draft; a document opened from the tree is pinned and stays. The texts are the English ones of
// cms-editor/src/strings/en.ts; this test does not import cms-editor (a cms-server test never does).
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
const POST = 'blog/blog-1';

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

describe('a document left open when the frame moves to another page', () => {
  it('closes a clean form and moves focus to the tab, and keeps a form with a draft or a pinned form until it is closed', async () => {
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
        const opened = (key: string) =>
          page.locator(`section.form[data-document="${key}"]`);
        const openPost = async () => {
          await page
            .locator('aside li', { hasText: POST })
            .getByRole('button', { name: POST })
            .click();
          await opened(POST).waitFor();
        };

        // A clean form, with focus inside it: the next page does not read the post, so the form closes.
        await goTo(page, previewOrigin, '/blog/blog-1');
        await openPost();
        await page.locator('section.form input').first().focus();
        await goTo(page, previewOrigin, '/faq');
        await opened(POST).waitFor({ state: 'detached' });
        await browserExpect(page.locator('#list-view')).toBeVisible();
        // The row that opened it is gone from the page's list, so the focus goes to the tab.
        await browserExpect(
          page.getByRole('tab', { name: 'On this page' }),
        ).toBeFocused();

        // A form with a draft stays, labelled, and Close keeps the draft.
        await goTo(page, previewOrigin, '/blog/blog-1');
        await openPost();
        await page.locator('section.form input').first().fill('Draft title');
        await goTo(page, previewOrigin, '/faq');
        await page.getByRole('heading', { name: 'Not on this page' }).waitFor();
        await opened(POST).waitFor();
        await page.getByRole('button', { name: 'Close' }).click();
        await opened(POST).waitFor({ state: 'detached' });
        // Reopened from its row, the draft is still marked: the page does not read it.
        await page
          .locator('aside li', { hasText: POST })
          .getByRole('button', { name: POST })
          .click();
        await page.getByRole('heading', { name: 'Not on this page' }).waitFor();
        await page.getByRole('button', { name: 'Close' }).click();
        await opened(POST).waitFor({ state: 'detached' });
        // The draft keeps its row in the list, and the focus returns to it.
        await browserExpect(
          page
            .locator('aside li', { hasText: POST })
            .getByRole('button', { name: POST }),
        ).toBeFocused();
        await browserExpect(
          page
            .locator('aside li', { hasText: POST })
            .getByRole('button', { name: 'Discard' }),
        ).toBeVisible();

        // A document opened from the content tree is pinned: a page that does not read it leaves it open, unmarked.
        await page.getByRole('tab', { name: 'All content' }).click();
        await page
          .locator('[data-tree-id="collection:authors"] > .tree-row')
          .click();
        await page
          .locator('[data-tree-id="document:authors/ana-torres"]')
          .click();
        await opened('authors/ana-torres').waitFor();
        await goTo(page, previewOrigin, '/blog/blog-1');
        await goTo(page, previewOrigin, '/faq');
        await opened('authors/ana-torres').waitFor();
        await browserExpect(
          page.getByRole('heading', { name: 'Not on this page' }),
        ).toHaveCount(0);
        expect(pageErrors).toEqual([]);
      } finally {
        await context.close();
      }
    });
  }, 180_000);
});
