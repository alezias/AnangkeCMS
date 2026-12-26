// Browser. Chromium opens the shell at /editor/ on cms.localhost and works on landing/product. A cta block with
// no image is not saved: Save says an image is missing on this page, and no change is sent. With a valid image the block
// saves. A block whose required title is left empty is refused by the editor until the title is filled. The texts are the English ones of cms-editor/src/strings/en.ts
// and cms-editor/src/api/messages.ts; this test does not import cms-editor (a cms-server test never does).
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
import { BLOCK_WORDS, ROW_WORDS } from './block-words.ts';
import { chooseButtonIn, chooseImage } from './public-image.ts';
import { withRig } from './rig.ts';

/** A landing page: its key in the side panel, and its path on the preview. */
interface Target {
  readonly page: string;
  readonly path: string;
}
const PRODUCT: Target = { page: 'landing/product', path: '/landing/product' };
const HOME: Target = { page: 'landing/home-v2', path: '/landing/home-v2' };
const PLACEHOLDER = 'image missing, placeholder shown';
const CTA_IMAGE = '/images/cta.png';
const WORKFLOW_IMAGE = '/images/banner.png';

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

/** The control of the field with this key, inside `scope` (one block of the form). */
function fieldIn(scope: Locator, key: string): Locator {
  return scope.locator(`input[id$="-${key}"], textarea[id$="-${key}"]`).first();
}

/** The status bar's placeholder line: shown while the last render used a placeholder for an image. */
function placeholderLine(page: Page): Locator {
  return page.locator('footer li', { hasText: PLACEHOLDER });
}

/** Opens a landing page in the editor's form, from the page's entry in the side panel. */
async function openPage(
  page: Page,
  previewOrigin: string,
  target: Target = PRODUCT,
): Promise<void> {
  await statusLine(page, /^Page \/ rendered in /).waitFor({
    state: 'attached',
  });
  await frameOf(page, previewOrigin).evaluate((next) => {
    location.assign(next);
  }, target.path);
  await frameOf(page, previewOrigin).waitForURL(`**${target.path}`);
  await statusLine(
    page,
    new RegExp(`^Page ${target.path} rendered in `),
  ).waitFor({ state: 'attached' });
  await page
    .locator('aside li', { hasText: target.page })
    .getByRole('button')
    .click();
  await page.locator(`section.form[data-document="${target.page}"]`).waitFor();
}

/** Adds a block of this type to the page's blocks, and returns the block's form. */
async function addBlock(
  page: Page,
  type: 'cta' | 'workflow',
): Promise<Locator> {
  const blocks = page.getByRole('group', { name: /^Blocks/ });
  const legends = blocks.locator(BLOCK_WORDS);
  const before = await legends.count();
  await blocks
    .getByRole('button', { name: `Add ${type} block`, exact: true })
    .click();
  await browserExpect(legends).toHaveCount(before + 1);
  // The block that is added opens.
  return legends
    .nth(before)
    .locator('xpath=ancestor::div[contains(@class, "list-row")][1]');
}

