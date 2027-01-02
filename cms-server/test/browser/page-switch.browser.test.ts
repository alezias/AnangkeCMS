// Browser. The veil over the preview while another page is opening, on the sample site: it comes at the click, takes the
// old page's clicks and leaves the focus alone, and goes when the new page is drawn, when the page stays where it is, and
// on an error. The texts are the English ones of cms-editor/src/strings/en.ts; this test does not import cms-editor.
import { type Browser, chromium, type Page, type Route } from 'playwright';
import { expect as browserExpect } from 'playwright/test';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { renderedAt } from './rendered-at.ts';
import { withRig } from './rig.ts';

const BUNDLE = inject('bundleDir');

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

/** Holds the requests of a path until the test lets each go. */
async function held(page: Page, path: string): Promise<Route[]> {
  const waiting: Route[] = [];
  await page.route(
    (url) => url.pathname === path,
    (route) => {
      waiting.push(route);
    },
  );
  return waiting;
}

async function next(waiting: Route[]): Promise<Route> {
  await expect
    .poll(() => waiting.length, { timeout: 15_000 })
    .toBeGreaterThan(0);
  return waiting.shift() as Route;
}

const veil = (page: Page) => page.locator('.preview-opening');
const said = (page: Page) => page.locator('.preview-pane > [aria-live]');

/** Opens a blog post from All site content. */
async function openPost(page: Page, id: string): Promise<void> {
  await page.locator('#list-tab-all').click();
  const post = page.locator(`[data-tree-id="document:blog/${id}"]`);
  if (!(await post.isVisible()))
    await page.locator('[data-tree-id="collection:blog"] > .tree-row').click();
  await post.click();
}

/** Where the veil stands: over the middle of the frame, and what takes a click there. */
const underPointer = (page: Page) =>
  page.evaluate(() => {
    const frame = document.querySelector('#preview')?.getBoundingClientRect();
    if (frame === undefined) return undefined;
    const hit = document.elementFromPoint(
      frame.x + frame.width / 2,
      frame.y + frame.height / 2,
    );
    return hit?.closest('.preview-opening') === null ? hit?.id : 'veil';
  });

describe('the veil while another page opens', () => {
  it('comes at the click and goes with the new page, a page that stays, and an error', async () => {
    await withRig(BUNDLE, async ({ cmsOrigin }) => {
      const context = await (browser as Browser).newContext({
        viewport: { width: 1600, height: 900 },
      });
      try {
        const page = await context.newPage();
        const pageErrors: string[] = [];
        page.on('pageerror', (error) => pageErrors.push(error.message));
        await page.goto(`${cmsOrigin}/editor/`);
        await renderedAt(page, '/').waitFor({ state: 'attached' });
        await browserExpect(veil(page)).toHaveCount(0);

        // The new page is drawn. The veil comes before the server has said where the document's page is.
        const lookups = await held(page, '/api/documents/page');
        const urls = await held(page, '/api/preview-url');
        let reads = 0;
        page.on('request', (request) => {
          if (new URL(request.url()).pathname === '/api/overlay') reads++;
        });
        await openPost(page, 'blog-2');
        await browserExpect(veil(page)).toBeVisible();
        await browserExpect(said(page)).toHaveText('Opening your site…');
        expect(await veil(page).innerText()).toBe('');
        expect(await underPointer(page)).toBe('veil');
        expect(
          await page.evaluate(
            () => document.activeElement?.closest('.preview-pane') ?? null,
          ),
        ).toBeNull();
        await (await next(lookups)).continue();
        const url = await next(urls);
        await browserExpect(veil(page)).toBeVisible();
        await url.continue();
        await renderedAt(page, '/blog/blog-2').waitFor({ state: 'attached' });
        await browserExpect(veil(page)).toHaveCount(0);
        await browserExpect(said(page)).toHaveText('');
        // One read for the switch, also with the page's second ready, which has come by now.
        await page.waitForTimeout(1_000);
        expect(reads).toBe(1);

        // The form closes and the address link leads home, which also takes the veil.
        await page.locator('.panel-back').click();
        await page.locator('nav.page-trail .trail-link').first().click();
        await (await next(urls)).continue();
        await renderedAt(page, '/').waitFor({ state: 'attached' });
        await browserExpect(veil(page)).toHaveCount(0);
        // The page stays: the server knows no page for the document.
        await openPost(page, 'blog-3');
        await browserExpect(veil(page)).toBeVisible();
        await (await next(lookups)).fulfill({ json: { state: 'none' } });
        await browserExpect(veil(page)).toHaveCount(0);
        expect(urls).toHaveLength(0);
        await browserExpect(renderedAt(page, '/')).toHaveCount(1);
        await page.locator('.panel-back').click();

        // An error: no address for the frame can be had.
        await page.emulateMedia({ reducedMotion: 'reduce' });
        await openPost(page, 'blog-1');
        await browserExpect(veil(page)).toBeVisible();
        await browserExpect(page.locator('.preview-wheel')).toHaveCSS(
          'animation-name',
          'progress-fade',
        );
        await (await next(lookups)).continue();
        await (await next(urls)).fulfill({
          status: 500,
          json: { message: 'no address' },
        });
        await browserExpect(veil(page)).toHaveCount(0);
        expect(pageErrors).toEqual([]);
      } finally {
        await context.close();
      }
    });
  }, 120_000);
});
