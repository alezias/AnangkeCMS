// Browser. Chromium opens the editor at /editor/ on cms.localhost and checks the two rows of an image field, on the banner
// of landing/product (a public image) and the cover of a blog post (an image()): the order of the Tab key, the focus after
// Clear, the focus of a click on the banner in the preview, the room at a larger text. With IMAGE_FIELD_CAPTURES set to a folder, it also saves screenshots of both fields in
// both themes and of the banner in Spanish. The texts are the English ones of cms-editor/src/strings/en.ts; this test does
// not import cms-editor (a cms-server test never does).
import {
  type Browser,
  chromium,
  type Frame,
  type Locator,
  type Page,
} from 'playwright';
import { expect as browserExpect } from 'playwright/test';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { ROW_WORDS } from './block-words.ts';
import { waitForChoice } from './clicks-choice.ts';
import { clickInFrame } from './frame-click.ts';
import { chooseImage } from './public-image.ts';
import { renderedAt } from './rendered-at.ts';
import { withRig } from './rig.ts';

const BUNDLE = inject('bundleDir');
const PAGE = 'landing/product';
const PATH = '/landing/product';
/** Where the screenshots of a run go (an absolute folder). Unset, no screenshot is taken. */
const CAPTURE_DIR = process.env.IMAGE_FIELD_CAPTURES;
/** A picture of the site's public folder, chosen into the banner. */
const BANNER_IMAGE = '/images/banner-art.png';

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

/** Opens landing/product in the form, and returns the image field of its first block (the banner). */
async function openBanner(
  page: Page,
  cmsOrigin: string,
  previewOrigin: string,
): Promise<Locator> {
  await page.goto(`${cmsOrigin}/editor/`);
  await renderedAt(page, '/').waitFor({ state: 'attached' });
  await frameOf(page, previewOrigin).evaluate((next) => {
    location.assign(next);
  }, PATH);
  await frameOf(page, previewOrigin).waitForURL(`**${PATH}`);
  await renderedAt(page, '/landing/product').waitFor({ state: 'attached' });
  await page.locator('aside li', { hasText: PAGE }).getByRole('button').click();
  await page.locator(`section.form[data-document="${PAGE}"]`).waitFor();
  const banner = page
    .getByRole('group', { name: /^Blocks/ })
    .locator('.list-row')
    .filter({ has: page.locator(ROW_WORDS, { hasText: /^Banner$/ }) })
    .first();
  await banner.locator(':scope > .row-head > .row-toggle').click();
  return banner
    .locator('.field')
    .filter({ has: page.locator('.label', { hasText: /^Image/ }) })
    .first();
}

/** Opens the editor on a post's page, and the post's form; returns the field of its cover. */
async function openCover(
  page: Page,
  cmsOrigin: string,
  previewOrigin: string,
  id: string,
): Promise<Locator> {
  await page.goto(`${cmsOrigin}/editor/`);
  await renderedAt(page, '/').waitFor({ state: 'attached' });
  await frameOf(page, previewOrigin).evaluate((next) => {
    location.assign(next);
  }, `/blog/${id}`);
  await renderedAt(page, `/blog/${id}`).waitFor({ state: 'attached' });
  await page
    .locator('aside li', { hasText: `blog/${id}` })
    .getByRole('button')
    .click();
  await page.locator(`section.form[data-document="blog/${id}"]`).waitFor();
  return page
    .locator('section.form .field')
    .filter({ has: page.locator('.label', { hasText: /^Cover/ }) });
}

/** The name of the element that has the focus: its label when it is an icon, else its text. */
function focusedName(page: Page): Promise<string> {
  return page.evaluate(() => {
    const element = document.activeElement as HTMLElement;
    return (
      element.getAttribute('aria-label') ?? element.textContent?.trim() ?? ''
    );
  });
}