describe('Save with a missing image on /editor/ on the CMS origin', () => {
  it('refuses a cta block with no image: the editor marks the field, and nothing is sent', async () => {
    await withRig(inject('bundleDir'), async ({ cmsOrigin, previewOrigin }) => {
      const context: BrowserContext = await browserOf().newContext();
      try {
        const page = await context.newPage();
        const pageErrors: string[] = [];
        page.on('pageerror', (error) => pageErrors.push(error.message));
        const saves: string[] = [];
        page.on('request', (request) => {
          if (
            request.method() === 'PUT' &&
            request.url().endsWith('/api/changes')
          )
            saves.push(request.url());
        });
        await page.goto(`${cmsOrigin}/editor/`);
        await openPage(page, previewOrigin);

        const cta = await addBlock(page, 'cta');
        await fieldIn(cta, 'title').fill('Refused cta');
        await fieldIn(cta, 'content').fill('Refused cta content');
        await browserExpect(placeholderLine(page)).toBeVisible();
        // The empty image field of the cta block is marked, beside it.
        await browserExpect(
          cta.locator('p.note', { hasText: PLACEHOLDER }),
        ).toBeVisible();

        await page.getByRole('button', { name: /^Save( \(\d+\))?$/ }).click();
        // The editor refuses the empty required image before any request: the field is marked, the page says why, and
        // nothing is sent. The blocks list shows none of it.
        await browserExpect(
          cta
            .locator('.field')
            .filter({ hasText: PLACEHOLDER })
            .locator('p.error', { hasText: 'This field is required.' }),
        ).toBeVisible();
        await browserExpect(
          page.getByRole('alert').filter({
            hasText:
              /^landing\/product: a required field is empty; fill it in before you save$/,
          }),
        ).toBeVisible();
        await browserExpect(
          page.getByText('Saved.', { exact: true }),
        ).toHaveCount(0);
        expect(saves).toEqual([]);
        expect(pageErrors).toEqual([]);
      } finally {
        await context.close();
      }
    });
  }, 240_000);

  it('saves a cta block with a valid image', async () => {
    await withRig(inject('bundleDir'), async ({ cmsOrigin, previewOrigin }) => {
      const context: BrowserContext = await browserOf().newContext();
      try {
        const page = await context.newPage();
        const pageErrors: string[] = [];
        page.on('pageerror', (error) => pageErrors.push(error.message));
        await page.goto(`${cmsOrigin}/editor/`);
        await openPage(page, previewOrigin);

        const cta = await addBlock(page, 'cta');
        await fieldIn(cta, 'title').fill('Saved cta');
        await fieldIn(cta, 'content').fill('Saved cta content');
        await browserExpect(placeholderLine(page)).toBeVisible();
        await chooseImage(chooseButtonIn(cta, 'image'), CTA_IMAGE);
        await browserExpect(placeholderLine(page)).toHaveCount(0);
        await browserExpect(
          cta.locator('p.note', { hasText: PLACEHOLDER }),
        ).toHaveCount(0);

        await page.getByRole('button', { name: /^Save( \(\d+\))?$/ }).click();
        await page.getByText('Saved.', { exact: true }).waitFor();
        expect(pageErrors).toEqual([]);
      } finally {
        await context.close();
      }
    });
  }, 240_000);

  it('refuses a workflow block whose required title is empty, and saves it once the title is filled', async () => {
    await withRig(inject('bundleDir'), async ({ cmsOrigin, previewOrigin }) => {
      const context: BrowserContext = await browserOf().newContext();
      try {
        const page = await context.newPage();
        const pageErrors: string[] = [];
        page.on('pageerror', (error) => pageErrors.push(error.message));
        await page.goto(`${cmsOrigin}/editor/`);
        await openPage(page, previewOrigin);

        const saves: string[] = [];
        page.on('request', (request) => {
          if (
            request.method() === 'PUT' &&
            request.url().endsWith('/api/changes')
          )
            saves.push(request.url());
        });
        const workflow = await addBlock(page, 'workflow');
        await browserExpect(placeholderLine(page)).toBeVisible();
        await chooseImage(chooseButtonIn(workflow, 'image'), WORKFLOW_IMAGE);
        await browserExpect(placeholderLine(page)).toHaveCount(0);
        await page.getByRole('button', { name: /^Save( \(\d+\))?$/ }).click();
        await browserExpect(
          page.getByRole('alert').filter({
            hasText:
              /^landing\/product: a required field is empty; fill it in before you save$/,
          }),
        ).toBeVisible();
        await browserExpect(
          workflow
            .locator('.field')
            .filter({ has: page.locator('[id$="-title"]') })
            .locator('p.error', { hasText: /^This field is required\.$/ }),
        ).toBeVisible();
        await browserExpect(
          page.getByText('Saved.', { exact: true }),
        ).toHaveCount(0);
        expect(saves).toEqual([]);
        await fieldIn(workflow, 'title').fill('A title');

        await page.getByRole('button', { name: /^Save( \(\d+\))?$/ }).click();
        await page.getByText('Saved.', { exact: true }).waitFor();
        expect(saves).toHaveLength(1);
        expect(pageErrors).toEqual([]);
      } finally {
        await context.close();
      }
    });
  }, 240_000);

  it('refuses a restored draft with an empty required title when Save is pressed before the document is opened', async () => {
    await withRig(inject('bundleDir'), async ({ cmsOrigin }) => {
      const context: BrowserContext = await browserOf().newContext();
      try {
        const page = await context.newPage();
        const pageErrors: string[] = [];
        page.on('pageerror', (error) => pageErrors.push(error.message));
        const saves: string[] = [];
        page.on('request', (request) => {
          if (
            request.method() === 'PUT' &&
            request.url().endsWith('/api/changes')
          )
            saves.push(request.url());
        });
        await page.goto(`${cmsOrigin}/editor/`);
        await statusLine(page, /^Page \/ rendered in /).waitFor({
          state: 'attached',
        });
        // A draft of the product page with an empty required title, kept in the browser as an earlier session would have.
        await page.evaluate(async (key) => {
          const response = await fetch(
            `/api/documents?key=${encodeURIComponent(key)}`,
          );
          const doc: { revision: string; value: Record<string, unknown> } =
            await response.json();
          const site = document.getElementById('app')?.dataset.site ?? '';
          localStorage.setItem(
            `avc:v1:${site}:${key}`,
            JSON.stringify({
              baseRevision: doc.revision,
              value: { ...doc.value, title: '' },
            }),
          );
        }, PRODUCT.page);
        await page.reload();
        await statusLine(page, /^Page \/ rendered in /).waitFor({
          state: 'attached',
        });

        const save = page.getByRole('button', { name: /^Save( \(\d+\))?$/ });
        await browserExpect(save).toBeEnabled();
        await save.click();
        await browserExpect(
          page.getByRole('alert').filter({
            hasText:
              /^landing\/product: a required field is empty; fill it in before you save$/,
          }),
        ).toBeVisible();
        expect(saves).toEqual([]);
        expect(pageErrors).toEqual([]);
      } finally {
        await context.close();
      }
    });
  }, 240_000);

  it('a new empty image in a services block is a public image: the page notice shows, and the form marks the item', async () => {
    await withRig(inject('bundleDir'), async ({ cmsOrigin, previewOrigin }) => {
      const context: BrowserContext = await browserOf().newContext();
      try {
        const page = await context.newPage();
        const pageErrors: string[] = [];
        page.on('pageerror', (error) => pageErrors.push(error.message));
        const saves: string[] = [];
        page.on('request', (request) => {
          if (
            request.method() === 'PUT' &&
            request.url().endsWith('/api/changes')
          )
            saves.push(request.url());
        });
        await page.goto(`${cmsOrigin}/editor/`);
        await openPage(page, previewOrigin, HOME);

        // The services block renders each image with Astro's Image. Its `images` are public paths (the sample's hint on
        // items[].images[]), so a new, empty one is marked beside it, as the cta image is.
        const services = page
          .getByRole('group', { name: /^Blocks/ })
          .locator('.list-row')
          .filter({
            has: page.locator(ROW_WORDS, { hasText: /^Services$/ }),
          })
          .first();
        // The blocks of a document that was just opened are closed rows: the services block opens from its toggle.
        await services.locator(':scope > .row-head > .row-toggle').click();
        // So are its items: the first one holds the images.
        await services
          .locator(':scope > .row-body .list-row')
          .first()
          .locator(':scope > .row-head > .row-toggle')
          .click();
        const images = services.getByRole('group', { name: /^Images/ }).first();
        await images
          .getByRole('button', { name: 'Add to Images', exact: true })
          .click();
        await browserExpect(placeholderLine(page)).toBeVisible();
        await browserExpect(
          images.locator('p.note', { hasText: PLACEHOLDER }),
        ).toHaveCount(1);

        expect(pageErrors).toEqual([]);
      } finally {
        await context.close();
      }
    });
  }, 240_000);
});
