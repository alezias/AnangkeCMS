// Browser. The page picker in the real editor on the sample site, in Edit mode and without one click in the preview: it
// reaches a fixed page, a page by its address and a document's page, and an address with no route leaves a way back. The
// texts are the English ones of cms-editor/src/strings/en.ts; this test does not import cms-editor.
import { type Browser, chromium, type Page } from 'playwright';
import { expect as browserExpect } from 'playwright/test';
import { afterAll, beforeAll, describe, inject, it } from 'vitest';
import { withRig } from './rig.ts';

const BUNDLE = inject('bundleDir');
const POST = 'blog/blog-1';
const NO_PAGE = 'There is no page at this address.';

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

/** Waits for the status line that says the page at `path` rendered. */
async function rendered(page: Page, path: string): Promise<void> {
  await page
    .locator('footer p[data-level="ok"]')
    .filter({ hasText: `Page ${path} rendered in ` })
    .waitFor({ state: 'attached' });
}

/** Chooses a page from the picker's list. */
async function choose(page: Page, path: string): Promise<void> {
  await page.locator('.page-button').click();
  await page.locator(`.page-menu [data-page="${path}"]`).click();
}

/** Types an address in the picker and goes to it. */
async function go(page: Page, address: string): Promise<void> {
  await page.locator('.page-button').click();
  await page.getByRole('textbox', { name: 'Address' }).fill(address);
  await page.getByRole('button', { name: 'Show', exact: true }).click();
}

describe('the page picker, on the sample site', () => {
  it('reaches the fixed pages, typed addresses and a document, and comes back from an address with no page', async () => {
    if (browser === undefined) throw new Error('Chromium did not start');
    const context = await browser.newContext();
    try {
      await withRig(BUNDLE, async ({ cmsOrigin }) => {
        const page = await context.newPage();
        await page.goto(`${cmsOrigin}/editor/`);
        await rendered(page, '/');
        const button = page.locator('.page-button');
        await browserExpect(button).toHaveText('Home');

        for (const path of ['/contact', '/faq', '/']) {
          await choose(page, path);
          await rendered(page, path);
        }

        await go(page, '/blog/blog-2');
        await rendered(page, '/blog/blog-2');
        await go(page, 'pricing');
        await rendered(page, '/pricing');

        await go(page, '/pricng');
        await browserExpect(button).toHaveText('/pricng');
        await browserExpect(page.locator('.no-page p')).toHaveText(NO_PAGE);
        await browserExpect(page.locator('.list-group')).toHaveCount(0);

        await page
          .locator('.no-page')
          .getByRole('button', { name: 'Go to the home page' })
          .click();
        await rendered(page, '/');
        await browserExpect(page.locator('.no-page')).toHaveCount(0);

        await go(page, '/nowhere');
        await browserExpect(page.locator('.no-page p')).toHaveText(NO_PAGE);
        await choose(page, '/contact');
        await rendered(page, '/contact');
        await browserExpect(button).toHaveText('Contact Us');

        await page.getByRole('tab', { name: 'All site content' }).click();
        await page
          .locator('[data-tree-id="collection:blog"] > .tree-row')
          .click();
        await page.locator(`[data-tree-id="document:${POST}"]`).click();
        await page
          .locator(`section.form[data-document="${POST}"]`)
          .getByRole('button', { name: 'Open its page' })
          .click();
        await rendered(page, `/${POST}`);
        // The document stays open on its own page.
        await browserExpect(
          page.locator(`section.form[data-document="${POST}"]`),
        ).toBeVisible();
      });
    } finally {
      await context.close();
    }
  }, 180_000);
});
