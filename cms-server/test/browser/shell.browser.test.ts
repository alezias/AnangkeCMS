// Browser. Chromium opens the new shell at /editor/ on cms.localhost; the shell's
// frame is the preview on preview.localhost. The shell reads the status, loads the frame once the node is ready, and lists the
// documents each page of the frame reads. The texts are the English ones of cms-editor/src/strings/en.ts; this test does not
// import cms-editor (a cms-server test never does).
import {
  type Browser,
  type BrowserContext,
  chromium,
  type Frame,
  type Page,
} from 'playwright';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { chooseClicks } from './clicks-choice.ts';
import { clickInFrame } from './frame-click.ts';
import { withRig } from './rig.ts';

const BUNDLE = inject('bundleDir');
const UNANSWERED =
  'The preview did not answer. This browser probably blocks the preview cookie: use a Chromium-based browser (Chrome, Edge, Brave). If you already do, press Reload preview.';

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

/** The document keys the side panel lists, in order. */
/**
 * The documents in the side panel's main list, in order: the page's group, then the shared one. The unsaved group repeats
 * a changed row, so it is left out.
 */
function listedDocuments(page: Page): Promise<string[]> {
  return page
    .locator(
      '#list-panel-page > section:not([aria-labelledby="list-group-unsaved"]) > ul > li',
    )
    .evaluateAll((items) =>
      items.map((item) => item.getAttribute('data-key') ?? ''),
    );
}

/** The keys of the documents in the side panel's collapsed groups (read, not shown), in the order the page read them. */
function collapsedDocuments(page: Page): Promise<string[]> {
  return page
    .locator('aside details li')
    .evaluateAll((items) =>
      items.map((item) => item.getAttribute('data-key') ?? ''),
    );
}

describe('the shell at /editor/ on the CMS origin', () => {
  it('waits for the node, then lists the documents of two pages the frame navigates to', async () => {
    await withRig(BUNDLE, async ({ cmsOrigin, previewOrigin }) => {
      const context: BrowserContext = await browserOf().newContext();
      try {
        const page = await context.newPage();
        await page.goto(`${cmsOrigin}/editor/`);
        await statusLine(page, /^Page \/ rendered in /).waitFor({
          state: 'attached',
        });
        // The render line sits in the Details disclosure: hidden while it is closed, visible once it is opened.
        const line = statusLine(page, /^Page \/ rendered in /);
        expect(await line.isVisible()).toBe(false);
        await page.locator('footer .status-details > summary').click();
        await line.waitFor({ state: 'visible' });
        expect(await line.isVisible()).toBe(true);
        expect(await line.locator('.crumb-page').textContent()).toBe('/');
        await page.locator('footer .status-details > summary').click();
        const home = await listedDocuments(page);
        expect(home).toStrictEqual([
          'homepage/-index',
          'data:src/config/config.json',
          'data:src/config/menu.json',
          'data:src/config/social.json',
          'data:src/config/theme.json',
        ]);

        // A link of the sample's menu, clicked inside the frame: the bridge announces the new page and its render lists its documents.
        // A link works only in Browse, so the test chooses Browse first.
        // The frame is 1024 px wide, above the sample header's md breakpoint, so the menu is open: click the link.
        await chooseClicks(page, 'Browse');
        const frame = frameOf(page, previewOrigin);
        await clickInFrame(
          page,
          frame.locator('a[href="/blog"]:visible').first(),
        );
        await statusLine(page, /^Page \/blog rendered in /).waitFor({
          state: 'attached',
        });
        // The blog page shows four posts of five (pagination 4, newest first): blog-1 is on its second page, read and not
        // shown, so it is in the collapsed group. The main list keeps the order the page read the documents in.
        await page
          .locator('aside details summary', {
            hasText: 'Also read by this page (not shown)',
          })
          .waitFor();
        expect(await listedDocuments(page)).toStrictEqual([
          'blog/-index',
          'authors/ana-torres',
          'authors/lena-fischer',
          'authors/marco-rossi',
          'authors/noor-haddad',
          'blog/blog-2',
          'blog/blog-3',
          'blog/blog-4',
          'blog/blog-5',
          'data:src/config/config.json',
          'data:src/config/menu.json',
          'data:src/config/social.json',
          'data:src/config/theme.json',
        ]);
        expect(await collapsedDocuments(page)).toStrictEqual(['blog/blog-1']);
      } finally {
        await context.close();
      }
    });
  }, 180_000);
});

describe('the shell with the preview cookie blocked (9.4)', () => {
  it('shows the message and the Reload preview button after the refused frame, and no page becomes ready', async () => {
    await withRig(BUNDLE, async ({ cmsOrigin, previewOrigin }) => {
      const context: BrowserContext = await browserOf().newContext();
      try {
        // The browser drops the preview cookie: the frame's next request has none, so the gate answers 401.
        await context.route(
          (url) => url.origin === previewOrigin,
          async (route, request) => {
            if (!request.url().includes('preview_token'))
              await context.clearCookies({ name: '__Host-preview' });
            await route.continue();
          },
        );
        const answers: { status: number; at: number }[] = [];
        const page = await context.newPage();
        page.on('response', (response) => {
          if (response.url().startsWith(previewOrigin))
            answers.push({ status: response.status(), at: Date.now() });
        });
        await page.goto(`${cmsOrigin}/editor/`);

        const message = page.getByRole('alert').filter({ hasText: UNANSWERED });
        await message.waitFor({ timeout: 30_000 });
        const shownAt = Date.now();
        const refused = answers.find((answer) => answer.status === 401);
        expect(refused).toBeDefined();
        // The check waits five seconds after the frame's load, and the load follows the refused answer.
        expect(shownAt - (refused?.at ?? shownAt)).toBeGreaterThanOrEqual(4500);
        await page.getByRole('button', { name: 'Reload preview' }).waitFor();
        expect(await page.locator('footer').textContent()).not.toContain(
          'Page ready',
        );

        // Reload preview asks for a new URL: the frame is refused again, and the message comes back after five seconds.
        const refusedAgain = page.waitForResponse(
          (response) =>
            response.url().startsWith(previewOrigin) &&
            response.status() === 401,
        );
        await page.getByRole('button', { name: 'Reload preview' }).click();
        await refusedAgain;
        await message.waitFor({ timeout: 30_000 });
      } finally {
        await context.close();
      }
    });
  }, 180_000);
});
