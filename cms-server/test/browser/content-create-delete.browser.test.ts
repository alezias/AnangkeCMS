// Browser. Creating and deleting a document from the content tree, on the sample site. The "New document" form offers only the
// collections whose entries are files of their own; it refuses an id the collection already has, a document this session
// created too; a document deleted before its first Save is dropped with no request. A saved new document is listed as created,
// and the tree lists it at once, with no build; a second create over its path is refused by the server with a conflict; a save
// of its delete drops it from the tree; a document that other documents refer to lists them, in place of Delete, and a delete
// the server refuses for them rewrites none of them. The texts are the English ones of cms-editor/src/strings/en.ts; this test does not import cms-editor.
import {
  type Browser,
  type BrowserContext,
  chromium,
  type Page,
  type Route,
} from 'playwright';
import { expect as browserExpect } from 'playwright/test';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { renderedAt } from './rendered-at.ts';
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
  await page.getByRole('tab', { name: 'All site content' }).click();
  await page.getByRole('button', { name: 'New document' }).click();
  await newForm(page).locator('select').first().selectOption(collection);
  await newForm(page).locator('input[type="text"]').fill(title);
}

/** Creates the new document from the form, and waits for its form to open. */
async function createNewDocument(page: Page): Promise<void> {
  await newForm(page).getByRole('button', { name: 'Create' }).click();
  await page.locator(`section.form[data-document="${NEW_KEY}"]`).waitFor();
}

/** The Delete action of the open document's form, and its confirmation. */
async function deleteOpenDocument(page: Page): Promise<void> {
  await page
    .locator('.form-delete')
    .getByRole('button', { name: /^Delete “/ })
    .click();
  await page
    .locator('.form-delete')
    .getByRole('button', { name: 'Delete it' })
    .click();
}

