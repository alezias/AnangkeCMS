// Browser. A preview URL answer that repeats the one before it, as two asked within one second do (their tokens are the
// same), still loads the frame. The test repeats the body itself, so it does not depend on the clock. The texts are the
// English ones of cms-editor/src/strings/en.ts; this test does not import cms-editor.
import { type Browser, chromium, type Frame, type Page } from 'playwright';
import { expect as browserExpect } from 'playwright/test';
import { afterAll, beforeAll, describe, inject, it } from 'vitest';
import { withRig } from './rig.ts';

const BUNDLE = inject('bundleDir');
const POST = 'blog/blog-5';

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

async function rendered(page: Page, path: string): Promise<void> {
  await page
    .locator('footer p[data-level="ok"]')
    .filter({ hasText: `Page ${path} rendered in ` })
    .waitFor({ state: 'attached' });
}

/** The editor on the home page, where each preview URL asked for a second time is answered with the first answer's body. */
async function withRepeatedUrls(
  run: (page: Page, frame: () => Frame) => Promise<void>,
): Promise<void> {
  await withRig(BUNDLE, async ({ cmsOrigin, previewOrigin }) => {
    if (browser === undefined) throw new Error('Chromium did not start');
    const context = await browser.newContext({
      viewport: { width: 1280, height: 800 },
    });
    try {
      const page = await context.newPage();
      const first = new Map<string, Promise<string>>();
      page.on('response', (response) => {
        const url = response.url();
        if (url.includes('/api/preview-url') && !first.has(url))
          first.set(url, response.text());
      });
      await page.route('**/api/preview-url*', async (route) => {
        const body = await first.get(route.request().url());
        if (body === undefined) await route.continue();
        else await route.fulfill({ contentType: 'application/json', body });
      });
      await page.goto(`${cmsOrigin}/editor/`);
      await rendered(page, '/');
      await run(page, () => {
        const frame = page
          .frames()
          .find((item) => item.url().startsWith(previewOrigin));
        if (frame === undefined) throw new Error('no preview frame');
        return frame;
      });
    } finally {
      await context.close();
    }
  });
}

async function openPost(page: Page): Promise<void> {
  await page.getByRole('tab', { name: 'All site content' }).click();
  const row = page.locator(`[data-tree-id="document:${POST}"]`);
  const branch = page.locator('[data-tree-id="collection:blog"] > .tree-row');
  await branch.waitFor();
  if (!(await row.isVisible())) await branch.click();
  await row.click();
}

describe('a preview URL answer that repeats the one before it', () => {
  it('brings the frame back to the page of a post opened again after the frame moved on', async () => {
    await withRepeatedUrls(async (page, frame) => {
      await openPost(page);
      await rendered(page, `/${POST}`);
      await page.locator('.panel-back').click();
      await frame().evaluate(() => location.assign('/'));
      await rendered(page, '/');

      await openPost(page);
      await frame().waitForURL(`**/${POST}`);
      await rendered(page, `/${POST}`);
    });
  }, 240_000);

  it('loads the page again when Reload preview is pressed', async () => {
    await withRepeatedUrls(async (page, frame) => {
      await frame().evaluate(() => {
        document.documentElement.dataset.before = 'reload';
      });
      await page.getByRole('button', { name: 'Reload preview' }).click();
      await browserExpect(
        page.frameLocator('#preview').locator('html[data-before]'),
      ).toHaveCount(0);
      await browserExpect(
        page.frameLocator('#preview').locator('body'),
      ).toBeVisible();
    });
  }, 240_000);
});
