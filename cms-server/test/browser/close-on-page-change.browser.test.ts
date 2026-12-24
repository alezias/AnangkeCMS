// Browser. A page change brings the panel back to the list of the new page. Chromium opens a document and the frame moves:
// the form closes, a shared document and one with unsaved changes too, and the draft waits in its drawer. A reload of the
// same page keeps the form. A document opened from the content tree stays, and says when it is not on the page. The texts
// are the English ones of cms-editor/src/strings/en.ts; this test does not import cms-editor (a cms-server test never does).
import {
  type Browser,
  type BrowserContext,
  chromium,
  type Frame,
  type Page,
} from 'playwright';
import { expect as browserExpect } from 'playwright/test';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { withRig } from './rig.ts';

const BUNDLE = inject('bundleDir');
const MENU = 'data:src/config/menu.json';
const CONFIG = 'data:src/config/config.json';
const POST = 'blog/blog-1';
const CONTACT = 'contact/-index';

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

/** Moves the frame to a page of the site, and waits for its render to be reported. The editor keeps its focus. */
async function goTo(
  page: Page,
  previewOrigin: string,
  path: string,
): Promise<void> {
  await frameOf(page, previewOrigin).evaluate((next) => {
    location.assign(next);
  }, path);
  await frameOf(page, previewOrigin).waitForURL(`**${path}`);
  await statusLine(page, new RegExp(`^Page ${path} rendered in `)).waitFor({
    state: 'attached',
  });
}

/** Runs `check` on a new editor page that has rendered the home page, and asserts that the editor threw nothing. */
async function withEditor(
  check: (page: Page, previewOrigin: string) => Promise<void>,
): Promise<void> {
  await withRig(BUNDLE, async ({ cmsOrigin, previewOrigin }) => {
    const context: BrowserContext = await browserOf().newContext();
    try {
      const page = await context.newPage();
      const pageErrors: string[] = [];
      page.on('pageerror', (error) => pageErrors.push(error.message));
      await page.goto(`${cmsOrigin}/editor/`);
      await statusLine(page, /^Page \/ rendered in /).waitFor({
        state: 'attached',
      });
      await check(page, previewOrigin);
      expect(pageErrors).toEqual([]);
    } finally {
      await context.close();
    }
  });
}

function formOf(page: Page, key: string) {
  return page.locator(`section.form[data-document="${key}"]`);
}

/** Opens a document from its row in the list of the page. */
async function openFromList(page: Page, key: string): Promise<void> {
  await page.locator(`#list-view li[data-key="${key}"] > button`).click();
  await formOf(page, key).waitFor();
}

function offPageLine(page: Page) {
  return page.getByRole('heading', { name: 'Not on this page' });
}

describe('the panel when the frame moves to another page', () => {
  it('closes a shared document that the new page reads too, and shows the list of that page', async () => {
    await withEditor(async (page, previewOrigin) => {
      await openFromList(page, MENU);
      await goTo(page, previewOrigin, '/contact');

      await formOf(page, MENU).waitFor({ state: 'detached' });
      await browserExpect(page.locator('#list-view')).toBeVisible();
      await browserExpect(page.locator('#list-tab-page')).toHaveAttribute(
        'aria-selected',
        'true',
      );
      await browserExpect(page.locator('.page-button')).toHaveText(
        'Contact Us',
      );
      await browserExpect(
        page.locator(`#list-view li[data-key="${CONTACT}"]`),
      ).toBeVisible();
    });
  }, 180_000);

  it('closes a document with unsaved changes and keeps them in the drawer, and a reload closes nothing', async () => {
    await withEditor(async (page, previewOrigin) => {
      await goTo(page, previewOrigin, '/blog/blog-1');
      await openFromList(page, POST);
      const title = page.locator('section.form input').first();
      await title.fill('Draft title');

      // A reload of the page, by the frame itself or by the toolbar, is not a page change. The status line still holds the
      // line of the load before, so wait for each reload's own navigation: one still on its way would undo the next move.
      const reload = async (start: () => Promise<unknown>) => {
        const navigated = page.waitForEvent('framenavigated', (frame) =>
          frame.url().startsWith(previewOrigin),
        );
        await start();
        await navigated;
        await frameOf(page, previewOrigin).waitForLoadState('load');
      };
      await reload(() =>
        frameOf(page, previewOrigin).evaluate(() => location.reload()),
      );
      await reload(() =>
        page.getByRole('button', { name: 'Reload preview' }).click(),
      );
      await statusLine(page, /^Page \/blog\/blog-1 rendered in /).waitFor({
        state: 'attached',
      });
      await browserExpect(formOf(page, POST)).toBeVisible();
      await browserExpect(title).toHaveValue('Draft title');

      await title.focus();
      await goTo(page, previewOrigin, '/faq');
      await formOf(page, POST).waitFor({ state: 'detached' });
      await browserExpect(page.locator('#list-view')).toBeVisible();
      // The row that opened it is not in the new page's list, so the focus goes to the tab.
      await browserExpect(page.locator('#list-tab-page')).toBeFocused();

      // The draft keeps its row in the unsaved drawer. Opened there, it says that this page does not show it.
      const unsaved = page.locator('.drawer-unsaved');
      await unsaved.locator('.drawer-toggle').click();
      await unsaved.locator(`li[data-key="${POST}"] .drawer-open`).click();
      await formOf(page, POST).waitFor();
      await offPageLine(page).waitFor();
      await browserExpect(title).toHaveValue('Draft title');
    });
  }, 180_000);

  it('writes a number that was typed and not yet committed before it closes the form', async () => {
    await withEditor(async (page, previewOrigin) => {
      await openFromList(page, CONFIG);
      const pagination = page.locator('section.form input[type="number"]');
      await pagination.first().click();
      await page.keyboard.press('Control+a');
      // Typed key by key, the box sends no change event until it loses the focus.
      await page.keyboard.type('7');
      await goTo(page, previewOrigin, '/faq');

      await formOf(page, CONFIG).waitFor({ state: 'detached' });
      const unsaved = page.locator('.drawer-unsaved');
      await browserExpect(unsaved).toContainText('Unsaved changes (1)');
      await unsaved.locator('.drawer-toggle').click();
      await unsaved.locator(`li[data-key="${CONFIG}"] .drawer-open`).click();
      await formOf(page, CONFIG).waitFor();
      await browserExpect(pagination.first()).toHaveValue('7');
    });
  }, 180_000);

  it('keeps a document opened from the content tree, and says when the page does not show it', async () => {
    await withEditor(async (page, previewOrigin) => {
      await page.getByRole('tab', { name: 'All site content' }).click();
      await page
        .locator('[data-tree-id="collection:authors"] > .tree-row')
        .click();
      await page
        .locator('[data-tree-id="document:authors/ana-torres"]')
        .click();
      await formOf(page, 'authors/ana-torres').waitFor();
      await offPageLine(page).waitFor();

      // The post's page shows its author, so the line goes; the next page does not.
      await goTo(page, previewOrigin, '/blog/blog-1');
      await browserExpect(formOf(page, 'authors/ana-torres')).toBeVisible();
      await goTo(page, previewOrigin, '/faq');
      await browserExpect(formOf(page, 'authors/ana-torres')).toBeVisible();
      await browserExpect(offPageLine(page)).toBeVisible();
    });
  }, 180_000);
});
