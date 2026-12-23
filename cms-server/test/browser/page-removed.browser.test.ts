// Browser. A change that removes the page being viewed (here a post set to draft, which the site leaves out) makes the
// page answer 404. That is the page's own state, not a failed render: the editor covers the preview with its own layer, the
// form stays open, Save is accepted, and undoing the change brings the page back without a reload of the frame. The texts
// are the English ones of cms-editor/src/strings/en.ts; this test does not import cms-editor.
import { type Browser, chromium, type Frame, type Page } from 'playwright';
import { expect as browserExpect } from 'playwright/test';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { withRig } from './rig.ts';

const POST = { document: 'blog/blog-1', path: '/blog/blog-1' };
const COVER_TEXT = 'This page does not exist with your changes.';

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

/** Shows the post's page in the preview and opens the post in the form, from its entry in the side panel. */
async function openPost(page: Page, previewOrigin: string): Promise<void> {
  await statusLine(page, /^Page \/ rendered in /).waitFor({
    state: 'attached',
  });
  await frameOf(page, previewOrigin).evaluate((next) => {
    location.assign(next);
  }, POST.path);
  await frameOf(page, previewOrigin).waitForURL(`**${POST.path}`);
  await statusLine(page, new RegExp(`^Page ${POST.path} rendered in `)).waitFor(
    { state: 'attached' },
  );
  await page
    .locator('aside li', { hasText: POST.document })
    .getByRole('button', { name: POST.document })
    .click();
  await page
    .locator(`section.form[data-document="${POST.document}"]`)
    .waitFor();
}

describe('A page the changes remove, on /editor/ on the CMS origin', () => {
  it('covers the preview, keeps the form open, accepts Save, and shows the cover again after a reload of the preview', async () => {
    await withRig(inject('bundleDir'), async ({ cmsOrigin, previewOrigin }) => {
      const context = await browserOf().newContext();
      try {
        const page = await context.newPage();
        const pageErrors: string[] = [];
        page.on('pageerror', (error) => pageErrors.push(error.message));
        await page.goto(`${cmsOrigin}/editor/`);
        await openPost(page, previewOrigin);
        const cover = page.locator('.preview-cover');
        await browserExpect(cover).toHaveCount(0);

        await page.locator('#field-draft').check();
        await browserExpect(cover).toHaveText(COVER_TEXT);
        await browserExpect(cover).toHaveAttribute('role', 'status');
        await browserExpect(
          page.locator(`section.form[data-document="${POST.document}"]`),
        ).toBeVisible();
        await browserExpect(
          page.locator('footer p[data-level="error"]'),
        ).toHaveCount(0);

        const saved = page.waitForResponse(
          (response) =>
            response.request().method() === 'PUT' &&
            response.url().endsWith('/api/changes'),
        );
        await page.getByRole('button', { name: /^Save( \(\d+\))?$/ }).click();
        expect((await saved).status()).toBe(200);
        await browserExpect(page.getByRole('alert')).toHaveCount(0);
        await browserExpect(cover).toHaveText(COVER_TEXT);

        await page.getByRole('button', { name: 'Reload preview' }).click();
        await browserExpect(cover).toHaveText(COVER_TEXT);
        expect(pageErrors).toEqual([]);
      } finally {
        await context.close();
      }
    });
  }, 240_000);

  it('takes the cover away when the change is undone, without a reload of the preview', async () => {
    await withRig(inject('bundleDir'), async ({ cmsOrigin, previewOrigin }) => {
      const context = await browserOf().newContext();
      try {
        const page = await context.newPage();
        await page.goto(`${cmsOrigin}/editor/`);
        await openPost(page, previewOrigin);
        await frameOf(page, previewOrigin).evaluate(() => {
          (window as unknown as { loadedOnce: boolean }).loadedOnce = true;
        });

        const draft = page.locator('#field-draft');
        const cover = page.locator('.preview-cover');
        await draft.check();
        await browserExpect(cover).toHaveText(COVER_TEXT);
        await draft.uncheck();
        await browserExpect(cover).toHaveCount(0);
        await statusLine(
          page,
          new RegExp(`^Page ${POST.path} rendered in `),
        ).waitFor({ state: 'attached' });
        expect(
          await frameOf(page, previewOrigin).evaluate(
            () => (window as unknown as { loadedOnce?: boolean }).loadedOnce,
          ),
        ).toBe(true);
      } finally {
        await context.close();
      }
    });
  }, 240_000);
});
