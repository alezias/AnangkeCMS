// What the flow specs on the sample site's strict collection share: the editor opened on its document, and the parts of the
// form by their data attributes and structural classes, not by their words, so the same steps work in every language.
import fs from 'node:fs/promises';
import path from 'node:path';
import type { Browser, Locator, Page } from 'playwright';
import { expect as browserExpect } from 'playwright/test';
import { expect, inject } from 'vitest';
import { withRig } from './rig.ts';

export const STRICT = 'fixtures-strict/valid';

/** The place of each type of block among the Add buttons of `sections`, which follow the schema's order. */
export const BLOCK = {
  steps: 0,
  picture: 1,
  offer: 2,
  product: 3,
  slogan: 4,
} as const;

/** A 1 by 1 PNG: the smallest image the upload takes. */
export const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=',
  'base64',
);

/** What the schema library writes, and a path of the document as the server gives it: neither is the editor's words. */
export const RAW_WORDS =
  /Invalid|Too small|Too big|expected |received |(sections|cards|tags)\.\d|fixtures-strict\//;

export type PathSegments = readonly (string | number)[];

export interface Editor {
  readonly page: Page;
  readonly cmsOrigin: string;
  readonly previewOrigin: string;
}

/** Gives the strict document on disk six tags, one over the maximum: no Add of the editor can make that. */
export async function sixTags(siteFolder: string): Promise<void> {
  const file = path.join(siteFolder, 'src/content/fixtures/strict/valid.yaml');
  const text = await fs.readFile(file, 'utf8');
  const tags = [1, 2, 3, 4, 5].map((n) => `  - tag ${n}\n`).join('');
  await fs.writeFile(file, text.replace('  - rules\n', `  - rules\n${tags}`));
}

/** The editor on a rig of its own, with the preview on the home page. An error the page throws fails the test. */
export async function withEditor(
  browser: Browser,
  check: (editor: Editor) => Promise<void>,
  options: {
    readonly locale?: string;
    readonly edit?: ((siteFolder: string) => Promise<void>) | undefined;
  } = {},
): Promise<void> {
  const rig: Parameters<typeof withRig>[1] = async (origins) => {
    const { cmsOrigin, previewOrigin } = origins;
    const context = await browser.newContext({
      locale: options.locale ?? 'en-US',
      viewport: { width: 1440, height: 900 },
    });
    try {
      const page = await context.newPage();
      const pageErrors: string[] = [];
      context.on('weberror', (error) => pageErrors.push(error.error().message));
      await page.goto(`${cmsOrigin}/editor/`);
      await rendered(page, '/');
      await check({ page, cmsOrigin, previewOrigin });
      expect(pageErrors).toEqual([]);
    } finally {
      await context.close();
    }
  };
  await withRig(inject('bundleDir'), rig, { edit: options.edit });
}

/** Waits for the status bar to report a render of this page. The words around the path differ by language. */
export async function rendered(
  page: Page,
  path: string,
  options: { readonly timeout?: number } = {},
): Promise<void> {
  const exact = path.replaceAll('/', '\\/');
  await page
    .locator('footer p[data-level="ok"]')
    .filter({ hasText: new RegExp(` ${exact} .*\\d ms`) })
    .waitFor({ ...options, state: 'attached' });
}

function formOf(page: Page, key: string): Locator {
  return page.locator(`section.form[data-document="${key}"]`);
}

/** Opens a document from the content tree. */
export async function openFromTree(page: Page, key: string): Promise<void> {
  const back = page.locator('.panel-back');
  if (await back.isVisible()) await back.click();
  await page.locator('[role="tab"]').nth(1).click();
  const collection = page.locator(
    `[data-tree-id="collection:${key.slice(0, key.indexOf('/'))}"]`,
  );
  await collection.waitFor();
  if ((await collection.getAttribute('aria-expanded')) !== 'true')
    await collection.click();
  await page.locator(`[data-tree-id="document:${key}"]`).click();
  await formOf(page, key).waitFor();
}

