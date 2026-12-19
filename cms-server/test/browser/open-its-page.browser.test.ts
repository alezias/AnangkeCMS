// Browser. "Open its page" on a document row of the content tree, in the real editor on the sample site. The site config
// gives the blog collection a permalink, so each post row has the button and the frame lands on the post's page. A
// collection without a permalink has no button. The texts are the English ones of cms-editor/src/strings/en.ts; this test
// does not import cms-editor.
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
const POST = 'blog/blog-1';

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

/** The row of a document in the content tree. */
function rowOf(page: Page, key: string) {
  return page.locator(`[data-tree-id="document:${key}"]`);
}

describe('"Open its page" in the editor, on the sample site', () => {
  it('loads the page of a post in the frame, and leaves the form closed', async () => {
    await withRig(BUNDLE, async ({ cmsOrigin, previewOrigin }) => {
      const context: BrowserContext = await browserOf().newContext();
      try {
        const page = await context.newPage();
        await page.goto(`${cmsOrigin}/editor/`);
        await statusLine(page, /^Page \/ rendered in /).waitFor({
          state: 'attached',
        });
        await page.getByRole('button', { name: 'All content' }).click();
        await page
          .locator('[data-tree-id="collection:blog"] > .tree-row')
          .click();
        await rowOf(page, POST)
          .getByRole('button', { name: 'Open its page' })
          .click();

        await frameOf(page, previewOrigin).waitForURL(`**/${POST}`);
        await statusLine(
          page,
          new RegExp(`^Page /${POST} rendered in `),
        ).waitFor({ state: 'attached' });
        expect(
          await page
            .getByRole('heading', { name: `Editing ${POST}`, level: 2 })
            .count(),
        ).toBe(0);
      } finally {
        await context.close();
      }
    });
  }, 180_000);

  it('shows the button only on the documents of the collection with a permalink', async () => {
    await withRig(BUNDLE, async ({ cmsOrigin }) => {
      const context: BrowserContext = await browserOf().newContext();
      try {
        const page = await context.newPage();
        await page.goto(`${cmsOrigin}/editor/`);
        await statusLine(page, /^Page \/ rendered in /).waitFor({
          state: 'attached',
        });
        await page.getByRole('button', { name: 'All content' }).click();
        // `*` on the first collection opens every collection at once.
        await page.locator('[data-tree-id^="collection:"]').first().focus();
        await page.keyboard.press('*');
        await rowOf(page, POST).waitFor();
        // Every row has loaded when none says "Loading…".
        await browserExpect(
          page.locator('#content-tree-body'),
        ).not.toContainText('Loading…');
        const rows = await page
          .locator('[data-tree-id^="document:"]')
          .evaluateAll((items) =>
            items.map((item) => ({
              id: (item as HTMLElement).dataset.treeId ?? '',
              button: item.querySelector('.tree-open-page') !== null,
            })),
          );
        const blog = rows.filter((row) => row.id.startsWith('document:blog/'));
        const others = rows.filter(
          (row) => !row.id.startsWith('document:blog/'),
        );
        expect(blog.length).toBeGreaterThan(0);
        expect(others.length).toBeGreaterThan(0);
        expect(blog.every((row) => row.button)).toBe(true);
        expect(others.some((row) => row.button)).toBe(false);
      } finally {
        await context.close();
      }
    });
  }, 180_000);
});
