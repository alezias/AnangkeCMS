// Browser. Visible drafts in the real editor, on the sample site: the amber dot on a changed field, its container and its rows,
// the counts on Save and in the header, a change typed back that leaves no draft in storage, Discard changes with its Undo,
// and a partly typed number that survives a change of another field. The texts are the English ones of
// cms-editor/src/strings/en.ts; this test does not import cms-editor (a cms-server test never does).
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
function statusLine(page: Page, text: string | RegExp) {
  return page.locator('footer p[data-level="ok"]').filter({ hasText: text });
}

/** The frame on the preview origin, whatever its path is now. */
function frameOf(page: Page, previewOrigin: string): Frame {
  const frame = page
    .frames()
    .find((item) => item.url().startsWith(previewOrigin));
  if (frame === undefined) throw new Error('no preview frame');
  return frame;
}

/** The localStorage keys of the editor's drafts. */
function draftKeys(page: Page): Promise<string[]> {
  return page.evaluate(() =>
    Object.keys(localStorage).filter((key) => key.startsWith('avc:v1:')),
  );
}

/** The row of a document in the content tree. */
function rowOf(page: Page, key: string) {
  return page.locator(`[data-tree-id="document:${key}"]`);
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
  await page.getByRole('tab', { name: 'All content' }).click();
  await page
    .locator(`[data-tree-id="collection:${collection}"] > .tree-row`)
    .click();
  await rowOf(page, key).click();
  await page.locator(`section.form[data-document="${key}"]`).waitFor();
}

const POST = 'blog/blog-1';

