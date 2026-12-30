// Browser. An image uploaded for a public image field shows in the previewed page at once, while the build does not hold
// its file, after Save, and after Publish with its build. The CMS builds the site itself, so the publish builds it again.
// The editor has no upload button for these fields yet: the test uploads through the API and offers the answered path in
// the picker. The texts are the English ones of cms-editor/src/strings/en.ts.
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { crc32, deflateSync } from 'node:zlib';
import { type Browser, chromium, type Frame, type Page } from 'playwright';
import { expect as browserExpect } from 'playwright/test';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { chooseImage } from './public-image.ts';
import { renderedAt } from './rendered-at.ts';
import { withRig } from './rig.ts';

const PAGE = 'landing/product';
const PATH = '/landing/product';
const PAGE_FILE = 'src/content/landing/product.json';
const CURRENT = '/images/banner.png';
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

describe('an image uploaded for a public image field', () => {
  it('shows in the preview before Save, after Save and after Publish', async () => {
    await withRig(
      undefined,
      async ({ cmsOrigin, previewOrigin }) => {
        if (browser === undefined) throw new Error('Chromium did not start');
        const context = await browser.newContext();
        try {
          const page = await context.newPage();
          const errors: string[] = [];
          page.on('pageerror', (error) => errors.push(error.message));
          await page.goto(`${cmsOrigin}/editor/`);
          // The first build runs while the editor is already open.
          await renderedAt(page, '/').waitFor({
            state: 'attached',
            timeout: 300_000,
          });

          const path: string = await page.evaluate(
            async ({ data, current }) => {
              const query = new URLSearchParams({
                for: 'public',
                name: 'Small Square.png',
                current,
              });
              const response = await fetch(`/api/media?${query}`, {
                method: 'POST',
                headers: { 'content-type': 'image/png' },
                body: new Uint8Array(data),
              });
              return (await response.json()).path;
            },
            { data: [...picture()], current: CURRENT },
          );
          expect(path).toMatch(/^\/images\/small-square-[0-9a-f]{8}\.png$/);
          // The picker lists the files of public/, so the staged one is added to its listing.
          const listing = await page.evaluate(async () =>
            (await fetch('/api/media/public')).json(),
          );
          listing.files.unshift({ path, size: picture().length });
          await page.route('**/api/media/public**', (route) =>
            route.fulfill({ json: listing }),
          );

          await frameOf(page, previewOrigin).evaluate((next) => {
            location.assign(next);
          }, PATH);
          await renderedAt(page, PATH).waitFor({ state: 'attached' });
          await page
            .locator('aside li', { hasText: PAGE })
            .getByRole('button')
            .click();
          await page.locator(`section.form[data-document="${PAGE}"]`).waitFor();
          const banner = page
            .getByRole('group', { name: /^Blocks/ })
            .locator('.list-row')
            .first();
          await banner.locator(':scope > .row-head > .row-toggle').click();
          await chooseImage(
            banner.getByRole('button', { name: 'Choose image' }),
            path,
          );

          await shown(page, previewOrigin, path);
          expect(await ownStatus(page, previewOrigin, path)).toBe(0);

          const saved = page.waitForResponse(
            (response) =>
              response.url().endsWith('/api/changes') &&
              response.request().method() === 'PUT',
          );
          await page.getByRole('button', { name: /^Save( \(\d+\))?$/ }).click();
          expect((await saved).status()).toBe(200);
          await page.getByText('Saved.', { exact: true }).waitFor();
          await frameOf(page, previewOrigin).evaluate(() => location.reload());
          await shown(page, previewOrigin, path);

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
                    (await (await fetch('/api/status')).json()).bundle
                      ?.siteCommit,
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
          expect(errors).toEqual([]);
        } finally {
          await context.close();
        }
      },
      { edit: withBannerImage },
    );
  }, 900_000);
});
