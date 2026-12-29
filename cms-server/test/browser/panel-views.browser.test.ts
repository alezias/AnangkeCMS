// Browser. The panel shows the list or the document, never both: no document open is two tabs and no form; a document opened
// from either tab, the tree or a click in the preview replaces the list with a back button, the breadcrumbs and the form,
// whose first field is in view without scrolling at 1440x900 and 1024x768, in English and in Spanish; Back closes it, keeps
// its draft and returns the focus to its row (or else to the tab); the tabs work by keyboard. The texts are those of
// cms-editor/src/strings/en.ts and es.ts; this test does not import cms-editor (a cms-server test never does).
import {
  type Browser,
  type BrowserContext,
  chromium,
  type Frame,
  type Page,
} from 'playwright';
import { expect as browserExpect } from 'playwright/test';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { waitForChoice } from './clicks-choice.ts';
import { clickInFrame } from './frame-click.ts';
import { withRig } from './rig.ts';

const BUNDLE = inject('bundleDir');
const HOME = 'homepage/-index';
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

/** The editor, with its first render done: the home page's documents are listed. */
async function openEditor(page: Page, cmsOrigin: string): Promise<void> {
  await page.goto(`${cmsOrigin}/editor/`);
  await page.locator(`#list-panel-page li[data-key="${HOME}"]`).waitFor();
}

const rowOf = (page: Page, key: string) =>
  page.locator(`#list-panel-page li[data-key="${key}"] > button`).first();

const formOf = (page: Page, key: string) =>
  page.locator(`section.form[data-document="${key}"]`);

/**
 * Where the first field of the open form is, against the pane that scrolls and the window: it is in view without any
 * scrolling when it sits inside both, with the pane at its top and nothing drawn over its middle.
 */
async function firstFieldPlace(page: Page) {
  return page.evaluate(() => {
    const pane = document.querySelector('.pane-scroll');
    const field = document.querySelector('section.form .field');
    if (pane === null || field === null) throw new Error('no pane or field');
    const box = field.getBoundingClientRect();
    const view = pane.getBoundingClientRect();
    const middle = document.elementFromPoint(
      box.left + box.width / 2,
      box.top + Math.min(box.height / 2, 12),
    );
    return {
      scrollTop: pane.scrollTop,
      top: box.top,
      bottom: box.bottom,
      paneTop: view.top,
      paneBottom: Math.min(view.bottom, window.innerHeight),
      covered: middle === null || !field.contains(middle),
    };
  });
}

