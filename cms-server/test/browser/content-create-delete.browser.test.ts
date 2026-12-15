// Browser. Creating and deleting a document from the content tree, on the sample site. The "New document" form offers only the
// collections whose entries are files of their own; it refuses an id the collection already has; a document deleted before its
// first Save is dropped with no request. A saved new document is listed as created; a second create over its path is refused
// with the same text as the form's, since the server answers it with a conflict; and a delete that other documents refer to is
// refused with their names, and rewrites none of them. The texts are the English ones of cms-editor/src/strings/en.ts; this test
// does not import cms-editor.
import {
  type Browser,
  type BrowserContext,
  chromium,
  type Page,
} from 'playwright';
import { expect as browserExpect } from 'playwright/test';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { withRig } from './rig.ts';

const BUNDLE = inject('bundleDir');
const NEW_KEY = 'blog/spring-notes';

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

/** The status line of the footer whose text matches (its `ok` level). */
function statusLine(page: Page, text: string | RegExp) {
  return page.locator('footer p[data-level="ok"]').filter({ hasText: text });
}

/** The form of a new document in the content tree. */
function newForm(page: Page) {
  return page.locator('form.content-create');
}

/** Opens the content tree's "New document" form, and fills in the collection and the title. */
async function fillNewDocument(
  page: Page,
  collection: string,
  title: string,
): Promise<void> {
  await page.getByRole('button', { name: 'All content' }).click();
  await page.getByRole('button', { name: 'New document' }).click();
  await newForm(page).locator('select').selectOption(collection);
  await newForm(page).locator('input[type="text"]').fill(title);
}

/** Creates the new document from the form, and waits for its form to open. */
async function createNewDocument(page: Page): Promise<void> {
  await newForm(page).getByRole('button', { name: 'Create' }).click();
  await page
    .getByRole('heading', { name: `Editing ${NEW_KEY}`, level: 2 })
    .waitFor();
}

/** The Delete action of the open document's form, and its confirmation. */
async function deleteOpenDocument(page: Page): Promise<void> {
  await page
    .locator('.form-delete')
    .getByRole('button', { name: 'Delete', exact: true })
    .click();
  await page
    .locator('.form-delete')
    .getByRole('button', { name: 'Delete it' })
    .click();
}

