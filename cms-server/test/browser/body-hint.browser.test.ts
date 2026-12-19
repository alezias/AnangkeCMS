// Browser. Chromium opens the shell at /editor/ on cms.localhost. The sample site's config says its homepage
// collection never shows its Markdown body: the home document, whose body is empty, has no body field and no button to add one.
// The blog index has no hint and an empty body: it offers "Add body text", and the click shows the text area with the focus.
// The texts are the English ones of cms-editor/src/strings/en.ts; this test does not import cms-editor (a cms-server test never
// does).
import {
  type Browser,
  type BrowserContext,
  chromium,
  type Frame,
  type Page,
} from 'playwright';
import { expect as browserExpect } from 'playwright/test';
import { afterAll, beforeAll, describe, inject, it } from 'vitest';
import { withRig } from './rig.ts';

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

/** Opens a document from the side panel of the page the preview shows, and waits for its form. */
async function openDocument(page: Page, key: string): Promise<void> {
  await page.locator('aside li', { hasText: key }).getByRole('button').click();
  await page.getByRole('heading', { name: `Editing ${key}` }).waitFor();
}

describe('the body of a Markdown document at /editor/ on the CMS origin', () => {
  it('shows no body field for an empty body its page never shows, and offers one to add where the site says nothing', async () => {
    await withRig(inject('bundleDir'), async ({ cmsOrigin, previewOrigin }) => {
      const context: BrowserContext = await browserOf().newContext();
      try {
        const page = await context.newPage();
        await page.goto(`${cmsOrigin}/editor/`);
        await statusLine(page, /^Page \/ rendered in /).waitFor({
          state: 'attached',
        });

        // The homepage collection is hidden in the site config: its body is empty, so the form has no body at all.
        await openDocument(page, 'homepage/-index');
        await browserExpect(page.locator('#body-field')).toHaveCount(0);
        await browserExpect(
          page.getByRole('button', { name: 'Add body text' }),
        ).toHaveCount(0);

        // The blog index says nothing and has an empty body: a button adds the text area and moves the focus to it.
        await frameOf(page, previewOrigin).evaluate((next) => {
          location.assign(next);
        }, '/blog');
        await frameOf(page, previewOrigin).waitForURL('**/blog');
        await statusLine(page, /^Page \/blog rendered in /).waitFor({
          state: 'attached',
        });
        await openDocument(page, 'blog/-index');
        await browserExpect(page.locator('#body-field')).toHaveCount(0);
        await page.getByRole('button', { name: 'Add body text' }).click();
        await browserExpect(page.locator('#body-field')).toBeFocused();
        await browserExpect(
          page.getByRole('button', { name: 'Add body text' }),
        ).toHaveCount(0);
      } finally {
        await context.close();
      }
    });
  }, 240_000);
});
