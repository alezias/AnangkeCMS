// Browser. Ctrl+S in a number box saves the number typed in it, not the number it held before: a partly typed number is written
// when the box loses the focus, so the shortcut blurs the box first. The focus is back in the box once the save is done, and
// the server then holds the typed number. The texts are the English ones of cms-editor/src/strings/en.ts; this test does not import cms-editor
// (a cms-server test never does).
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
const KEY = 'partners/atlas';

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

/** The status line of the footer whose text matches (its `ok` level). */
function statusLine(page: Page, text: RegExp) {
  return page.locator('footer p[data-level="ok"]').filter({ hasText: text });
}

/** The row of a field of the open form, by the start of its label. */
function fieldRow(page: Page, label: RegExp) {
  return page
    .locator('section.form .field')
    .filter({ has: page.locator('.label', { hasText: label }) });
}

/** Opens the editor and a document of the content tree, by its collection and key. */
async function openFromTree(
  page: Page,
  cmsOrigin: string,
  collection: string,
  key: string,
): Promise<void> {
  await page.goto(`${cmsOrigin}/editor/`);
  await statusLine(page, /^Page \/ rendered in /).waitFor({
    state: 'attached',
  });
  await page.getByRole('tab', { name: 'All site content' }).click();
  await page
    .locator(`[data-tree-id="collection:${collection}"] > .tree-row`)
    .click();
  await page.locator(`[data-tree-id="document:${key}"]`).click();
  await page.locator(`section.form[data-document="${key}"]`).waitFor();
}

/** The `order` the server holds for the document: what the last save wrote. */
function savedOrder(page: Page, key: string): Promise<unknown> {
  return page.evaluate(async (documentKey: string) => {
    const answer = await fetch(
      `/api/documents?key=${encodeURIComponent(documentKey)}`,
    );
    const body: { value?: { order?: unknown } } = await answer.json();
    return body.value?.order;
  }, key);
}

describe('Ctrl+S from a number box', () => {
  it('saves the number typed in the box, and keeps the focus in the box', async () => {
    await withRig(BUNDLE, async ({ cmsOrigin }) => {
      const context: BrowserContext = await browserOf().newContext();
      try {
        const page = await context.newPage();
        await openFromTree(page, cmsOrigin, 'partners', KEY);
        const order = fieldRow(page, /^Order/).locator('input');
        await order.focus();
        await order.press('Control+a');
        await page.keyboard.type('42');
        await page.keyboard.press('ControlOrMeta+s');
        // The saved drawer counts the document once the save is accepted; the focus and the saved number are read after it.
        await page.locator('.save-bar .drawer-saved .drawer-toggle').waitFor();
        await browserExpect(order).toBeFocused();
        await browserExpect(order).toHaveValue('42');
        expect(await savedOrder(page, KEY)).toBe(42);
      } finally {
        await context.close();
      }
    });
  }, 180_000);

  it('writes a complete number as it is typed, so the field shows its change before the box loses the focus', async () => {
    await withRig(BUNDLE, async ({ cmsOrigin }) => {
      const context: BrowserContext = await browserOf().newContext();
      try {
        const page = await context.newPage();
        await openFromTree(page, cmsOrigin, 'partners', KEY);
        const order = fieldRow(page, /^Order/).locator('input');
        await order.focus();
        await order.press('Control+a');
        await page.keyboard.type('42');
        // The Undo button of a field shows once its draft holds a change; the box still has the focus.
        await browserExpect(
          fieldRow(page, /^Order/).locator('button.undo'),
        ).toBeVisible();
        await browserExpect(order).toBeFocused();
      } finally {
        await context.close();
      }
    });
  }, 180_000);

  it('types a negative decimal over a saved zero, so the box reads -0.5', async () => {
    await withRig(BUNDLE, async ({ cmsOrigin }) => {
      const context: BrowserContext = await browserOf().newContext();
      try {
        const page = await context.newPage();
        await openFromTree(page, cmsOrigin, 'partners', KEY);
        const order = fieldRow(page, /^Order/).locator('input');
        await order.focus();
        await order.press('Control+a');
        await page.keyboard.type('0');
        await page.keyboard.press('ControlOrMeta+s');
        await page.locator('.save-bar .drawer-saved .drawer-toggle').waitFor();
        await browserExpect(order).toBeFocused();
        await order.press('Control+a');
        await page.keyboard.type('-0.5');
        await browserExpect(order).toHaveValue('-0.5');
        await browserExpect(order).toBeFocused();
      } finally {
        await context.close();
      }
    });
  }, 180_000);
});
