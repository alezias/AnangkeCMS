// Browser. The content tree of the side panel in the real editor, on the sample site. Every document of the sample is a row
// of the tree; a row of a changed document shows "Unsaved"; and a document opened from the tree stays open when the frame
// moves to a page that does not read it (a document opened from the page's list closes then, as the close test checks).
// The texts are the English ones of cms-editor/src/strings/en.ts; this test does not import cms-editor.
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

/** Moves the frame to a page of the site, and waits for its render to be reported. */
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

/** The row of a document in the content tree. */
function rowOf(page: Page, key: string) {
  return page.locator(`[data-tree-id="document:${key}"]`);
}

describe('the content tree in the editor, on the sample site', () => {
  it('lists every document of the sample, under its collection', async () => {
    await withRig(BUNDLE, async ({ cmsOrigin }) => {
      const context: BrowserContext = await browserOf().newContext();
      try {
        const page = await context.newPage();
        await page.goto(`${cmsOrigin}/editor/`);
        await statusLine(page, /^Page \/ rendered in /).waitFor({
          state: 'attached',
        });
        // The bundle's own answers name the collections and the documents: the tree must show each of them.
        const { names, keys } = await page.evaluate(async () => {
          const schema = (await (await fetch('/api/schema')).json()) as {
            collections: { name: string }[];
            dataCollections?: string[];
          };
          const names = [
            ...schema.collections.map((entry) => entry.name),
            ...(schema.dataCollections ?? []),
          ];
          const keys: string[] = [];
          for (const name of names) {
            const list = (await (
              await fetch(
                `/api/documents?collection=${encodeURIComponent(name)}`,
              )
            ).json()) as { documents: { key: string }[] };
            for (const document of list.documents) keys.push(document.key);
          }
          return { names, keys };
        });
        expect(keys.length).toBeGreaterThan(0);

        await page.getByRole('button', { name: 'All content' }).click();
        // `*` on the first collection opens every collection at once, and each collection's documents are read.
        await page.locator(`[data-tree-id="collection:${names[0]}"]`).focus();
        await page.keyboard.press('*');
        await page.waitForFunction(
          (expected) => {
            const shown = new Set(
              Array.from(
                document.querySelectorAll<HTMLElement>(
                  '[data-tree-id^="document:"]',
                ),
                (row) => row.dataset.treeId,
              ),
            );
            return expected.every((key) => shown.has(`document:${key}`));
          },
          keys,
          { timeout: 30_000 },
        );
        for (const key of keys) {
          await browserExpect(rowOf(page, key)).toBeVisible();
        }
      } finally {
        await context.close();
      }
    });
  }, 180_000);

  it('marks the row of a document whose draft changed as unsaved', async () => {
    await withRig(BUNDLE, async ({ cmsOrigin }) => {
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
        await rowOf(page, POST).click();
        await page
          .getByRole('heading', { name: `Editing ${POST}`, level: 2 })
          .waitFor();
        await browserExpect(
          rowOf(page, POST).locator('[data-badge="unsaved"]'),
        ).toHaveCount(0);

        await page.locator('section.form input').first().fill('Draft title');
        await browserExpect(
          rowOf(page, POST).locator('[data-badge="unsaved"]'),
        ).toHaveText('Unsaved');
      } finally {
        await context.close();
      }
    });
  }, 180_000);

  it('keeps a document opened from the tree open when the frame moves to a page that does not read it', async () => {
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
        // The page reads the post; the tree opens it, and the frame then moves to a page that does not read it.
        await goTo(page, previewOrigin, `/${POST}`);

        await page.getByRole('button', { name: 'All content' }).click();
        await page
          .locator('[data-tree-id="collection:blog"] > .tree-row')
          .click();
        await rowOf(page, POST).click();
        await page
          .getByRole('heading', { name: `Editing ${POST}`, level: 2 })
          .waitFor();

        await goTo(page, previewOrigin, '/faq');
        await browserExpect(
          page.getByRole('heading', { name: `Editing ${POST}`, level: 2 }),
        ).toBeVisible();
        expect(
          await page.getByRole('heading', { name: 'Not on this page' }).count(),
        ).toBe(0);
        expect(pageErrors).toStrictEqual([]);
      } finally {
        await context.close();
      }
    });
  }, 180_000);
});
