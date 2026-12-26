// Browser. Regular flows that do not work yet. Each test states what a person would expect and is expected to fail; one that
// starts to pass is turned into an ordinary test. The steps before the last assertions hold today.
import { type Browser, chromium } from 'playwright';
import { expect as browserExpect } from 'playwright/test';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  add,
  BLOCK,
  control,
  createDocument,
  type Editor,
  errorOf,
  field,
  list,
  messages,
  openFromTree,
  openRow,
  press,
  RAW_WORDS,
  rendered,
  rowsOf,
  STRICT,
  save,
  withEditor,
} from './strict-page.ts';

/** How long an expected answer is waited for before the test counts as failing. */
const SOON = { timeout: 5_000 };

let browser: Browser;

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

/** One value of each kind of rule that the site refuses on Save, and how to make it. */
const REFUSED: readonly (readonly [
  string,
  (editor: Editor) => Promise<void>,
])[] = [
  [
    'a list under its minimum',
    async ({ page }) => {
      await openRow(page, 'sections', 0);
      await press(page, 'remove', 'sections', 0, 'steps', 2);
    },
  ],
  [
    'a list over its maximum',
    async ({ page }) => {
      for (let index = 1; index <= 5; index += 1) {
        await add(page, ['tags']);
        await control(page, 'tags', index).fill(`tag ${index}`);
      }
    },
  ],
  [
    'a text under its minimum',
    async ({ page }) => {
      await control(page, 'title').fill('ab');
    },
  ],
  [
    'a text against its pattern',
    async ({ page }) => {
      await add(page, ['sections'], BLOCK.product);
      await control(page, 'sections', 2, 'sku').fill('abc');
    },
  ],
  [
    "a text against the site's own rule",
    async ({ page }) => {
      await add(page, ['sections'], BLOCK.slogan);
      await control(page, 'sections', 2, 'slogan').fill('Buy it');
    },
  ],
  [
    'an address that is not finished',
    async ({ page }) => {
      await openRow(page, 'cards', 0);
      await control(page, 'cards', 0, 'link').fill('htt');
    },
  ],
];

