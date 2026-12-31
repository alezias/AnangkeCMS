// Browser. Deleting a document that a field names, on the sample site. Delete asks the server who uses the document first: a
// document that a field names is not deleted from here. Its places are listed, each a button named by the document it is in
// and its item or field, that opens the place; a Cancel goes back to Delete. A document that nothing names is asked about as
// before. The texts are the English ones of cms-editor/src/strings/en.ts; this test does not import cms-editor.
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import {
  type Browser,
  type BrowserContext,
  chromium,
  type Page,
} from 'playwright';
import { expect as browserExpect } from 'playwright/test';
import { afterAll, beforeAll, describe, inject, it } from 'vitest';
import { renderedAt } from './rendered-at.ts';
import { withRig } from './rig.ts';

const BUNDLE = inject('bundleDir');
const STRICT_FILE = 'src/content/fixtures/strict/valid.yaml';
/** The in-use line: the document's name, then the sentence the editor says in English. */
const IN_USE_LINE =
  /^.+ is in use\. Before you delete, remove its reference from here and save:$/;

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

/** The buttons that list the places, one to an item of the list, in place of Delete. */
function placeButtons(page: Page) {
  return deleteArea(page).locator('ul > li > .delete-place');
}

/** Presses Delete in the open form, and waits for the places or the question. */
async function pressDelete(page: Page): Promise<void> {
  await deleteArea(page)
    .getByRole('button', { name: /^Delete “/ })
    .click();
}

/** Adds a second picture block to the strict page of the copied site, naming the same author: the author is then named by
 *  two items of one page. The sample site has no such page. */
async function secondSectionOf(siteFolder: string): Promise<void> {
  const file = path.join(siteFolder, STRICT_FILE);
  const text = await readFile(file, 'utf8');
  await writeFile(
    file,
    `${text}  - type: picture
    image: ../../../assets/authors/kofi-mensah.png
    author: ana-torres
    layout: right
    published: 2026-02-02
`,
  );
}

