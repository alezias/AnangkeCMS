// Browser. A change that removes the page being viewed (here a post switched off the site) makes the page answer 404. That
// is the page's own state, not a failed render: the editor covers the preview with its own layer, the form stays open, Save
// is accepted, and undoing the change brings the page back without a reload of the frame. The cover says why when the page
// is the open document's own, and offers Discard changes only when discarding can bring the page back. The texts are the
// English ones of cms-editor/src/strings/en.ts; this test does not import cms-editor.
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import {
  type Browser,
  type BrowserContext,
  chromium,
  type Frame,
  type Page,
} from 'playwright';
import { expect as browserExpect } from 'playwright/test';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { renderedAt } from './rendered-at.ts';
import { withRig } from './rig.ts';

const POST = { document: 'blog/blog-1', path: '/blog/blog-1' };
// Another entry of the collection, which the post's page reads too.
const OTHER_POST = 'blog/blog-2';
// The second page of the blog list, which exists while there are more posts than one page holds, and has no document.
const LIST_PAGE = '/blog/page/2';
const COVER_TEXT = 'This page does not exist with your changes.';
const HIDDEN_TEXT = 'This page is now hidden on the site.';
// With nothing unsaved and nothing waiting to be published, a page the site does not have says so, and names no change.
const QUIET_TEXT =
  'This page is not in the preview. It may have been deleted, or it will appear once the site finishes updating.';
const QUIET_TEXT_ES =
  'Esta página no está en la vista previa. Puede que se haya borrado, o que aparezca cuando el sitio termine de actualizarse.';
// When set, the screenshots of the quiet cover are written here, in English and in Spanish.
const CAPTURE_DIR = process.env.COVER_CAPTURE_DIR;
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

/** Shows a page of the site in the preview, once the home page has rendered. */
async function openOnPage(
  page: Page,
  previewOrigin: string,
  path: string,
): Promise<void> {
  await renderedAt(page, '/').waitFor({
    state: 'attached',
  });
  await frameOf(page, previewOrigin).evaluate((next) => {
    location.assign(next);
  }, path);
  await frameOf(page, previewOrigin).waitForURL(`**${path}`);
  await renderedAt(page, path).waitFor({
    state: 'attached',
  });
}

/** Opens a document in the form from its entry in the side panel, going back to the list first when a document is open. It
 *  leaves the preview where it is, which opening from All site content does not. */
async function openFromList(page: Page, key: string): Promise<void> {
  const back = page.locator('.panel-back');
  if ((await back.count()) > 0) await back.click();
  await page
    .locator('aside li', { hasText: key })
    .getByRole('button', { name: key })
    .click();
  await page.locator(`section.form[data-document="${key}"]`).waitFor();
}

/** Shows the post's page in the preview and opens the post in the form. */
async function openPost(page: Page, previewOrigin: string): Promise<void> {
  await openOnPage(page, previewOrigin, POST.path);
  await openFromList(page, POST.document);
}

/** Opens a blog post from All site content, which also shows the post's page, and waits for that page: a later move of the
 *  preview would otherwise be undone by it. */
async function openPostFromTree(page: Page, key: string): Promise<void> {
  await page.locator('.panel-back').click();
  await page.getByRole('tab', { name: 'All site content' }).click();
  await page.locator('[data-tree-id="collection:blog"] > .tree-row').click();
  await page.locator(`[data-tree-id="document:${key}"]`).click();
  await page.locator(`section.form[data-document="${key}"]`).waitFor();
  await renderedAt(page, `/${key}`).waitFor({
    state: 'attached',
  });
}

/** Writes a screenshot of the page to the capture folder, when one is set. */
async function capture(page: Page, name: string): Promise<void> {
  if (CAPTURE_DIR === undefined || CAPTURE_DIR === '') return;
  mkdirSync(CAPTURE_DIR, { recursive: true });
  await page.screenshot({ path: path.join(CAPTURE_DIR, name) });
}

/** Switches the post off with the list page shown, then saves it and publishes it. The list page is then gone from the site,
 *  with nothing unsaved and nothing waiting to be published, and the post stays the open document. */