describe('the panel views, on the sample site', () => {
  it.each([
    { locale: 'en-US', width: 1440, height: 900 },
    { locale: 'en-US', width: 1024, height: 768 },
    { locale: 'es-ES', width: 1440, height: 900 },
    { locale: 'es-ES', width: 1024, height: 768 },
  ])(
    'shows the first field of the home document without scrolling: $locale at $width x $height',
    async ({ locale, width, height }) => {
      await withRig(BUNDLE, async ({ cmsOrigin }) => {
        const context: BrowserContext = await browserOf().newContext({
          locale,
          viewport: { width, height },
        });
        try {
          const page = await context.newPage();
          const pageErrors: string[] = [];
          page.on('pageerror', (error) => pageErrors.push(error.message));
          await openEditor(page, cmsOrigin);
          await rowOf(page, HOME).click();
          await formOf(page, HOME).waitFor();
          await browserExpect(page.locator('#list-view')).toBeHidden();
          const place = await firstFieldPlace(page);
          expect(place.scrollTop).toBe(0);
          expect(place.top).toBeGreaterThanOrEqual(place.paneTop);
          expect(place.bottom).toBeLessThanOrEqual(place.paneBottom);
          expect(place.covered).toBe(false);
          expect(pageErrors).toEqual([]);
        } finally {
          await context.close();
        }
      });
    },
    180_000,
  );

  it('shows two tabs and no form with no document open, and moves between the tabs by keyboard', async () => {
    await withRig(BUNDLE, async ({ cmsOrigin }) => {
      const context: BrowserContext = await browserOf().newContext();
      try {
        const page = await context.newPage();
        await openEditor(page, cmsOrigin);
        const tabs = page.getByRole('tab');
        // By page is first and the one chosen, All site content second; the page's name is on the picker's button.
        await browserExpect(tabs).toHaveText(['By page', 'All site content']);
        await browserExpect(page.locator('.page-button')).toHaveText('Home');
        await browserExpect(tabs.nth(0)).toHaveAttribute(
          'aria-selected',
          'true',
        );
        await browserExpect(page.locator('section.form')).toHaveCount(0);
        await browserExpect(page.locator('.panel-back')).toHaveCount(0);
        await tabs.first().focus();
        await page.keyboard.press('ArrowRight');
        await browserExpect(tabs.nth(1)).toBeFocused();
        await browserExpect(tabs.nth(1)).toHaveAttribute(
          'aria-selected',
          'true',
        );
        await browserExpect(page.locator('#list-panel-page')).toBeHidden();
        await browserExpect(
          page.locator('[data-tree-id="collection:blog"]'),
        ).toBeVisible();
        await page.keyboard.press('ArrowRight');
        await browserExpect(tabs.first()).toBeFocused();
        await page.keyboard.press('End');
        await browserExpect(tabs.nth(1)).toBeFocused();
        await page.keyboard.press('Home');
        await browserExpect(tabs.first()).toBeFocused();
        await browserExpect(page.locator('#list-panel-page')).toBeVisible();
      } finally {
        await context.close();
      }
    });
  }, 180_000);

  it('opens a document into the document view with its heading focused, and Back closes it, keeps the draft and focuses its row', async () => {
    await withRig(BUNDLE, async ({ cmsOrigin }) => {
      const context: BrowserContext = await browserOf().newContext();
      try {
        const page = await context.newPage();
        const pageErrors: string[] = [];
        page.on('pageerror', (error) => pageErrors.push(error.message));
        await openEditor(page, cmsOrigin);
        await rowOf(page, HOME).click();
        await formOf(page, HOME).waitFor();
        // The document view: Back on the top line, with a trail that is empty until a field takes the focus, then the form
        // with its heading focused.
        const back = page.locator('.panel-back');
        await browserExpect(back).toHaveText('By page');
        await browserExpect(back).toHaveAttribute(
          'aria-label',
          'Back to By page',
        );
        await browserExpect(page.locator('.breadcrumbs')).toHaveCount(1);
        await browserExpect(page.locator('.breadcrumbs li')).toHaveCount(0);
        await browserExpect(
          formOf(page, HOME).locator('[data-document-heading]'),
        ).toBeFocused();
        // The header and the save area show in both views.
        await browserExpect(page.locator('.editor-header h1')).toBeVisible();
        await browserExpect(page.locator('.save-actions')).toBeVisible();
        const input = formOf(page, HOME).locator('input[type="text"]').first();
        const original = await input.inputValue();
        await input.fill(`${original} edited`);
        await browserExpect(
          page.locator('.drawer-unsaved .drawer-toggle'),
        ).toHaveText('Unsaved changes (1)');
        await back.click();
        await formOf(page, HOME).waitFor({ state: 'detached' });
        await browserExpect(page.locator('#list-view')).toBeVisible();
        await browserExpect(page.locator('section.form')).toHaveCount(0);
        await browserExpect(rowOf(page, HOME)).toBeFocused();
        // The draft is kept: the count stays, and the document opens again with the edited text.
        await browserExpect(
          page.locator('.drawer-unsaved .drawer-toggle'),
        ).toHaveText('Unsaved changes (1)');
        await rowOf(page, HOME).click();
        await browserExpect(
          formOf(page, HOME).locator('input[type="text"]').first(),
        ).toHaveValue(`${original} edited`);
        expect(pageErrors).toEqual([]);
      } finally {
        await context.close();
      }
    });
  }, 180_000);

  it('opens a document from All site content, goes back to that tab and focuses the tree row, and keeps the tab chosen', async () => {
    await withRig(BUNDLE, async ({ cmsOrigin }) => {
      const context: BrowserContext = await browserOf().newContext();
      try {
        const page = await context.newPage();
        await openEditor(page, cmsOrigin);
        await page.getByRole('tab', { name: 'All site content' }).click();
        // An author has no page of its own, so the preview, and with it the list by page, stays on Home.
        await page
          .locator('[data-tree-id="collection:authors"] > .tree-row')
          .click();
        await page.locator(`[data-tree-id="document:${AUTHOR}"]`).click();
        await formOf(page, AUTHOR).waitFor();
        const back = page.locator('.panel-back');
        await browserExpect(back).toHaveText('All site content');
        await back.click();
        await formOf(page, AUTHOR).waitFor({ state: 'detached' });
        await browserExpect(
          page.getByRole('tab', { name: 'All site content' }),
        ).toHaveAttribute('aria-selected', 'true');
        // The focus lands in an effect after the view is drawn, so it is waited for, not read at once.
        await browserExpect(
          page.locator(`[data-tree-id="document:${AUTHOR}"]`),
        ).toBeFocused();
        // The tab chosen is kept: a document of the page list comes back to the tree's tab too.
        await page.getByRole('tab', { name: 'By page' }).click();
        await rowOf(page, HOME).click();
        await formOf(page, HOME).waitFor();
        await browserExpect(back).toHaveText('By page');
      } finally {
        await context.close();
      }
    });
  }, 180_000);

  it('shows the document view for a click in the preview, and Back then focuses the tab, as no row opened the document', async () => {
    await withRig(BUNDLE, async ({ cmsOrigin, previewOrigin }) => {
      const context: BrowserContext = await browserOf().newContext();
      try {
        const page = await context.newPage();
        await openEditor(page, cmsOrigin);
        await waitForChoice(page, 'Edit');
        const frame = frameOf(page, previewOrigin);
        const heading = frame.locator('h1').first();
        await heading.waitFor();
        await clickInFrame(page, heading);
        await page.locator('section.form[data-document]').waitFor();
        await browserExpect(page.locator('#list-view')).toBeHidden();
        await browserExpect(page.locator('.panel-back')).toBeVisible();
        await browserExpect(page.locator('.panel-back')).toHaveText('By page');
        await page.locator('.panel-back').click();
        await page.locator('section.form').waitFor({ state: 'detached' });
        await browserExpect(
          page.getByRole('tab', { name: 'By page' }),
        ).toBeFocused();
      } finally {
        await context.close();
      }
    });
  }, 180_000);
});
