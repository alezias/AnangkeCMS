// Browser. Chromium opens the editor at /editor/ on cms.localhost and clears the cover of a blog post, an optional image()
// field: the key goes, so the page shows the post's other picture again and the saved file names no cover. The texts are
// the English ones of cms-editor/src/strings/en.ts; this test does not import cms-editor (a cms-server test never does).
import { type Browser, chromium, type Frame, type Page } from 'playwright';
import { expect as browserExpect } from 'playwright/test';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { git } from '../helpers/git.ts';
import { renderedAt } from './rendered-at.ts';
import { withRig } from './rig.ts';

const BUNDLE = inject('bundleDir');
/** A 1 by 1 PNG: the smallest image the upload takes. */
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=',
  'base64',
);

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

/** Opens the editor on a post's page, and the post's form. */
async function openPost(
  page: Page,
  cmsOrigin: string,
  previewOrigin: string,
  id: string,
): Promise<void> {
  await page.goto(`${cmsOrigin}/editor/`);
  await renderedAt(page, '/').waitFor({
    state: 'attached',
  });
  await frameOf(page, previewOrigin).evaluate((next) => {
    location.assign(next);
  }, `/blog/${id}`);
  await renderedAt(page, `/blog/${id}`).waitFor({
    state: 'attached',
  });
  await page
    .locator('aside li', { hasText: `blog/${id}` })
    .getByRole('button')
    .click();
  await page.locator(`section.form[data-document="blog/${id}"]`).waitFor();
}

/** The field of the form whose label starts with `label`. */
function fieldOf(page: Page, label: RegExp) {
  return page
    .locator('section.form .field')
    .filter({ has: page.locator('.label', { hasText: label }) });
}

function saveButton(page: Page) {
  return page.getByRole('button', { name: /^Save( \(\d+\))?$/ });
}

/** Waits until an image of the previewed page has `part` in its address. */
async function shows(
  page: Page,
  previewOrigin: string,
  part: string,
): Promise<void> {
  await frameOf(page, previewOrigin).waitForFunction(
    (text) =>
      [...document.images].some((image) =>
        image.getAttribute('src')?.includes(text),
      ),
    part,
    { timeout: 30_000 },
  );
}

describe('Clear on the cover of a post, at /editor/ on the CMS origin', () => {
  it('takes an uploaded cover away again: the page shows the image, and the post is not changed', async () => {
    await withRig(BUNDLE, async ({ cmsOrigin, previewOrigin }) => {
      const context = await browserOf().newContext();
      try {
        const page = await context.newPage();
        const pageErrors: string[] = [];
        page.on('pageerror', (error) => pageErrors.push(error.message));
        // This post has an image and no cover.
        await openPost(page, cmsOrigin, previewOrigin, 'blog-3');
        await shows(page, previewOrigin, 'blog-3.jpg');
        const cover = fieldOf(page, /^Cover/);
        // The site's help text says which of the two images the page shows.
        await browserExpect(cover).toContainText(
          'Upload a picture for this post. It is shown instead of Image.',
        );
        await browserExpect(fieldOf(page, /^Image/)).toContainText(
          'Used when there is no Cover.',
        );
        await cover.locator('input[type="file"]').setInputFiles({
          name: 'new.png',
          mimeType: 'image/png',
          buffer: PNG,
        });
        await shows(page, previewOrigin, '/media/staging/');
        await browserExpect(saveButton(page)).toHaveAttribute(
          'aria-disabled',
          'false',
        );

        await cover.getByRole('button', { name: 'Clear', exact: true }).click();

        await shows(page, previewOrigin, 'blog-3.jpg');
        await browserExpect(saveButton(page)).toHaveAttribute(
          'aria-disabled',
          'true',
        );
        await browserExpect(cover.locator('.error, .hint')).toHaveCount(0);
        expect(pageErrors).toEqual([]);
      } finally {
        await context.close();
      }
    });
  }, 180_000);

  it('saves a post with a saved cover cleared: the page shows the image and the file has no cover key', async () => {
    await withRig(BUNDLE, async ({ cmsOrigin, previewOrigin, remote }) => {
      const context = await browserOf().newContext();
      try {
        const page = await context.newPage();
        await openPost(page, cmsOrigin, previewOrigin, 'blog-1');
        await fieldOf(page, /^Cover/)
          .getByRole('button', { name: 'Clear', exact: true })
          .click();
        await shows(page, previewOrigin, 'blog-1.jpg');

        const save = page.waitForResponse(
          (response) =>
            response.url().endsWith('/api/changes') &&
            response.request().method() === 'PUT',
        );
        await saveButton(page).click();
        expect((await save).status()).toBe(200);
        await page.getByText('Saved.', { exact: true }).waitFor();

        const publish = page.waitForResponse(
          (response) =>
            response.url().endsWith('/api/publish') &&
            response.request().method() === 'POST',
        );
        // After a save the button reads "Publish" until the changes are read again, and then it names the one document
        // saved: the test waits for that name, since a click that looks for the shorter one can come too late.
        await page
          .getByRole('button', { name: 'Publish (1)', exact: true })
          .click();
        expect((await publish).status()).toBe(200);
        const file = await git(remote, [
          'show',
          'main:src/content/blog/blog-1.md',
        ]);
        expect(file).toContain('image: "/images/blog-1.jpg"\n');
        expect(file).not.toContain('cover:');
      } finally {
        await context.close();
      }
    });
  }, 240_000);
});
