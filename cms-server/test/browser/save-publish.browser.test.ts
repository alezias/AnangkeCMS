import { type Browser, chromium, type Page, type Route } from 'playwright';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { git } from '../helpers/git.ts';
import { withRig } from './rig.ts';

const bundle = inject('bundleDir');
const post = 'blog/blog-1';
const author = 'authors/ana-torres';
let browser: Browser;

beforeAll(async () => {
  browser = await chromium.launch({
    headless: true,
    executablePath:
      process.env.CHROME_PATH ||
      'C:/Program Files/Google/Chrome/Application/chrome.exe',
  });
}, 120_000);
afterAll(async () => {
  await browser?.close();
});

async function openPost(page: Page, cmsOrigin: string, previewOrigin: string) {
  await page.goto(`${cmsOrigin}/editor/`);
  await page
    .locator('footer p[data-level="ok"]')
    .filter({ hasText: /^Page \/ rendered in / })
    .waitFor({ state: 'attached' });
  const frame = page
    .frames()
    .find((item) => item.url().startsWith(previewOrigin));
  if (!frame) throw new Error('preview frame missing');
  await frame.evaluate(() => location.assign('/blog/blog-1'));
  await page
    .locator('footer p[data-level="ok"]')
    .filter({ hasText: /^Page \/blog\/blog-1 rendered in / })
    .waitFor({ state: 'attached' });
}

async function openDocument(page: Page, key: string) {
  // The document that is open hides the list: Back closes it first, and its draft stays.
  const back = page.locator('.panel-back');
  if ((await back.count()) > 0) await back.click();
  // The page's row opens it.
  await page
    .locator('aside li', { hasText: key })
    .getByRole('button', { name: key })
    .first()
    .click();
  await page.locator(`section.form[data-document="${key}"]`).waitFor();
}

/** The CMS's own answer to the page's request. Node does not resolve `cms.localhost`, so the fetch goes to 127.0.0.1, which the CMS accepts as a Host. */
function cmsAnswer(route: Route) {
  const url = new URL(route.request().url());
  url.hostname = '127.0.0.1';
  return route.fetch({ url: url.toString() });
}

function field(page: Page, label: RegExp) {
  return page
    .locator('section.form .field')
    .filter({ has: page.locator('.label', { hasText: label }) })
    .locator('input, textarea, select')
    .first();
}

describe('editor save and publish', () => {
  it('saves two documents, clears their drafts, and publishes to the remote', async () => {
    await withRig(bundle, async ({ cmsOrigin, previewOrigin, remote }) => {
      const context = await browser.newContext();
      try {
        const page = await context.newPage();
        await openPost(page, cmsOrigin, previewOrigin);
        await openDocument(page, post);
        await field(page, /^Title/).fill('Saved browser title');
        await openDocument(page, author);
        await field(page, /^Name/).fill('Saved browser author');
        const before = (await git(remote, ['rev-parse', 'main'])).trim();
        const save = page.waitForResponse(
          (response) =>
            response.url().endsWith('/api/changes') &&
            response.request().method() === 'PUT',
        );
        await page.getByRole('button', { name: /^Save( \(\d+\))?$/ }).click();
        expect((await save).status()).toBe(200);
        await page.getByText('Saved.', { exact: true }).waitFor();
        await page.reload();
        expect(
          await page.evaluate(() =>
            Object.keys(localStorage).filter((key) =>
              key.startsWith('avc:v1:'),
            ),
          ),
        ).toEqual([]);
        const publish = page.waitForResponse(
          (response) =>
            response.url().endsWith('/api/publish') &&
            response.request().method() === 'POST',
        );
        // The button is named by the count of saved documents only once the server's list is read after the reload, so the
        // test waits for that name: the two documents saved above.
        await page
          .getByRole('button', { name: 'Publish (2)', exact: true })
          .click();
        const answer = await publish;
        expect(answer.status()).toBe(200);
        const body: { commit: string } = await answer.json();
        expect(body.commit).not.toBe(before);
        expect((await git(remote, ['rev-parse', 'main'])).trim()).toBe(
          body.commit,
        );
      } finally {
        await context.close();
      }
    });
  }, 240_000);

  it('flags a restored draft when the server revision changed', async () => {
    await withRig(bundle, async ({ cmsOrigin, previewOrigin }) => {
      const context = await browser.newContext();
      try {
        const page = await context.newPage();
        await openPost(page, cmsOrigin, previewOrigin);
        await openDocument(page, post);
        await field(page, /^Title/).fill('My restored draft');
        await page.waitForFunction(() =>
          Object.keys(localStorage).some((key) => key.endsWith('blog/blog-1')),
        );
        const status = await page.evaluate(async (key) => {
          const response = await fetch(
            `/api/documents?key=${encodeURIComponent(key)}`,
          );
          const doc: {
            revision: string;
            value: { data: Record<string, unknown>; body: string };
          } = await response.json();
          const changed = await fetch('/api/changes', {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              changes: [
                {
                  document: key,
                  baseRevision: doc.revision,
                  data: {
                    ...doc.value,
                    data: { ...doc.value.data, title: 'Changed elsewhere' },
                  },
                },
              ],
            }),
          });
          return changed.status;
        }, post);
        expect(status).toBe(200);
        await openPost(page, cmsOrigin, previewOrigin);
        await openDocument(page, post);
        expect(await field(page, /^Title/).inputValue()).toBe(
          'My restored draft',
        );
        await page
          .getByText('This document changed since you started editing it.', {
            exact: true,
          })
          .waitFor();
        expect(
          await page.getByRole('button', { name: 'Keep mine' }).count(),
        ).toBe(1);
        expect(
          await page.getByRole('button', { name: 'Use the others' }).count(),
        ).toBe(1);
      } finally {
        await context.close();
      }
    });
  }, 240_000);

  it('shows Saved, then the preview update line while the save build runs', async () => {
    await withRig(bundle, async ({ cmsOrigin, previewOrigin }) => {
      const context = await browser.newContext();
      try {
        const page = await context.newPage();
        await openPost(page, cmsOrigin, previewOrigin);
        await openDocument(page, post);
        await field(page, /^Title/).fill('Built browser title');
        // The rig runs with --bundle, so no builder runs: the save's answer asks for a build, and the status reports one
        // running until this test lets it end. Everything else is the real server.
        let building = false;
        await page.route('**/api/changes', async (route) => {
          if (route.request().method() !== 'PUT') return route.continue();
          const response = await cmsAnswer(route);
          const body: Record<string, unknown> = await response.json();
          building = true;
          await route.fulfill({
            status: response.status(),
            json: { ...body, rebuild: true },
          });
        });
        await page.route('**/api/status', async (route) => {
          const response = await cmsAnswer(route);
          const body: Record<string, unknown> = await response.json();
          if (building)
            body.build = { state: 'building', error: null, failedCommit: null };
          await route.fulfill({ status: response.status(), json: body });
        });
        await page.getByRole('button', { name: /^Save( \(\d+\))?$/ }).click();
        await page
          .getByRole('button', { name: 'Saved', exact: true })
          .waitFor();
        await page
          .getByText('Saved. The preview is updating.', { exact: true })
          .waitFor();
        building = false;
        await page.getByRole('button', { name: /^Save( \(\d+\))?$/ }).waitFor();
        await page.waitForFunction(
          () =>
            document.querySelector('[aria-live="polite"]')?.textContent === '',
        );
      } finally {
        await context.close();
      }
    });
  }, 240_000);
});
