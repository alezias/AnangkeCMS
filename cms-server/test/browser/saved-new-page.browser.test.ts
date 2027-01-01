// Browser. The page of a new document that is saved and not published. The build has no file for it, so the preview starts it
// empty and loads it once with its render: its component script runs once, on the new content, and a later edit is patched.
// An address with no page still says so, and once the site is published the built page answers. The site is the preview
// node's fixture walks-site, whose permalink is given here. The texts are the English ones of cms-editor/src/strings/en.ts.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { type Browser, chromium, type Frame, type Page } from 'playwright';
import { expect as browserExpect } from 'playwright/test';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildThroughCache } from '../../../scripts/lib/build-cache.ts';
import { previewBundleKey } from '../../../scripts/lib/bundle-keys.ts';
import { childEnvironment } from '../../src/preview/child-env.ts';
import { renderedAt } from './rendered-at.ts';
import { type Rig, withRig } from './rig.ts';

const CMS_DIR = path.resolve(import.meta.dirname, '../..');
const REPO_DIR = path.resolve(CMS_DIR, '..');
const SITE = {
  source: 'walks-site',
  config: 'test/fixtures/walks-site/site.config.ts',
  permalinks: { walks: '/walks/{id}' },
} as const;
const NEW_KEY = 'walks/forest-loop';
const NEW_PATH = '/walks/forest-loop';
const NO_PAGE = 'There is no page at this address.';

let browser: Browser | undefined;
let workDir: string;
let bundle: string;

beforeAll(async () => {
  fs.mkdirSync(path.join(CMS_DIR, '.build'), { recursive: true });
  workDir = fs.mkdtempSync(path.join(CMS_DIR, '.build', 'saved-new-page-'));
  bundle = path.join(workDir, 'bundle');
  await buildThroughCache({
    cacheRoot: path.join(CMS_DIR, '.build', 'bundle-cache'),
    key: previewBundleKey(REPO_DIR, SITE.config, '', '', ''),
    target: bundle,
    build: (dir) => {
      const build = spawnSync(
        process.execPath,
        ['src/build.ts', SITE.config, '--out', dir, '--bundle-id', 'walks-1'],
        {
          cwd: path.join(REPO_DIR, 'preview-render-server'),
          env: childEnvironment(process.env, 'build'),
          encoding: 'utf8',
          timeout: 240_000,
        },
      );
      if (build.status !== 0)
        throw new Error(
          `The build failed (${build.status}):\n${build.stdout}\n${build.stderr}`,
        );
    },
  });
  browser = await chromium.launch({
    headless: true,
    executablePath:
      process.env.CHROME_PATH ??
      'C:/Program Files/Google/Chrome/Application/chrome.exe',
  });
}, 300_000);

afterAll(async () => {
  await browser?.close();
  fs.rmSync(workDir, { recursive: true, force: true });
});

/** Opens the editor on its home page and runs `check` with it. `built` undefined: the CMS builds the site itself. */
async function onEditor(
  built: string | undefined,
  check: (page: Page, rig: Rig) => Promise<void>,
): Promise<void> {
  await withRig(
    built,
    async (rig) => {
      if (browser === undefined) throw new Error('Chromium did not start');
      const context = await browser.newContext();
      try {
        const page = await context.newPage();
        const errors: string[] = [];
        page.on('pageerror', (error) => errors.push(error.message));
        await page.goto(`${rig.cmsOrigin}/editor/`);
        await renderedAt(page, '/').waitFor({ state: 'attached' });
        await check(page, rig);
        expect(errors).toEqual([]);
      } finally {
        await context.close();
      }
    },
    { site: SITE },
  );
}

/** The preview frame, whatever its page is now. */
function previewOf(page: Page, { previewOrigin }: Rig): Frame {
  const frame = page
    .frames()
    .find((item) => item.url().startsWith(previewOrigin));
  if (frame === undefined) throw new Error('no preview frame');
  return frame;
}

