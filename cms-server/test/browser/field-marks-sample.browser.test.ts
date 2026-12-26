// Browser. The fields of the Social, Menu and Config documents of the sample site, on a page that reads them, carry a
// mark or an action: a "Show in preview" or "Go to this page" button, or one of the marks of the field row. The fields
// that carry neither are pinned below with the reason; any other change to that set fails the test. The texts are the
// English ones of cms-editor/src/strings/en.ts; this test does not import cms-editor.
import {
  type Browser,
  type BrowserContext,
  chromium,
  type Frame,
  type Page,
} from 'playwright';
import { afterAll, beforeAll, describe, expect, inject, it, vi } from 'vitest';
import { withRig } from './rig.ts';

const BUNDLE = inject('bundleDir');
const DOCUMENTS = [
  'data:src/config/social.json',
  'data:src/config/menu.json',
  'data:src/config/config.json',
];
const ACTIONS = /^(Show in preview|Go to this page)$/;
/**
 * The labels of the fields with neither a mark nor an action, per document, in form order. Each has a reason:
 * - Trailing slash and Enable are booleans: the probe gives them no token, so the page has no position for them.
 * - Pagination and Summary length are skipped by the probe: code outside the probe reads them.
 * - Meta image is an image field, which has no mark.
 * - Meta description is skipped by the probe too, so it has no mark even though the head of the page reads it.
 */
const UNMARKED: Record<string, string[]> = {
  'data:src/config/social.json': [],
  'data:src/config/menu.json': [],
  'data:src/config/config.json': [
    'Trailing slash',
    'Pagination',
    'Summary length',
    'Enable',
    'Meta image',
    'Meta description',
  ],
};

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

/** Opens a document from the side panel, first opening the group that holds it when the group is closed. */
async function openDocument(page: Page, key: string): Promise<void> {
  const back = page.locator('.panel-back');
  if ((await back.count()) > 0) await back.click();
  const item = page.locator(`aside li[data-key="${key}"] > button`).first();
  if ((await item.count()) === 0)
    await page
      .locator(`aside details:has(li[data-key="${key}"]) > summary`)
      .click();
  await item.click();
  await page.locator(`section.form[data-document="${key}"]`).waitFor();
}

/** Opens every closed row of the open document, so each field of it is drawn. */
async function openEveryRow(page: Page, key: string): Promise<void> {
  const closed = page.locator(
    `section.form[data-document="${key}"] .row-toggle[aria-expanded="false"]`,
  );
  for (let round = 0; round < 100 && (await closed.count()) > 0; round++)
    await closed.first().click();
  expect(await closed.count()).toBe(0);
}

/** The labels of the fields of the open document that have neither a mark nor an action. */
function unmarkedFields(page: Page, key: string): Promise<string[]> {
  return page
    .locator(`section.form[data-document="${key}"] .field`)
    .evaluateAll((rows, pattern) => {
      const actions = new RegExp(pattern);
      return rows
        .filter((row) => {
          const marked = row.querySelector('.field-mark') !== null;
          const acted = [...row.querySelectorAll('button')].some((button) =>
            actions.test(
              button.getAttribute('aria-label') ??
                button.textContent?.trim() ??
                '',
            ),
          );
          return !marked && !acted;
        })
        .map(
          (row) =>
            row
              .querySelector(':is(.label, .row-control > label)')
              ?.textContent?.trim() ?? '',
        );
    }, ACTIONS.source);
}

describe('the marks and actions of the sample documents', () => {
  it('gives every field of Social, Menu and Config a mark or an action, except the pinned ones, on the page that reads them', async () => {
    await withRig(BUNDLE, async ({ cmsOrigin, previewOrigin }) => {
      const context: BrowserContext = await browserOf().newContext();
      try {
        const page = await context.newPage();
        await openPage(page, cmsOrigin, previewOrigin, '/faq');
        for (const key of DOCUMENTS) {
          await openDocument(page, key);
          await openEveryRow(page, key);
          await vi.waitFor(
            async () => {
              expect(await unmarkedFields(page, key)).toStrictEqual(
                UNMARKED[key],
              );
            },
            { timeout: 30_000, interval: 500 },
          );
        }
      } finally {
        await context.close();
      }
    });
  }, 300_000);
});