/** Creates a document of a collection from the content tree, and waits for its form. */
export async function createDocument(
  page: Page,
  collection: string,
  title: string,
): Promise<string> {
  const back = page.locator('.panel-back');
  if (await back.isVisible()) await back.click();
  await page.locator('[role="tab"]').nth(1).click();
  await page.getByRole('button', { name: 'New document' }).click();
  const form = page.locator('form.content-create');
  await form.locator('select').first().selectOption(collection);
  await form.locator('input[type="text"]').fill(title);
  await form.locator('button[type="submit"]').click();
  const key = `${collection}/${title.toLowerCase().replaceAll(' ', '-')}`;
  await formOf(page, key).waitFor();
  return key;
}

const at = (path: PathSegments): string => JSON.stringify(path);

export function field(page: Page, ...path: PathSegments): Locator {
  return page.locator(`section.form .field[data-field-path='${at(path)}']`);
}

export function control(page: Page, ...path: PathSegments): Locator {
  return field(page, ...path)
    .locator('input:not([type="file"]), select, textarea')
    .first();
}

/** The message under a field. */
export function errorOf(page: Page, ...path: PathSegments): Locator {
  return field(page, ...path).locator(':scope > .error');
}

/** A list of the form: its fieldset. */
export function list(page: Page, ...path: PathSegments): Locator {
  return page.locator(`section.form fieldset[data-path='${at(path)}']`);
}

/** The message a list shows as a whole. */
export function listError(page: Page, ...path: PathSegments): Locator {
  return list(page, ...path).locator(':scope > .error');
}

export function rowsOf(page: Page, ...path: PathSegments): Locator {
  return list(page, ...path).locator(':scope > .list-rows > .list-row');
}

/** Presses a list's Add button: the only one, or the one of a block type (see BLOCK). */
export async function add(
  page: Page,
  path: PathSegments,
  nth = 0,
): Promise<void> {
  await list(page, ...path)
    .locator(':scope > button')
    .nth(nth)
    .click();
}

/** A press on a button in the header of a row. */
export async function press(
  page: Page,
  button: 'up' | 'down' | 'remove',
  ...path: PathSegments
): Promise<void> {
  // The buttons of a row of one value sit beside its control, in the row itself or at the end of its field.
  const places = ['.row-head', '.row-actions', '.row-field > .row-end'];
  await page
    .locator(`section.form .list-row[data-field-path='${at(path)}']`)
    .locator(
      places.map((place) => `:scope > ${place} .row-${button}`).join(', '),
    )
    .click();
}

/** Opens a closed row. */
export async function openRow(
  page: Page,
  ...path: PathSegments
): Promise<void> {
  const toggle = page.locator(
    `section.form .list-row[data-path='${at(path)}'] > .row-head > .row-toggle`,
  );
  if ((await toggle.getAttribute('aria-expanded')) === 'false')
    await toggle.click();
  await browserExpect(toggle).toHaveAttribute('aria-expanded', 'true');
}

export function saveButton(page: Page): Locator {
  return page.locator('.save-actions button').first();
}

export function publishButton(page: Page): Locator {
  return page.locator('.save-actions button').nth(1);
}

/** The messages of the last Save or Publish, above the two buttons. */
export function messages(page: Page): Locator {
  return page.locator('.bar-messages [role="alert"]');
}

/** Presses Save and returns the status the server answered with. For a Save that sends something. */
export async function save(page: Page): Promise<number> {
  const answer = page.waitForResponse(
    (response) =>
      response.url().endsWith('/api/changes') &&
      response.request().method() === 'PUT',
  );
  await saveButton(page).click();
  return (await answer).status();
}

/** The value of a document as the server holds it. */
export async function savedValue(
  page: Page,
  key: string,
): Promise<Record<string, unknown>> {
  return page.evaluate(async (document) => {
    const response = await fetch(
      `/api/documents?key=${encodeURIComponent(document)}`,
    );
    return ((await response.json()) as { value: Record<string, unknown> })
      .value;
  }, key);
}

/** Discards one document from the list of unsaved changes, and confirms. */
export async function discardFromDrawer(
  page: Page,
  key: string,
): Promise<void> {
  const drawer = page.locator('.drawer-unsaved');
  await drawer.locator('.drawer-toggle').click();
  await drawer.locator('li', { hasText: key }).locator('.drawer-link').click();
  await drawer.locator('.drawer-ask .btn-danger-filled').click();
}