describe('deleting a document that a field names, on the sample site', () => {
  // The forms are longer than the view. With Delete at the view's very end, what it opens would be under the bar.
  it.each([
    ['the question side by side', 'blog/blog-2', { width: 1280, height: 720 }],
    ['the question in one column', 'blog/blog-2', { width: 800, height: 720 }],
    [
      'the places side by side',
      'authors/ana-torres',
      { width: 1280, height: 480 },
    ],
    [
      'the places in one column',
      'authors/ana-torres',
      { width: 800, height: 480 },
    ],
  ])(
    'opens with its buttons clear of the save bar: %s',
    async (_name, key, viewport) => {
      await withRig(BUNDLE, async ({ cmsOrigin }) => {
        const context: BrowserContext = await browserOf().newContext({
          viewport,
        });
        try {
          const page = await context.newPage();
          await page.goto(`${cmsOrigin}/editor/`);
          await renderedAt(page, '/').waitFor({ state: 'attached' });
          await openFromTree(page, key);
          const remove = deleteArea(page).getByRole('button', {
            name: /^Delete “/,
          });
          const bar = page.locator('section.save-bar');
          await remove.evaluate((node) => {
            node.scrollIntoView({ block: 'end' });
            const barTop = document
              .querySelector('section.save-bar')
              ?.getBoundingClientRect().top;
            window.scrollBy(
              0,
              Math.max(0, node.getBoundingClientRect().bottom - (barTop ?? 0)),
            );
          });
          await remove.click();
          const last = deleteArea(page).getByRole('button').last();
          await browserExpect(last).toHaveText('Cancel');
          await browserExpect(last).toBeInViewport({ ratio: 1 });
          await browserExpect
            .poll(async () => {
              const button = await last.boundingBox();
              const under = await bar.boundingBox();
              return (under?.y ?? 0) - (button?.y ?? 0) - (button?.height ?? 0);
            })
            .toBeGreaterThanOrEqual(7.5);
        } finally {
          await context.close();
        }
      });
    },
    180_000,
  );

  it('lists the places of a document several fields name, in place of Delete, and opens the first of them', async () => {
    await withRig(BUNDLE, async ({ cmsOrigin }) => {
      const context: BrowserContext = await browserOf().newContext();
      try {
        const page = await context.newPage();
        await page.goto(`${cmsOrigin}/editor/`);
        await renderedAt(page, '/').waitFor({ state: 'attached' });
        await openFromTree(page, 'authors/ana-torres');
        await pressDelete(page);

        await browserExpect(deleteArea(page).getByRole('alert')).toHaveText(
          IN_USE_LINE,
        );
        await browserExpect(placeButtons(page)).toHaveText([
          'What you need to know about Photography (blog/blog-1) › Author',
          'What you need to know about Photography (blog/blog-3) › Author',
          'Strict sample › ana-torres.png',
        ]);
        await browserExpect(
          deleteArea(page).getByRole('button', { name: 'Delete it' }),
        ).toHaveCount(0);

        await placeButtons(page).first().click();
        await browserExpect(
          page.locator('section.form[data-document="blog/blog-1"]'),
        ).toBeVisible();
      } finally {
        await context.close();
      }
    });
  }, 180_000);

  it('lists each item of a page that names the document in two items, and opens the second', async () => {
    await withRig(
      BUNDLE,
      async ({ cmsOrigin }) => {
        const context: BrowserContext = await browserOf().newContext();
        try {
          const page = await context.newPage();
          await page.goto(`${cmsOrigin}/editor/`);
          await renderedAt(page, '/').waitFor({ state: 'attached' });
          await openFromTree(page, 'authors/ana-torres');
          await pressDelete(page);

          await browserExpect(placeButtons(page)).toHaveText([
            'What you need to know about Photography (blog/blog-1) › Author',
            'What you need to know about Photography (blog/blog-3) › Author',
            'Strict sample › ana-torres.png',
            'Strict sample › kofi-mensah.png',
          ]);
          await placeButtons(page).nth(3).click();
          await browserExpect(
            page.locator('section.form[data-document="fixtures-strict/valid"]'),
          ).toBeVisible();
        } finally {
          await context.close();
        }
      },
      { edit: secondSectionOf },
    );
  }, 180_000);

  it('goes back to Delete with Cancel, and changes nothing', async () => {
    await withRig(BUNDLE, async ({ cmsOrigin }) => {
      const context: BrowserContext = await browserOf().newContext();
      try {
        const page = await context.newPage();
        await page.goto(`${cmsOrigin}/editor/`);
        await renderedAt(page, '/').waitFor({ state: 'attached' });
        await openFromTree(page, 'authors/ana-torres');
        await pressDelete(page);
        await deleteArea(page)
          .getByRole('button', { name: 'Cancel', exact: true })
          .click();

        await browserExpect(
          deleteArea(page).getByRole('button', { name: /^Delete “/ }),
        ).toBeVisible();
        await browserExpect(placeButtons(page)).toHaveCount(0);
        await browserExpect(
          page.locator('.save-bar .drawer-saved .drawer-toggle'),
        ).toHaveCount(0);
      } finally {
        await context.close();
      }
    });
  }, 180_000);

  it('lists the one place that names a document, by the name of the document it is in and its field', async () => {
    await withRig(BUNDLE, async ({ cmsOrigin }) => {
      const context: BrowserContext = await browserOf().newContext();
      try {
        const page = await context.newPage();
        await page.goto(`${cmsOrigin}/editor/`);
        await renderedAt(page, '/').waitFor({ state: 'attached' });
        await openFromTree(page, 'authors/marco-rossi');
        await pressDelete(page);

        await browserExpect(deleteArea(page).getByRole('alert')).toHaveText(
          IN_USE_LINE,
        );
        await browserExpect(placeButtons(page)).toHaveText([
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
        await renderedAt(page, '/').waitFor({ state: 'attached' });
        await openFromTree(page, 'authors/kofi-mensah');
        await pressDelete(page);

        await browserExpect(deleteArea(page).getByRole('alert')).toHaveText(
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