/** Makes the walk "Forest loop" in All site content and saves it. `hidden` turns its Hidden switch on first. */
async function saveNewWalk(
  page: Page,
  { hidden = false, summary = '' } = {},
): Promise<void> {
  await page.getByRole('tab', { name: 'All site content' }).click();
  await page.getByRole('button', { name: 'New document' }).click();
  const form = page.locator('form.content-create');
  await form.locator('select').first().selectOption('walks');
  await form.locator('input[type="text"]').fill('Forest loop');
  await form.getByRole('button', { name: 'Create' }).click();
  await page.locator(`section.form[data-document="${NEW_KEY}"]`).waitFor();
  if (hidden) await page.locator('#field-hidden').click();
  if (summary !== '') await page.locator('#field-summary').fill(summary);
  const saved = page.waitForResponse(
    (response) =>
      response.request().method() === 'PUT' &&
      response.url().endsWith('/api/changes'),
  );
  await page
    .locator('.save-bar')
    .getByRole('button', { name: /^Save( \(\d+\))?$/ })
    .click();
  expect((await saved).status()).toBe(200);
}

/** Types an address in the page picker and goes to it. */
async function go(page: Page, address: string): Promise<void> {
  await page.locator('.page-button').click();
  await page.getByRole('textbox', { name: 'Address' }).fill(address);
  await page.getByRole('button', { name: 'Show', exact: true }).click();
}

/** Waits for the new page with its scripts run: once, and on its own content. */
async function newPageShown(page: Page, rig: Rig): Promise<Frame> {
  const frame = previewOf(page, rig);
  await browserExpect
    .poll(
      () =>
        frame
          .evaluate(() => (window as unknown as { runs?: string[] }).runs)
          .catch(() => undefined),
      { timeout: 30_000 },
    )
    .toEqual(['Forest loop']);
  await renderedAt(page, NEW_PATH).waitFor({ state: 'attached' });
  expect(new URL(frame.url()).pathname).toBe(NEW_PATH);
  await browserExpect(frame.locator('h1')).toHaveText('Forest loop');
  await browserExpect(frame.locator('h1')).toHaveCSS('color', 'rgb(0, 90, 60)');
  // Nothing to see of the walk whose built page the head comes from. The title can still be the loading one after the body shows.
  await browserExpect
    .poll(() => frame.title().catch(() => undefined), { timeout: 30_000 })
    .toBe('Forest loop');
  await browserExpect(frame.locator('body')).not.toContainText(
    /Coast path|Along the cliffs/,
  );
  await browserExpect(page.getByText(NO_PAGE)).toHaveCount(0);
  return frame;
}

