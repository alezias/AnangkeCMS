// Browser. A saved change that replaced a change made elsewhere, on the sample site. Another person's change to the home
// page is pushed, then a sync brings it in: the row of the saved change in "Saved, not published" gets its line, with no
// reload and no change of the count. Undo takes the other version. Publish takes the line away. The texts are those of
// cms-editor/src/strings/en.ts; this test does not import cms-editor (a cms-server test never does).
import { join } from 'node:path';
import {
  type Browser,
  type BrowserContext,
  chromium,
  type Page,
} from 'playwright';
import { expect as browserExpect } from 'playwright/test';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import type { Running } from '../../src/run.ts';
import {
  cloneRemote,
  commitAndPush,
  makeTestRoot,
  readText,
  removeTestRoot,
} from '../helpers/git.ts';
import { type Rig, withRig } from './rig.ts';

const BUNDLE = inject('bundleDir');
const HOME = 'homepage/-index';
const HOME_FILE = 'src/content/homepage/-index.md';
const BANNER_TITLE =
  '  title: Let us solve your critical website development challenges';
const SAVED_TEXT = 'Saved here';
const OTHER_TEXT = 'Changed elsewhere';
const LINE =
  'It also changed elsewhere. When you publish, your version will replace that change.';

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
async function withEditor(check: (page: Page, rig: Rig) => Promise<void>) {
  await withRig(BUNDLE, async (rig) => {
    if (browser === undefined) throw new Error('Chromium did not start');
    const context: BrowserContext = await browser.newContext({
      locale: 'en-US',
      viewport: { width: 1440, height: 900 },
    });
    try {
      const page = await context.newPage();
      const errors: string[] = [];
      page.on('pageerror', (error) => errors.push(error.message));
      await page.goto(`${rig.cmsOrigin}/editor/`);
      await page.locator(`#list-panel-page li[data-key="${HOME}"]`).waitFor();
      await check(page, rig);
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

/** Saves the home page with SAVED_TEXT, and opens the saved drawer, which lists it with no line yet. */
async function saveHomeAndOpen(page: Page): Promise<void> {
  await change(page, HOME, SAVED_TEXT);
  await saveButton(page).click();
  await browserExpect(toggleOf(page)).toHaveText('Saved, not published (1)', {
    timeout: 30_000,
  });
  await toggleOf(page).click();
  await browserExpect(
    saved(page).locator(`li[data-key="${HOME}"]`),
  ).toBeVisible();
  expect(await saved(page).locator('.drawer-row-note').count()).toBe(0);
}

/**
 * Another person's change to the home page: a clone of the remote changes the banner title and pushes it, and the
 * server's sync brings it in. The sync is awaited, so the server has learnt of it before the editor polls again.
 */
async function changeElsewhere(
  running: Running,
  remote: string,
): Promise<void> {
  const scratch = await makeTestRoot();
  try {
    const dir = await cloneRemote(remote, join(scratch, 'other'));
    const current = await readText(dir, HOME_FILE);
    const next = current.replace(BANNER_TITLE, `  title: ${OTHER_TEXT}`);
    expect(next).not.toBe(current);
    await commitAndPush(
      dir,
      { [HOME_FILE]: next },
      'Change the home page elsewhere',
    );
  } finally {
    await removeTestRoot(scratch);
  }
  expect(await running.syncNow()).toMatchObject({ kind: 'synced' });
}

describe('a saved change that replaced one made elsewhere', () => {
  it('shows its line after a sync, with no reload and the same count; Undo takes the other version', async () => {
    await withEditor(async (page, rig) => {
      await saveHomeAndOpen(page);

      await changeElsewhere(rig.running, rig.remote);

      // The count of changed files is still one: only the overwritten count moved, so the list is read again for it.
      await browserExpect(
        saved(page).locator(`li[data-key="${HOME}"] .drawer-row-note`),
      ).toHaveText(LINE, { timeout: 30_000 });
      await browserExpect(toggleOf(page)).toHaveText(
        'Saved, not published (1)',
      );
      expect(await rowsOf(page)).toStrictEqual([HOME]);

      await saved(page).locator(`li[data-key="${HOME}"] .drawer-link`).click();
      await browserExpect(red(page)).toHaveText('Undo');
      await red(page).click();

      await browserExpect(saved(page)).toContainText(
        'Nothing waiting to publish',
        { timeout: 30_000 },
      );
      expect(await rowsOf(page)).toStrictEqual([]);
      expect(await saved(page).locator('.drawer-row-note').count()).toBe(0);
      await browserExpect(previewHeading(page)).toHaveText(OTHER_TEXT);
      expect(await fieldOf(page, HOME)).toBe(OTHER_TEXT);
    });
  }, 180_000);

  it('loses its line when it is published', async () => {
    await withEditor(async (page, rig) => {
      await saveHomeAndOpen(page);
      await changeElsewhere(rig.running, rig.remote);
      await browserExpect(
        saved(page).locator(`li[data-key="${HOME}"] .drawer-row-note`),
      ).toHaveText(LINE, { timeout: 30_000 });

      await publishButton(page).click();

      await browserExpect(saved(page)).toContainText(
        'Nothing waiting to publish',
        { timeout: 60_000 },
      );
      expect(await saved(page).locator('.drawer-row-note').count()).toBe(0);
      await browserExpect(previewHeading(page)).toHaveText(SAVED_TEXT, {
        timeout: 60_000,
      });
    });
  }, 240_000);
});
