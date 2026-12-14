// Browser (WORKPLAN 3.10f). Chromium opens the editor at /editor/ on cms.localhost and edits the banner block of
// landing/product, whose image is a public-image field. It chooses a sample public image in the picker, saves, and the
// preview shows the image; Escape closes the picker and puts focus back on its button; an https address saves with no
// thumbnail and an external badge; http:, javascript: and data: are refused with a plain message. The texts are the
// English ones of cms-editor/src/strings/en.ts; this test does not import cms-editor.
import {
  type Browser,
  type BrowserContext,
  chromium,
  type Frame,
  type Locator,
  type Page,
} from 'playwright';
import { expect as browserExpect } from 'playwright/test';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { withRig } from './rig.ts';

const PAGE = 'landing/product';
const PATH = '/landing/product';
const EXTERNAL = 'https://cdn.example.com/photos/banner.png';
const REFUSED =
  'Enter an address that starts with https://. Addresses that start with http:, javascript: or data: cannot be used.';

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

/** Opens landing/product in the form, and returns the image field of its first block (the banner). */
async function openBannerImage(
  page: Page,
  cmsOrigin: string,
  previewOrigin: string,
): Promise<Locator> {
  await page.goto(`${cmsOrigin}/editor/`);
  await statusLine(page, /^Rendered \/ in /).waitFor();
  await frameOf(page, previewOrigin).evaluate((next) => {
    location.assign(next);
  }, PATH);
  await frameOf(page, previewOrigin).waitForURL(`**${PATH}`);
  await statusLine(page, /^Rendered \/landing\/product in /).waitFor();
  await page.locator('aside li', { hasText: PAGE }).getByRole('button').click();
  await page.getByRole('heading', { name: `Editing ${PAGE}` }).waitFor();
  const banner = page
    .getByRole('group', { name: /^Blocks/ })
    .locator('legend', { hasText: /^Block: banner/ })
    .first()
    .locator('xpath=..');
  return banner
    .locator('.field')
    .filter({ has: page.locator('.label', { hasText: /^Image/ }) })
    .first();
}

/** Clicks Save and waits for the server's 200. */
async function save(page: Page): Promise<void> {
  const saved = page.waitForResponse(
    (response) =>
      response.url().endsWith('/api/changes') &&
      response.request().method() === 'PUT',
    { timeout: 30_000 },
  );
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  expect((await saved).status()).toBe(200);
  await page.getByText('Saved.', { exact: true }).waitFor();
}

