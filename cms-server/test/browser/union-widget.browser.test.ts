// Browser. Chromium opens the shell at /editor/ on cms.localhost and adds a block of each
// sample type to landing/product through the "Add <type> block" buttons. Each new block gets its fields filled, and the
// preview on preview.localhost shows the edits. A second test moves a block up and removes one, and the legends show the
// order. The texts are the English ones of cms-editor/src/strings/en.ts; this test does not import cms-editor (a
// cms-server test never does).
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
import { BLOCK_WORDS } from './block-words.ts';
import { chooseButtonIn, chooseImage } from './public-image.ts';
import { withRig } from './rig.ts';

const PAGE = 'landing/product';
const PATH = '/landing/product';

/** The block types of the sample site's landing schema, in the order the form offers them. */
const TYPES = [
  'banner',
  'features',
  'services',
  'workflow',
  'cta',
  'pricing',
  'faq',
  'highlight',
  'partners',
  'stats',
  'testimonials',
] as const;

/** The fields each new block is given, by key (the labels of the sample's fields differ, e.g. "Heading"). Services has no field
 *  of its own: its first item is filled instead (see `fillServices`). */
const EDITS: Readonly<
  Record<string, readonly (readonly [key: string, value: string])[]>
> = {
  banner: [['title', 'Edited banner']],
  features: [['title', 'Edited features']],
  workflow: [['title', 'Edited workflow']],
  cta: [
    ['title', 'Edited cta'],
    ['content', 'Edited cta content'],
  ],
  pricing: [['title', 'Edited pricing']],
  faq: [['title', 'Edited faq']],
  highlight: [['title', 'Edited highlight']],
  partners: [['title', 'Edited partners']],
  stats: [['title', 'Edited stats']],
  testimonials: [['title', 'Edited testimonials']],
};

/** The image of workflow and cta. It is left empty at first: the preview shows the placeholder for it (the status bar
 *  says so), and the image is set once the editor has been checked to go on without it. */
const IMAGES: Readonly<Record<string, string>> = {
  workflow: '/images/banner.png',
  cta: '/images/cta.png',
};

const SERVICE = {
  title: 'Edited service',
  content: 'Edited service content',
  image: '/images/banner.png',
};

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

/** Moves the frame to a page of the site, as a click inside it would: the frame keeps its preview cookie. */
async function goTo(
  page: Page,
  previewOrigin: string,
  path: string,
): Promise<void> {
  await frameOf(page, previewOrigin).evaluate((next) => {
    location.assign(next);
  }, path);
}

/** The control of the field with this key, inside `scope` (the form, or one block of it). The form gives each control an id
 *  that ends with its key, so a key names the field whatever its label is. */
function fieldIn(scope: Locator, key: string): Locator {
  return scope.locator(`input[id$="-${key}"], textarea[id$="-${key}"]`).first();
}

/**
 * The Move or Remove button `label` of the block at `position` (1-based) of a block list. A block's own buttons are in the
 * header of its row; the buttons of the lists inside the block are in its body, so they are not matched.
 */
const capitalized = (type: string): string =>
  type.charAt(0).toUpperCase() + type.slice(1);

function blockButton(
  blocks: Locator,
  position: number,
  label: string,
): Locator {
  return blocks
    .locator(':scope > .list-rows > .list-row')
    .nth(position - 1)
    .locator(`:scope > .row-head button[aria-label="${label}"]`);
}

/** Fills the first item of a services block: its title and content, and one image (a file of the site). */
async function fillServices(block: Locator): Promise<void> {
  await block
    .getByRole('button', { name: 'Add to Items', exact: true })
    .click();
  await fieldIn(block, 'title').fill(SERVICE.title);
  await fieldIn(block, 'content').fill(SERVICE.content);
  const images = block.getByRole('group', { name: /^Images/ });
  await images
    .getByRole('button', { name: 'Add to Images', exact: true })
    .click();
  await chooseImage(
    images.getByRole('button', { name: 'Choose image' }).first(),
    SERVICE.image,
  );
}

