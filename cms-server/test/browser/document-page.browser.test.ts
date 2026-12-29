// Browser. A document opened from All site content takes the preview to a page that shows it, and one that no page shows
// says so. The texts are the English ones of cms-editor/src/strings/en.ts; this test does not import cms-editor (a
// cms-server test never does).
import {
  type Browser,
  type BrowserContext,
  chromium,
  type Page,
} from 'playwright';
import { expect as browserExpect } from 'playwright/test';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { renderedAt } from './rendered-at.ts';
import { withRig } from './rig.ts';

const BUNDLE = inject('bundleDir');
const NONE = 'No page found that shows this';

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

/** Runs `check` on an editor whose preview shows the pricing page and has found the pages of the documents. */
async function withEditor(check: (page: Page) => Promise<void>): Promise<void> {
  await withRig(BUNDLE, async ({ cmsOrigin, previewOrigin }) => {
    const context: BrowserContext = await browserOf().newContext();
    try {
      const page = await context.newPage();
      const pageErrors: string[] = [];
      page.on('pageerror', (error) => pageErrors.push(error.message));
      await page.goto(`${cmsOrigin}/editor/`);
      await renderedAt(page, '/').waitFor({ state: 'attached' });
      // The server answers `pending` until the preview has looked at the site's pages.
      await expect
        .poll(
          () =>
            page.evaluate(async () => {
              const answer = await fetch(
                '/api/documents/page?key=data%3Asrc%2Fconfig%2Ftheme.json',
              );
              return ((await answer.json()) as { state: string }).state;
            }),
          { timeout: 90_000, interval: 1000 },
        )
        .toBe('none');
      const frame = page
        .frames()
        .find((item) => item.url().startsWith(previewOrigin));
      await frame?.evaluate(() => location.assign('/pricing'));
      await renderedAt(page, '/pricing').waitFor({ state: 'attached' });
      await check(page);
      expect(pageErrors).toStrictEqual([]);
    } finally {
      await context.close();
    }
  });
}

function formOf(page: Page, key: string) {
  return page.locator(`section.form[data-document="${key}"]`);
}

async function openFromContent(
  page: Page,
  collection: string,
  key: string,
): Promise<void> {
  const back = page.locator('.panel-back');
  if ((await back.count()) > 0) await back.click();
  await page.getByRole('tab', { name: 'All site content' }).click();
  const row = page.locator(`[data-tree-id="document:${key}"]`);
  if (!(await row.isVisible()))
    await page
      .locator(`[data-tree-id="collection:${collection}"] > .tree-row`)
      .click();
  await row.click();
  await formOf(page, key).waitFor();
}

describe('a document opened from All site content', () => {
  it('takes the preview to its page, whose fields can be shown, and keeps unsaved text', async () => {
    await withEditor(async (page) => {
      await openFromContent(page, 'pricing', 'pricing/-index');
      const title = page.locator('section.form input').first();
      await title.fill('Draft title');

      await openFromContent(page, 'homepage', 'homepage/-index');
      await renderedAt(page, '/').waitFor({ state: 'attached' });
      await browserExpect(
        formOf(page, 'homepage/-index')
          .getByRole('button', { name: 'Show in preview' })
          .first(),
      ).toBeAttached();
      await browserExpect(page.getByText(NONE)).toHaveCount(0);
      await browserExpect(page.locator('.drawer-unsaved')).toContainText(
        'Unsaved changes (1)',
      );
    });
  }, 240_000);

  it('goes to a page that shows it, and says when no page does, without moving', async () => {
    await withEditor(async (page) => {
      await openFromContent(page, 'authors', 'authors/ana-torres');
      await renderedAt(page, '/blog').waitFor({ state: 'attached' });

      await openFromContent(page, 'authors', 'authors/kofi-mensah');
      await page.getByRole('heading', { name: NONE }).waitFor();
      await browserExpect(renderedAt(page, '/blog')).toBeAttached();
      await browserExpect(
        page.getByRole('button', { name: 'Close', exact: true }),
      ).toHaveCount(0);

      // A data file that no page shows says that other pages use it, and not also that none shows it.
      await openFromContent(
        page,
        'data:src/config',
        'data:src/config/theme.json',
      );
      await page.locator('.doc-chip').waitFor();
      await browserExpect(page.getByText(NONE)).toHaveCount(0);
    });
  }, 240_000);
});