describe('the page of a saved new document, before it is published', () => {
  it('shows from See its page, runs its script once, and patches a later edit', async () => {
    await onEditor(bundle, async (page, rig) => {
      await saveNewWalk(page);
      await page.getByRole('button', { name: 'See its page' }).click();
      const frame = await newPageShown(page, rig);

      await frame.evaluate(() => {
        (window as unknown as { kept: boolean }).kept = true;
      });
      await page.locator('#field-title').fill('Forest loop by night');
      await browserExpect(frame.locator('h1')).toHaveText(
        'Forest loop by night',
      );
      // Longer than the wait before a reload.
      await page.waitForTimeout(1500);
      expect(
        await frame.evaluate(() => {
          const { kept, runs } = window as unknown as {
            kept?: boolean;
            runs?: string[];
          };
          return { kept, runs };
        }),
      ).toEqual({ kept: true, runs: ['Forest loop'] });

      // A reload of the preview gives the same page again, with the unsaved title.
      await page.getByRole('button', { name: 'Reload preview' }).click();
      await browserExpect
        .poll(
          () =>
            frame
              .evaluate(() => (window as unknown as { runs?: string[] }).runs)
              .catch(() => undefined),
          { timeout: 30_000 },
        )
        .toEqual(['Forest loop by night']);
    });
  }, 180_000);

  it('has its own description and Open Graph tags once it has settled, with no unsaved changes', async () => {
    await onEditor(bundle, async (page, rig) => {
      await saveNewWalk(page, { summary: 'Under the oaks.' });
      await browserExpect(page.getByText('No unsaved changes')).toBeVisible();
      // Each render that the page asked for, with the documents the editor sent for it. The probe's are left out.
      const renders: { sent: string[]; mode: string | undefined }[] = [];
      page.on('response', async (response) => {
        if (!response.url().includes('/__preview/render')) return;
        const asked = response.request().postDataJSON() as {
          documents: object;
          probe?: unknown;
        };
        if (asked.probe !== undefined) return;
        const { mode } = (await response.json()) as { mode?: string };
        renders.push({ sent: Object.keys(asked.documents), mode });
      });
      await page.getByRole('button', { name: 'See its page' }).click();
      const frame = await newPageShown(page, rig);
      // The render after the reload has no mode. With nothing unsaved, the editor still sends the saved document for it.
      await browserExpect
        .poll(() => renders.at(-1))
        .toEqual({ sent: [NEW_KEY], mode: undefined });
      await renderedAt(page, NEW_PATH).waitFor({ state: 'attached' });
      await browserExpect
        .poll(
          () =>
            frame
              .evaluate(() =>
                Object.fromEntries(
                  [...document.head.querySelectorAll('meta')].map((meta) => [
                    meta.getAttribute('name') ?? meta.getAttribute('property'),
                    meta.getAttribute('content'),
                  ]),
                ),
              )
              .catch(() => undefined),
          { timeout: 30_000 },
        )
        .toMatchObject({
          description: 'Under the oaks.',
          'og:title': 'Forest loop',
          'og:description': 'Under the oaks.',
        });
    });
  }, 180_000);

  it('shows from All site content', async () => {
    await onEditor(bundle, async (page, rig) => {
      await saveNewWalk(page);
      await page.locator('.panel-back').click();
      await page
        .locator('[data-tree-id="collection:walks"] > .tree-row')
        .click();
      await page.locator(`[data-tree-id="document:${NEW_KEY}"]`).click();
      await newPageShown(page, rig);
      await browserExpect(
        page.locator(`section.form[data-document="${NEW_KEY}"]`),
      ).toBeVisible();
    });
  }, 180_000);

  it('shows a hidden entry that the site lists in a preview', async () => {
    await onEditor(bundle, async (page, rig) => {
      await saveNewWalk(page, { hidden: true });
      await page.getByRole('button', { name: 'See its page' }).click();
      await newPageShown(page, rig);
    });
  }, 180_000);

  it.each([
    ['of a route with built pages', '/walks/nowhere'],
    ['of a route with no built page', '/notices/spring'],
  ])(
    'says that there is no page at an address %s, and shows nothing of another page',
    async (_case, address) => {
      await onEditor(bundle, async (page, rig) => {
        const statuses: number[] = [];
        page.on('response', (response) => {
          if (response.url() === `${rig.previewOrigin}${address}`)
            statuses.push(response.status());
        });
        await go(page, address);
        await browserExpect(page.locator('.no-page p')).toHaveText(NO_PAGE, {
          timeout: 30_000,
        });
        await browserExpect(page.locator('.page-button')).toHaveText(address);
        await browserExpect(page.locator('.preview-cover')).toHaveCount(0);
        await browserExpect
          .poll(
            () =>
              previewOf(page, rig)
                .evaluate(() => ({
                  title: document.title,
                  elements:
                    document.body.querySelectorAll(':not(script)').length,
                  styles: document.querySelectorAll('style, link, meta[name]')
                    .length,
                }))
                .catch(() => undefined),
            { timeout: 30_000 },
          )
          .toEqual({ title: 'Not Found', elements: 0, styles: 0 });
        // The page that starts empty is the one that asks for its render.
        expect(statuses).toEqual([address === '/walks/nowhere' ? 200 : 404]);

        // The preview is free to go on.
        await go(page, '/walks/coast');
        await renderedAt(page, '/walks/coast').waitFor({ state: 'attached' });
        await browserExpect(page.locator('.no-page')).toHaveCount(0);
      });
    },
    180_000,
  );

  it('is the built page once the site is published', async () => {
    await onEditor(undefined, async (page, rig) => {
      await saveNewWalk(page);
      await page.getByRole('button', { name: 'See its page' }).click();
      const frame = await newPageShown(page, rig);
      const plainStatus = () =>
        frame
          .evaluate(async () => (await fetch(location.pathname)).status)
          .catch(() => 0);
      expect(await plainStatus()).toBe(404);
      await page.getByRole('button', { name: /^Publish \(1\)$/ }).click();
      await browserExpect
        .poll(plainStatus, { timeout: 150_000, intervals: [1000] })
        .toBe(200);
      await page.getByRole('button', { name: 'Reload preview' }).click();
      await newPageShown(page, rig);
    });
  }, 400_000);
});
