// Browser. A page the preview node cannot render is said in the status bar and in the page's list, with a warning beside
// Save and Publish while the page reads a change, and the publish is told what the page reads. All of it goes when the
// page renders again. The preview node's answer is replaced in the browser, so no site code has to be broken. The texts are
// the English ones of cms-editor/src/strings/en.ts; this test does not import cms-editor.
import {
  cpSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';
import { type Browser, chromium } from 'playwright';
import { expect as browserExpect } from 'playwright/test';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { withRig } from './rig.ts';

const PATH = '/blog/blog-1';
const POST = 'blog/blog-1';
const LINE = "Cannot read properties of undefined (reading 'title')";
const NOTE =
  "This page could not be rendered. Check your last change, or ask the site's developer.";
const WARNING = `${PATH} could not be rendered. Open it and fix it before you publish.`;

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

/** A copy of the bundle in which the page /fixtures/json-lookup throws each time it is rendered: its built code is given
 *  a table that no longer knows the icon of the site's data file. */
function bundleWithBrokenPage(bundle: string): string {
  const broken = `${bundle}-broken-page`;
  cpSync(bundle, broken, { recursive: true });
  const chunks = path.join(broken, 'server', 'chunks');
  const name = readdirSync(chunks).find((file) =>
    file.startsWith('json-lookup_'),
  );
  if (name === undefined) throw new Error('no chunk of the lookup page');
  const file = path.join(chunks, name);
  const code = readFileSync(file, 'utf8');
  if (!code.includes('"FaFacebook"')) throw new Error('no table to break');
  writeFileSync(file, code.replace('"FaFacebook"', '"NoFacebook"'));
  return broken;
}

describe('a page that cannot be rendered', () => {
  it('is said in the editor and to the publish, until the page renders again', async () => {
    await withRig(inject('bundleDir'), async ({ cmsOrigin, previewOrigin }) => {
      if (browser === undefined) throw new Error('Chromium did not start');
      const context = await browser.newContext();
      try {
        const page = await context.newPage();
        const rendered = (path: string) =>
          page
            .locator('footer p[data-level="ok"]')
            .filter({ hasText: `Page ${path} rendered in ` })
            .waitFor({ state: 'attached' });
        await page.goto(`${cmsOrigin}/editor/`);
        await rendered('/');
        const frame = page
          .frames()
          .find((item) => item.url().startsWith(previewOrigin));
        if (frame === undefined) throw new Error('no preview frame');
        await frame.evaluate((next) => {
          location.assign(next);
        }, PATH);
        await rendered(PATH);
        await page
          .locator('aside li', { hasText: POST })
          .getByRole('button', { name: POST })
          .click();
        await page.locator('#field-title').fill('Changed title');
        await page.getByRole('button', { name: /^Save( \(\d+\))?$/ }).click();
        await page.getByText('Saved.', { exact: true }).waitFor();
        await page.locator('.panel-back').click();

        const render = `${previewOrigin}/__preview/render**`;
        await context.route(render, (route) =>
          route.fulfill({
            status: 500,
            contentType: 'text/plain',
            headers: { 'access-control-allow-origin': previewOrigin },
            body: `Page render failed: ${LINE}`,
          }),
        );
        await page.getByRole('button', { name: 'Reload preview' }).click();

        await browserExpect(page.locator('aside .render-warning p')).toHaveText(
          [NOTE, LINE],
        );
        await browserExpect(
          page.locator('footer p[data-level="error"]'),
        ).toHaveText(`Could not render ${PATH}: ${LINE}`);
        await browserExpect(
          page.locator('.save-bar .render-warning'),
        ).toHaveText(WARNING);

        let sent: unknown;
        await context.route('**/api/publish', (route) => {
          sent = route.request().postDataJSON();
          return route.fulfill({
            json: { commit: null, overwritten: [], renamed: [] },
          });
        });
        await page
          .getByRole('button', { name: /^Publish( \(\d+\))?$/ })
          .click();
        await expect
          .poll(() => sent)
          .toEqual({ renderFailed: expect.arrayContaining([POST]) });

        await context.unroute(render);
        await page.getByRole('button', { name: 'Reload preview' }).click();
        await browserExpect(page.locator('.render-warning')).toHaveCount(0);
      } finally {
        await context.close();
      }
    });
  }, 240_000);

  // The page is served as it was built, with the bridge, and its first render with the editor's state is what fails.
  it('is said on the first visit of a page whose code throws', async () => {
    const broken = bundleWithBrokenPage(inject('bundleDir'));
    try {
      await withRig(broken, async ({ cmsOrigin, previewOrigin }) => {
        if (browser === undefined) throw new Error('Chromium did not start');
        const context = await browser.newContext();
        try {
          const page = await context.newPage();
          await page.goto(`${cmsOrigin}/editor/`);
          await page
            .locator('footer p[data-level="ok"]')
            .filter({ hasText: 'Page / rendered in ' })
            .waitFor({ state: 'attached' });
          const frame = page
            .frames()
            .find((item) => item.url().startsWith(previewOrigin));
          if (frame === undefined) throw new Error('no preview frame');
          await frame.evaluate(() => {
            location.assign('/fixtures/json-lookup');
          });
          const line = 'unknown icon FaFacebook';
          await browserExpect(
            page.locator('footer p[data-level="error"]'),
          ).toHaveText(`Could not render /fixtures/json-lookup: ${line}`);
          await browserExpect(
            page.locator('aside .render-warning p'),
          ).toHaveText([NOTE, line]);
        } finally {
          await context.close();
        }
      });
    } finally {
      rmSync(broken, { recursive: true, force: true });
    }
  }, 240_000);
});
