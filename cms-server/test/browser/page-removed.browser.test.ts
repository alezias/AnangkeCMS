// Browser. A change that removes the page being viewed (here a post set to draft, which the site leaves out) makes the
// page answer 404. That is the page's own state, not a failed render: the editor covers the preview with its own layer, the
// form stays open, Save is accepted, and undoing the change brings the page back without a reload of the frame. The texts
// are the English ones of cms-editor/src/strings/en.ts; this test does not import cms-editor.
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

const POST = { document: 'blog/blog-1', path: '/blog/blog-1' };
// A page of the sample site that the post's page does not read (the post reads every blog, its author and the config).
const OTHER_DOCUMENT = 'pages/privacy-policy';
const COVER_TEXT = 'This page does not exist with your changes.';
const UNDO_TEXT =
  'To bring this page back, open the document that removed it and undo that change.';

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

/** Records, in the editor's window, how many `preview:ready` messages the frame sent and whether a 404 came after the last one. */
async function recordLoads(context: BrowserContext): Promise<void> {
  await context.addInitScript(() => {
    if (window.top !== window) return;
    const loads = { ready: 0, missing: false };
    (window as unknown as { loads: typeof loads }).loads = loads;
    window.addEventListener('message', (event) => {
      const data = event.data as { type?: unknown; status?: unknown } | null;
      if (data?.type === 'preview:ready') {
        loads.ready += 1;
        loads.missing = false;
      }
      if (data?.type === 'preview:error' && data.status === 404)
        loads.missing = true;
    });
  });
}

function loadsOf(page: Page): Promise<{ ready: number; missing: boolean }> {
  return page.evaluate(
    () =>
      (window as unknown as { loads: { ready: number; missing: boolean } })
        .loads,
  );
}

/** The status line of the footer whose text matches (its `ok` level). */
function statusLine(page: Page, text: string | RegExp) {
  return page.locator('footer p[data-level="ok"]').filter({ hasText: text });
}

/** Shows the post's page in the preview and opens the post in the form, from its entry in the side panel. */
async function openPost(page: Page, previewOrigin: string): Promise<void> {
  await statusLine(page, /^Page \/ rendered in /).waitFor({
    state: 'attached',
  });
  await frameOf(page, previewOrigin).evaluate((next) => {
    location.assign(next);
  }, POST.path);
  await frameOf(page, previewOrigin).waitForURL(`**${POST.path}`);
  await statusLine(page, new RegExp(`^Page ${POST.path} rendered in `)).waitFor(
    { state: 'attached' },
  );
  await page
    .locator('aside li', { hasText: POST.document })
    .getByRole('button', { name: POST.document })
    .click();
  await page
    .locator(`section.form[data-document="${POST.document}"]`)
    .waitFor();
}

/** Opens a document of `collection` in the form from the All site content tree, going back to the list first when a document is open. */
async function openFromTree(
  page: Page,
  collection: string,
  key: string,
): Promise<void> {
  const back = page.locator('.panel-back');
  if ((await back.count()) > 0) await back.click();
  await page.getByRole('tab', { name: 'All site content' }).click();
  await page
    .locator(`[data-tree-id="collection:${collection}"] > .tree-row`)
    .click();
  await page.locator(`[data-tree-id="document:${key}"]`).click();
  await page.locator(`section.form[data-document="${key}"]`).waitFor();
}

