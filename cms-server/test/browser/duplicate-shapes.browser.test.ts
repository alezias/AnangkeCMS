// Browser. Duplicate on posts that are not kept as `<id>.md`: one that is the `index` of a folder of its own, and one in
// MDX. The copy, which has no file yet, shows its picture in the preview, and is saved in the shape of its source. The
// site is built from the edited content, and the texts are the English ones of cms-editor/src/strings/en.ts.
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { type Browser, chromium, type Page } from 'playwright';
import { expect as browserExpect } from 'playwright/test';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { renderedAt } from './rendered-at.ts';
import { withRig } from './rig.ts';

const MDX_LINE = 'You will see this text in the preview after you publish it.';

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

/** The first post becomes a folder, with a picture named from the site root, and the second one MDX. */
async function reshape(siteFolder: string): Promise<void> {
  const blog = join(siteFolder, 'src/content/blog');
  const first = await readFile(join(blog, 'blog-1.md'), 'utf8');
  await mkdir(join(blog, 'blog-1'));
  await writeFile(
    join(blog, 'blog-1/index.md'),
    first.replace('../../assets/', '/src/assets/'),
  );
  await rm(join(blog, 'blog-1.md'));
  await writeFile(
    join(blog, 'blog-2.mdx'),
    await readFile(join(blog, 'blog-2.md'), 'utf8'),
  );
  await rm(join(blog, 'blog-2.md'));
}

/** Waits until the post's picture in the preview is the file `name`, loaded. */
async function shows(page: Page, name: string): Promise<void> {
  const image = page.frameLocator('#preview').locator('article img').first();
  await browserExpect(image).toHaveAttribute('src', new RegExp(name), {
    timeout: 30_000,
  });
  await browserExpect
    .poll(() =>
      image.evaluate((element) => (element as HTMLImageElement).naturalWidth),
    )
    .toBeGreaterThan(0);
}

/** Names another picture in the cover of the open form. With the field cleared first, the value it writes starts from
 *  the document's own file. */
async function chooseCover(page: Page, name: string): Promise<void> {
  const field = page
    .locator('section.form .field')
    .filter({ has: page.locator('.label', { hasText: /^Cover/ }) });
  await field.getByRole('button', { name: 'Clear' }).click();
  await field.getByRole('button', { name: 'Choose image' }).click();
  await page.locator('dialog .picker-item', { hasText: name }).click();
  await page.getByRole('button', { name: 'Use this image' }).click();
}

/** Duplicates the post in view under `title`, waits for the copy's page, and checks the picture it shows. */
async function duplicate(
  page: Page,
  title: string,
  path: string,
  picture: string,
): Promise<void> {
  await page.locator('.page-button').click();
  await page.locator('.page-menu .page-action button').nth(1).click();
  await page.getByLabel('Title').fill(title);
  await page.getByRole('button', { name: 'Create' }).click();
  await renderedAt(page, path).waitFor({ state: 'attached' });
  await shows(page, picture);
}

async function save(page: Page): Promise<void> {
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

describe('Duplicate, on a post whose file is not the usual one', () => {
  it('previews the copy from the file it will have, and saves it there', async () => {
    await withRig(
      undefined,
      async ({ cmsOrigin, previewOrigin }) => {
        if (browser === undefined) throw new Error('Chromium did not start');
        const context = await browser.newContext();
        try {
          const page = await context.newPage();
          await page.goto(`${cmsOrigin}/editor/`);
          await renderedAt(page, '/').waitFor({
            state: 'attached',
            timeout: 120_000,
          });
          const visit = async (path: string) => {
            await page
              .frames()
              .find((item) => item.url().startsWith(previewOrigin))
              ?.evaluate((to) => location.assign(to), path);
            await renderedAt(page, path).waitFor({ state: 'attached' });
          };
          // Asked from the page: only the browser knows the name cms.localhost.
          const fileOf = (key: string): Promise<unknown> =>
            page.evaluate(async (asked) => {
              const answer = await fetch(`/api/documents?key=${asked}`);
              return ((await answer.json()) as { file?: unknown }).file;
            }, key);

          await visit('/blog/blog-1');
          await duplicate(
            page,
            'A folder copy',
            '/blog/a-folder-copy',
            'cover-1',
          );
          // A path from the copy's folder: only a preview that knows where the copy's file is finds the picture.
          await chooseCover(page, 'cover-2.jpg');
          await shows(page, 'cover-2');
          await save(page);
          expect(await fileOf('blog/a-folder-copy')).toBe(
            'src/content/blog/a-folder-copy/index.md',
          );

          // The copy's form is still open, over the list that holds the page's menu.
          await page.locator('.panel-back').click();
          await visit('/blog/blog-2');
          await duplicate(page, 'An MDX copy', '/blog/an-mdx-copy', 'cover-2');
          await browserExpect(page.getByText(MDX_LINE)).toBeVisible();
          await save(page);
          // Saved and not yet built: the line stays because the preview says it does not show this text.
          await browserExpect(page.getByText(MDX_LINE)).toBeVisible();
          expect(await fileOf('blog/an-mdx-copy')).toBe(
            'src/content/blog/an-mdx-copy.mdx',
          );
        } finally {
          await context.close();
        }
      },
      { edit: reshape },
    );
  }, 420_000);
});
