// Browser. The other regular flows on a strict schema, as a person meets them: a list under its minimum or over its
// maximum, a move, an emptied required field, values typed bit by bit, a replaced image, unsaved work after a reload and a
// close, the undo of a list, and Save and Publish while something is unfinished. Each asserts that something in view
// answered and that there is a way back. The words of the messages are asserted apart, in the spec of the known problems.
import { type Browser, chromium } from 'playwright';
import { expect as browserExpect } from 'playwright/test';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  add,
  BLOCK,
  control,
  discardFromDrawer,
  errorOf,
  field,
  list,
  listError,
  messages,
  openFromTree,
  openRow,
  PNG,
  press,
  publishButton,
  RAW_WORDS,
  rendered,
  rowsOf,
  STRICT,
  save,
  saveButton,
  savedValue,
  sixTags,
  withEditor,
} from './strict-page.ts';

const HOME = 'homepage/-index';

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

describe('flows on a document of a strict schema', () => {
  it('refuses a list under its minimum on Save, marks it, and drops the refusal once an item is added back', async () => {
    await withEditor(browser, async ({ page }) => {
      await openFromTree(page, STRICT);
      await openRow(page, 'sections', 0);
      await press(page, 'remove', 'sections', 0, 'steps', 2);
      await browserExpect(rowsOf(page, 'sections', 0, 'steps')).toHaveCount(2);

      expect(await save(page)).toBe(422);
      await browserExpect(
        listError(page, 'sections', 0, 'steps'),
      ).toBeVisible();
      await browserExpect(messages(page)).toHaveCount(1);

      await add(page, ['sections', 0, 'steps']);
      await browserExpect(messages(page)).toHaveCount(0);
      await control(page, 'sections', 0, 'steps', 2, 'name').fill('Collect');
      await control(page, 'sections', 0, 'steps', 2, 'notes', 0).fill('A.');
      await control(page, 'sections', 0, 'steps', 2, 'notes', 1).fill('B.');
      expect(await save(page)).toBe(200);
      await browserExpect(messages(page)).toHaveCount(0);
    });
  }, 180_000);

  it('refuses a list over its maximum on Save, marks it, and saves once the extra item is removed', async () => {
    await withEditor(
      browser,
      async ({ page }) => {
        await openFromTree(page, STRICT);
        await browserExpect(
          list(page, 'tags').locator(':scope > button'),
        ).toBeDisabled();
        await control(page, 'title').fill('A list too long');

        expect(await save(page)).toBe(422);
        await browserExpect(listError(page, 'tags')).toBeVisible();

        await press(page, 'remove', 'tags', 5);
        await browserExpect(messages(page)).toHaveCount(0);
        expect(await save(page)).toBe(200);
        expect((await savedValue(page, STRICT)).tags).toHaveLength(5);
      },
      { edit: sixTags },
    );
  }, 180_000);

  it('lists what a Save refused after what it saved, opens a field from its line, and drops a document', async () => {
    await withEditor(browser, async ({ page }) => {
      await openFromTree(page, STRICT);
      await control(page, 'title').fill('');
      await add(page, ['sections'], BLOCK.product);
      await add(page, ['sections'], BLOCK.offer);
      await add(page, ['sections'], BLOCK.slogan);
      await openFromTree(page, HOME);
      await control(page, 'data', 'banner', 'title').fill('Saved first');

      expect(await save(page)).toBe(200);
      await browserExpect(messages(page)).toHaveCount(4);
      const said = page.locator('.bar-messages');
      await browserExpect(said.locator('p').first()).toContainText('Homepage');
      await browserExpect(said.locator('.refused-heading')).toBeVisible();
      await browserExpect(said).not.toContainText(RAW_WORDS);
      // Not the whole was saved: the button does not say it was.
      await browserExpect(saveButton(page)).toHaveText('Save (1)');

      // A line's name leads to its field, in the document it is of.
      await said.locator('.delete-place').first().click();
      await browserExpect(control(page, 'title')).toBeVisible();
      await browserExpect(publishButton(page)).toHaveAttribute(
        'aria-disabled',
        'true',
      );

      // Discard asks first: Cancel keeps the draft and gives the focus back.
      const discard = said.locator('.refused-document button');
      await discard.click();
      await said.locator('.drawer-ask .drawer-cancel').click();
      await browserExpect(discard).toBeFocused();
      await discard.click();
      await said.locator('.drawer-ask .btn-danger-filled').click();
      await browserExpect(saveButton(page)).toBeFocused();
      await browserExpect(messages(page)).toHaveCount(0);
      await browserExpect(publishButton(page)).not.toHaveAttribute(
        'aria-disabled',
        'true',
      );
    });
  }, 180_000);

  it('moves an unfinished section and an item inside an item, and what they miss moves with them', async () => {
    await withEditor(browser, async ({ page }) => {
      await openFromTree(page, STRICT);
      await add(page, ['sections'], BLOCK.product);
      await browserExpect(errorOf(page, 'sections', 2, 'sku')).toBeVisible();

      await press(page, 'up', 'sections', 2);
      await browserExpect(errorOf(page, 'sections', 1, 'sku')).toBeVisible();
      await browserExpect(field(page, 'sections', 2, 'sku')).toHaveCount(0);

      await openRow(page, 'sections', 0);
      await add(page, ['sections', 0, 'steps']);
      await press(page, 'up', 'sections', 0, 'steps', 3);
      await browserExpect(
        errorOf(page, 'sections', 0, 'steps', 2, 'name'),
      ).toBeVisible();
      await browserExpect(
        errorOf(page, 'sections', 0, 'steps', 3, 'name'),
      ).toHaveCount(0);
      await browserExpect(
        control(page, 'sections', 0, 'steps', 3, 'name'),
      ).toHaveValue('Collect');
    });
  }, 180_000);

  it('says at once that an emptied required field is missing, refuses Save, and saves once it is filled', async () => {
    await withEditor(browser, async ({ page }) => {
      await openFromTree(page, STRICT);
      await control(page, 'title').fill('');
      await browserExpect(errorOf(page, 'title')).toBeVisible();

      // Nothing is sent for it: the editor refuses it itself.
      const writes: string[] = [];
      page.on('request', (request) => {
        if (request.method() === 'PUT') writes.push(request.url());
      });
      await saveButton(page).click();
      await browserExpect(messages(page)).toHaveCount(1);
      expect(writes).toEqual([]);

      await control(page, 'title').fill('Filled again');
      await browserExpect(errorOf(page, 'title')).toHaveCount(0);
      await browserExpect(messages(page)).toHaveCount(0);
      expect(await save(page)).toBe(200);
      expect((await savedValue(page, STRICT)).title).toBe('Filled again');
    });
  }, 180_000);

  it('keeps a number, an address and a date as they are typed bit by bit, and saves the finished values', async () => {
    await withEditor(browser, async ({ page }) => {
      await openFromTree(page, STRICT);
      await openRow(page, 'cards', 0);

      const link = control(page, 'cards', 0, 'link');
      await link.fill('');
      await link.pressSequentially('htt');
      await browserExpect(link).toHaveValue('htt');
      await link.pressSequentially('ps://example.org/a');
      await browserExpect(link).toHaveValue('https://example.org/a');

      const price = control(page, 'cards', 0, 'price');
      await price.fill('');
      await price.pressSequentially('1');
      await browserExpect(price).toHaveValue('1');
      await price.pressSequentially('2.5');
      await price.press('Tab');
      await browserExpect(price).toHaveValue('12.5');

      await openRow(page, 'sections', 1);
      const date = control(page, 'sections', 1, 'published');
      await date.fill('');
      await browserExpect(
        errorOf(page, 'sections', 1, 'published'),
      ).toBeVisible();
      // An emptied date takes a day alone: month, day and year, in the order of the US format.
      // A fresh focus starts at the month.
      await date.blur();
      await date.focus();
      await date.pressSequentially('03');
      await date.pressSequentially('04');
      await date.pressSequentially('2026');
      await browserExpect(date).toHaveValue('2026-03-04');
      await browserExpect(
        errorOf(page, 'sections', 1, 'published'),
      ).toHaveCount(0);

      expect(await save(page)).toBe(200);
      const value = await savedValue(page, STRICT);
      expect((value.cards as unknown[])[0]).toMatchObject({
        price: 12.5,
        link: 'https://example.org/a',
      });
      expect(
        String((value.sections as { published?: unknown }[])[1]?.published),
      ).toMatch(/^2026-03-04/);
    });
  }, 180_000);

  it('marks a cleared required image, keeps it from Save, and saves the image uploaded in its place', async () => {
    await withEditor(browser, async ({ page }) => {
      await openFromTree(page, STRICT);
      await openRow(page, 'sections', 1);
      const image = field(page, 'sections', 1, 'image');
      await image.getByRole('button', { name: 'Clear', exact: true }).click();
      await browserExpect(image.locator('img.thumbnail')).toHaveCount(0);
      await browserExpect(errorOf(page, 'sections', 1, 'image')).toBeVisible();
      await saveButton(page).click();
      await browserExpect(messages(page)).toHaveCount(1);

      await image
        .locator('input[type="file"]')
        .setInputFiles({ name: 'new.png', mimeType: 'image/png', buffer: PNG });
      await browserExpect(image.locator('img.thumbnail')).toHaveCount(1);
      await browserExpect(errorOf(page, 'sections', 1, 'image')).toHaveCount(0);
      expect(await save(page)).toBe(200);
      await browserExpect(messages(page)).toHaveCount(0);
    });
  }, 180_000);

  it('keeps an unfinished added block over a reload and a closed page, and still refuses to save it', async () => {
    await withEditor(browser, async ({ page, cmsOrigin }) => {
      await openFromTree(page, STRICT);
      await add(page, ['sections'], BLOCK.offer);
      await control(page, 'sections', 2, 'website').fill('https://example.org');
      await control(page, 'sections', 2, 'quantity').fill('6');
      await add(page, ['sections'], BLOCK.product);
      await browserExpect(errorOf(page, 'sections', 3, 'sku')).toBeVisible();
      // The draft is written before the page goes.
      await page.waitForFunction(() =>
        Object.values(localStorage).some((value) => value.includes('product')),
      );

      const shownAgain = async (next: typeof page): Promise<void> => {
        await openFromTree(next, STRICT);
        await browserExpect(rowsOf(next, 'sections')).toHaveCount(4);
        await openRow(next, 'sections', 2);
        await openRow(next, 'sections', 3);
        await browserExpect(
          control(next, 'sections', 2, 'website'),
        ).toHaveValue('https://example.org');
        await browserExpect(errorOf(next, 'sections', 3, 'sku')).toBeVisible();
      };
      await page.reload();
      await rendered(page, '/');
      await shownAgain(page);

      const context = page.context();
      await page.close();
      const reopened = await context.newPage();
      await reopened.goto(`${cmsOrigin}/editor/`);
      await rendered(reopened, '/');
      await shownAgain(reopened);
      await saveButton(reopened).click();
      await browserExpect(messages(reopened)).toHaveCount(1);
      await browserExpect(saveButton(reopened)).toBeEnabled();
    });
  }, 180_000);

  it('takes an added block and its marks away with the Undo of the list', async () => {
    await withEditor(browser, async ({ page }) => {
      await openFromTree(page, STRICT);
      await add(page, ['sections'], BLOCK.slogan);
      await browserExpect(errorOf(page, 'sections', 2, 'slogan')).toBeVisible();

      await list(page, 'sections').locator(':scope > legend button').click();
      await browserExpect(rowsOf(page, 'sections')).toHaveCount(2);
      await browserExpect(page.locator('section.form .error')).toHaveCount(0);
      await browserExpect(saveButton(page)).toBeDisabled();
    });
  }, 180_000);

  it('saves the other documents while one is unfinished, and publishes once that one is discarded', async () => {
    await withEditor(browser, async ({ page }) => {
      await openFromTree(page, STRICT);
      await add(page, ['sections'], BLOCK.product);
      await openFromTree(page, HOME);
      const title = control(page, 'data', 'banner', 'title');
      await title.fill('Heading saved past an unfinished document');

      // The home page follows while the other document is unfinished.
      const preview = page.frameLocator('#preview');
      await browserExpect(
        preview.getByText('Heading saved past an unfinished document'),
      ).toBeVisible();

      expect(await save(page)).toBe(200);
      await browserExpect(messages(page)).toHaveCount(1);
      expect(
        ((await savedValue(page, HOME)).data as { banner: { title: string } })
          .banner.title,
      ).toBe('Heading saved past an unfinished document');

      // Publish waits, with a reason, until nothing is unsaved.
      await browserExpect(publishButton(page)).toHaveAttribute(
        'aria-disabled',
        'true',
      );
      await browserExpect(page.locator('#publish-reason')).not.toBeEmpty();

      await discardFromDrawer(page, STRICT);
      await browserExpect(publishButton(page)).not.toHaveAttribute(
        'aria-disabled',
        'true',
      );
      const published = page.waitForResponse(
        (response) =>
          response.url().endsWith('/api/publish') &&
          response.request().method() === 'POST',
      );
      await publishButton(page).click();
      expect((await published).status()).toBe(200);
    });
  }, 240_000);
});
