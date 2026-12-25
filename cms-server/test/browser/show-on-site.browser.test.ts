// Browser. The switch that shows a document on the site, on the sample site: a new post starts shown and is saved, and a post switched off is
// saved and leaves the blog list of the preview, and its row in All site content carries a "Hidden" tag. The texts are the
// English ones of cms-editor/src/strings/en.ts; this test does not import cms-editor.
import { type Browser, chromium, type Page } from 'playwright';
import { expect as browserExpect } from 'playwright/test';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { withRig } from './rig.ts';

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

/** Opens the editor and waits for the home page of the preview to render. */
async function openEditor(page: Page, cmsOrigin: string): Promise<void> {
  await page.goto(`${cmsOrigin}/editor/`);
  await page
    .locator('footer p[data-level="ok"]')
    .filter({ hasText: /^Page \/ rendered in / })
    .waitFor({ state: 'attached' });
}

/** Presses Save, and gives the status the server answered with. */
async function save(page: Page): Promise<number> {
  const saved = page.waitForResponse(
    (response) =>
      response.request().method() === 'PUT' &&
      response.url().endsWith('/api/changes'),
  );
  await page.getByRole('button', { name: /^Save( \(\d+\))?$/ }).click();
  return (await saved).status();
}

describe('The switch that shows a document on the site', () => {
  it('is on for a new post, which is saved', async () => {
    await withRig(inject('bundleDir'), async ({ cmsOrigin }) => {
      const context = await browserOf().newContext();
      try {
        const page = await context.newPage();
        await openEditor(page, cmsOrigin);
        await page.getByRole('tab', { name: 'All site content' }).click();
        await page.getByRole('button', { name: 'New document' }).click();
        const form = page.locator('form.content-create');
        await form.locator('select').first().selectOption('blog');
        await form.locator('input[type="text"]').fill('Spring Notes');
        await form.getByRole('button', { name: 'Create' }).click();
        await page
          .locator('section.form[data-document="blog/spring-notes"]')
          .waitFor();

        await browserExpect(
          page.getByRole('switch', { name: 'Show on the site' }),
        ).toBeChecked();
        expect(await save(page)).toBe(200);
        await browserExpect(page.getByRole('alert')).toHaveCount(0);
      } finally {
        await context.close();
      }
    });
  }, 240_000);

  it('takes a post off the blog list of the preview once it is off', async () => {
    await withRig(inject('bundleDir'), async ({ cmsOrigin, previewOrigin }) => {
      const context = await browserOf().newContext();
      try {
        const page = await context.newPage();
        await openEditor(page, cmsOrigin);
        const frame = page.frameLocator('#preview');
        const show = async (path: string) => {
          const preview = page
            .frames()
            .find((item) => item.url().startsWith(previewOrigin));
          await preview?.evaluate((next) => location.assign(next), path);
          await preview?.waitForURL(`**${path}`);
        };
        const link = (id: string) =>
          frame.locator(`a[href$="/blog/${id}"]`).first();

        await show('/blog');
        await browserExpect(link('blog-5')).toBeAttached();

        await page.getByRole('tab', { name: 'All site content' }).click();
        await page
          .locator('[data-tree-id="collection:blog"] > .tree-row')
          .click();
        await page.locator('[data-tree-id="document:blog/blog-5"]').click();
        // The post opens on its own page; the list is what this test reads.
        await frame.locator('body').waitFor();
        await page
          .locator('footer p[data-level="ok"]')
          .filter({ hasText: /^Page \/blog\/blog-5 rendered in / })
          .waitFor({ state: 'attached' });
        await show('/blog');
        await browserExpect(link('blog-5')).toBeAttached();
        const control = page.getByRole('switch', {
          name: 'Show this page on the site',
        });
        await control.press('Space');
        await browserExpect(control).not.toBeChecked();
        await browserExpect(
          page.locator('nav [aria-current="location"]'),
        ).toHaveText('Show this page on the site');
        await browserExpect(
          page.getByText("Visitors won't see it once you publish."),
        ).toBeVisible();
        expect(await save(page)).toBe(200);

        await browserExpect(link('blog-5')).toHaveCount(0, { timeout: 30_000 });
        await browserExpect(link('blog-4')).toBeAttached();
      } finally {
        await context.close();
      }
    });
  }, 240_000);

  it('shows the Hidden tag on a post the site hides, beside its unsaved dot, and keeps the tag after the save', async () => {
    await withRig(inject('bundleDir'), async ({ cmsOrigin }) => {
      const context = await browserOf().newContext();
      try {
        const page = await context.newPage();
        await openEditor(page, cmsOrigin);
        await page.getByRole('tab', { name: 'All site content' }).click();
        await page
          .locator('[data-tree-id="collection:blog"] > .tree-row')
          .click();
        const row = page.locator('[data-tree-id="document:blog/blog-5"]');
        await browserExpect(row.locator('[data-badge="hidden"]')).toHaveCount(
          0,
        );

        await row.click();
        const control = page.getByRole('switch', {
          name: 'Show this page on the site',
        });
        await control.press('Space');
        await browserExpect(control).not.toBeChecked();
        await page.locator('.panel-back').click();
        await page.getByRole('tab', { name: 'All site content' }).click();

        await browserExpect(row.locator('[data-badge="hidden"]')).toHaveText(
          'Hidden',
        );
        await browserExpect(row.locator('.draft-dot')).toHaveCount(1);

        expect(await save(page)).toBe(200);
        await browserExpect(row.locator('.draft-dot')).toHaveCount(0);
        await browserExpect(row.locator('[data-badge="hidden"]')).toHaveText(
          'Hidden',
        );
      } finally {
        await context.close();
      }
    });
  }, 240_000);
});