describe('The two rows of an image field, at /editor/ on the CMS origin', () => {
  it('takes the Tab key along the first row, then the second, and Clear puts the focus on Choose image', async () => {
    await withRig(BUNDLE, async ({ cmsOrigin, previewOrigin }) => {
      const context = await browserOf().newContext();
      try {
        const page = await context.newPage();
        const field = await openBanner(page, cmsOrigin, previewOrigin);
        await chooseImage(
          field.getByRole('button', { name: 'Choose image' }),
          BANNER_IMAGE,
        );
        // A row of one line: the path with its copy and Clear icons, about the height of one icon.
        const line = await field.locator('.image-line').boundingBox();
        expect(line?.height ?? Number.POSITIVE_INFINITY).toBeLessThanOrEqual(
          36,
        );
        await field.getByRole('button', { name: 'Copy path' }).focus();
        const order: string[] = [];
        for (let step = 0; step < 3; step += 1) {
          await page.keyboard.press('Tab');
          order.push(await focusedName(page));
        }
        expect(order).toStrictEqual(['Clear', 'Choose image', 'Upload image']);

        await field.getByRole('button', { name: 'Clear', exact: true }).click();
        await browserExpect(
          field.getByRole('button', { name: 'Choose image' }),
        ).toBeFocused();
        // Empty, the field has the second row alone.
        await browserExpect(field.locator('.image-line')).toHaveCount(0);
      } finally {
        await context.close();
      }
    });
  }, 180_000);

  it('puts the focus on Choose image after Clear on the cover of a post, which has the file name and the Clear icon in one row', async () => {
    await withRig(BUNDLE, async ({ cmsOrigin, previewOrigin }) => {
      const context = await browserOf().newContext();
      try {
        const page = await context.newPage();
        const cover = await openCover(page, cmsOrigin, previewOrigin, 'blog-1');
        const line = await cover.locator('.image-line').boundingBox();
        expect(line?.height ?? Number.POSITIVE_INFINITY).toBeLessThanOrEqual(
          36,
        );
        await cover.getByRole('button', { name: 'Clear', exact: true }).click();
        await browserExpect(
          cover.getByRole('button', { name: 'Choose image' }),
        ).toBeFocused();
        await browserExpect(cover.locator('.image-line')).toHaveCount(0);
      } finally {
        await context.close();
      }
    });
  }, 180_000);

  it('keeps every button of the banner inside its field at a larger text, and the field has no sideways overflow', async () => {
    await withRig(BUNDLE, async ({ cmsOrigin, previewOrigin }) => {
      const context = await browserOf().newContext();
      try {
        const page = await context.newPage();
        const field = await openBanner(page, cmsOrigin, previewOrigin);
        await chooseImage(
          field.getByRole('button', { name: 'Choose image' }),
          BANNER_IMAGE,
        );
        // The editor's sizes are in rem, so doubling the root size is a text of 200 %.
        await page.evaluate(() => {
          document.documentElement.style.fontSize = '200%';
        });
        const measured = await field.evaluate((element) => {
          const box = element.getBoundingClientRect();
          return {
            sideways: element.scrollWidth - element.clientWidth,
            outside: [...element.querySelectorAll('button')].filter(
              (button) => button.getBoundingClientRect().right > box.right + 1,
            ).length,
          };
        });
        expect(measured).toStrictEqual({ sideways: 0, outside: 0 });
      } finally {
        await context.close();
      }
    });
  }, 180_000);

  it('is answered by Choose image when the banner in the preview is clicked, and not by the Clear icon that comes first', async () => {
    await withRig(BUNDLE, async ({ cmsOrigin, previewOrigin }) => {
      const context = await browserOf().newContext();
      try {
        const page = await context.newPage();
        const field = await openBanner(page, cmsOrigin, previewOrigin);
        await chooseImage(
          field.getByRole('button', { name: 'Choose image' }),
          BANNER_IMAGE,
        );
        await waitForChoice(page, 'Edit');
        await clickInFrame(
          page,
          frameOf(page, previewOrigin).locator(`img[src$="${BANNER_IMAGE}"]`),
        );
        await browserExpect(
          field.getByRole('button', { name: 'Choose image' }),
        ).toBeFocused();
      } finally {
        await context.close();
      }
    });
  }, 180_000);

  it.skipIf(CAPTURE_DIR === undefined)(
    'saves the fields for the screenshots: the banner and the cover, in both themes, and the banner in Spanish',
    async () => {
      await withRig(BUNDLE, async ({ cmsOrigin, previewOrigin }) => {
        const dark = await browserOf().newContext();
        const light = await browserOf().newContext();
        try {
          const page = await light.newPage();
          await page.emulateMedia({ colorScheme: 'light' });
          const banner = await openBanner(page, cmsOrigin, previewOrigin);
          await chooseImage(
            banner.getByRole('button', { name: 'Choose image' }),
            BANNER_IMAGE,
          );
          await banner.screenshot({ path: `${CAPTURE_DIR}/banner-light.png` });
          await page.locator('footer select').selectOption('es');
          await banner.screenshot({
            path: `${CAPTURE_DIR}/banner-es-light.png`,
          });

          const darkPage = await dark.newPage();
          await darkPage.emulateMedia({ colorScheme: 'dark' });
          const darkBanner = await openBanner(
            darkPage,
            cmsOrigin,
            previewOrigin,
          );
          await darkBanner.screenshot({
            path: `${CAPTURE_DIR}/banner-dark.png`,
          });
          const cover = await openCover(
            darkPage,
            cmsOrigin,
            previewOrigin,
            'blog-1',
          );
          await cover.screenshot({ path: `${CAPTURE_DIR}/cover-dark.png` });
        } finally {
          await dark.close();
          await light.close();
        }
      });
    },
    300_000,
  );
});
