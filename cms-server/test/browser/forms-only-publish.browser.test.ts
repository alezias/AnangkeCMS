// Browser. Chromium opens the editor at /editor/ on cms.localhost and changes two sample documents through the forms only:
// a post (its title, its author, an upload into its cover, a Markdown body typed at the end) and the product landing page (a
// block removed, another moved up). Save sends both in one request, which answers 200. Publish then moves the remote's main
// to the commit it answers with, and the files on that commit hold each change. The texts are the English ones of
// cms-editor/src/strings/en.ts; this test does not import cms-editor (a cms-server test never does).
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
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
import { parse } from 'yaml';
import { git } from '../helpers/git.ts';
import { BLOCK_WORDS } from './block-words.ts';
import { withRig } from './rig.ts';

const BUNDLE = inject('bundleDir');
const POST = 'blog/blog-1';
const POST_FILE = 'src/content/blog/blog-1.md';
/** The sample post as it is in the repo, the file the seeded remote starts from. */
const SITE_POST = path.resolve(
  import.meta.dirname,
  '../../../sample-site/src/content/blog/blog-1.md',
);
const PRODUCT = 'landing/product';
const PRODUCT_FILE = 'src/content/landing/product.json';
const TITLE = 'Changed with the forms';
const AUTHOR_NAME = 'Lena Fischer';
const AUTHOR_ID = 'lena-fischer';
const BODY_TEXT = 'A paragraph typed into the body.';
/** A 1 by 1 PNG: the smallest image the upload takes. */
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=',
  'base64',
);
/** The name the server gives a staged upload: the first 16 hex characters of the sha256 of its bytes. */
const UPLOAD_FILE = `${createHash('sha256').update(PNG).digest('hex').slice(0, 16)}.png`;
/** The product's blocks after the edits: its highlight is removed, and its call to action moves above its FAQ. */
const BLOCK_TYPES = [
  'banner',
  'pricing',
  'testimonials',
  'cta',
  'faq',
] as const;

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

/** The field of the open form whose label starts with `label`: its container, with the controls inside. */
function fieldOf(page: Page, label: RegExp): Locator {
  return page
    .locator('section.form .field')
    .filter({ has: page.locator('.label', { hasText: label }) });
}

/**
 * The Move or Remove button `label` of the block at `position` (1-based) of a block list. A block's own buttons are direct
 * in the header of its row; the buttons of the lists inside the block are in its body, so they are not matched.
 */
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

/** The front matter (parsed) and the body of a Markdown file. */
function splitMarkdown(text: string): {
  data: Record<string, unknown>;
  body: string;
} {
  const match = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(text);
  if (match === null) throw new Error('the file has no front matter');
  const data: Record<string, unknown> = parse(match[1] ?? '');
  return { data, body: match[2] ?? '' };
}

