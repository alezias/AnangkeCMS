// Browser. The address above the preview and its back arrow, on the sample site: the parts of an address and which of
// them are links, the arrow across two documents with unsaved text and across a reload, an address with no page, and
// where the group sits in a wide and in a narrow window. The texts are the English ones of
// cms-editor/src/strings/en.ts; this test does not import cms-editor.
import {
  type Browser,
  type BrowserContext,
  chromium,
  type Frame,
  type Page,
} from 'playwright';
import { expect as browserExpect } from 'playwright/test';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { renderedAt } from './rendered-at.ts';
import { withRig } from './rig.ts';

const BUNDLE = inject('bundleDir');
const FIRST = 'blog/blog-1';
const SECOND = 'blog/blog-2';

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

/** Moves the frame to a page of the site, and waits for its render to be reported. */
async function goTo(
  page: Page,
  previewOrigin: string,
  path: string,
): Promise<void> {
  await frameOf(page, previewOrigin).evaluate((next) => {
    location.assign(next);
  }, path);
  await renderedAt(page, path).waitFor({ state: 'attached' });
}

/** Runs `check` on a new editor page that has rendered the home page, and asserts that the editor threw nothing. */
async function withEditor(
  check: (page: Page, previewOrigin: string) => Promise<void>,
): Promise<void> {
  await withRig(BUNDLE, async ({ cmsOrigin, previewOrigin }) => {
    const context: BrowserContext = await browserOf().newContext({
      viewport: { width: 1600, height: 900 },
    });
    try {
      const page = await context.newPage();
      const pageErrors: string[] = [];
      page.on('pageerror', (error) => pageErrors.push(error.message));
      await page.goto(`${cmsOrigin}/editor/`);
      await renderedAt(page, '/').waitFor({ state: 'attached' });
      await check(page, previewOrigin);
      expect(pageErrors).toEqual([]);
    } finally {
      await context.close();
    }
  });
}

const trail = (page: Page) => page.locator('nav.page-trail');
const back = (page: Page) =>
  page.getByRole('button', { name: 'Previous page', exact: true });

/** The address as it reads: each part, with what it is. */
async function parts(page: Page): Promise<string[]> {
  return trail(page)
    .locator('.trail-link, .trail-text, .trail-current')
    .evaluateAll((found) =>
      found.map((part) => `${part.textContent}:${part.className.slice(6)}`),
    );
}

/** Opens a document from its row in the list of the page, and types in its title. */
async function editTitle(page: Page, key: string, text: string): Promise<void> {
  await page.locator(`#list-view li[data-key="${key}"] > button`).click();
  const form = page.locator(`section.form[data-document="${key}"]`);
  await form.waitFor();
  await form.locator('input').first().fill(text);
}

/** The boxes of the toolbar: the pane's row, the tools and the group. */
async function toolbar(page: Page) {
  const box = async (selector: string) => {
    const found = await page.locator(selector).boundingBox();
    if (found === null) throw new Error(`no box for ${selector}`);
    return found;
  };
  return {
    row: await box('.preview-tools'),
    tools: await box('.preview-controls'),
    group: await box('.preview-nav'),
  };
}

