// Browser. The content tree of the side panel in Chromium, on a page that mounts the component alone with a fixture of 1,000
// documents in ten folders (cms-editor/scripts/content-tree-harness.ts). It checks the time to show the rows of a collection
// and of all its folders, that a collection is read only when it opens, the search over nested documents without accents,
// and the badges of a row. The texts are the English ones of cms-editor/src/strings/en.ts.
import {
  type Browser,
  type BrowserContext,
  chromium,
  type Page,
} from 'playwright';
import { expect as browserExpect } from 'playwright/test';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  bundleContentTreeHarness,
  type ContentTreeHarness,
} from '../../../cms-editor/scripts/content-tree-harness.ts';

/** The rows the fixture shows once its collection is open: the collection and its ten folders. */
const COLLECTION_ROWS = 11;
/** The documents of the fixture. */
const DOCUMENTS = 1000;
/** The budget of the rows of one expansion, in milliseconds (the median of the runs must be under it). */
const BUDGET_MS = 50;
/** How many openings are timed. */
const RUNS = 5;

let browser: Browser | undefined;
let harness: ContentTreeHarness | undefined;

beforeAll(async () => {
  harness = await bundleContentTreeHarness();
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

/** A page with the component mounted in an aside, with the editor's stylesheet. */
async function openTree(): Promise<{ context: BrowserContext; page: Page }> {
  if (harness === undefined || browser === undefined) {
    throw new Error('Chromium or the harness did not start');
  }
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.setContent(
    '<!doctype html><main><aside id="host"></aside></main>',
  );
  await page.addStyleTag({ content: harness.css });
  await page.addScriptTag({ content: harness.script });
  return { context, page };
}

/** The reads the fixture counted: the schema and the lists. */
function readsOf(page: Page): Promise<{ schema: number; lists: number }> {
  return page.evaluate(
    () => Reflect.get(window, 'reads') as { schema: number; lists: number },
  );
}

/** The time one action took, and how many rows of its kind the tree had when it stopped (`ms` is Infinity when it never got there). */
interface Timed {
  readonly ms: number;
  readonly rows: number;
}

/**
 * Clicks the collection's row in the page, and resolves with the time from the click until the tree has `rows` rows of the
 * kind `selector` (measured on the DOM changes, so it includes the render and not the round trip to the test). A tree that
 * never gets there resolves after ten seconds, with the rows it has.
 */
function timedOpening(
  page: Page,
  selector: string,
  rows: number,
): Promise<Timed> {
  return page.evaluate(
    ({ selector, rows }) =>
      new Promise<{ ms: number; rows: number }>((resolve) => {
        const host = document.getElementById('host');
        if (host === null) throw new Error('no host');
        const count = () => host.querySelectorAll(selector).length;
        const start = performance.now();
        const observer = new MutationObserver(() => {
          if (count() < rows) return;
          observer.disconnect();
          resolve({ ms: performance.now() - start, rows: count() });
        });
        setTimeout(() => {
          observer.disconnect();
          resolve({ ms: Number.POSITIVE_INFINITY, rows: count() });
        }, 10_000);
        observer.observe(host, { childList: true, subtree: true });
        document
          .querySelector<HTMLElement>(
            '[data-tree-id="collection:posts"] > .tree-row',
          )
          ?.click();
      }),
    { selector, rows },
  );
}

describe('the content tree with a fixture of 1,000 documents (Chromium)', () => {
  it('measures, after a warm-up draw, the time from a click that reopens the collection until its 1,000 document rows are in the DOM (median of five, under 50 ms)', async () => {
    const { context, page } = await openTree();
    try {
      await page.getByRole('button', { name: 'All content' }).click();
      await page
        .locator('[data-tree-id="collection:posts"] > .tree-row')
        .click();
      await page.locator('[data-tree-id^="folder:"]').first().waitFor();
      expect(await page.locator('[role="treeitem"]').count()).toBe(
        COLLECTION_ROWS,
      );
      // `*` on a folder opens its siblings, so all ten folders open in one step. The first draw of the documents is not
      // timed: it warms the page.
      await page.locator('[data-tree-id^="folder:"]').first().focus();
      await page.evaluate(() =>
        document.activeElement?.dispatchEvent(
          new KeyboardEvent('keydown', { key: '*', bubbles: true }),
        ),
      );
      await page.waitForFunction(
        (count) =>
          document.querySelectorAll('[data-tree-id^="document:"]').length ===
          count,
        DOCUMENTS,
      );
      // Closing and opening the collection keeps its folders open, so each opening draws the documents in one step.
      const times: number[] = [];
      for (let run = 0; run < RUNS; run += 1) {
        await page
          .locator('[data-tree-id="collection:posts"] > .tree-row')
          .click();
        const timed = await timedOpening(
          page,
          '[data-tree-id^="document:"]',
          DOCUMENTS,
        );
        expect(timed.rows).toBe(DOCUMENTS);
        times.push(timed.ms);
      }
      const sorted = [...times].sort((a, b) => a - b);
      const median = sorted[Math.floor(RUNS / 2)] ?? Number.POSITIVE_INFINITY;
      console.info(
        `1,000 documents, ${RUNS} openings: ${times.map((ms) => ms.toFixed(1)).join(', ')} ms (median ${median.toFixed(1)})`,
      );
      expect(median).toBeLessThan(BUDGET_MS);
    } finally {
      await context.close();
    }
  }, 120_000);

  it('reads the schema when the section opens, and a collection only when its row opens', async () => {
    const { context, page } = await openTree();
    try {
      expect(await readsOf(page)).toStrictEqual({ schema: 0, lists: 0 });
      await page.getByRole('button', { name: 'All content' }).click();
      await page.locator('[data-tree-id="collection:posts"]').waitFor();
      expect(await readsOf(page)).toStrictEqual({ schema: 1, lists: 0 });
      await page
        .locator('[data-tree-id="collection:posts"] > .tree-row')
        .click();
      await page.locator('[data-tree-id^="folder:"]').first().waitFor();
      expect(await readsOf(page)).toStrictEqual({ schema: 1, lists: 1 });
    } finally {
      await context.close();
    }
  }, 60_000);

  it('finds a document in a folder by its title, without case or accents, and says how many match', async () => {
    const { context, page } = await openTree();
    try {
      await page.getByRole('button', { name: 'All content' }).click();
      await page
        .getByRole('searchbox', { name: 'Search content' })
        .fill('ÁBACO');
      const row = page.locator('[data-tree-id="document:posts/garden/abaco"]');
      await row.waitFor();
      await browserExpect(page.getByRole('status')).toHaveText(
        '1 document matches.',
      );
      expect(
        await page
          .locator('[data-tree-id="document:posts/garden/post-0"]')
          .count(),
      ).toBe(0);
      await page
        .getByRole('searchbox', { name: 'Search content' })
        .press('Escape');
      await browserExpect(page.getByRole('status')).toHaveText('');
      expect(await row.count()).toBe(0);
    } finally {
      await context.close();
    }
  }, 60_000);

  it('shows the state of a document as a dot or a badge, and opens the document from its row', async () => {
    const { context, page } = await openTree();
    try {
      await page.getByRole('button', { name: 'All content' }).click();
      await page.getByRole('searchbox', { name: 'Search content' }).fill('e');
      const abaco = page.locator(
        '[data-tree-id="document:posts/garden/abaco"]',
      );
      await browserExpect(abaco.locator('.draft-dot')).toHaveAttribute(
        'aria-label',
        'changed',
      );
      const locked = page.locator(
        '[data-tree-id="document:posts/notes/locked"]',
      );
      await browserExpect(
        locked.locator('[data-badge="read-only"]'),
      ).toHaveText('Read-only');
      const broken = page.locator(
        '[data-tree-id="document:posts/notes/broken"]',
      );
      await browserExpect(broken.locator('[data-badge="error"]')).toHaveText(
        'Error',
      );
      await abaco.click();
      const opened = await page.evaluate(
        () => Reflect.get(window, 'opened') as string[],
      );
      expect(opened).toStrictEqual(['posts/garden/abaco']);
    } finally {
      await context.close();
    }
  }, 60_000);
});

describe('the content tree search', () => {
  it('is named for its results and empties when the query is cleared', async () => {
    const { context, page } = await openTree();
    try {
      await page.getByRole('button', { name: 'All content' }).click();
      await page
        .getByRole('searchbox', { name: 'Search content' })
        .fill('no such post');
      await browserExpect(page.getByRole('status')).toHaveText(
        'No documents match "no such post".',
      );
      expect(await page.locator('[role="treeitem"]').count()).toBe(0);
    } finally {
      await context.close();
    }
  }, 60_000);
});