describe('the union widget at /editor/ on the CMS origin', () => {
  it('adds a block of each sample type to a landing page, fills it, and the preview shows the edits', async () => {
    await withRig(inject('bundleDir'), async ({ cmsOrigin, previewOrigin }) => {
      const context: BrowserContext = await browserOf().newContext();
      try {
        const page = await context.newPage();
        const pageErrors: string[] = [];
        page.on('pageerror', (error) => pageErrors.push(error.message));
        await page.goto(`${cmsOrigin}/editor/`);
        await statusLine(page, /^Page \/ rendered in /).waitFor({
          state: 'attached',
        });

        // The frame goes to the page, and the editor opens its form from the side panel.
        await goTo(page, previewOrigin, PATH);
        await frameOf(page, previewOrigin).waitForURL(`**${PATH}`);
        await statusLine(page, /^Page \/landing\/product rendered in /).waitFor(
          { state: 'attached' },
        );
        await page
          .locator('aside li', { hasText: PAGE })
          .getByRole('button')
          .click();
        await page.locator(`section.form[data-document="${PAGE}"]`).waitFor();

        // The blocks: one list, whose rows are named by their block type (the type). A block that is added opens.
        const blocks = page.getByRole('group', { name: /^Blocks/ });
        const legends = blocks.locator(BLOCK_WORDS);
        const existing = await legends.count();
        const blockAt = (position: number) =>
          legends
            .nth(position)
            .locator('xpath=ancestor::div[contains(@class, "list-row")][1]');

        for (const [index, type] of TYPES.entries()) {
          const add = blocks.getByRole('button', {
            name: `Add ${type} block`,
            exact: true,
          });
          await add.scrollIntoViewIfNeeded();
          await browserExpect(add).toBeInViewport();
          await add.click();
          await browserExpect(legends).toHaveCount(existing + index + 1);
        }

        // Each new block gets its fields, and no image yet (see IMAGES).
        const shown: string[] = [];
        const images: [position: number, path: string][] = [];
        for (const [index, type] of TYPES.entries()) {
          await browserExpect(legends.nth(existing + index)).toHaveText(
            capitalized(type),
          );
          const block = blockAt(existing + index);
          if (type === 'services') {
            await fillServices(block);
            shown.push(SERVICE.title, SERVICE.content);
            continue;
          }
          for (const [key, value] of EDITS[type] ?? []) {
            await fieldIn(block, key).fill(value);
            if (key === 'title') shown.push(value);
          }
          const image = IMAGES[type];
          if (image !== undefined) images.push([existing + index, image]);
        }

        // With the images empty, the editor goes on: no error on the page, every block is still in the form, and a field still
        // takes input.
        await browserExpect(legends).toHaveCount(existing + TYPES.length);
        const workflowTitle = fieldIn(
          blockAt(existing + TYPES.indexOf('workflow')),
          'title',
        );
        await browserExpect(workflowTitle).toHaveValue('Edited workflow');
        await browserExpect(page.locator('footer')).toBeVisible();
        expect(pageErrors).toEqual([]);

        // The images are set now, and the preview shows every edit.
        for (const [position, path] of images) {
          await chooseImage(chooseButtonIn(blockAt(position), 'image'), path);
        }
        const frame = frameOf(page, previewOrigin);
        for (const text of shown) {
          await frame.getByText(text).first().waitFor({ timeout: 30_000 });
        }
        await statusLine(page, /^Page \/landing\/product rendered in /).waitFor(
          { state: 'attached' },
        );
        await browserExpect(legends).toHaveCount(existing + TYPES.length);
        expect(pageErrors).toEqual([]);
      } finally {
        await context.close();
      }
    });
  }, 240_000);

  it('moves a block of the landing page up and removes another, and the legends keep the new order', async () => {
    await withRig(inject('bundleDir'), async ({ cmsOrigin, previewOrigin }) => {
      const context: BrowserContext = await browserOf().newContext();
      try {
        const page = await context.newPage();
        const pageErrors: string[] = [];
        page.on('pageerror', (error) => pageErrors.push(error.message));
        await page.goto(`${cmsOrigin}/editor/`);
        await statusLine(page, /^Page \/ rendered in /).waitFor({
          state: 'attached',
        });

        await goTo(page, previewOrigin, PATH);
        await frameOf(page, previewOrigin).waitForURL(`**${PATH}`);
        await statusLine(page, /^Page \/landing\/product rendered in /).waitFor(
          { state: 'attached' },
        );
        await page
          .locator('aside li', { hasText: PAGE })
          .getByRole('button')
          .click();
        await page.locator(`section.form[data-document="${PAGE}"]`).waitFor();

        const blocks = page.getByRole('group', { name: /^Blocks/ });
        const legends = blocks.locator(BLOCK_WORDS);
        await browserExpect(legends).toHaveCount(6);
        expect(await legends.allTextContents()).toEqual([
          'Banner',
          'Highlight',
          'Pricing',
          'Testimonials',
          'Faq',
          'Cta',
        ]);

        // The pricing block moves up, above the highlight.
        await blockButton(blocks, 3, 'Move item 3 up').click();
        await browserExpect(legends.nth(1)).toHaveText('Pricing');

        // The testimonials block is now the fourth, and it is removed.
        await blockButton(blocks, 4, 'Remove item 4').click();
        await browserExpect(legends).toHaveCount(5);
        expect(await legends.allTextContents()).toEqual([
          'Banner',
          'Pricing',
          'Highlight',
          'Faq',
          'Cta',
        ]);
        expect(pageErrors).toEqual([]);
      } finally {
        await context.close();
      }
    });
  }, 180_000);
});
