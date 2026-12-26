// Browser. Regular flows that do not work yet. In each test the steps run as in any other; only what a person would expect
// at the end is asserted to fail (`rejects`), so a broken step still fails the test. When a problem is fixed its test fails
// too: the `expect(...).rejects.toThrow()` around the expectation is then taken off.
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
  savedValue,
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
        await expect(
          browserExpect(messages(page)).not.toContainText(RAW_WORDS, SOON),
        ).rejects.toThrow();
      },
      { locale },
    );
  };

  it.each(REFUSED)(
    'words a refused Save of %s with no path and no schema text',
    (_name, spoil) => wordsOfRefusal(spoil, 'en-US'),
    180_000,
  );

  // The same text reaches an editor in Spanish.
  it.each(REFUSED.slice(0, 1))(
    'words a refused Save of %s in Spanish, with no English schema text',
    (_name, spoil) => wordsOfRefusal(spoil, 'es-EC'),
    180_000,
  );

  // Seen: the Add button stays on at the maximum, and the person learns of the limit from a refused Save.
  it('rests the Add button of a list at its maximum', async () => {
    await withEditor(browser, async ({ page }) => {
      await openFromTree(page, STRICT);
      for (let index = 1; index <= 4; index += 1) await add(page, ['tags']);
      await browserExpect(rowsOf(page, 'tags')).toHaveCount(5);
      const button = list(page, 'tags').locator(':scope > button');
      await browserExpect(button).toBeVisible();
      await expect(browserExpect(button).toBeDisabled(SOON)).rejects.toThrow();
    });
  }, 180_000);

  // Seen: a new item of a list of texts, left empty, has no mark, though the schema asks for two characters.
  it('marks an empty new item of a list of texts before Save', async () => {
    await withEditor(browser, async ({ page }) => {
      await openFromTree(page, STRICT);
      await add(page, ['tags']);
      await browserExpect(control(page, 'tags', 1)).toHaveValue('');
      await expect(
        browserExpect(field(page, 'tags', 1)).toHaveAttribute(
          'data-invalid',
          'true',
          SOON,
        ),
      ).rejects.toThrow();
    });
  }, 180_000);

  // Seen: a required number starts at 0, under its minimum of 5, with no mark until a refused Save.
  it('marks a new number that starts under its minimum before Save', async () => {
    await withEditor(browser, async ({ page }) => {
      await openFromTree(page, STRICT);
      await add(page, ['sections'], BLOCK.offer);
      await browserExpect(
        errorOf(page, 'sections', 2, 'website'),
      ).toBeVisible();
      const quantity = field(page, 'sections', 2, 'quantity');
      await browserExpect(quantity).toBeVisible();
      await expect(
        browserExpect(quantity).toHaveAttribute('data-invalid', 'true', SOON),
      ).rejects.toThrow();
    });
  }, 180_000);

  // Seen: the other documents are saved, and the only message is the refusal, as if nothing had been saved.
  it('says what was saved when another document is refused', async () => {
    await withEditor(browser, async ({ page }) => {
      await openFromTree(page, STRICT);
      await add(page, ['sections'], BLOCK.product);
      await openFromTree(page, 'homepage/-index');
      await control(page, 'data', 'banner', 'title').fill(
        'Saved beside a refusal',
      );
      expect(await save(page)).toBe(200);
      await browserExpect(messages(page).first()).toBeVisible();
      await expect(
        browserExpect(page.locator('.bar-messages')).toContainText(
          /Homepage|homepage\/-index/,
          SOON,
        ),
      ).rejects.toThrow();
    });
  }, 180_000);

  // Seen: a new partner with only its title stops the preview of the page that lists the partners, and every edit of that
  // page with it: "Could not render /landing/home-v2: Unsaved changes do not fit the schema".
  it('keeps the preview of a page that lists an unfinished new document', async () => {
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
      await expect(rendered(page, '/landing/home-v2', SOON)).rejects.toThrow();
    });
  }, 180_000);

  // Seen: a new item of a list of references is empty with no mark; the preview of the whole page stops, with
  // "testimonials/ does not exist" on the block.
  it('marks a new reference in a list and keeps the preview going', async () => {
    await withEditor(browser, async ({ page }) => {
      await page
        .frameLocator('#preview')
        .locator('body')
        .evaluate(() => location.assign('/landing/product'));
      await rendered(page, '/landing/product');
      await openFromTree(page, 'landing/product');
      await openRow(page, 'blocks', 3);
      // The preview draws the block's heading, which is how it shows that it still follows.
      const heading = control(page, 'blocks', 3, 'title');
      const preview = page.frameLocator('#preview');
      await browserExpect(
        preview.getByText(await heading.inputValue()),
      ).toBeVisible();
      await add(page, ['blocks', 3, 'items']);
      await browserExpect(rowsOf(page, 'blocks', 3, 'items')).toHaveCount(3);
      const added = field(page, 'blocks', 3, 'items', 2);
      await browserExpect(added).toBeVisible();
      await expect(
        browserExpect(added).toHaveAttribute('data-invalid', 'true', SOON),
      ).rejects.toThrow();
      await heading.fill('Heading after a new reference');
      await expect(
        browserExpect(
          preview.getByText('Heading after a new reference'),
        ).toBeVisible(SOON),
      ).rejects.toThrow();
    });
  }, 180_000);

  // Seen: the list of an optional reference has no empty entry once one is chosen, so it cannot be taken back.
  it('lets an optional reference be set back to none', async () => {
    await withEditor(browser, async ({ page }) => {
      await openFromTree(page, 'blog/blog-1');
      const author = page.locator('#field-author');
      await browserExpect(author).not.toHaveValue('');
      await browserExpect(author.locator('option')).not.toHaveCount(0);
      await expect(
        browserExpect(author.locator('option[value=""]')).toHaveCount(1, SOON),
      ).rejects.toThrow();
    });
  }, 180_000);

  // Two tabs on one document, each changing a different field: the second save is refused once, the two sets of changes
  // are joined, and the editor sends the result by itself.
  it('keeps both changes when two tabs change different fields of one document', async () => {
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
      await browserExpect(
        second.getByText('Changes made elsewhere were joined.', {
          exact: true,
        }),
      ).toBeVisible();
      await openRow(second, 'cards', 0);
      await browserExpect(control(second, 'cards', 0, 'badge')).toHaveValue(
        'Top',
      );
      await expect
        .poll(async () => (await savedValue(second, STRICT)).title)
        .toBe('Title of the second tab');
      expect((await savedValue(second, STRICT)).cards).toMatchObject({
        0: { badge: 'Top' },
      });
    });
  }, 180_000);

  // Seen: a document's id comes from its first title, and the editor offers no way to change it.
  it.todo('renames a document');
});