describe('flows on a strict schema that do not work yet', () => {
  // Seen: the message is the file's path, the field's path and the schema library's English text, for example
  // "fixtures-strict/valid: sections.0.steps: Too small: expected array to have >=3 items".
  const wordsOfRefusal = async (
    spoil: (editor: Editor) => Promise<void>,
    locale: string,
  ): Promise<void> => {
    await withEditor(
      browser,
      async (editor) => {
        const { page } = editor;
        await openFromTree(page, STRICT);
        await spoil(editor);
        expect(await save(page)).toBe(422);
        await browserExpect(messages(page)).toHaveCount(1);
        await browserExpect(messages(page)).not.toContainText(RAW_WORDS, SOON);
      },
      { locale },
    );
  };

  it.fails.each(REFUSED)(
    'words a refused Save of %s with no path and no schema text',
    (_name, spoil) => wordsOfRefusal(spoil, 'en-US'),
    180_000,
  );

  // The same text reaches an editor in Spanish.
  it.fails.each(REFUSED.slice(0, 1))(
    'words a refused Save of %s in Spanish, with no English schema text',
    (_name, spoil) => wordsOfRefusal(spoil, 'es-EC'),
    180_000,
  );

  // Seen: the Add button stays on at the maximum, and the person learns of the limit from a refused Save.
  it.fails('rests the Add button of a list at its maximum', async () => {
    await withEditor(browser, async ({ page }) => {
      await openFromTree(page, STRICT);
      for (let index = 1; index <= 4; index += 1) await add(page, ['tags']);
      await browserExpect(rowsOf(page, 'tags')).toHaveCount(5);
      await browserExpect(
        list(page, 'tags').locator(':scope > button'),
      ).toBeDisabled(SOON);
    });
  }, 180_000);

  // Seen: a new item of a list of texts, left empty, has no mark, though the schema asks for two characters.
  it.fails('marks an empty new item of a list of texts before Save', async () => {
    await withEditor(browser, async ({ page }) => {
      await openFromTree(page, STRICT);
      await add(page, ['tags']);
      await browserExpect(control(page, 'tags', 1)).toHaveValue('');
      await browserExpect(field(page, 'tags', 1)).toHaveAttribute(
        'data-invalid',
        'true',
        SOON,
      );
    });
  }, 180_000);

  // Seen: a required number starts at 0, under its minimum of 5, with no mark until a refused Save.
  it.fails('marks a new number that starts under its minimum before Save', async () => {
    await withEditor(browser, async ({ page }) => {
      await openFromTree(page, STRICT);
      await add(page, ['sections'], BLOCK.offer);
      await browserExpect(
        errorOf(page, 'sections', 2, 'website'),
      ).toBeVisible();
      await browserExpect(
        field(page, 'sections', 2, 'quantity'),
      ).toHaveAttribute('data-invalid', 'true', SOON);
    });
  }, 180_000);

  // Seen: the other documents are saved, and the only message is the refusal, as if nothing had been saved.
  it.fails('says what was saved when another document is refused', async () => {
    await withEditor(browser, async ({ page }) => {
      await openFromTree(page, STRICT);
      await add(page, ['sections'], BLOCK.product);
      await openFromTree(page, 'homepage/-index');
      await control(page, 'data', 'banner', 'title').fill(
        'Saved beside a refusal',
      );
      expect(await save(page)).toBe(200);
      await browserExpect(messages(page).first()).toBeVisible();
      await browserExpect(page.locator('.bar-messages')).toContainText(
        /Homepage|homepage\/-index/,
        SOON,
      );
    });
  }, 180_000);

  // Seen: a new partner with only its title stops the preview of the page that lists the partners, and every edit of that
  // page with it: "Could not render /landing/home-v2: Unsaved changes do not fit the schema".
  it.fails('keeps the preview of a page that lists an unfinished new document', async () => {
    await withEditor(browser, async ({ page }) => {
      await createDocument(page, 'partners', 'Fresh partner');
      await browserExpect(errorOf(page, 'logo')).toBeVisible();
      await page
        .frameLocator('#preview')
        .locator('body')
        .evaluate(() => location.assign('/landing/home-v2'));
      // The first render of the page answers, well or not.
      await browserExpect(
        page.locator('footer p').filter({ hasText: '/landing/home-v2' }),
      ).not.toHaveCount(0);
      await rendered(page, '/landing/home-v2');
    });
  }, 180_000);

  // Seen: a new item of a list of references is empty with no mark; the preview of the whole page stops, with
  // "testimonials/ does not exist" on the block.
  it.fails('marks a new reference in a list and keeps the preview going', async () => {
    await withEditor(browser, async ({ page }) => {
      await page
        .frameLocator('#preview')
        .locator('body')
        .evaluate(() => location.assign('/landing/product'));
      await rendered(page, '/landing/product');
      await openFromTree(page, 'landing/product');
      await openRow(page, 'blocks', 3);
      await add(page, ['blocks', 3, 'items']);
      await browserExpect(rowsOf(page, 'blocks', 3, 'items')).toHaveCount(3);
      await browserExpect(field(page, 'blocks', 3, 'items', 2)).toHaveAttribute(
        'data-invalid',
        'true',
        SOON,
      );
      await browserExpect(page.locator('section.form')).not.toContainText(
        'testimonials/',
        SOON,
      );
    });
  }, 180_000);

  // Seen: the list of an optional reference has no empty entry once one is chosen, so it cannot be taken back.
  it.fails('lets an optional reference be set back to none', async () => {
    await withEditor(browser, async ({ page }) => {
      await openFromTree(page, 'blog/blog-1');
      const author = page.locator('#field-author');
      await browserExpect(author).not.toHaveValue('');
      await browserExpect(author.locator('option[value=""]')).toHaveCount(
        1,
        SOON,
      );
    });
  }, 180_000);

  // Seen: two tabs on one document, each changing a different field. Keeping one's own changes in the second tab writes the
  // whole of its draft, so the field saved by the first goes back to what it was. Skipped while the handling of two tabs is
  // being changed: the way out of the refusal is one of the things that change.
  it.skip('keeps both changes when two tabs change different fields of one document', async () => {
    await withEditor(browser, async ({ page: first, cmsOrigin }) => {
      const second = await first.context().newPage();
      await second.goto(`${cmsOrigin}/editor/`);
      await rendered(second, '/');
      await openFromTree(first, STRICT);
      await openFromTree(second, STRICT);
      await control(second, 'title').fill('Title of the second tab');
      await openRow(first, 'cards', 0);
      await control(first, 'cards', 0, 'badge').fill('Top');
      expect(await save(first)).toBe(200);

      expect(await save(second)).toBe(409);
      await second.getByRole('button', { name: 'Keep mine' }).click();
      expect(await save(second)).toBe(200);
      await openRow(second, 'cards', 0);
      await browserExpect(control(second, 'cards', 0, 'badge')).toHaveValue(
        'Top',
      );
    });
  }, 180_000);

  // Seen: a document's id comes from its first title, and the editor offers no way to change it.
  it.todo('renames a document');
});
