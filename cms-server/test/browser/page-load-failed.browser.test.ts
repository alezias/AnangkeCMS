// Browser. A page the site renders on demand that throws while it is loaded has no bridge: the preview node's 500 page
// tells the editor, which says it as it says a failed render, until the page loads again. The fixture page fails when the
// request carries a header, which the browser adds here. The texts are the English ones of cms-editor/src/strings/en.ts;
// this test does not import cms-editor.
import { type Browser, chromium, type Page } from 'playwright';
import { expect as browserExpect } from 'playwright/test';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { withRig } from './rig.ts';

const PATH = '/fixtures/load-failure';
const POST = 'blog/blog-1';
const NOTE =
  "This page is not working. Check your last change, or ask the site's developer.";
const WARNING = `${PATH} is not working. Fix it before you publish.`;
/** It would end the script of the page that reports it, were it not escaped. */
const LINE = '</script><script>document.title = "injected"</script>';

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

const rendered = (page: Page, path: string) =>
  page
    .locator('footer p[data-level="ok"]')
    .filter({ hasText: `Page ${path} rendered in ` })
    .waitFor({ state: 'attached' });

/** Opens the editor on the home page and returns the preview frame. */
async function openEditor(
  page: Page,
  cmsOrigin: string,
  previewOrigin: string,
) {
  await page.goto(`${cmsOrigin}/editor/`);
  await rendered(page, '/');
  const frame = page
    .frames()
    .find((item) => item.url().startsWith(previewOrigin));
  if (frame === undefined) throw new Error('no preview frame');
  return frame;
}

describe('a page that throws while it is loaded', () => {
  it('is said in the editor and to the publish, until the page loads again', async () => {
    await withRig(inject('bundleDir'), async ({ cmsOrigin, previewOrigin }) => {
      if (browser === undefined) throw new Error('Chromium did not start');
      const context = await browser.newContext();
      try {
        const page = await context.newPage();
        const frame = await openEditor(page, cmsOrigin, previewOrigin);
        await frame.evaluate(() => {
          location.assign('/blog/blog-1');
        });
        await rendered(page, '/blog/blog-1');
        await page
          .locator('aside li', { hasText: POST })
          .getByRole('button', { name: POST })
          .click();
        await page.locator('#field-title').fill('Changed title');
        await page.getByRole('button', { name: /^Save( \(\d+\))?$/ }).click();
        await page.getByText('Saved.', { exact: true }).waitFor();
        await page.locator('.panel-back').click();

        const target = `${previewOrigin}${PATH}**`;
        await context.route(target, (route) =>
          route.continue({
            headers: {
              ...route.request().headers(),
              'x-fixture-fail': LINE,
            },
          }),
        );
        await frame.evaluate((next) => {
          location.assign(next);
        }, PATH);

        await browserExpect(page.locator('aside .render-warning p')).toHaveText(
          [NOTE, LINE],
        );
        await browserExpect(
          page.locator('footer p[data-level="error"]'),
        ).toHaveText(`Could not render ${PATH}: ${LINE}`);
        await browserExpect(
          page.locator('.save-bar .render-warning'),
        ).toHaveText(WARNING);
        // The entries of the page before are not listed, and the message ran no script.
        await browserExpect(page.locator('aside .list-group')).toHaveCount(0);
        expect(await frame.title()).toBe('Internal Server Error');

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
        // What the page reads is not known.
        await expect.poll(() => sent).toEqual({ renderFailed: [] });

        await context.unroute(target);
        await page.getByRole('button', { name: 'Reload preview' }).click();
        await rendered(page, PATH);
        await browserExpect(page.locator('.render-warning')).toHaveCount(0);
      } finally {
        await context.close();
      }
    });
  }, 240_000);

  it("leaves a site's own 500 page as it is", async () => {
    await withRig(inject('bundleDir'), async ({ cmsOrigin, previewOrigin }) => {
      if (browser === undefined) throw new Error('Chromium did not start');
      const context = await browser.newContext();
      try {
        const page = await context.newPage();
        const frame = await openEditor(page, cmsOrigin, previewOrigin);
        await context.route(`${previewOrigin}${PATH}**`, (route) =>
          route.continue({
            headers: {
              ...route.request().headers(),
              'x-fixture-fail': 'own',
            },
          }),
        );
        const answer = page.waitForResponse(`${previewOrigin}${PATH}`);
        await frame.evaluate((next) => {
          location.assign(next);
        }, PATH);
        const response = await answer;
        expect(response.status()).toBe(500);
        expect(await response.text()).toBe(
          "<!doctype html><h1>The site's own error page</h1>",
        );
      } finally {
        await context.close();
      }
    });
  }, 240_000);
});