describe('the forms of two sample documents at /editor/ on the CMS origin, saved and published', () => {
  it('changes a post and a landing page with the forms only, saves them, and publishes the changes', async () => {
    await withRig(BUNDLE, async ({ cmsOrigin, previewOrigin, remote }) => {
      const context: BrowserContext = await browserOf().newContext();
      try {
        const page = await context.newPage();
        const pageErrors: string[] = [];
        page.on('pageerror', (error) => pageErrors.push(error.message));
        await page.goto(`${cmsOrigin}/editor/`);
        await statusLine(page, /^Page \/ rendered in /).waitFor({
          state: 'attached',
        });

        // The post: its page is the frame, and the side panel lists the post there.
        await goTo(page, previewOrigin, '/blog/blog-1');
        await statusLine(page, /^Page \/blog\/blog-1 rendered in /).waitFor({
          state: 'attached',
        });
        await page
          .locator('aside li', { hasText: POST })
          .getByRole('button')
          .click();
        await page.locator(`section.form[data-document="${POST}"]`).waitFor();

        // A text field.
        await fieldOf(page, /^Title/)
          .locator('input')
          .fill(TITLE);

        // A reference: the author's select lists the authors by name, and takes another one.
        const author = fieldOf(page, /^Author/).locator('select');
        await browserExpect(
          author.getByRole('option', { name: AUTHOR_NAME }),
        ).toHaveCount(1, { timeout: 30_000 });
        await author.selectOption(AUTHOR_ID);
        expect(await author.inputValue()).toBe(AUTHOR_ID);

        // An image field: the upload goes to the server, and the field holds its staging URL.
        const cover = fieldOf(page, /^Cover/);
        await cover.locator('input[type="file"]').setInputFiles({
          name: 'cover.png',
          mimeType: 'image/png',
          buffer: PNG,
        });
        await browserExpect(cover.locator('p.value')).toHaveText(
          'New image, not saved yet',
          { timeout: 30_000 },
        );

        // The Markdown body: the text goes at the end, typed as a user types it.
        const body = page.locator('#body-field');
        await body.click();
        await page.keyboard.press('Control+End');
        await page.keyboard.type(`\n${BODY_TEXT}`);
        expect((await body.inputValue()).endsWith(BODY_TEXT)).toBe(true);

        // The product: a block list. Its highlight is removed, and then its call to action moves up.
        await goTo(page, previewOrigin, '/landing/product');
        await statusLine(page, /^Page \/landing\/product rendered in /).waitFor(
          { state: 'attached' },
        );
        // The document that is open hides the list: Back closes it first, and its draft stays.
        if ((await page.locator('.panel-back').count()) > 0)
          await page.locator('.panel-back').click();
        await page
          .locator('aside li', { hasText: PRODUCT })
          .getByRole('button')
          .click();
        await page
          .locator(`section.form[data-document="${PRODUCT}"]`)
          .waitFor();
        const blocks = page.getByRole('group', { name: /^Blocks/ });
        const legends = blocks.locator(BLOCK_WORDS);
        await browserExpect(legends).toHaveCount(6);
        await blockButton(blocks, 2, 'Remove item 2').click();
        await browserExpect(legends).toHaveCount(5);
        await blockButton(blocks, 5, 'Move item 5 up').click();
        await browserExpect(legends.nth(3)).toHaveText('Cta');

        // Save: one request for both documents, and it answers 200.
        const before = (await git(remote, ['rev-parse', 'main'])).trim();
        const save = page.waitForResponse(
          (response) =>
            response.url().endsWith('/api/changes') &&
            response.request().method() === 'PUT',
        );
        await page.getByRole('button', { name: /^Save( \(\d+\))?$/ }).click();
        expect((await save).status()).toBe(200);
        await page.getByText('Saved.', { exact: true }).waitFor();

        // Publish: the remote's main moves to the commit the publish answers with. After a save the button reads "Publish"
        // until the changes are read again, and then it names the two documents saved: the test waits for that name.
        const publishButton = page.getByRole('button', {
          name: 'Publish (2)',
          exact: true,
        });
        await browserExpect(publishButton).toBeVisible();
        const publish = page.waitForResponse(
          (response) =>
            response.url().endsWith('/api/publish') &&
            response.request().method() === 'POST',
        );
        await publishButton.click();
        const answer = await publish;
        expect(answer.status()).toBe(200);
        const published: { commit: string } = await answer.json();
        expect(published.commit).not.toBe(before);
        expect((await git(remote, ['rev-parse', 'main'])).trim()).toBe(
          published.commit,
        );

        // The files of the published commit hold each change.
        const post = splitMarkdown(
          await git(remote, ['show', `main:${POST_FILE}`]),
        );
        expect(post.data.title).toBe(TITLE);
        expect(post.data.author).toBe(AUTHOR_ID);
        expect(post.data.cover).toBe(`../../assets/uploads/${UPLOAD_FILE}`);
        const original = splitMarkdown(await readFile(SITE_POST, 'utf8'));
        expect(post.body).toBe(`${original.body}\n${BODY_TEXT}`);
        expect(
          (
            await git(remote, [
              'ls-tree',
              '--name-only',
              'main',
              'src/assets/uploads/',
            ])
          ).trim(),
        ).toBe(`src/assets/uploads/${UPLOAD_FILE}`);
        const product: { blocks: { type: string }[] } = JSON.parse(
          await git(remote, ['show', `main:${PRODUCT_FILE}`]),
        );
        expect(product.blocks.map((block) => block.type)).toEqual(BLOCK_TYPES);
        expect(pageErrors).toEqual([]);
      } finally {
        await context.close();
      }
    });
  }, 240_000);
});