describe('visible drafts, on the sample site', () => {
  it('marks a changed field, its rows and the counts, and takes every mark and the stored draft away when it is typed back', async () => {
    await withRig(BUNDLE, async ({ cmsOrigin, previewOrigin }) => {
      const context: BrowserContext = await browserOf().newContext();
      try {
        const page = await context.newPage();
        await page.goto(`${cmsOrigin}/editor/`);
        await statusLine(page, /^Page \/ rendered in /).waitFor({
          state: 'attached',
        });
        await frameOf(page, previewOrigin).evaluate(() => {
          location.assign('/blog/blog-1');
        });
        await statusLine(page, /^Page \/blog\/blog-1 rendered in /).waitFor({
          state: 'attached',
        });
        // The page's own row is in This page; the changed document is listed again under Unsaved changes, where its dot is the same.
        const row = page.locator(
          `aside section[aria-labelledby="list-group-this-page"] li[data-key="${POST}"]`,
        );
        await row.getByRole('button').first().click();
        await page.locator(`section.form[data-document="${POST}"]`).waitFor();
        // The open row says it is the current one, and nothing is marked yet.
        await browserExpect(row.locator('button').first()).toHaveAttribute(
          'aria-current',
          'true',
        );
        const save = page.locator('.save-actions > button').first();
        await browserExpect(save).toHaveText('Save');
        await browserExpect(page.locator('.draft-dot')).toHaveCount(0);
        expect(await draftKeys(page)).toEqual([]);

        const title = fieldRow(page, /^Title/).locator('input');
        const original = await title.inputValue();
        const trail = () =>
          page.evaluate(() => ({
            list: document
              .querySelector('nav.breadcrumbs ol')
              ?.getBoundingClientRect().height,
            nav: document
              .querySelector('nav.breadcrumbs')
              ?.getBoundingClientRect().height,
          }));
        const before = await trail();
        await title.fill(`${original}!`);
        const mark = fieldRow(page, /^Title/).locator('label .draft-dot');
        await browserExpect(mark).toHaveCount(1);
        await browserExpect(mark).toHaveAttribute(
          'aria-label',
          'unsaved changes',
        );
        await browserExpect(row.locator('.draft-dot')).toHaveCount(1);
        await browserExpect(
          page.locator(
            `aside section[aria-labelledby="list-group-unsaved"] li[data-key="${POST}"] .draft-dot`,
          ),
        ).toHaveCount(1);
        await browserExpect(save).toHaveText('Save (1)');
        await browserExpect(page.locator('.draft-count')).toHaveText(
          '1 changed document',
        );
        // The label keeps its text, so the field keeps its name.
        await browserExpect(
          fieldRow(page, /^Title/).locator('.label'),
        ).not.toContainText('unsaved changes');
        await page.waitForFunction(
          () =>
            Object.keys(localStorage).some((key) =>
              key.endsWith(':blog/blog-1'),
            ),
          undefined,
          { timeout: 10_000 },
        );

        // The marks and the focus moving over the form and the buttons never change the height of the breadcrumb trail.
        await page.keyboard.press('Tab');
        await page.keyboard.press('Shift+Tab');
        await page.getByRole('button', { name: 'Discard changes' }).focus();
        await title.focus();
        expect(await trail()).toEqual(before);

        // Typed back: no dot, no count, and no draft in the page's storage (after the pause that would have written it).
        await title.fill(original);
        await browserExpect(page.locator('.draft-dot')).toHaveCount(0);
        await browserExpect(save).toHaveText('Save');
        await browserExpect(page.locator('.draft-count')).toHaveCount(0);
        await page.waitForTimeout(900);
        expect(await draftKeys(page)).toEqual([]);
      } finally {
        await context.close();
      }
    });
  }, 180_000);

  it('marks the containers above a changed field, and the field of a closed group when it is opened', async () => {
    await withRig(BUNDLE, async ({ cmsOrigin }) => {
      const context: BrowserContext = await browserOf().newContext();
      try {
        const page = await context.newPage();
        await openFromTree(page, cmsOrigin, 'homepage', 'homepage/-index');
        // The first field that sits inside a group: the group is collapsed and its summary carries the dot.
        const group = page.locator('section.form details').first();
        const summary = group.locator(':scope > summary');
        const inner = group.locator('input[type="text"]').first();
        await group.evaluate((element) => {
          (element as HTMLDetailsElement).open = true;
        });
        await inner.fill(`${await inner.inputValue()}!`);
        await group.evaluate((element) => {
          (element as HTMLDetailsElement).open = false;
        });
        await browserExpect(summary.locator('.draft-dot')).toBeVisible();
        await group.evaluate((element) => {
          (element as HTMLDetailsElement).open = true;
        });
        // An open group shows the dots of its own fields, so its own is not drawn.
        await browserExpect(summary.locator('.draft-dot')).toBeHidden();
        await browserExpect(
          group.locator('label .draft-dot').first(),
        ).toBeVisible();
      } finally {
        await context.close();
      }
    });
  }, 180_000);

  it('discards the open document, and gives the exact draft back on Undo, but not after five seconds', async () => {
    await withRig(BUNDLE, async ({ cmsOrigin }) => {
      const context: BrowserContext = await browserOf().newContext();
      try {
        const page = await context.newPage();
        await openFromTree(page, cmsOrigin, 'blog', POST);
        const discard = page.getByRole('button', { name: 'Discard changes' });
        // Nothing has changed: the button says no, and why.
        await browserExpect(discard).toHaveAttribute('aria-disabled', 'true');
        await browserExpect(page.locator('#discard-reason')).toHaveText(
          'Nothing has changed in this document.',
        );
        const title = fieldRow(page, /^Title/).locator('input');
        const original = await title.inputValue();
        await title.fill(`${original} edited`);
        await browserExpect(discard).toHaveAttribute('aria-disabled', 'false');
        await browserExpect(page.locator('#discard-reason')).toHaveCount(0);
        await page.waitForFunction(
          () =>
            Object.keys(localStorage).some((key) =>
              key.endsWith(':blog/blog-1'),
            ),
          undefined,
          { timeout: 10_000 },
        );
        const stored = await page.evaluate(
          () =>
            Object.entries(localStorage).find(([key]) =>
              key.endsWith(':blog/blog-1'),
            )?.[1] ?? null,
        );

        await discard.click();
        await browserExpect(title).toHaveValue(original);
        await browserExpect(page.locator('.draft-dot')).toHaveCount(0);
        expect(await draftKeys(page)).toEqual([]);
        const line = page.locator('p.action-line');
        await browserExpect(line).toHaveText('Changes discarded. Undo');
        await browserExpect(discard).toHaveAttribute('aria-disabled', 'true');

        // Undo: the draft is back in the form, in storage and in the counts, and the text of the stored draft is the same.
        await line.getByRole('button', { name: 'Undo' }).click();
        await browserExpect(title).toHaveValue(`${original} edited`);
        await browserExpect(
          page.locator('.save-actions > button').first(),
        ).toHaveText('Save (1)');
        await page.waitForFunction(
          () =>
            Object.keys(localStorage).some((key) =>
              key.endsWith(':blog/blog-1'),
            ),
          undefined,
          { timeout: 10_000 },
        );
        expect(
          await page.evaluate(
            () =>
              Object.entries(localStorage).find(([key]) =>
                key.endsWith(':blog/blog-1'),
              )?.[1] ?? null,
          ),
        ).toBe(stored);
        // Focus is on Discard changes again, with a visible ring.
        expect(
          await page.evaluate(() => document.activeElement?.textContent),
        ).toBe('Discard changes');

        // After five seconds the offer is gone, and nothing comes back.
        await discard.click();
        await browserExpect(title).toHaveValue(original);
        await browserExpect(
          line.getByRole('button', { name: 'Undo' }),
        ).toBeVisible();
        await page.waitForTimeout(5200);
        await browserExpect(
          line.getByRole('button', { name: 'Undo' }),
        ).toHaveCount(0);
        await browserExpect(title).toHaveValue(original);
        expect(await draftKeys(page)).toEqual([]);
      } finally {
        await context.close();
      }
    });
  }, 180_000);

  it('takes the error of a refused save off the document it discards, and Undo brings the edits back', async () => {
    await withRig(BUNDLE, async ({ cmsOrigin }) => {
      const context: BrowserContext = await browserOf().newContext();
      try {
        const page = await context.newPage();
        await openFromTree(page, cmsOrigin, 'blog', POST);
        // The server refuses the save of this document: the refusal is in the bar until the document is discarded.
        await page.route('**/api/changes', async (route) => {
          if (route.request().method() !== 'PUT') return route.continue();
          return route.fulfill({
            status: 422,
            json: {
              error: 'invalid',
              errors: [
                {
                  key: 'blog/blog-1',
                  path: ['title'],
                  message: 'Too long',
                },
              ],
            },
          });
        });
        const title = fieldRow(page, /^Title/).locator('input');
        const original = await title.inputValue();
        await title.fill(`${original} edited`);
        await page.locator('.save-actions > button').first().click();
        const refusal = page.locator('.bar-messages [role="alert"]');
        await browserExpect(refusal).toHaveText('blog/blog-1: title: Too long');

        await page.getByRole('button', { name: 'Discard changes' }).click();
        await browserExpect(page.locator('.bar-messages')).toHaveCount(0);
        const line = page.locator('p.action-line');
        await browserExpect(line).toHaveText('Changes discarded. Undo');
        await line.getByRole('button', { name: 'Undo' }).click();
        await browserExpect(title).toHaveValue(`${original} edited`);
      } finally {
        await context.close();
      }
    });
  }, 180_000);

  it('keeps the text of a partly typed number while another field changes', async () => {
    await withRig(BUNDLE, async ({ cmsOrigin }) => {
      const context: BrowserContext = await browserOf().newContext();
      try {
        const page = await context.newPage();
        await openFromTree(page, cmsOrigin, 'partners', 'partners/atlas');
        const order = fieldRow(page, /^Order/).locator('input');
        await order.focus();
        await order.press('Control+a');
        await page.keyboard.type('1.');
        // Another field changes while the number is still being typed (as the preview's click or a restored draft would).
        await page.evaluate(() => {
          const other = document.querySelector<HTMLInputElement>(
            'section.form .field input[type="text"]',
          );
          if (other === null) throw new Error('no text field');
          other.value = `${other.value}!`;
          other.dispatchEvent(new Event('input', { bubbles: true }));
        });
        await page.waitForTimeout(300);
        // The browser reports "1" for the text "1.", so the text is checked by typing on: it goes on from "1.", not from "1".
        await page.keyboard.type('5');
        await browserExpect(order).toHaveValue('1.5');
      } finally {
        await context.close();
      }
    });
  }, 180_000);
});
