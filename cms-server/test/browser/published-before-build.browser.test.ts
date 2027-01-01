// Browser. A new page stays in the editor after its publish, while no build holds it: the preview draws it, the tree lists
// it, and it can be opened, changed, saved and deleted. The rig builds nothing, so the preview stays as a build that runs
// or has failed leaves it. The published page is in neither drawer. The texts are the English ones of
// cms-editor/src/strings/en.ts; this test does not import cms-editor.
import { type Browser, chromium, type Page } from 'playwright';
import { expect as browserExpect } from 'playwright/test';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { renderedAt } from './rendered-at.ts';
import { withRig } from './rig.ts';

const KEY = 'blog/spring-notes';
const PATH = '/blog/spring-notes';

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

const form = (page: Page) =>
  page.locator(`section.form[data-document="${KEY}"]`);
const row = (page: Page) => page.locator(`[data-tree-id="document:${KEY}"]`);
const drawer = (page: Page, name: 'unsaved' | 'saved') =>
  page.locator(`.save-bar .drawer-${name} .drawer-toggle`);
const heading = (page: Page) =>
  page.frameLocator('iframe#preview').getByRole('heading', { level: 1 });

async function openBlogList(page: Page): Promise<void> {
  await page.getByRole('tab', { name: 'All site content' }).click();
  await page.locator('[data-tree-id="collection:blog"] > .tree-row').click();
}

/** Opens the editor again, and the page from the tree, which shows it in the preview too. */
async function openAgain(page: Page, title: string): Promise<void> {
  await page.reload();
  await renderedAt(page, '/').waitFor({ state: 'attached' });
  await openBlogList(page);
  await row(page).click();
  await form(page).waitFor();
  await renderedAt(page, PATH).waitFor({ state: 'attached' });
  await browserExpect(heading(page)).toHaveText(title);
  await browserExpect(page.locator('.preview-cover')).toHaveCount(0);
}

async function save(page: Page): Promise<void> {
  const saved = page.waitForResponse(
    (response) =>
      response.url().endsWith('/api/changes') &&
      response.request().method() === 'PUT',
  );
  await page
    .locator('.save-bar')
    .getByRole('button', { name: /^Save( \(\d+\))?$/ })
    .click();
  expect((await saved).status()).toBe(200);
  await browserExpect(drawer(page, 'saved')).toContainText('1');
}

async function publish(page: Page): Promise<void> {
  const published = page.waitForResponse((response) =>
    response.url().endsWith('/api/publish'),
  );
  await page.getByRole('button', { name: 'Publish (1)', exact: true }).click();
  expect((await published).status()).toBe(200);
  await browserExpect(drawer(page, 'saved')).toHaveCount(0);
  await browserExpect(drawer(page, 'unsaved')).toHaveCount(0);
}

describe('a new page that is published, before a build holds it', () => {
  it('is drawn, listed and opened, and can be changed, published again and deleted', async () => {
    await withRig(
      inject('bundleDir'),
      async ({ cmsOrigin }) => {
        if (browser === undefined) throw new Error('Chromium did not start');
        const context = await browser.newContext();
        try {
          const page = await context.newPage();
          await page.goto(`${cmsOrigin}/editor/`);
          await renderedAt(page, '/').waitFor({ state: 'attached' });
          await openBlogList(page);
          await page.getByRole('button', { name: 'New document' }).click();
          const create = page.locator('form.content-create');
          await create.locator('select').first().selectOption('blog');
          await create.locator('input[type="text"]').fill('Spring Notes');
          await create.getByRole('button', { name: 'Create' }).click();
          await form(page).waitFor();
          await page.getByRole('button', { name: 'Add body text' }).click();
          await page.locator('#body-field').fill('Text of the notes.');
          await save(page);
          await publish(page);

          await openAgain(page, 'Spring Notes');
          await browserExpect(drawer(page, 'saved')).toHaveCount(0);
          await page.locator('#field-title').fill('Summer Notes');
          await browserExpect(heading(page)).toHaveText('Summer Notes');
          await save(page);
          await publish(page);

          await openAgain(page, 'Summer Notes');
          await page
            .locator('.form-delete')
            .getByRole('button', { name: /^Delete “/ })
            .click();
          await page
            .locator('.form-delete')
            .getByRole('button', { name: 'Delete it' })
            .click();
          await browserExpect(drawer(page, 'saved')).toContainText('1');
          await publish(page);
          await page.reload();
          await renderedAt(page, '/').waitFor({ state: 'attached' });
          await openBlogList(page);
          await browserExpect(
            page.locator('[data-tree-id="document:blog/blog-1"]'),
          ).toBeVisible();
          await browserExpect(row(page)).toHaveCount(0);
        } finally {
          await context.close();
        }
      },
      { builtFromRemote: true },
    );
  }, 240_000);
});
