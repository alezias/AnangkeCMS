// Browser. Undo of saved changes in the "Saved, not published" drawer, on the sample site. Two documents are saved; one
// is undone from its row, and the preview, the form and the count show its published text. Then "Undo all" empties the
// drawer, and Publish has nothing to send. The texts are those of cms-editor/src/strings/en.ts; this test does not import
// cms-editor (a cms-server test never does).
import {
  type Browser,
  type BrowserContext,
  chromium,
  type Page,
} from 'playwright';
import { expect as browserExpect } from 'playwright/test';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { withRig } from './rig.ts';

const BUNDLE = inject('bundleDir');
const HOME = 'homepage/-index';
const CONFIG = 'data:src/config/config.json';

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

/** The editor in a context of its own, with its first render done: the home page's documents are listed. */
async function withEditor(check: (page: Page) => Promise<void>): Promise<void> {
  await withRig(BUNDLE, async ({ cmsOrigin }) => {
    if (browser === undefined) throw new Error('Chromium did not start');
    const context: BrowserContext = await browser.newContext({
      locale: 'en-US',
      viewport: { width: 1440, height: 900 },
    });
    try {
      const page = await context.newPage();
      const errors: string[] = [];
      page.on('pageerror', (error) => errors.push(error.message));
      await page.goto(`${cmsOrigin}/editor/`);
      await page.locator(`#list-panel-page li[data-key="${HOME}"]`).waitFor();
      await check(page);
      expect(errors).toEqual([]);
    } finally {
      await context.close();
    }
  });
}

const saved = (page: Page) => page.locator('.save-bar .drawer-saved');
const toggleOf = (page: Page) => page.locator('.drawer-saved .drawer-toggle');
const red = (page: Page) => page.locator('.drawer-ask .btn-danger-filled');
const saveButton = (page: Page) =>
  page.locator('.save-actions > button').first();
const publishButton = (page: Page) =>
  page.locator('.save-actions > button').last();
const rowsOf = (page: Page) =>
  page
    .locator('.drawer-saved li')
    .evaluateAll((rows) => rows.map((row) => row.getAttribute('data-key')));
const previewHeading = (page: Page) =>
  page.frameLocator('#editor-preview, iframe').locator('h1').first();

/** Changes the first text field that shows of the document's open form, then goes back to the list. */
async function change(page: Page, key: string, text: string): Promise<void> {
  await page.locator(`#list-panel-page li[data-key="${key}"] > button`).click();
  const form = page.locator(`section.form[data-document="${key}"]`);
  await form.locator('input[type="text"]:visible').first().fill(text);
  await page.locator('.panel-back').click();
}

/** The text of the first text field that shows of the document's form, opened from the list. */
async function fieldOf(page: Page, key: string): Promise<string> {
  await page.locator(`#list-panel-page li[data-key="${key}"] > button`).click();
  const form = page.locator(`section.form[data-document="${key}"]`);
  const value = await form
    .locator('input[type="text"]:visible')
    .first()
    .inputValue();
  await page.locator('.panel-back').click();
  return value;
}

describe('undo of saved changes', () => {
  it('undoes one saved document from its row, then all, and the preview, the form, the count and Publish follow', async () => {
    await withEditor(async (page) => {
      const original = (await previewHeading(page).textContent()) ?? '';
      await change(page, CONFIG, 'Saved config');
      await change(page, HOME, 'Changed home');
      await browserExpect(previewHeading(page)).toHaveText('Changed home');
      await saveButton(page).click();
      await browserExpect(toggleOf(page)).toHaveText(
        'Saved, not published (2)',
        { timeout: 30_000 },
      );
      await browserExpect(publishButton(page)).toHaveText('Publish (2)');

      await toggleOf(page).click();
      expect(await rowsOf(page)).toStrictEqual([CONFIG, HOME]);
      await saved(page).locator(`li[data-key="${HOME}"] .drawer-link`).click();
      await browserExpect(red(page)).toHaveText('Undo');
      await red(page).click();

      await browserExpect(toggleOf(page)).toHaveText(
        'Saved, not published (1)',
        { timeout: 30_000 },
      );
      expect(await rowsOf(page)).toStrictEqual([CONFIG]);
      await browserExpect(previewHeading(page)).toHaveText(original);
      expect(await fieldOf(page, HOME)).toBe(original);
      await browserExpect(publishButton(page)).toHaveText('Publish (1)');

      await page.locator('.drawer-saved .drawer-all').click();
      await browserExpect(red(page)).toHaveText('Undo all');
      await red(page).click();

      await browserExpect(saved(page)).toContainText(
        'Nothing waiting to publish',
        {
          timeout: 30_000,
        },
      );
      expect(await rowsOf(page)).toStrictEqual([]);
      await browserExpect(publishButton(page)).toHaveAttribute(
        'aria-disabled',
        'true',
      );
      await browserExpect(previewHeading(page)).toHaveText(original);
    });
  }, 120_000);
});
