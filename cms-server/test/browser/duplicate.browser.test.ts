// Browser. Duplicate on a post of the sample site whose cover is a path relative to the post's own file: the copy, which
// has no file yet, shows the same picture in the preview and in its form. The texts are the English ones of
// cms-editor/src/strings/en.ts.
import { type Browser, chromium, type Locator, type Page } from 'playwright';
import { expect as browserExpect } from 'playwright/test';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { renderedAt } from './rendered-at.ts';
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

const cover = (page: Page) =>
  page
    .locator('section.form .field')
    .filter({ has: page.locator('.label', { hasText: /^Cover/ }) });

const picture = (page: Page) =>
  page.frameLocator('#preview').locator('article img').first();

/** Waits until the picture has loaded: a broken one has no width. */
async function loaded(image: Locator): Promise<void> {
  await browserExpect
    .poll(() =>
      image.evaluate((element) => (element as HTMLImageElement).naturalWidth),
    )
    .toBeGreaterThan(0);
}

/** The row of the page menu that duplicates the page in view. */
async function duplicateRow(page: Page): Promise<Locator> {
  await page.locator('.page-button').click();
  return page.locator('.page-menu .page-action button').nth(1);
}

describe('Duplicate, on a post with a picture named from its own folder', () => {
  it('shows the picture of a copy before its first save, and offers to duplicate it once saved', async () => {
    await withRig(BUNDLE, async ({ cmsOrigin, previewOrigin }) => {
      if (browser === undefined) throw new Error('Chromium did not start');
      const context = await browser.newContext();
      try {
        const page = await context.newPage();
        await page.goto(`${cmsOrigin}/editor/`);
        await renderedAt(page, '/').waitFor({ state: 'attached' });
        await page
          .frames()
          .find((item) => item.url().startsWith(previewOrigin))
          ?.evaluate(() => {
            location.assign('/blog/blog-1');
          });
        await renderedAt(page, '/blog/blog-1').waitFor({ state: 'attached' });
        await loaded(picture(page));
        // A built page and a page rendered live write the address of the same file in two ways.
        expect(await picture(page).getAttribute('src')).toContain('cover-1');

        await (await duplicateRow(page)).click();
        await page.getByLabel('Title').fill('A second look');
        await page.getByRole('button', { name: 'Create' }).click();

        await renderedAt(page, '/blog/a-second-look').waitFor({
          state: 'attached',
        });
        await loaded(picture(page));
        expect(await picture(page).getAttribute('src')).toContain('cover-1');
        const thumbnail = cover(page).locator('img');
        await browserExpect(thumbnail).toHaveAttribute(
          'src',
          /^\/api\/media\/file\?/,
        );
        await loaded(thumbnail);

        const saved = page.waitForResponse(
          (response) =>
            response.request().method() === 'PUT' &&
            response.url().endsWith('/api/changes'),
        );
        await page
          .locator('.save-bar')
          .getByRole('button', { name: /^Save( \(\d+\))?$/ })
          .click();
        expect((await saved).status()).toBe(200);
        await browserExpect(
          page.getByRole('button', { name: /^Publish \(\d+\)$/ }),
        ).toHaveAttribute('aria-disabled', 'false', { timeout: 30_000 });
        await page.locator('.panel-back').click();
        await browserExpect(await duplicateRow(page)).toHaveAccessibleName(
          'Duplicate A second look',
        );
      } finally {
        await context.close();
      }
    });
  }, 180_000);
});
