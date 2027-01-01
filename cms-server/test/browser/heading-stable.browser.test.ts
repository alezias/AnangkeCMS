// Browser. The heading of the open document does not move the form when the names of the collection arrive. Chromium holds
// back the collection list read, opens the index document of a collection that has a label, and reads how far its first
// field is below the heading, which has the label from the schema already; when the read is let through, the field stays
// where it was, so a click on it is never missed. The texts are the English ones of cms-editor/src/strings/en.ts; this test
// does not import cms-editor (a cms-server test never does).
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
const KEY = 'homepage/-index';
const LABEL = 'Marketing homepage';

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

/**
 * What the heading block of the open form measures now: its text, its key line, and how far the first field's top is from the
 * top of the heading. The distance is taken inside the form, so a change above the form (a row of the side panel that gains
 * its key line) does not count as the heading moving the form.
 */
async function measured(page: Page) {
  return page.evaluate(() => {
    const form = document.querySelector('section.form');
    const heading = form?.querySelector('h2');
    const key = form?.querySelector('p.doc-id');
    const field = form?.querySelector('.field input, .field textarea');
    const headingTop = heading?.getBoundingClientRect().top;
    const fieldTop = field?.getBoundingClientRect().top;
    const tenth = (value: number) => Math.round(value * 10) / 10;
    return {
      rows: [...document.querySelectorAll('aside li[data-key]')].map((row) =>
        tenth(row.getBoundingClientRect().height),
      ),
      fieldTop: fieldTop === undefined ? null : tenth(fieldTop),
      heading: heading?.textContent ?? null,
      key: key?.textContent ?? null,
      fieldBelowHeading:
        headingTop === undefined || fieldTop === undefined
          ? null
          : fieldTop - headingTop,
    };
  });
}

describe('the heading of the open document while the names are on their way', () => {
  it('draws the key line and the collection label at once, and does not move the first field when the list arrives', async () => {
    await withRig(
      BUNDLE,
      async ({ cmsOrigin }) => {
        const context: BrowserContext = await browserOf().newContext({
          viewport: { width: 1440, height: 900 },
        });
        try {
          const page = await context.newPage();
          const pageErrors: string[] = [];
          page.on('pageerror', (error) => pageErrors.push(error.message));
          // Every read of a collection's list waits here, as on a slow server or a cold cache.
          let release: () => void = () => undefined;
          const released = new Promise<void>((done) => {
            release = done;
          });
          let held = 0;
          await page.route('**/api/documents?collection=*', async (route) => {
            held += 1;
            await released;
            await route.continue();
          });
          await page.goto(`${cmsOrigin}/editor/`);
          await page
            .locator(`aside li[data-key="${KEY}"] > button`)
            .click({ timeout: 60_000 });
          await page.locator(`section.form[data-document="${KEY}"]`).waitFor();
          expect(held).toBeGreaterThan(0);

          const before = await measured(page);
          expect(before.key).toBe(KEY);
          expect(before.heading).toBe(LABEL);
          expect(before.fieldBelowHeading).toBeGreaterThan(0);

          // The page's row shows its key alone until the list arrives, so its new text says the list is here.
          const row = page.locator(`aside li[data-key="${KEY}"]`);
          const unnamed = (await row.textContent()) ?? '';
          release();
          await browserExpect(row).not.toHaveText(unnamed);
          const after = await measured(page);
          expect(after.heading).toBe(LABEL);
          expect(after.key).toBe(KEY);
          expect(after.fieldBelowHeading).toBe(before.fieldBelowHeading);
          // The rows of the page list are as tall with a name over their key as with the key alone, so nothing under them
          // (the form included) moves when the names arrive.
          expect(before.rows.length).toBeGreaterThan(1);
          expect(after.rows).toStrictEqual(before.rows);
          expect(after.fieldTop).toBe(before.fieldTop);
          expect(pageErrors).toEqual([]);
        } finally {
          await context.close();
        }
      },
      { labels: { homepage: LABEL } },
    );
  }, 180_000);
});