/** The CMS's own answer to the page's request. Node does not resolve `cms.localhost`, so the fetch goes to 127.0.0.1, which the CMS accepts as a Host. */
function cmsAnswer(route: Route) {
  const url = new URL(route.request().url());
  url.hostname = '127.0.0.1';
  return route.fetch({ url: url.toString() });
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
        await renderedAt(page, '/').waitFor({
          state: 'attached',
        });

        await fillNewDocument(page, 'blog', 'Spring Notes');
        const options = await newForm(page)
          .locator('option')
          .evaluateAll((nodes) =>
            nodes.map((node) => (node as HTMLOptionElement).value),
          );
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
        ).toContainText('Deleted Spring Notes.');
        await browserExpect(
          page.locator(`section.form[data-document="${NEW_KEY}"]`),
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
        await renderedAt(page, '/').waitFor({
          state: 'attached',
        });

        await fillNewDocument(page, 'blog', 'Blog 1');
        await newForm(page).getByRole('button', { name: 'Create' }).click();
        await browserExpect(newForm(page).getByRole('alert')).toHaveText(
          '"What you need to know about Photography" already exists. Pick another title.',
        );
        await browserExpect(
          page.locator('section.form[data-document="blog/blog-1"]'),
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
        await renderedAt(page, '/').waitFor({
          state: 'attached',
        });

        await fillNewDocument(page, 'blog', 'Spring Notes');
        await createNewDocument(page);
        await page
          .locator('.save-bar')
          .getByRole('button', { name: /^Save( \(\d+\))?$/ })
          .click();
        await page.locator('.save-bar .drawer-saved .drawer-toggle').click();
        await browserExpect(
          page
            .locator('.save-bar .drawer-saved li .drawer-tag')
            .filter({ hasText: /^Created$/ }),
        ).toHaveCount(1);

        // The server's answer for a create over the path it now holds: it refuses it with a conflict on that document, as the
        // form's check (which reads the same list) would for an id it can see.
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

        // The same create from the form, after a reload: the saved document is in the collection's list, so the form refuses
        // the id before the document opens.
        await page.reload();
        await renderedAt(page, '/').waitFor({
          state: 'attached',
        });
        await fillNewDocument(page, 'blog', 'Spring Notes');
        await newForm(page).getByRole('button', { name: 'Create' }).click();
        await browserExpect(newForm(page).getByRole('alert')).toHaveText(
          '"Spring Notes" already exists. Pick another title.',
        );
        await browserExpect(
          page.locator(`section.form[data-document="${NEW_KEY}"]`),
        ).toHaveCount(0);
      } finally {
        await context.close();
      }
    });
  }, 180_000);

  it('lists the places that use an author in place of Delete, and rewrites none of them; the server still refuses the delete', async () => {
    await withRig(BUNDLE, async ({ cmsOrigin }) => {
      const context: BrowserContext = await browserOf().newContext();
      try {
        const page = await context.newPage();
        await page.goto(`${cmsOrigin}/editor/`);
        await renderedAt(page, '/').waitFor({
          state: 'attached',
        });

        await page.getByRole('tab', { name: 'All site content' }).click();
        await page
          .locator('[data-tree-id="collection:authors"] > .tree-row')
          .click();
        await page
          .locator('[data-tree-id="document:authors/ana-torres"]')
          .click();
        await page
          .locator('section.form[data-document="authors/ana-torres"]')
          .waitFor();

        // Delete asks who uses the author: the places are listed, each a button, and no Delete is offered for them.
        await page
          .locator('.form-delete')
          .getByRole('button', { name: /^Delete “/ })
          .click();
        await browserExpect(
          page.getByRole('alert').filter({ hasText: 'is in use.' }),
        ).toBeVisible();
        const places = page.locator('.form-delete .delete-place');
        await browserExpect(places).toHaveCount(3);
        await browserExpect(
          places.filter({ hasText: 'What you need to know' }),
        ).toHaveCount(2);
        await browserExpect(
          page.locator('.form-delete').getByRole('button', {
            name: 'Delete it',
          }),
        ).toHaveCount(0);
        // Cancel goes back to Delete, with nothing changed.
        await page
          .locator('.form-delete')
          .getByRole('button', { name: 'Cancel', exact: true })
          .click();
        await browserExpect(
          page
            .locator('.form-delete')
            .getByRole('button', { name: /^Delete “/ }),
        ).toBeVisible();

        // When the places cannot be asked for, Delete asks as before, and the server refuses the delete with the places.
        await page.route('**/api/documents/usage**', (route) =>
          route.fulfill({
            status: 500,
            contentType: 'application/json',
            body: JSON.stringify({
              error: 'changes-unavailable',
              message: 'The changes could not be read.',
            }),
          }),
        );
        await deleteOpenDocument(page);
        await browserExpect(
          page.getByRole('alert').filter({
            hasText: 'Ana Torres is used by',
          }),
          // The sentence names the document, so no name goes in front of it.
        ).toHaveText(
          /^Ana Torres is used by What you need to know about Photography/,
        );

        // The refused delete changed no document: the saved changes list stays empty.
        await browserExpect(
          page.locator('.save-bar .drawer-saved .drawer-toggle'),
        ).toHaveCount(0);
        await browserExpect(
          page.locator('section.form[data-document="authors/ana-torres"]'),
        ).toBeVisible();
      } finally {
        await context.close();
      }
    });
  }, 180_000);

  it('lists a saved new document in the tree with no build, refuses its id, and drops it when its delete is saved and the rebuild ends', async () => {
    await withRig(BUNDLE, async ({ cmsOrigin }) => {
      const context: BrowserContext = await browserOf().newContext();
      try {
        const page = await context.newPage();
        // The rig runs with --bundle, so no builder runs: the rebuild that a delete asks for is answered here. The status
        // reports a build running from that answer until the test lets it end.
        let askRebuild = false;
        let building = false;
        await page.route('**/api/changes', async (route) => {
          if (route.request().method() !== 'PUT' || !askRebuild)
            return route.continue();
          askRebuild = false;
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
        await page.goto(`${cmsOrigin}/editor/`);
        await renderedAt(page, '/').waitFor({
          state: 'attached',
        });

        // The blog list is read when its row opens, so the tree holds it before the save.
        await page.getByRole('tab', { name: 'All site content' }).click();
        await page
          .locator('[data-tree-id="collection:blog"] > .tree-row')
          .click();
        await browserExpect(
          page.locator('[data-tree-id="document:blog/blog-1"]'),
        ).toBeVisible();

        await page.getByRole('button', { name: 'New document' }).click();
        await newForm(page).locator('select').first().selectOption('blog');
        await newForm(page).locator('input[type="text"]').fill('Spring Notes');
        await createNewDocument(page);
        await page
          .locator('.save-bar')
          .getByRole('button', { name: /^Save( \(\d+\))?$/ })
          .click();
        await page.locator('.save-bar .drawer-saved .drawer-toggle').click();
        await browserExpect(
          page
            .locator('.save-bar .drawer-saved li .drawer-tag')
            .filter({ hasText: /^Created$/ }),
        ).toHaveCount(1, { timeout: 15_000 });
        // Back shows the tree again, in the tab the document was made from.
        await page.locator('.panel-back').click();
        // The save changed the saved changes, so the tree reads the blog list again: the document is in it, and no build ran.
        await browserExpect(
          page.locator(`[data-tree-id="document:${NEW_KEY}"]`),
        ).toBeVisible();

        // The form refuses the id too, for a document this session saved.
        await page.getByRole('button', { name: 'New document' }).click();
        await newForm(page).locator('select').first().selectOption('blog');
        await newForm(page).locator('input[type="text"]').fill('Spring Notes');
        await newForm(page).getByRole('button', { name: 'Create' }).click();
        await browserExpect(newForm(page).getByRole('alert')).toHaveText(
          '"Spring Notes" already exists. Pick another title.',
        );
        await newForm(page).getByRole('button', { name: 'Cancel' }).click();

        // The delete is saved as it is made. Its rebuild runs until the test lets it end.
        askRebuild = true;
        await page.locator(`[data-tree-id="document:${NEW_KEY}"]`).click();
        await page
          .locator(`section.form[data-document="${NEW_KEY}"]`)
          .waitFor();
        await deleteOpenDocument(page);
        await browserExpect(
          page.locator('section[aria-label="Save and publish"]'),
        ).toContainText('Deleted Spring Notes.', { timeout: 30_000 });
        await browserExpect(
          page.locator(`[data-tree-id="document:${NEW_KEY}"]`),
        ).toHaveCount(0);
        await browserExpect(
          page.getByText('Saved. The preview is updating.', { exact: true }),
        ).toBeVisible();

        building = false;
        await browserExpect(
          page.getByText('Saved. The preview is updating.', { exact: true }),
        ).toHaveCount(0);
        await browserExpect(
          page.locator('footer p[data-level="error"]'),
        ).toHaveCount(0);
        await browserExpect(
          page.locator(`[data-tree-id="document:${NEW_KEY}"]`),
        ).toHaveCount(0);
      } finally {
        await context.close();
      }
    });
  }, 180_000);
});
