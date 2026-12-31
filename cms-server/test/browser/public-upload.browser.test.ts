// Browser. An image uploaded with a public image field's Upload image button, into a filled field and into an empty one,
// shows in the field and in the previewed page at once, while the build does not hold its file. It stays after Save and
// after Publish with its build (the CMS builds the site itself, so the publish builds it again), and the picker offers it.
// A name that holds another picture refuses the save at the field. The texts are the English ones of
// cms-editor/src/strings/en.ts.
import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { crc32, deflateSync } from 'node:zlib';
import {
  type Browser,
  chromium,
  type Frame,
  type Locator,
  type Page,
} from 'playwright';
import { expect as browserExpect } from 'playwright/test';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { renderedAt } from './rendered-at.ts';
import { withRig } from './rig.ts';

const PAGE = 'landing/product';
const PATH = '/landing/product';
const PAGE_FILE = 'src/content/landing/product.json';
const CURRENT = '/images/banner.png';
const NAME = 'Small Square.png';
const UPLOADED = /^\/images\/small-square-[0-9a-f]{8}\.png$/;
const WIDTH = 37;
const HEIGHT = 23;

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

/** A PNG of a size no image of the sample site has, so the page shows this one or none. */
function picture(): Buffer {
  const chunk = (type: string, data: Buffer) => {
    const length = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
    const checksum = Buffer.alloc(4);
    checksum.writeUInt32BE(crc32(body));
    return Buffer.concat([length, body, checksum]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(WIDTH, 0);
  header.writeUInt32BE(HEIGHT, 4);
  header[8] = 8;
  header[9] = 2;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(Buffer.alloc(HEIGHT * (1 + WIDTH * 3), 128))),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

/** Gives the banner of the page an image, so it renders one. */
async function withBannerImage(siteFolder: string): Promise<void> {
  const file = join(siteFolder, PAGE_FILE);
  const page = JSON.parse(await readFile(file, 'utf8'));
  page.blocks[0].image = CURRENT;
  await writeFile(file, `${JSON.stringify(page, null, 2)}\n`);
}

function frameOf(page: Page, previewOrigin: string): Frame {
  const frame = page
    .frames()
    .find((item) => item.url().startsWith(previewOrigin));
  if (frame === undefined) throw new Error('no preview frame');
  return frame;
}

/** Waits until the previewed page's image at `path` has loaded the uploaded picture. */
async function shown(
  page: Page,
  previewOrigin: string,
  path: string,
): Promise<void> {
  await browserExpect
    .poll(
      () =>
        frameOf(page, previewOrigin)
          .evaluate((src) => {
            const image = document.querySelector<HTMLImageElement>(
              `img[src="${src}"]`,
            );
            image?.scrollIntoView();
            return image?.complete ? image.naturalWidth : undefined;
          }, path)
          .catch(() => undefined),
      { timeout: 60_000 },
    )
    .toBe(WIDTH);
}

/** The status of the preview's own answer for `path`: 0 when it redirects. */
function ownStatus(
  page: Page,
  previewOrigin: string,
  path: string,
): Promise<number> {
  return frameOf(page, previewOrigin).evaluate(
    async (src) =>
      (await fetch(src, { redirect: 'manual', cache: 'no-store' })).status,
    path,
  );
}

/** Opens landing/product on its page, and returns the image field of its first block (the banner). */
async function openBannerImage(
  page: Page,
  cmsOrigin: string,
  previewOrigin: string,
): Promise<Locator> {
  await page.goto(`${cmsOrigin}/editor/`);
  // The first build runs while the editor is already open.
  await renderedAt(page, '/').waitFor({
    state: 'attached',
    timeout: 300_000,
  });
  await frameOf(page, previewOrigin).evaluate((next) => {
    location.assign(next);
  }, PATH);
  await renderedAt(page, PATH).waitFor({ state: 'attached' });
  await page.locator('aside li', { hasText: PAGE }).getByRole('button').click();
  await page.locator(`section.form[data-document="${PAGE}"]`).waitFor();
  const banner = page
    .getByRole('group', { name: /^Blocks/ })
    .locator('.list-row')
    .first();
  await banner.locator(':scope > .row-head > .row-toggle').click();
  return banner
    .locator('.field')
    .filter({ has: page.locator('.label', { hasText: /^Image/ }) })
    .first();
}

/** Picks the test picture in the computer's file box, which `open` opens, and returns the path the field takes. */
async function uploadWith(
  page: Page,
  field: Locator,
  open: () => Promise<void>,
): Promise<string> {
  const chooser = page.waitForEvent('filechooser');
  await open();
  await (await chooser).setFiles({
    name: NAME,
    mimeType: 'image/png',
    buffer: picture(),
  });
  const path = field.locator('.path');
  await browserExpect(path).toHaveText(UPLOADED);
  return (await path.textContent()) ?? '';
}

/** Waits until the field's thumbnail has loaded the uploaded picture from the CMS. */
async function thumbnailShows(field: Locator, path: string): Promise<void> {
  const thumbnail = field.locator('img.thumbnail');
  await browserExpect(thumbnail).toHaveAttribute('src', `/media/public${path}`);
  await browserExpect(thumbnail).toHaveJSProperty('naturalWidth', WIDTH);
}

async function save(page: Page, status: number): Promise<void> {
  const saved = page.waitForResponse(
    (response) =>
      response.url().endsWith('/api/changes') &&
      response.request().method() === 'PUT',
  );
  await page.getByRole('button', { name: /^Save( \(\d+\))?$/ }).click();
  expect((await saved).status()).toBe(status);
}

/** Runs `check` on a page of a new context, with the CMS building the site as `edit` leaves it. */
async function withPage(
  edit: (siteFolder: string) => Promise<void>,
  check: (
    page: Page,
    cmsOrigin: string,
    previewOrigin: string,
  ) => Promise<void>,
): Promise<void> {
  await withRig(
    undefined,
    async ({ cmsOrigin, previewOrigin }) => {
      if (browser === undefined) throw new Error('Chromium did not start');
      const context = await browser.newContext();
      try {
        const page = await context.newPage();
        const errors: string[] = [];
        page.on('pageerror', (error) => errors.push(error.message));
        await check(page, cmsOrigin, previewOrigin);
        expect(errors).toEqual([]);
      } finally {
        await context.close();
      }
    },
    { edit },
  );
}

describe('an image uploaded for a public image field', () => {
  it('replaces the image of a filled field, shows before Save, after Save and after Publish, and can be chosen', async () => {
    await withPage(withBannerImage, async (page, cmsOrigin, previewOrigin) => {
      const image = await openBannerImage(page, cmsOrigin, previewOrigin);
      const upload = image.getByRole('button', { name: 'Upload image' });
      const path = await uploadWith(page, image, () => upload.click());

      await thumbnailShows(image, path);
      await shown(page, previewOrigin, path);
      expect(await ownStatus(page, previewOrigin, path)).toBe(0);

      await save(page, 200);
      await page.getByText('Saved.', { exact: true }).waitFor();
      await thumbnailShows(image, path);
      await frameOf(page, previewOrigin).evaluate(() => location.reload());
      await shown(page, previewOrigin, path);

      // The saved file is one of the public folder's now: the picker lists it, selected.
      await image.getByRole('button', { name: 'Choose image' }).click();
      const picker = page.getByRole('dialog', { name: 'Choose an image' });
      await browserExpect(
        picker.locator(`input[type="radio"][value="${path}"]`),
      ).toBeChecked();
      await page.keyboard.press('Escape');
      await picker.waitFor({ state: 'hidden' });

      const published = page.waitForResponse(
        (response) =>
          response.url().endsWith('/api/publish') &&
          response.request().method() === 'POST',
        { timeout: 300_000 },
      );
      await page.getByRole('button', { name: /^Publish \(\d+\)$/ }).click();
      const answer = await published;
      expect(answer.status()).toBe(200);
      const { commit } = await answer.json();
      await browserExpect
        .poll(
          () =>
            page.evaluate(
              async () =>
                (await (await fetch('/api/status')).json()).bundle?.siteCommit,
            ),
          { timeout: 300_000 },
        )
        .toBe(commit);
      // The new build holds the file, so the preview answers it itself.
      await browserExpect
        .poll(
          () => ownStatus(page, previewOrigin, path).catch(() => undefined),
          { timeout: 60_000 },
        )
        .toBe(200);
      await frameOf(page, previewOrigin).evaluate(() => location.reload());
      await shown(page, previewOrigin, path);
    });
  }, 900_000);

  it('fills an empty field from the keyboard, with a file in the public folder', async () => {
    await withPage(
      async () => undefined,
      async (page, cmsOrigin, previewOrigin) => {
        const image = await openBannerImage(page, cmsOrigin, previewOrigin);
        await browserExpect(image.locator('.path')).toHaveCount(0);
        await image.getByRole('button', { name: 'Choose image' }).focus();
        await page.keyboard.press('Tab');
        await browserExpect(
          image.getByRole('button', { name: 'Upload image' }),
        ).toBeFocused();
        const path = await uploadWith(page, image, () =>
          page.keyboard.press('Enter'),
        );

        await thumbnailShows(image, path);
        await shown(page, previewOrigin, path);
        await save(page, 200);
        await thumbnailShows(image, path);
      },
    );
  }, 600_000);

  it('says at the field that the name already holds another picture', async () => {
    // The name ends in the hash of the bytes, so a site can hold other bytes there before the upload.
    const hash = createHash('sha256').update(picture()).digest('hex');
    const taken = `public/images/small-square-${hash.slice(0, 8)}.png`;
    await withPage(
      (siteFolder) => writeFile(join(siteFolder, taken), 'another picture'),
      async (page, cmsOrigin, previewOrigin) => {
        const image = await openBannerImage(page, cmsOrigin, previewOrigin);
        await uploadWith(page, image, () =>
          image.getByRole('button', { name: 'Upload image' }).click(),
        );

        await save(page, 422);
        await browserExpect(image.getByRole('alert')).toHaveText(
          'Another image already has this name. Pick another image.',
        );
      },
    );
  }, 600_000);
});
