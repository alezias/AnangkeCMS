// Browser. Chromium opens the editor at /editor/ on cms.localhost and edits the banner block of
// landing/product, whose image is a public-image field. It chooses a sample public image in the picker, saves, and the
// preview shows the image; a keyboard walk (Tab, the arrow keys, Space, Enter) chooses an image and never submits the
// document; the page does not widen at 320 px for a 200-character host; Escape closes the picker and puts focus back on its button; an https address, typed in the picker, saves with no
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
import { ROW_WORDS } from './block-words.ts';
import { useWebAddress } from './public-image.ts';
import { renderedAt } from './rendered-at.ts';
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

/** Opens landing/product in the form, and returns the image field of its first block (the banner). */
async function openBannerImage(
  page: Page,
  cmsOrigin: string,
  previewOrigin: string,
): Promise<Locator> {
  await page.goto(`${cmsOrigin}/editor/`);
  await renderedAt(page, '/').waitFor({
    state: 'attached',
  });
  await frameOf(page, previewOrigin).evaluate((next) => {
    location.assign(next);
  }, PATH);
  await frameOf(page, previewOrigin).waitForURL(`**${PATH}`);
  await renderedAt(page, '/landing/product').waitFor({
    state: 'attached',
  });
  await page.locator('aside li', { hasText: PAGE }).getByRole('button').click();
  await page.locator(`section.form[data-document="${PAGE}"]`).waitFor();
  // The blocks of a document that was just opened are closed rows: the banner's opens from its toggle.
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

/** Clicks Save and waits for the server's 200. */
async function save(page: Page): Promise<void> {
  const saved = page.waitForResponse(
    (response) =>
      response.url().endsWith('/api/changes') &&
      response.request().method() === 'PUT',
    { timeout: 30_000 },
  );
  await page.getByRole('button', { name: /^Save( \(\d+\))?$/ }).click();
  expect((await saved).status()).toBe(200);
  await page.getByText('Saved.', { exact: true }).waitFor();
}

/** Whether the whole of `inner` is inside `outer`, to the pixel. */
async function isInside(inner: Locator, outer: Locator): Promise<boolean> {
  const [a, b] = await Promise.all([inner.boundingBox(), outer.boundingBox()]);
  if (a === null || b === null) return false;
  return a.y >= b.y - 1 && a.y + a.height <= b.y + b.height + 1;
}

/** Opens the picker of the banner's image in a window of this size. */
async function openPicker(
  page: Page,
  cmsOrigin: string,
  previewOrigin: string,
  size: { readonly width: number; readonly height: number },
): Promise<{ image: Locator; picker: Locator }> {
  await page.setViewportSize(size);
  const image = await openBannerImage(page, cmsOrigin, previewOrigin);
  await image.getByRole('button', { name: 'Choose image' }).click();
  const picker = page.getByRole('dialog', { name: 'Choose an image' });
  await picker.getByRole('radio').first().waitFor();
  return { image, picker };
}

describe('the public image chooser at /editor/ on the CMS origin', () => {
  it('keeps the search and the buttons in view while the images scroll', async () => {
    await withRig(inject('bundleDir'), async ({ cmsOrigin, previewOrigin }) => {
      const context: BrowserContext = await browserOf().newContext({
        colorScheme: 'light',
      });
      try {
        const page = await context.newPage();
        const { picker } = await openPicker(page, cmsOrigin, previewOrigin, {
          width: 1280,
          height: 720,
        });
        const images = picker.locator('.picker-images');
        const last = picker.locator('.picker-item').last();
        expect(await isInside(last, images)).toBe(false);
        await last.scrollIntoViewIfNeeded();
        expect(await isInside(last, images)).toBe(true);
        for (const part of [
          picker.getByRole('searchbox'),
          picker.getByRole('button', { name: 'Previous page' }),
          picker.getByRole('button', { name: 'Next page' }),
          picker.getByRole('button', { name: 'Cancel' }),
          picker.getByRole('button', { name: 'Use this image' }),
        ]) {
          await browserExpect(part).toBeInViewport({ ratio: 1 });
          expect(await isInside(part, picker)).toBe(true);
        }
        expect(await picker.evaluate((dialog) => dialog.scrollTop)).toBe(0);

        // The pictures: whole, never enlarged, on the same ground in both themes.
        const look = () =>
          picker
            .locator('.picker-item img')
            .first()
            .evaluate((img) => {
              const style = getComputedStyle(img);
              return [style.objectFit, style.backgroundImage];
            });
        const light = await look();
        expect(light[0]).toBe('scale-down');
        expect(light[1]).toContain('conic-gradient');
        await page.emulateMedia({ colorScheme: 'dark' });
        expect(await look()).toEqual(light);

        // Another page starts at the top; a search that finds nothing leaves the dialog as tall as it was.
        await picker.getByRole('button', { name: 'Next page' }).click();
        expect(await images.evaluate((part) => part.scrollTop)).toBe(0);
        const before = await picker.boundingBox();
        await picker.getByRole('searchbox').fill('no-such-picture');
        await browserExpect(picker.getByRole('radio')).toHaveCount(0);
        expect((await picker.boundingBox())?.height).toBe(before?.height);
      } finally {
        await context.close();
      }
    });
  }, 240_000);

  it('brings the image the arrow keys choose, and the current one on open, into view', async () => {
    await withRig(inject('bundleDir'), async ({ cmsOrigin, previewOrigin }) => {
      const context: BrowserContext = await browserOf().newContext();
      try {
        const page = await context.newPage();
        const { image, picker } = await openPicker(
          page,
          cmsOrigin,
          previewOrigin,
          { width: 1280, height: 640 },
        );
        const images = picker.locator('.picker-images');
        const chosen = picker.locator('.picker-item:has(input:checked)');
        const radios = picker.getByRole('radio');
        const count = await radios.count();
        await radios.first().focus();
        await page.keyboard.press('Space');
        // Down to the last image, around to the first, and back to the last.
        for (const key of [
          ...Array<string>(count).fill('ArrowDown'),
          'ArrowUp',
        ]) {
          await page.keyboard.press(key);
          expect(await isInside(chosen, images)).toBe(true);
          await browserExpect(picker.getByRole('searchbox')).toBeInViewport({
            ratio: 1,
          });
        }
        await page.keyboard.press('Enter');
        await picker.getByRole('button', { name: 'Use this image' }).click();
        await picker.waitFor({ state: 'hidden' });

        await image.getByRole('button', { name: 'Choose image' }).click();
        await chosen.waitFor();
        await browserExpect
          .poll(() => isInside(chosen, images), { timeout: 10_000 })
          .toBe(true);
        expect(await images.evaluate((part) => part.scrollTop)).toBeGreaterThan(
          0,
        );
      } finally {
        await context.close();
      }
    });
  }, 240_000);

  it.each([
    ['a low window', { width: 1280, height: 420 }, 16],
    ['text at 200 %', { width: 1280, height: 720 }, 32],
  ])(
    'scrolls the whole dialog in %s, so nothing is out of reach',
    async (_name, size, fontSize) => {
      await withRig(
        inject('bundleDir'),
        async ({ cmsOrigin, previewOrigin }) => {
          const context: BrowserContext = await browserOf().newContext();
          try {
            const page = await context.newPage();
            const devtools = await context.newCDPSession(page);
            const { picker } = await openPicker(
              page,
              cmsOrigin,
              previewOrigin,
              size,
            );
            await devtools.send('Page.enable');
            await devtools.send('Page.setFontSizes', {
              fontSizes: { standard: fontSize },
            });
            await browserExpect
              .poll(
                () =>
                  picker
                    .locator('.picker-images')
                    .evaluate((part) => getComputedStyle(part).overflowY),
                { timeout: 10_000 },
              )
              .toBe('visible');
            for (const part of [
              picker.getByRole('button', { name: 'Use this image' }),
              picker.locator('.picker-item').last(),
              picker.getByRole('searchbox'),
            ]) {
              await part.scrollIntoViewIfNeeded();
              await browserExpect(part).toBeInViewport({ ratio: 1 });
            }
          } finally {
            await context.close();
          }
        },
      );
    },
    240_000,
  );

  it('chooses a public image in the picker, saves, and the preview shows it', async () => {
    await withRig(inject('bundleDir'), async ({ cmsOrigin, previewOrigin }) => {
      const context: BrowserContext = await browserOf().newContext();
      try {
        const page = await context.newPage();
        const pageErrors: string[] = [];
        page.on('pageerror', (error) => pageErrors.push(error.message));
        const image = await openBannerImage(page, cmsOrigin, previewOrigin);

        // The banner has no image: no path, no thumbnail, and no Clear icon; its second row has the two buttons.
        await browserExpect(image.locator('.value')).toHaveCount(0);
        await browserExpect(image.locator('img.thumbnail')).toHaveCount(0);
        await browserExpect(
          image.getByRole('button', { name: 'Clear' }),
        ).toHaveCount(0);

        await image.getByRole('button', { name: 'Choose image' }).click();
        const picker = page.getByRole('dialog', { name: 'Choose an image' });
        await picker.waitFor();
        // The search box has focus; a search narrows the grid to one image, which a click selects. The keyboard walk is below.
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
        await browserExpect(image.locator('.path')).toHaveText(
          '/images/banner-art.png',
        );
        await browserExpect(image.locator('input[type="text"]')).toHaveCount(0);
        await browserExpect(image.locator('img.thumbnail')).toHaveAttribute(
          'src',
          '/media/public/images/banner-art.png',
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

  it('walks the picker with the keyboard, and Enter on the confirm button never submits the document', async () => {
    await withRig(inject('bundleDir'), async ({ cmsOrigin, previewOrigin }) => {
      const context: BrowserContext = await browserOf().newContext();
      try {
        const page = await context.newPage();
        const image = await openBannerImage(page, cmsOrigin, previewOrigin);
        const puts: string[] = [];
        page.on('request', (request) => {
          if (request.method() === 'PUT') puts.push(request.url());
        });
        await image.getByRole('button', { name: 'Choose image' }).focus();
        await page.keyboard.press('Enter');
        const picker = page.getByRole('dialog', { name: 'Choose an image' });
        await picker.waitFor();
        const radios = picker.getByRole('radio');
        await radios.first().waitFor();
        const values = await radios.evaluateAll((items) =>
          items.map((item) => (item as HTMLInputElement).value),
        );
        expect(values.length).toBeGreaterThan(3);
        const checkedValue = () =>
          picker
            .locator('input[type="radio"]:checked')
            .evaluateAll((items) =>
              items.map((item) => (item as HTMLInputElement).value),
            );
        const focusedValue = () =>
          page.evaluate(
            () => (document.activeElement as HTMLInputElement).value,
          );

        // Enter in the search box submits nothing, and Tab goes into the grid, onto the first tile, with nothing chosen yet.
        await page.keyboard.press('Enter');
        expect(puts).toEqual([]);
        await browserExpect(picker).toBeVisible();
        await page.keyboard.press('Tab');
        expect(await focusedValue()).toBe(values[0]);
        expect(await checkedValue()).toEqual([]);
        // Space chooses the focused tile; the arrow keys move the choice, and the checked radio follows the focus.
        await page.keyboard.press('Space');
        expect(await checkedValue()).toEqual([values[0]]);
        await page.keyboard.press('ArrowRight');
        expect(await focusedValue()).toBe(values[1]);
        expect(await checkedValue()).toEqual([values[1]]);
        await page.keyboard.press('ArrowDown');
        expect(await checkedValue()).toEqual([values[2]]);
        await page.keyboard.press('ArrowLeft');
        expect(await checkedValue()).toEqual([values[1]]);
        await page.keyboard.press('ArrowUp');
        expect(await checkedValue()).toEqual([values[0]]);
        await page.keyboard.press('ArrowRight');
        await browserExpect(picker.locator('.picker-pending')).toHaveText(
          `Selected: ${decodeURIComponent(values[1]?.slice(values[1].lastIndexOf('/') + 1) ?? '')}`,
        );

        // Enter on the confirm button commits the choice, closes the picker and sends no save.
        await picker.getByRole('button', { name: 'Use this image' }).focus();
        await page.keyboard.press('Enter');
        await picker.waitFor({ state: 'hidden' });
        await browserExpect(image.locator('.path')).toHaveText(values[1] ?? '');
        await browserExpect(
          image.getByRole('button', { name: 'Choose image' }),
        ).toBeFocused();
        expect(puts).toEqual([]);
      } finally {
        await context.close();
      }
    });
  }, 240_000);

  it('does not widen the page at 320 px for a host of 200 characters, with the picker closed or open', async () => {
    await withRig(inject('bundleDir'), async ({ cmsOrigin, previewOrigin }) => {
      const context: BrowserContext = await browserOf().newContext();
      try {
        const page = await context.newPage();
        await page.setViewportSize({ width: 320, height: 800 });
        const image = await openBannerImage(page, cmsOrigin, previewOrigin);
        const host = `${'a'.repeat(63)}.${'b'.repeat(63)}.${'c'.repeat(63)}.example.com`;
        expect(host.length).toBeGreaterThanOrEqual(200);
        await useWebAddress(
          image.getByRole('button', { name: 'Choose image' }),
          `https://${host}/a.png`,
        );
        await browserExpect(image.locator('.host')).toHaveText(host);
        const widths = () =>
          page.evaluate(() => ({
            scroll: document.documentElement.scrollWidth,
            view: document.documentElement.clientWidth,
          }));
        const closed = await widths();
        expect(closed.scroll).toBeLessThanOrEqual(closed.view);
        expect(closed.view).toBe(320);

        await image.getByRole('button', { name: 'Choose image' }).click();
        const picker = page.getByRole('dialog', { name: 'Choose an image' });
        await picker.getByRole('radio').first().waitFor();
        const open = await widths();
        expect(open.scroll).toBeLessThanOrEqual(open.view);
        const box = await picker.boundingBox();
        expect(
          (box?.x ?? -1) >= 0 && (box?.x ?? 0) + (box?.width ?? 0) <= 320,
        ).toBe(true);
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

        await useWebAddress(
          image.getByRole('button', { name: 'Choose image' }),
          EXTERNAL,
        );

        await browserExpect(image.locator('.external')).toHaveAttribute(
          'data-tip',
          EXTERNAL,
        );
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
        await browserExpect(image.locator('.external')).toHaveAttribute(
          'data-tip',
          EXTERNAL,
        );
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
            const choose = image.getByRole('button', { name: 'Choose image' });
            await useWebAddress(choose, address);
            // The refusal stays in the dialog, which stays open.
            const picker = page.getByRole('dialog', {
              name: 'Choose an image',
            });
            await browserExpect(picker.getByRole('alert')).toHaveText(REFUSED);
            await page.keyboard.press('Escape');
            await picker.waitFor({ state: 'hidden' });
            await browserExpect(choose).toBeFocused();
            await browserExpect(image.locator('.path')).toHaveCount(0);
          } finally {
            await context.close();
          }
        },
      );
    },
    240_000,
  );
});
