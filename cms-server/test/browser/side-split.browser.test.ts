// Browser. The editor's side panel on a page of the sample site that reads more documents than it shows, through the real
// preview on preview.localhost. The texts are the English ones of cms-editor/src/strings/en.ts; this test does not import
// cms-editor.
import {
  type Browser,
  type BrowserContext,
  chromium,
  type Frame,
  type Page,
} from 'playwright';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { withRig } from './rig.ts';

const BUNDLE = inject('bundleDir');
/** Reads every post of the blog collection and shows the titles of two of them (blog-1 and blog-2). */
const PAGE = '/fixtures/post-list';
const SHOWN = ['blog/blog-1', 'blog/blog-2'];
/** The posts the page reads and does not show, and the collection's index: none of them is in the side panel. */
const NOT_LISTED = ['blog/blog-3', 'blog/blog-4', 'blog/blog-5', 'blog/-index'];
/** The configuration documents the layout reads: the page shows them, or the probe left some of their values alone, so they stay in the list. */
const CONFIG = [
  'data:src/config/config.json',
  'data:src/config/menu.json',
  'data:src/config/social.json',
  'data:src/config/theme.json',
];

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
function statusLine(page: Page, text: RegExp) {
  return page.locator('footer p[data-level="ok"]').filter({ hasText: text });
}

/** The control (input, text area or select) of the form's field whose label starts with `label`. */
function fieldOf(page: Page, label: RegExp) {
  return page
    .locator('section.form .field')
    .filter({ has: page.locator('.label', { hasText: label }) })
    .locator('input, textarea, select')
    .first();
}

/** Opens the editor and moves the preview frame to `path`, waiting for its render. */
async function openPage(
  page: Page,
  cmsOrigin: string,
  previewOrigin: string,
  path: string,
): Promise<Frame> {
  await page.goto(`${cmsOrigin}/editor/`);
  await statusLine(page, /^Page \/ rendered in /).waitFor({
    state: 'attached',
  });
  const frame = frameOf(page, previewOrigin);
  await frame.evaluate((next) => {
    location.assign(next);
  }, path);
  await frame.waitForURL(`**${path}`);
  await statusLine(page, new RegExp(`^Page ${path} rendered in `)).waitFor({
    state: 'attached',
  });
  return frame;
}

/** A row of the side panel's main list: the page's group or the shared one. */
const LIST_ROW = '#list-panel-page > section :is(ul, details > ul) > li';

/** Waits for the probe's answer, which moves the entries the page shows into "This page". */
function waitForProbe(page: Page) {
  return page
    .locator(
      `section[aria-labelledby="list-group-this-page"] li[data-key="${SHOWN[0]}"]`,
    )
    .waitFor();
}

/** The keys of the documents in the side panel's main list, in order. */
function listedKeys(page: Page): Promise<string[]> {
  return page
    .locator(LIST_ROW)
    .evaluateAll((items) =>
      items.map((item) => item.getAttribute('data-key') ?? ''),
    );
}

describe('the side panel of a page that reads more documents than it shows', () => {
  it('lists the documents the page shows and the configuration, with no group for the rest and no note above the list', async () => {
    await withRig(BUNDLE, async ({ cmsOrigin, previewOrigin }) => {
      const context: BrowserContext = await browserOf().newContext();
      try {
        const page = await context.newPage();
        await openPage(page, cmsOrigin, previewOrigin, PAGE);
        await waitForProbe(page);
        expect(await listedKeys(page)).toStrictEqual([...SHOWN, ...CONFIG]);
        expect(
          await page
            .locator('#list-panel-page section:not(.list-group-shared) details')
            .count(),
        ).toBe(0);
        for (const key of NOT_LISTED) {
          expect(
            await page.locator(`#list-panel-page [data-key="${key}"]`).count(),
          ).toBe(0);
        }
        expect(await page.locator('aside p.note').count()).toBe(0);
      } finally {
        await context.close();
      }
    });
  }, 180_000);

  it('keeps a shown document in the list while it is typed in, and after the form is left', async () => {
    await withRig(BUNDLE, async ({ cmsOrigin, previewOrigin }) => {
      const context: BrowserContext = await browserOf().newContext();
      try {
        const page = await context.newPage();
        const frame = await openPage(page, cmsOrigin, previewOrigin, PAGE);
        await waitForProbe(page);
        await page
          .locator(`${LIST_ROW}[data-key="${SHOWN[0]}"] > button`)
          .click();
        await page
          .locator(`section.form[data-document="${SHOWN[0]}"]`)
          .waitFor();
        await fieldOf(page, /^Title/).fill('Typed title');
        await frame.getByText('Typed title').first().waitFor();
        expect(await listedKeys(page)).toStrictEqual([...SHOWN, ...CONFIG]);
        // Back shows the list again, with the typed title kept as a draft.
        await page.locator('.panel-back').click();
        expect(await listedKeys(page)).toStrictEqual([...SHOWN, ...CONFIG]);
      } finally {
        await context.close();
      }
    });
  }, 180_000);
});