describe('the public image chooser at /editor/ on the CMS origin', () => {
  it('chooses a public image in the picker, saves, and the preview shows it', async () => {
    await withRig(inject('bundleDir'), async ({ cmsOrigin, previewOrigin }) => {
      const context: BrowserContext = await browserOf().newContext();
      try {
        const page = await context.newPage();
        const pageErrors: string[] = [];
        page.on('pageerror', (error) => pageErrors.push(error.message));
        const image = await openBannerImage(page, cmsOrigin, previewOrigin);

        // The banner has no image: no path, no thumbnail, and the three actions.
        await browserExpect(image.locator('.value')).toHaveCount(0);
        await browserExpect(image.locator('img.thumbnail')).toHaveCount(0);
        await browserExpect(
          image.getByRole('button', { name: 'Clear' }),
        ).toBeDisabled();

        await image.getByRole('button', { name: 'Choose image' }).click();
        const picker = page.getByRole('dialog', { name: 'Choose an image' });
        await picker.waitFor();
        // The search box has focus; a search narrows the grid to one image, and the arrow keys and Enter are the radio group's.
        await browserExpect(picker.getByRole('searchbox')).toBeFocused();
        await picker.getByRole('searchbox').fill('banner-art');
        const tile = picker.getByRole('radio', { name: /banner-art\.png/ });
        await tile.check();
        await browserExpect(picker.locator('.picker-mark')).toHaveText(
          '✓ Selected',
        );
        await picker.getByRole('button', { name: 'Use this image' }).click();
        await picker.waitFor({ state: 'hidden' });

        // The path is read-only text; the field shows the thumbnail; focus is back on the button that opened the picker.
        await browserExpect(image.locator('.value .path')).toHaveText(
          '/images/banner-art.png',
        );
        await browserExpect(image.locator('input[type="text"]')).toHaveCount(0);
        await browserExpect(image.locator('img.thumbnail')).toHaveAttribute(
          'src',
          `${previewOrigin}/images/banner-art.png`,
          { timeout: 30_000 },
        );
        await browserExpect(
          image.getByRole('button', { name: 'Choose image' }),
        ).toBeFocused();

        // The preview shows it, and still does after Save.
        const preview = () =>
          frameOf(page, previewOrigin).locator('img[src*="banner-art.png"]');
        await preview().first().waitFor({ timeout: 30_000 });
        await save(page);
        await preview().first().waitFor({ timeout: 30_000 });
        expect(pageErrors).toEqual([]);
      } finally {
        await context.close();
      }
    });
  }, 240_000);

  it('Escape closes the picker with no change, and focus returns to its button', async () => {
    await withRig(inject('bundleDir'), async ({ cmsOrigin, previewOrigin }) => {
      const context: BrowserContext = await browserOf().newContext();
      try {
        const page = await context.newPage();
        const image = await openBannerImage(page, cmsOrigin, previewOrigin);
        const choose = image.getByRole('button', { name: 'Choose image' });
        await choose.focus();
        await page.keyboard.press('Enter');
        const picker = page.getByRole('dialog', { name: 'Choose an image' });
        await picker.waitFor();
        await page.keyboard.press('Escape');
        await picker.waitFor({ state: 'hidden' });
        await browserExpect(choose).toBeFocused();
        await browserExpect(image.locator('.value')).toHaveCount(0);
      } finally {
        await context.close();
      }
    });
  }, 240_000);

  it('saves an https address with no thumbnail, an external badge and an Open link', async () => {
    await withRig(inject('bundleDir'), async ({ cmsOrigin, previewOrigin }) => {
      const context: BrowserContext = await browserOf().newContext();
      try {
        const page = await context.newPage();
        const pageErrors: string[] = [];
        page.on('pageerror', (error) => pageErrors.push(error.message));
        const image = await openBannerImage(page, cmsOrigin, previewOrigin);

        await image.getByRole('button', { name: 'Use a web address' }).click();
        await image.getByLabel('Web address').fill(EXTERNAL);
        await image.getByRole('button', { name: 'Use this address' }).click();

        await browserExpect(image.locator('.value .path')).toHaveText(EXTERNAL);
        await browserExpect(image.locator('.badge')).toHaveText(
          'External image',
        );
        await browserExpect(image.locator('.host')).toHaveText(
          'cdn.example.com',
        );
        await browserExpect(
          image.getByRole('link', {
            name: /^Open the image on cdn\.example\.com/,
          }),
        ).toHaveAttribute('href', EXTERNAL);
        await browserExpect(image.locator('img.thumbnail')).toHaveCount(0);
        await save(page);
        await browserExpect(image.locator('.value .path')).toHaveText(EXTERNAL);
        await browserExpect(image.locator('img.thumbnail')).toHaveCount(0);
        expect(pageErrors).toEqual([]);
      } finally {
        await context.close();
      }
    });
  }, 240_000);

  it.each([
    ['http:', 'http://cdn.example.com/a.png'],
    ['javascript:', 'javascript:alert(1)'],
    ['data:', 'data:image/png;base64,AAAA'],
  ])(
    'refuses a %s address with a plain message and keeps the field empty',
    async (_scheme, address) => {
      await withRig(
        inject('bundleDir'),
        async ({ cmsOrigin, previewOrigin }) => {
          const context: BrowserContext = await browserOf().newContext();
          try {
            const page = await context.newPage();
            const image = await openBannerImage(page, cmsOrigin, previewOrigin);
            await image
              .getByRole('button', { name: 'Use a web address' })
              .click();
            await image.getByLabel('Web address').fill(address);
            await image
              .getByRole('button', { name: 'Use this address' })
              .click();
            await browserExpect(image.getByRole('alert')).toHaveText(REFUSED);
            await browserExpect(image.locator('.value')).toHaveCount(0);
          } finally {
            await context.close();
          }
        },
      );
    },
    240_000,
  );
});
