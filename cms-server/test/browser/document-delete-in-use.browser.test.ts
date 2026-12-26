// Browser. Deleting a document that a field names, on the sample site. Delete asks the server who uses the document first: a
// document that a field names is not deleted from here. Its places are listed, each a button that opens its field, and no
// Delete is offered. A document that nothing names is asked about as before. The texts are the English ones of
// cms-editor/src/strings/en.ts; this test does not import cms-editor.
import {
  type Browser,
  type BrowserContext,
  chromium,
  type Page,
} from 'playwright';
import { expect as browserExpect } from 'playwright/test';
import { afterAll, beforeAll, describe, inject, it } from 'vitest';
import { withRig } from './rig.ts';

const BUNDLE = inject('bundleDir');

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

/** Opens a document of a collection from the content tree, and waits for its form. */
async function openFromTree(page: Page, key: string): Promise<void> {
  const collection = key.split('/')[0];
  await page.getByRole('tab', { name: 'All site content' }).click();
  await page
    .locator(`[data-tree-id="collection:${collection}"] > .tree-row`)
    .click();
  await page.locator(`[data-tree-id="document:${key}"]`).click();
  await page.locator(`section.form[data-document="${key}"]`).waitFor();
}

/** The delete area at the end of the open form. */
function deleteArea(page: Page) {
  return page.locator('.form-delete');
}

describe('deleting a document that a field names, on the sample site', () => {
  it('lists the places of a document several fields name, in place of Delete, and opens the field of one', async () => {
    await withRig(BUNDLE, async ({ cmsOrigin }) => {
      const context: BrowserContext = await browserOf().newContext();
      try {
        const page = await context.newPage();
        await page.goto(`${cmsOrigin}/editor/`);
        await statusLine(page, /^Page \/ rendered in /).waitFor({
          state: 'attached',
        });
        await openFromTree(page, 'authors/ana-torres');
        await deleteArea(page)
          .getByRole('button', { name: 'Delete', exact: true })
          .click();

        await browserExpect(deleteArea(page).locator('p')).toHaveText(
          'In use. Before you delete, remove it here and save:',
        );
        await browserExpect(deleteArea(page).locator('button')).toHaveCount(3);
        await browserExpect(
          deleteArea(page).getByRole('button', { name: 'Delete it' }),
        ).toHaveCount(0);

        await deleteArea(page).locator('button').first().click();
        await browserExpect(
          page.locator('section.form[data-document="blog/blog-1"]'),
        ).toBeVisible();
      } finally {
        await context.close();
      }
    });
  }, 180_000);

  it('lists the one place that names a document, by the name of the document it is in and its section', async () => {
    await withRig(BUNDLE, async ({ cmsOrigin }) => {
      const context: BrowserContext = await browserOf().newContext();
      try {
        const page = await context.newPage();
        await page.goto(`${cmsOrigin}/editor/`);
        await statusLine(page, /^Page \/ rendered in /).waitFor({
          state: 'attached',
        });
        await openFromTree(page, 'authors/marco-rossi');
        await deleteArea(page)
          .getByRole('button', { name: 'Delete', exact: true })
          .click();

        await browserExpect(deleteArea(page).locator('p')).toHaveText(
          'In use. Before you delete, remove it here and save:',
        );
        await browserExpect(deleteArea(page).locator('button')).toHaveText([
          'How to make toys from old Olarpaper › Author',
        ]);
      } finally {
        await context.close();
      }
    });
  }, 180_000);

  it('asks about a delete as before when nothing names the document', async () => {
    await withRig(BUNDLE, async ({ cmsOrigin }) => {
      const context: BrowserContext = await browserOf().newContext();
      try {
        const page = await context.newPage();
        await page.goto(`${cmsOrigin}/editor/`);
        await statusLine(page, /^Page \/ rendered in /).waitFor({
          state: 'attached',
        });
        await openFromTree(page, 'authors/kofi-mensah');
        await deleteArea(page)
          .getByRole('button', { name: 'Delete', exact: true })
          .click();

        await browserExpect(deleteArea(page).locator('p')).toHaveText(
          'Delete Kofi Mensah? Its file is removed from the site.',
        );
        await browserExpect(deleteArea(page).locator('button')).toHaveText([
          'Delete it',
          'Cancel',
        ]);
      } finally {
        await context.close();
      }
    });
  }, 180_000);
});
