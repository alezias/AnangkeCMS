// Browser. Chromium opens the editor at /editor/ on cms.localhost and opens a sample document, a post and an author, without
// changing it: Save is disabled. Typing a value and setting the original value back is no change either, so Save stays
// disabled, and clicking it sends nothing: no request of PUT /api/changes is made. The texts are the English ones of
// cms-editor/src/strings/en.ts; this test does not import cms-editor (a cms-server test never does).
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

const BUNDLE = inject('bundleDir');
const POST = 'blog/blog-1';
const AUTHOR = 'authors/ana-torres';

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

/** The control (input, text area or select) of the form's field whose label starts with `label`. */
function controlOf(page: Page, label: RegExp): Locator {
  return page
    .locator('section.form .field')
    .filter({ has: page.locator('.label', { hasText: label }) })
    .locator('input, textarea, select')
    .first();
}

/** The Save button. It is `aria-disabled`, not `disabled`, so a click on it reaches the editor's handler. */
function saveButton(page: Page): Locator {
  return page.getByRole('button', { name: 'Save', exact: true });
}

/**
 * Types a value into the control, then sets the original value back. Save is enabled while the value differs, and disabled
 * again once it is the original.
 */
async function typeAndRestore(
  page: Page,
  control: Locator,
  typed: string,
): Promise<void> {
  const original = await control.inputValue();
  await control.pressSequentially(typed);
  await browserExpect(saveButton(page)).toHaveAttribute(
    'aria-disabled',
    'false',
  );
  await control.fill(original);
  await browserExpect(saveButton(page)).toHaveAttribute(
    'aria-disabled',
    'true',
  );
}

describe('the Save button of a document opened and set back at /editor/ on the CMS origin', () => {
  it('keeps Save disabled for a post changed back to its own values, and sends no save', async () => {
    await withRig(BUNDLE, async ({ cmsOrigin, previewOrigin }) => {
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
        await goTo(page, previewOrigin, '/blog/blog-1');
        await statusLine(page, /^Page \/blog\/blog-1 rendered in /).waitFor({
          state: 'attached',
        });
        await page
          .locator('aside li', { hasText: POST })
          .getByRole('button')
          .click();
        await page.getByRole('heading', { name: `Editing ${POST}` }).waitFor();

        // Opened without a change: Save is disabled.
        await browserExpect(saveButton(page)).toHaveAttribute(
          'aria-disabled',
          'true',
        );

        await typeAndRestore(page, controlOf(page, /^Title/), ' (edited)');

        // The click reaches the handler, which refuses it: nothing is sent.
        await saveButton(page).click({ force: true });
        // The fixed wait bounds only this absence check: a save that was going to start has started within it. The
        // positive control below shows the listener does see a save.
        await page.waitForTimeout(1_000);
        await browserExpect(saveButton(page)).toHaveAttribute(
          'aria-disabled',
          'true',
        );
        expect(saves).toEqual([]);
        // Positive control: a real change makes Save enabled, and its click sends one save. The listener must see that
        // save, or the empty list above proves nothing.
        await controlOf(page, /^Title/).pressSequentially(' (edited)');
        await browserExpect(saveButton(page)).toHaveAttribute(
          'aria-disabled',
          'false',
        );
        const sent = page.waitForRequest(
          (request) =>
            request.method() === 'PUT' &&
            request.url().endsWith('/api/changes'),
        );
        await saveButton(page).click();
        await sent;
        await page.getByText('Saved.', { exact: true }).waitFor();
        expect(saves).toEqual([`${cmsOrigin}/api/changes`]);
        expect(pageErrors).toEqual([]);
      } finally {
        await context.close();
      }
    });
  }, 180_000);

  it('keeps Save disabled for an author changed back to its own values, and sends no save', async () => {
    await withRig(BUNDLE, async ({ cmsOrigin, previewOrigin }) => {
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
        // The author is read by the blog listing, so the side panel lists it there.
        await goTo(page, previewOrigin, '/blog');
        await statusLine(page, /^Page \/blog rendered in /).waitFor({
          state: 'attached',
        });
        await page
          .locator('aside li', { hasText: AUTHOR })
          .getByRole('button')
          .click();
        await page
          .getByRole('heading', { name: `Editing ${AUTHOR}` })
          .waitFor();

        await browserExpect(saveButton(page)).toHaveAttribute(
          'aria-disabled',
          'true',
        );

        await typeAndRestore(page, controlOf(page, /^Name/), ' (edited)');

        await saveButton(page).click({ force: true });
        // The fixed wait bounds only this absence check: a save that was going to start has started within it. The
        // positive control below shows the listener does see a save.
        await page.waitForTimeout(1_000);
        await browserExpect(saveButton(page)).toHaveAttribute(
          'aria-disabled',
          'true',
        );
        expect(saves).toEqual([]);
        // Positive control, as in the post test: a real change makes Save enabled, and its click sends one save.
        await controlOf(page, /^Name/).pressSequentially(' (edited)');
        await browserExpect(saveButton(page)).toHaveAttribute(
          'aria-disabled',
          'false',
        );
        const sent = page.waitForRequest(
          (request) =>
            request.method() === 'PUT' &&
            request.url().endsWith('/api/changes'),
        );
        await saveButton(page).click();
        await sent;
        await page.getByText('Saved.', { exact: true }).waitFor();
        expect(saves).toEqual([`${cmsOrigin}/api/changes`]);
        expect(pageErrors).toEqual([]);
      } finally {
        await context.close();
      }
    });
  }, 180_000);
});