describe('the address above the preview and its back arrow', () => {
  it('goes back across two documents with unsaved text and over a reload, and follows a link of the address', async () => {
    await withEditor(async (page, previewOrigin) => {
      await browserExpect(trail(page)).toHaveAccessibleName('Page');
      expect(await parts(page)).toEqual(['Home:current']);
      await browserExpect(back(page)).toHaveAttribute('aria-disabled', 'true');

      await goTo(page, previewOrigin, '/blog/blog-1');
      expect(await parts(page)).toEqual([
        'Home:link',
        'blog:link',
        'blog-1:current',
      ]);
      await browserExpect(
        trail(page).locator('[aria-current="page"]'),
      ).toHaveText('blog-1');
      await editTitle(page, FIRST, 'First draft');
      await goTo(page, previewOrigin, '/blog/blog-2');
      await editTitle(page, SECOND, 'Second draft');

      const reloaded = page.waitForEvent('framenavigated', (frame) =>
        frame.url().startsWith(previewOrigin),
      );
      await page.getByRole('button', { name: 'Reload preview' }).click();
      await reloaded;
      await renderedAt(page, '/blog/blog-2').waitFor({ state: 'attached' });

      // By keyboard: the arrow keeps the focus, and the reload before it added no step.
      await back(page).focus();
      await page.keyboard.press('Enter');
      await renderedAt(page, '/blog/blog-1').waitFor({ state: 'attached' });
      await page
        .locator(`section.form[data-document="${SECOND}"]`)
        .waitFor({ state: 'detached' });
      await browserExpect(page.locator('.drawer-unsaved')).toContainText(
        'Unsaved changes (2)',
      );
      await browserExpect(back(page)).toBeFocused();

      await back(page).click();
      await renderedAt(page, '/').waitFor({ state: 'attached' });
      await browserExpect(back(page)).toHaveAttribute('aria-disabled', 'true');

      // A page shown before is a link from below it, and leads where the picker would.
      await goTo(page, previewOrigin, '/blog/blog-1');
      await editTitle(page, FIRST, 'First draft again');
      await trail(page).getByRole('button', { name: 'blog' }).click();
      await renderedAt(page, '/blog').waitFor({ state: 'attached' });
      await page.locator('#list-view').waitFor();
      expect(await parts(page)).toEqual(['Home:link', 'blog:current']);
    });
  }, 180_000);

  it('keeps a document opened from the content tree when the arrow moves the preview', async () => {
    await withEditor(async (page, previewOrigin) => {
      await goTo(page, previewOrigin, '/faq');
      await page.getByRole('tab', { name: 'All site content' }).click();
      await page
        .locator('[data-tree-id="collection:authors"] > .tree-row')
        .click();
      await page
        .locator('[data-tree-id="document:authors/ana-torres"]')
        .click();
      const form = page.locator(
        'section.form[data-document="authors/ana-torres"]',
      );
      await form.waitFor();
      await back(page).click();
      await renderedAt(page, '/').waitFor({ state: 'attached' });
      await browserExpect(form).toBeVisible();
    });
  }, 180_000);

  it('shows an encoded accent decoded on an address with no page, and goes back to the last page', async () => {
    await withEditor(async (page, previewOrigin) => {
      await goTo(page, previewOrigin, '/faq');
      await frameOf(page, previewOrigin).evaluate(() => {
        location.assign('/blog/caf%C3%A9');
      });
      await browserExpect(trail(page).locator('.trail-current')).toHaveText(
        'café',
      );
      await back(page).click();
      await renderedAt(page, '/faq').waitFor({ state: 'attached' });
    });
  }, 180_000);

  it('centres the group, moves it right when the pane is narrow, and cuts the middle of a long address first', async () => {
    await withEditor(async (page, previewOrigin) => {
      await goTo(page, previewOrigin, '/faq');
      const wide = await toolbar(page);
      const middle = (box: { x: number; width: number }) =>
        box.x + box.width / 2;
      expect(Math.abs(middle(wide.group) - middle(wide.row))).toBeLessThan(2);

      await page.setViewportSize({ width: 1180, height: 900 });
      await frameOf(page, previewOrigin).evaluate(() => {
        location.assign(
          '/blog/a-rather-long-part-of-an-address/and-another-long-part/the-last-part-of-this-long-address',
        );
      });
      await browserExpect(trail(page).locator('.trail-current')).toHaveText(
        'the-last-part-of-this-long-address',
      );
      const narrow = await toolbar(page);
      expect(middle(narrow.group)).toBeGreaterThan(middle(narrow.row));
      expect(narrow.group.x).toBeGreaterThanOrEqual(
        narrow.tools.x + narrow.tools.width,
      );
      expect(narrow.group.x + narrow.group.width).toBeLessThanOrEqual(
        narrow.row.x + narrow.row.width + 0.5,
      );
      // One row still: the address gave way, not the toolbar.
      expect(narrow.row.height).toBeLessThan(48);
      const shown = await trail(page).evaluate((nav) => {
        const width = (selector: string) => {
          const part = nav.querySelector(selector);
          if (part === null) throw new Error(`no ${selector}`);
          return {
            shown: part.clientWidth,
            whole: part.scrollWidth,
            right: part.getBoundingClientRect().right,
          };
        };
        return {
          home: width('.trail-first > *'),
          middle: width('.trail-middle'),
          last: width('.trail-last'),
          right: nav.getBoundingClientRect().right,
        };
      });
      expect(shown.middle.shown).toBeLessThan(shown.middle.whole);
      expect(shown.last.shown).toBeGreaterThan(40);
      expect(shown.last.right).toBeLessThanOrEqual(shown.right + 0.5);
    });
  }, 180_000);
});