async function publishTheRemoval(
  page: Page,
  previewOrigin: string,
  save: RegExp,
  publish: RegExp,
): Promise<void> {
  await openOnPage(page, previewOrigin, LIST_PAGE);
  await openFromList(page, POST.document);
  await page.locator('#field-draft').click();
  const saved = page.waitForResponse(
    (response) =>
      response.request().method() === 'PUT' &&
      response.url().endsWith('/api/changes'),
  );
  await page.getByRole('button', { name: save }).click();
  expect((await saved).status()).toBe(200);
  await page.getByRole('button', { name: publish }).click();
  await browserExpect(page.getByRole('button', { name: publish })).toHaveCount(
    0,
    { timeout: 60_000 },
  );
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

        await page.locator('#field-draft').click();
        await browserExpect(cover.getByRole('status')).toHaveText(HIDDEN_TEXT);
        await browserExpect(cover.getByRole('status')).toHaveCount(1);
        await browserExpect(
          cover.getByRole('button', { name: 'Show it again' }),
        ).toBeVisible();
        await browserExpect(
          cover.getByRole('button', { name: 'Discard changes' }),
        ).toHaveCount(0);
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
        await browserExpect(cover.getByRole('status')).toHaveText(HIDDEN_TEXT);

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
        await browserExpect(cover.getByRole('status')).toHaveText(HIDDEN_TEXT);
        expect(pageErrors).toEqual([]);
      } finally {
        await context.close();
      }
    });
  }, 240_000);

  it('takes the cover away when Show it again is pressed, without a reload of the preview', async () => {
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
        await draft.click();
        await browserExpect(cover.getByRole('status')).toHaveText(HIDDEN_TEXT);
        await cover.getByRole('button', { name: 'Show it again' }).click();
        await browserExpect(draft).toBeChecked();
        await browserExpect(cover).toHaveCount(0);
        await renderedAt(page, POST.path).waitFor({ state: 'attached' });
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

  it('offers Discard changes on the cover of a page with no document of its own: pressing it with the panel hidden brings the page back, shows the panel with the undo notice, and the focus goes to Reload preview', async () => {
    await withRig(inject('bundleDir'), async ({ cmsOrigin, previewOrigin }) => {
      const context = await browserOf().newContext();
      try {
        const page = await context.newPage();
        const pageErrors: string[] = [];
        page.on('pageerror', (error) => pageErrors.push(error.message));
        await page.goto(`${cmsOrigin}/editor/`);
        await openOnPage(page, previewOrigin, LIST_PAGE);
        await openFromList(page, POST.document);

        // With the post switched off the posts fit on one page, so the second one is gone.
        await page.locator('#field-draft').click();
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
        await browserExpect(page.locator('#field-draft')).toBeChecked();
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

  it('offers no Discard changes on the cover when the open document is another entry of the collection the page reads', async () => {
    await withRig(inject('bundleDir'), async ({ cmsOrigin, previewOrigin }) => {
      const context = await browserOf().newContext();
      try {
        const page = await context.newPage();
        const pageErrors: string[] = [];
        page.on('pageerror', (error) => pageErrors.push(error.message));
        await page.goto(`${cmsOrigin}/editor/`);
        await openPost(page, previewOrigin);

        await page.locator('#field-draft').click();
        const cover = page.locator('.preview-cover');
        await browserExpect(cover.getByRole('status')).toHaveText(HIDDEN_TEXT);

        // Discarding the other post's change would lose it and leave the page hidden.
        await openPostFromTree(page, OTHER_POST);
        await frameOf(page, previewOrigin).evaluate((next) => {
          location.assign(next);
        }, POST.path);
        await browserExpect(cover.getByRole('status')).toHaveText(COVER_TEXT);
        await page.locator('#field-title').fill('Another title');
        await browserExpect(cover.getByRole('status')).toHaveText(COVER_TEXT);
        await browserExpect(cover.getByText(UNDO_TEXT)).toBeVisible();
        await browserExpect(cover.getByRole('button')).toHaveText([
          'Go to the home page',
        ]);
        expect(pageErrors).toEqual([]);
      } finally {
        await context.close();
      }
    });
  }, 240_000);

  it('names no change on the cover of a page the site does not have, when nothing is unsaved or waiting to be published', async () => {
    await withRig(inject('bundleDir'), async ({ cmsOrigin, previewOrigin }) => {
      const context = await browserOf().newContext();
      try {
        const page = await context.newPage();
        const pageErrors: string[] = [];
        page.on('pageerror', (error) => pageErrors.push(error.message));
        await page.goto(`${cmsOrigin}/editor/`);
        await publishTheRemoval(
          page,
          previewOrigin,
          /^Save( \(\d+\))?$/,
          /^Publish \(\d+\)$/,
        );
        const cover = page.locator('.preview-cover');
        await browserExpect(cover.getByRole('status')).toHaveText(QUIET_TEXT, {
          timeout: 30_000,
        });
        await browserExpect(cover.locator('p')).toHaveText([QUIET_TEXT]);
        await browserExpect(cover.getByRole('button')).toHaveText([
          'Go to the home page',
        ]);
        await capture(page, 'cover-quiet-en.png');
        expect(pageErrors).toEqual([]);
      } finally {
        await context.close();
      }
    });
  }, 240_000);

  it('says the same in Spanish, with the home page link, when nothing is unsaved or waiting to be published', async () => {
    await withRig(inject('bundleDir'), async ({ cmsOrigin, previewOrigin }) => {
      const context = await browserOf().newContext();
      try {
        await context.addInitScript(() => {
          (
            globalThis as unknown as {
              localStorage: { setItem(key: string, value: string): void };
            }
          ).localStorage.setItem('avc:v1:locale', 'es');
        });
        const page = await context.newPage();
        const pageErrors: string[] = [];
        page.on('pageerror', (error) => pageErrors.push(error.message));
        await page.goto(`${cmsOrigin}/editor/`);
        await publishTheRemoval(
          page,
          previewOrigin,
          /^Guardar( \(\d+\))?$/,
          /^Publicar \(\d+\)$/,
        );
        const cover = page.locator('.preview-cover');
        await browserExpect(cover.getByRole('status')).toHaveText(
          QUIET_TEXT_ES,
          { timeout: 30_000 },
        );
        await browserExpect(cover.locator('p')).toHaveText([QUIET_TEXT_ES]);
        await browserExpect(cover.getByRole('button')).toHaveText([
          'Ir a la página de inicio',
        ]);
        await capture(page, 'cover-quiet-es.png');
        expect(pageErrors).toEqual([]);
      } finally {
        await context.close();
      }
    });
  }, 240_000);
});