describe('A page the changes remove, on /editor/ on the CMS origin', () => {
  it('covers the preview, keeps the form open, accepts Save, and shows the cover again after a reload of the preview', async () => {
    await withRig(inject('bundleDir'), async ({ cmsOrigin, previewOrigin }) => {
      const context = await browserOf().newContext();
      try {
        await recordLoads(context);
        const page = await context.newPage();
        const pageErrors: string[] = [];
        page.on('pageerror', (error) => pageErrors.push(error.message));
        await page.goto(`${cmsOrigin}/editor/`);
        await openPost(page, previewOrigin);
        const cover = page.locator('.preview-cover');
        await browserExpect(cover).toHaveCount(0);

        await page.locator('#field-draft').check();
        await browserExpect(cover.getByRole('status')).toHaveText(COVER_TEXT);
        await browserExpect(cover.getByRole('status')).toHaveCount(1);
        // In Edit the accent edge is hidden while the cover shows, and the cover is a layer above the frame that takes the clicks.
        const layers = await cover.evaluate((element) => {
          const box = element.parentElement;
          if (box === null) throw new Error('no preview box');
          const rect = element.getBoundingClientRect();
          const hit = document.elementFromPoint(
            rect.left + rect.width / 2,
            rect.top + rect.height / 2,
          );
          return {
            cover: Number(getComputedStyle(element).zIndex),
            edge: getComputedStyle(box, '::after').display,
            hitInCover: element.contains(hit),
          };
        });
        expect(layers).toStrictEqual({
          cover: 2,
          edge: 'none',
          hitInCover: true,
        });
        await browserExpect(
          page.locator(`section.form[data-document="${POST.document}"]`),
        ).toBeVisible();
        await browserExpect(
          page.locator('footer p[data-level="error"]'),
        ).toHaveCount(0);

        const saved = page.waitForResponse(
          (response) =>
            response.request().method() === 'PUT' &&
            response.url().endsWith('/api/changes'),
        );
        await page.getByRole('button', { name: /^Save( \(\d+\))?$/ }).click();
        expect((await saved).status()).toBe(200);
        await browserExpect(page.getByRole('alert')).toHaveCount(0);
        await browserExpect(cover.getByRole('status')).toHaveText(COVER_TEXT);

        // The cover stays up while the frame loads, so wait for the answer of the new load before looking at it.
        const { ready } = await loadsOf(page);
        await page.getByRole('button', { name: 'Reload preview' }).click();
        await browserExpect
          .poll(
            async () => {
              const loads = await loadsOf(page);
              return loads.ready > ready && loads.missing;
            },
            { timeout: 30_000 },
          )
          .toBe(true);
        await browserExpect(cover.getByRole('status')).toHaveText(COVER_TEXT);
        expect(pageErrors).toEqual([]);
      } finally {
        await context.close();
      }
    });
  }, 240_000);

  it('takes the cover away when the change is undone, without a reload of the preview', async () => {
    await withRig(inject('bundleDir'), async ({ cmsOrigin, previewOrigin }) => {
      const context = await browserOf().newContext();
      try {
        const page = await context.newPage();
        await page.goto(`${cmsOrigin}/editor/`);
        await openPost(page, previewOrigin);
        await frameOf(page, previewOrigin).evaluate(() => {
          (window as unknown as { loadedOnce: boolean }).loadedOnce = true;
        });

        const draft = page.locator('#field-draft');
        const cover = page.locator('.preview-cover');
        await draft.check();
        await browserExpect(cover.getByRole('status')).toHaveText(COVER_TEXT);
        await draft.uncheck();
        await browserExpect(cover).toHaveCount(0);
        await statusLine(
          page,
          new RegExp(`^Page ${POST.path} rendered in `),
        ).waitFor({ state: 'attached' });
        expect(
          await frameOf(page, previewOrigin).evaluate(
            () => (window as unknown as { loadedOnce?: boolean }).loadedOnce,
          ),
        ).toBe(true);
      } finally {
        await context.close();
      }
    });
  }, 240_000);

  it('offers Discard changes on the cover: pressing it with the panel hidden brings the page back, shows the panel with the undo notice, and the focus goes to Reload preview', async () => {
    await withRig(inject('bundleDir'), async ({ cmsOrigin, previewOrigin }) => {
      const context = await browserOf().newContext();
      try {
        const page = await context.newPage();
        const pageErrors: string[] = [];
        page.on('pageerror', (error) => pageErrors.push(error.message));
        await page.goto(`${cmsOrigin}/editor/`);
        await openPost(page, previewOrigin);

        // The post's draft flag is the change that removes the page, as in the test above.
        await page.locator('#field-draft').check();
        const cover = page.locator('.preview-cover');
        await browserExpect(cover.getByRole('status')).toHaveText(COVER_TEXT);
        const discard = cover.getByRole('button', { name: 'Discard changes' });
        const goHome = cover.getByRole('button', {
          name: 'Go to the home page',
        });
        await browserExpect(discard).toBeVisible();
        await browserExpect(goHome).toBeVisible();
        for (const button of [discard, goHome]) {
          expect(
            (await button.boundingBox())?.height ?? 0,
          ).toBeGreaterThanOrEqual(44);
        }

        // The undo notice is in the panel, so the discard shows a panel that was hidden.
        await page.getByRole('button', { name: 'Hide panel' }).click();
        await browserExpect(page.locator('#editor-pane')).toBeHidden();
        await discard.click();
        await browserExpect(cover).toHaveCount(0, { timeout: 30_000 });
        await browserExpect(page.locator('#field-draft')).not.toBeChecked();
        await browserExpect(page.locator('p.action-line')).toHaveText(
          'Changes discarded. Undo',
        );
        await browserExpect(
          page.getByRole('button', { name: 'Undo', exact: true }),
        ).toBeVisible();
        await browserExpect(
          page.getByRole('button', { name: 'Reload preview' }),
        ).toBeFocused();
        expect(pageErrors).toEqual([]);
      } finally {
        await context.close();
      }
    });
  }, 240_000);

  it('offers no Discard changes on the cover when the open document is changed but the removed page does not read it', async () => {
    await withRig(inject('bundleDir'), async ({ cmsOrigin, previewOrigin }) => {
      const context = await browserOf().newContext();
      try {
        const page = await context.newPage();
        const pageErrors: string[] = [];
        page.on('pageerror', (error) => pageErrors.push(error.message));
        await page.goto(`${cmsOrigin}/editor/`);
        await openPost(page, previewOrigin);

        // The post's draft flag removes the page while the post is open, so the cover offers Discard changes.
        await page.locator('#field-draft').check();
        const cover = page.locator('.preview-cover');
        await browserExpect(cover.getByRole('status')).toHaveText(COVER_TEXT);
        await browserExpect(
          cover.getByRole('button', { name: 'Discard changes' }),
        ).toBeVisible();

        // Another document is opened and changed too. The page does not read it, so discarding it cannot bring the page back,
        // and the cover does not offer Discard changes.
        await openFromTree(page, 'pages', OTHER_DOCUMENT);
        await page.locator('#field-draft').check();
        await browserExpect(cover.getByRole('status')).toHaveText(COVER_TEXT);
        await browserExpect(cover.getByText(UNDO_TEXT)).toBeVisible();
        await browserExpect(
          cover.getByRole('button', { name: 'Discard changes' }),
        ).toHaveCount(0);
        await browserExpect(
          cover.getByRole('button', { name: 'Go to the home page' }),
        ).toBeVisible();
        expect(pageErrors).toEqual([]);
      } finally {
        await context.close();
      }
    });
  }, 240_000);
});