describe('creating and deleting a document in the content tree, on the sample site', () => {
  it('offers only the collections whose entries are files of their own, and takes a new document back before its first Save with no request', async () => {
    await withRig(BUNDLE, async ({ cmsOrigin }) => {
      const context: BrowserContext = await browserOf().newContext();
      try {
        const page = await context.newPage();
        const writes: string[] = [];
        page.on('request', (request) => {
          if (request.method() === 'PUT') writes.push(request.url());
        });
        await page.goto(`${cmsOrigin}/editor/`);
        await statusLine(page, /^Rendered \/ in /).waitFor();

        await fillNewDocument(page, 'blog', 'Spring Notes');
        const options = await newForm(page).locator('option').allTextContents();
        expect(options).toContain('blog');
        expect(options).not.toContain('testimonials');
        expect(options).not.toContain('stats');
        expect(options).not.toContain('fixtures');
        await browserExpect(
          newForm(page).locator('.content-create-id'),
        ).toHaveText('Id: spring-notes');

        await createNewDocument(page);
        await deleteOpenDocument(page);

        await browserExpect(
          page.locator('section[aria-label="Save and publish"]'),
        ).toContainText(`Deleted ${NEW_KEY}.`);
        await browserExpect(
          page.getByRole('heading', { name: `Editing ${NEW_KEY}`, level: 2 }),
        ).toHaveCount(0);
        expect(writes).toStrictEqual([]);
      } finally {
        await context.close();
      }
    });
  }, 180_000);

  it('refuses a new document whose id the collection already has', async () => {
    await withRig(BUNDLE, async ({ cmsOrigin }) => {
      const context: BrowserContext = await browserOf().newContext();
      try {
        const page = await context.newPage();
        await page.goto(`${cmsOrigin}/editor/`);
        await statusLine(page, /^Rendered \/ in /).waitFor();

        await fillNewDocument(page, 'blog', 'Blog 1');
        await newForm(page).getByRole('button', { name: 'Create' }).click();
        await browserExpect(newForm(page).getByRole('alert')).toHaveText(
          '"blog/blog-1" already exists. Pick another title.',
        );
        await browserExpect(
          page.getByRole('heading', { name: 'Editing blog/blog-1', level: 2 }),
        ).toHaveCount(0);
      } finally {
        await context.close();
      }
    });
  }, 180_000);

  it('saves a new document as created, and refuses a second create over its path with the same text', async () => {
    await withRig(BUNDLE, async ({ cmsOrigin }) => {
      const context: BrowserContext = await browserOf().newContext();
      try {
        const page = await context.newPage();
        await page.goto(`${cmsOrigin}/editor/`);
        await statusLine(page, /^Rendered \/ in /).waitFor();

        await fillNewDocument(page, 'blog', 'Spring Notes');
        await createNewDocument(page);
        await page.getByRole('button', { name: 'Save', exact: true }).click();
        await browserExpect(
          page
            .locator('section[aria-label="Save and publish"] li')
            .filter({ hasText: `${NEW_KEY}: Created` }),
        ).toHaveCount(1);

        // The server's answer for a create over the path it now holds. The bundle does not list the file yet (no build has
        // run), so the editor's own check does not see it: the server refuses it with a conflict on that document.
        const answer = await page.evaluate(async (key) => {
          const response = await fetch('/api/changes', {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              changes: [
                {
                  document: key,
                  baseRevision: null,
                  data: { data: { title: 'Again' }, body: '' },
                },
              ],
            }),
          });
          const body = (await response.json()) as {
            error?: string;
            documents?: { key: string }[];
          };
          return {
            status: response.status,
            error: body.error,
            documents: body.documents?.map((document) => document.key),
          };
        }, NEW_KEY);
        expect(answer).toStrictEqual({
          status: 409,
          error: 'conflict',
          documents: [NEW_KEY],
        });

        // The same create from the form, after a reload: the save shows the form's own text, not a keep-or-discard choice.
        await page.reload();
        await statusLine(page, /^Rendered \/ in /).waitFor();
        await fillNewDocument(page, 'blog', 'Spring Notes');
        await createNewDocument(page);
        await page.getByRole('button', { name: 'Save', exact: true }).click();
        await browserExpect(
          page
            .getByRole('alert')
            .filter({ hasText: `"${NEW_KEY}" already exists` }),
        ).toHaveText(
          `${NEW_KEY}: "${NEW_KEY}" already exists. Pick another title.`,
        );
        await browserExpect(
          page.getByRole('button', { name: 'Keep mine' }),
        ).toHaveCount(0);
      } finally {
        await context.close();
      }
    });
  }, 180_000);

  it('lists the documents that refer to an author a delete refuses, and rewrites none of them', async () => {
    await withRig(BUNDLE, async ({ cmsOrigin }) => {
      const context: BrowserContext = await browserOf().newContext();
      try {
        const page = await context.newPage();
        await page.goto(`${cmsOrigin}/editor/`);
        await statusLine(page, /^Rendered \/ in /).waitFor();

        await page.getByRole('button', { name: 'All content' }).click();
        await page
          .locator('[data-tree-id="collection:authors"] > .tree-row')
          .click();
        await page
          .locator('[data-tree-id="document:authors/ana-torres"]')
          .click();
        await page
          .getByRole('heading', {
            name: 'Editing authors/ana-torres',
            level: 2,
          })
          .waitFor();
        await deleteOpenDocument(page);

        await browserExpect(
          page.getByRole('alert').filter({
            hasText: 'authors/ana-torres is used by',
          }),
        ).toContainText('blog/blog-1');
        // The refused delete changed no document: the saved changes list stays empty.
        await browserExpect(
          page.locator('section[aria-label="Save and publish"] li'),
        ).toHaveCount(0);
        await browserExpect(
          page.getByRole('heading', {
            name: 'Editing authors/ana-torres',
            level: 2,
          }),
        ).toBeVisible();
      } finally {
        await context.close();
      }
    });
  }, 180_000);
});