describe('a component of such a page that throws while the page renders', () => {
  const COMPONENT = '/fixtures/component-failure';
  const COMPONENT_LINE = 'The component could not load its data';
  const COMPONENT_NOTE = `${COMPONENT} is not working. Fix it before you publish.`;

  it.each([
    ['at once, with no content before it', { 'x-fixture-child': 'now' }],
    [
      'at once, after content',
      { 'x-fixture-child': 'now', 'x-fixture-before': '1' },
    ],
    [
      'after an await, with no content before it',
      { 'x-fixture-child': 'later' },
    ],
    [
      'after an await, after content',
      { 'x-fixture-child': 'later', 'x-fixture-before': '1' },
    ],
  ])(
    'is said in the editor, which drops the list of the page before, when it throws %s',
    async (_, headers) => {
      await withRig(
        inject('bundleDir'),
        async ({ cmsOrigin, previewOrigin }) => {
          if (browser === undefined) throw new Error('Chromium did not start');
          const context = await browser.newContext();
          try {
            const page = await context.newPage();
            const frame = await openEditor(page, cmsOrigin, previewOrigin);
            await frame.evaluate(() => {
              location.assign('/blog/blog-1');
            });
            await rendered(page, '/blog/blog-1');
            await page
              .locator('aside li', { hasText: POST })
              .getByRole('button', { name: POST })
              .click();
            await page.locator('#field-title').fill('Changed title');
            await page
              .getByRole('button', { name: /^Save( \(\d+\))?$/ })
              .click();
            await page.getByText('Saved.', { exact: true }).waitFor();
            await page.locator('.panel-back').click();
            await browserExpect(
              page.locator('aside .list-group'),
            ).not.toHaveCount(0);
            // The component's page renders fail while the navigation does: the node renders it with the same error, which
            // the navigation's header cannot reach (a render forwards only the host, the content type and the fetch site).
            // Only that page's renders are answered so: a render of the page before, which the editor may still send after
            // the save, must not fail, or the editor names that page instead.
            let failing = true;
            await context.route(
              (url) =>
                url.origin === previewOrigin &&
                url.pathname === '/__preview/render' &&
                url.searchParams.get('path') === COMPONENT,
              (route) =>
                failing
                  ? route.fulfill({
                      status: 500,
                      contentType: 'text/plain',
                      body: `Page render failed: ${COMPONENT_LINE}`,
                    })
                  : route.continue(),
            );
            const target = `${previewOrigin}${COMPONENT}**`;
            await context.route(target, (route) =>
              route.continue({
                headers: {
                  ...route.request().headers(),
                  'x-fixture-fail': COMPONENT_LINE,
                  ...headers,
                },
              }),
            );
            await frame.evaluate((next) => {
              location.assign(next);
            }, COMPONENT);

            await browserExpect(
              page.locator('aside .render-warning p'),
            ).toHaveText([NOTE, COMPONENT_LINE]);
            await browserExpect(
              page.locator('footer p[data-level="error"]'),
            ).toHaveText(`Could not render ${COMPONENT}: ${COMPONENT_LINE}`);
            await browserExpect(
              page.locator('.save-bar .render-warning'),
            ).toHaveText(COMPONENT_NOTE);
            await browserExpect(page.locator('aside .list-group')).toHaveCount(
              0,
            );

            failing = false;
            await context.unroute(target);
            await page.getByRole('button', { name: 'Reload preview' }).click();
            await rendered(page, COMPONENT);
            await browserExpect(page.locator('.render-warning')).toHaveCount(0);
          } finally {
            await context.close();
          }
        },
      );
    },
    240_000,
  );
});
