// Browser. A collection whose root is a discriminated union (the fixtures-union collection of the sample site, one file per
// type). Each document's form shows the fields of its own type and no discriminator; a save writes the type unchanged; a new
// document of each type is created with its discriminator and its required fields, and the site accepts its first save
// (no 422). The texts are the English ones of cms-editor/src/strings/en.ts; this test does not import cms-editor.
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
const COLLECTION = 'fixtures-union';

/**
 * The new document of each type. `fill` is what the test types into its required fields, `written` is what its first save
 * must hold (the discriminator, the required fields at their start and the typed values), and `titled` says whether its
 * branch has a title field, so the title is written only for it.
 */
const TYPES: readonly {
  readonly type: string;
  readonly fill: readonly (readonly [key: string, value: string])[];
  readonly written: readonly string[];
  readonly titled: boolean;
}[] = [
  {
    type: 'text',
    fill: [['body', 'Created body']],
    written: ['"kind":"text"', '"title":"New text"', '"body":"Created body"'],
    titled: true,
  },
  {
    type: 'count',
    fill: [],
    written: ['"kind":"count"', '"total":0'],
    titled: false,
  },
  {
    type: 'link',
    fill: [
      ['label', 'Created link'],
      ['url', '/created'],
    ],
    written: ['"kind":"link"', '"label":"Created link"', '"url":"/created"'],
    titled: false,
  },
];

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

/** The control of the field with this key in the open form. The form gives each control an id that ends with its key. */
function fieldOf(page: Page, key: string) {
  return page
    .locator(
      `section.form input[id$="-${key}"], section.form textarea[id$="-${key}"]`,
    )
    .first();
}

/** Opens a document of the collection from the content tree, and waits for its form. */
async function openFromTree(page: Page, key: string): Promise<void> {
  await openTree(page);
  const document = page.locator(`[data-tree-id="document:${key}"] > .tree-row`);
  if (!(await document.isVisible())) {
    await page
      .locator(`[data-tree-id="collection:${COLLECTION}"] > .tree-row`)
      .click();
  }
  await document.click();
  await page.locator(`section.form[data-document="${key}"]`).waitFor();
}

/** Opens the content tree, unless it is open: its "New document" button is there once its schema is read. */
async function openTree(page: Page): Promise<void> {
  // The document that is open hides the tree: Back closes it first, and its draft stays.
  const back = page.locator('.panel-back');
  if ((await back.count()) > 0) await back.click();
  const create = page.getByRole('button', { name: 'New document' });
  if (!(await create.isVisible())) {
    await page.getByRole('tab', { name: 'All site content' }).click();
  }
  await create.waitFor();
}

/** The request of the next save of the editor, and its answer. */
function nextSave(page: Page) {
  return {
    request: page.waitForRequest(
      (request) =>
        request.url().endsWith('/api/changes') && request.method() === 'PUT',
    ),
    answer: page.waitForResponse(
      (response) =>
        response.url().endsWith('/api/changes') &&
        response.request().method() === 'PUT',
    ),
  };
}

describe('a collection whose root is a discriminated union, at /editor/ on the CMS origin', () => {
  it('shows the fields of the type each document names, and a save keeps the type', async () => {
    await withRig(BUNDLE, async ({ cmsOrigin }) => {
      const context: BrowserContext = await browserOf().newContext();
      try {
        const page = await context.newPage();
        await page.goto(`${cmsOrigin}/editor/`);
        await statusLine(page, /^Page \/ rendered in /).waitFor({
          state: 'attached',
        });

        await openFromTree(page, `${COLLECTION}/text-note`);
        await browserExpect(fieldOf(page, 'title')).toHaveValue('Text note');
        await browserExpect(fieldOf(page, 'body')).toHaveValue(
          'A short text note.',
        );
        await browserExpect(fieldOf(page, 'total')).toHaveCount(0);
        await browserExpect(fieldOf(page, 'kind')).toHaveCount(0);

        await openFromTree(page, `${COLLECTION}/count-tally`);
        await browserExpect(fieldOf(page, 'total')).toHaveValue('3');
        await browserExpect(fieldOf(page, 'title')).toHaveCount(0);
        await browserExpect(fieldOf(page, 'kind')).toHaveCount(0);

        await openFromTree(page, `${COLLECTION}/text-note`);
        await fieldOf(page, 'title').fill('Edited note');
        const save = nextSave(page);
        await page.getByRole('button', { name: /^Save( \(\d+\))?$/ }).click();
        const body = JSON.stringify((await save.request).postDataJSON());
        expect((await save.answer).status()).toBe(200);
        expect(body).toContain('"kind":"text"');
        expect(body).toContain('"title":"Edited note"');
      } finally {
        await context.close();
      }
    });
  }, 240_000);

  it('creates a document of each type with its discriminator and required fields, and the site accepts its first save', async () => {
    await withRig(BUNDLE, async ({ cmsOrigin }) => {
      const context: BrowserContext = await browserOf().newContext();
      try {
        const page = await context.newPage();
        await page.goto(`${cmsOrigin}/editor/`);
        await statusLine(page, /^Page \/ rendered in /).waitFor({
          state: 'attached',
        });
        const form = page.locator('form.content-create');

        for (const { type, fill, written, titled } of TYPES) {
          const key = `${COLLECTION}/new-${type}`;
          await openTree(page);
          await page.getByRole('button', { name: 'New document' }).click();
          await form.locator('select').first().selectOption(COLLECTION);
          await form.locator('select').nth(1).selectOption(type);
          await form.locator('input[type="text"]').fill(`New ${type}`);
          await form.getByRole('button', { name: 'Create' }).click();
          await page.locator(`section.form[data-document="${key}"]`).waitFor();

          for (const [field, value] of fill) {
            await fieldOf(page, field).fill(value);
          }
          const save = nextSave(page);
          await page.getByRole('button', { name: /^Save( \(\d+\))?$/ }).click();
          const body = JSON.stringify((await save.request).postDataJSON());
          expect((await save.answer).status()).toBe(200);
          for (const part of written) expect(body).toContain(part);
          expect(body.includes('"title":')).toBe(titled);
          await browserExpect(
            page.getByText('Saved.', { exact: true }),
          ).toBeVisible();
        }
      } finally {
        await context.close();
      }
    });
  }, 240_000);
});
