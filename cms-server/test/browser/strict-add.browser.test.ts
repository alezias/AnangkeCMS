// Browser. Adding an element of each kind to a document of a strict schema, filling it and saving it: an item of a list of
// texts, an item of a list of objects, an item inside an item, each type of block, and a whole new document. The strict
// collection has a minimum and a maximum on its lists, texts and numbers, a pattern, an address, a rule written in code, and
// a required reference, choice, date and image.
import { type Browser, chromium } from 'playwright';
import { expect as browserExpect } from 'playwright/test';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  add,
  BLOCK,
  control,
  createDocument,
  field,
  messages,
  openFromTree,
  openRow,
  PNG,
  rowsOf,
  STRICT,
  save,
  savedValue,
  withEditor,
} from './strict-page.ts';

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

describe('adding elements to a document of a strict schema', () => {
  it('adds a text, a card and an item inside an item, marks what each misses, and saves them filled', async () => {
    await withEditor(browser, async ({ page }) => {
      await openFromTree(page, STRICT);

      await add(page, ['tags']);
      await add(page, ['cards']);
      await openRow(page, 'sections', 0);
      await add(page, ['sections', 0, 'steps']);
      await openRow(page, 'sections', 0, 'steps', 0);
      await add(page, ['sections', 0, 'steps', 0, 'notes']);

      // The new card and the new step say which of their fields are empty, before any Save.
      for (const key of ['name', 'badge', 'link'])
        await browserExpect(field(page, 'cards', 1, key)).toHaveAttribute(
          'data-invalid',
          'true',
        );
      await browserExpect(
        field(page, 'sections', 0, 'steps', 3, 'name'),
      ).toHaveAttribute('data-invalid', 'true');
      // A new step starts with as many notes as the schema asks for.
      await browserExpect(
        rowsOf(page, 'sections', 0, 'steps', 3, 'notes'),
      ).toHaveCount(2);

      await control(page, 'tags', 1).fill('news');
      await control(page, 'cards', 1, 'name').fill('Plus');
      await control(page, 'cards', 1, 'badge').fill('Hot');
      await control(page, 'cards', 1, 'price').fill('20');
      await control(page, 'cards', 1, 'link').fill('https://example.org/plus');
      await control(page, 'sections', 0, 'steps', 0, 'notes', 2).fill(
        'Third note.',
      );
      await control(page, 'sections', 0, 'steps', 3, 'name').fill('Enjoy');
      await control(page, 'sections', 0, 'steps', 3, 'notes', 0).fill('One.');
      await control(page, 'sections', 0, 'steps', 3, 'notes', 1).fill('Two.');
      await browserExpect(page.locator('section.form .error')).toHaveCount(0);

      expect(await save(page)).toBe(200);
      await browserExpect(messages(page)).toHaveCount(0);
      const value = await savedValue(page, STRICT);
      expect(value.tags).toEqual(['rules', 'news']);
      expect((value.cards as unknown[])[1]).toEqual({
        name: 'Plus',
        badge: 'Hot',
        price: 20,
        link: 'https://example.org/plus',
      });
      const steps = (
        value.sections as { steps: { name: string; notes: string[] }[] }[]
      )[0]?.steps;
      expect(steps?.[0]?.notes).toEqual([
        'Pick a size.',
        'Pick a colour.',
        'Third note.',
      ]);
      expect(steps?.[3]).toEqual({ name: 'Enjoy', notes: ['One.', 'Two.'] });
    });
  }, 180_000);

  it('adds a block of each type, with what the schema asks for, and saves them filled', async () => {
    await withEditor(browser, async ({ page }) => {
      await openFromTree(page, STRICT);
      for (const nth of Object.values(BLOCK))
        await add(page, ['sections'], nth);
      // The document has two sections: the new ones are 2 to 6, in the order they were added.
      await browserExpect(rowsOf(page, 'sections')).toHaveCount(7);
      await browserExpect(rowsOf(page, 'sections', 2, 'steps')).toHaveCount(3);

      for (const path of [
        ['sections', 2, 'title'],
        ['sections', 3, 'image'],
        ['sections', 3, 'author'],
        ['sections', 3, 'published'],
        ['sections', 4, 'website'],
        ['sections', 5, 'sku'],
        ['sections', 6, 'slogan'],
      ])
        await browserExpect(field(page, ...path)).toHaveAttribute(
          'data-invalid',
          'true',
        );

      // A new block is open; the rows inside it start closed.
      await control(page, 'sections', 2, 'title').fill('How to return');
      for (const step of [0, 1, 2]) {
        await openRow(page, 'sections', 2, 'steps', step);
        await control(page, 'sections', 2, 'steps', step, 'name').fill(
          `Step ${step + 1}`,
        );
        for (const note of [0, 1])
          await control(page, 'sections', 2, 'steps', step, 'notes', note).fill(
            `Note ${note + 1}`,
          );
      }
      await field(page, 'sections', 3, 'image')
        .locator('input[type="file"]')
        .setInputFiles({ name: 'new.png', mimeType: 'image/png', buffer: PNG });
      await browserExpect(
        field(page, 'sections', 3, 'image').locator('img.thumbnail'),
      ).toHaveCount(1);
      await control(page, 'sections', 3, 'author').selectOption('kofi-mensah');
      await control(page, 'sections', 3, 'layout').selectOption('right');
      await control(page, 'sections', 3, 'published').fill('2026-03-04');
      await control(page, 'sections', 4, 'quantity').fill('7');
      await control(page, 'sections', 4, 'website').fill('https://example.org');
      await control(page, 'sections', 5, 'sku').fill('ABC-123');
      await control(page, 'sections', 6, 'slogan').fill('Buy it!');
      await browserExpect(page.locator('section.form .error')).toHaveCount(0);

      expect(await save(page)).toBe(200);
      await browserExpect(messages(page)).toHaveCount(0);
      const sections = (await savedValue(page, STRICT)).sections as Record<
        string,
        unknown
      >[];
      expect(sections.map((section) => section.type)).toEqual([
        'steps',
        'picture',
        'steps',
        'picture',
        'offer',
        'product',
        'slogan',
      ]);
      expect(sections[2]).toEqual({
        type: 'steps',
        title: 'How to return',
        steps: [1, 2, 3].map((step) => ({
          name: `Step ${step}`,
          notes: ['Note 1', 'Note 2'],
        })),
      });
      expect(sections[3]).toMatchObject({
        author: 'kofi-mensah',
        layout: 'right',
      });
      expect(sections[3]?.image).toMatch(
        /^\.\.\/\.\.\/\.\.\/assets\/uploads\/\w+\.png$/,
      );
      expect(String(sections[3]?.published)).toMatch(/^2026-03-04/);
      expect(sections.slice(4)).toEqual([
        { type: 'offer', quantity: 7, website: 'https://example.org' },
        { type: 'product', sku: 'ABC-123' },
        { type: 'slogan', slogan: 'Buy it!' },
      ]);
    });
  }, 180_000);

  it('creates a document of the strict collection, fills each of its lists and saves it', async () => {
    await withEditor(browser, async ({ page }) => {
      const key = await createDocument(
        page,
        'fixtures-strict',
        'Second strict',
      );
      // It starts with what the schema asks for, one of each, with what is empty marked.
      for (const name of ['tags', 'cards', 'sections'])
        await browserExpect(rowsOf(page, name)).toHaveCount(1);
      await browserExpect(field(page, 'tags', 0)).toHaveAttribute(
        'data-invalid',
        'true',
      );

      await control(page, 'tags', 0).fill('new');
      await openRow(page, 'cards', 0);
      await control(page, 'cards', 0, 'name').fill('Basic');
      await control(page, 'cards', 0, 'badge').fill('New');
      await control(page, 'cards', 0, 'price').fill('10');
      await control(page, 'cards', 0, 'link').fill('https://example.com');
      await openRow(page, 'sections', 0);
      await control(page, 'sections', 0, 'title').fill('How to order');
      for (const step of [0, 1, 2]) {
        await openRow(page, 'sections', 0, 'steps', step);
        await control(page, 'sections', 0, 'steps', step, 'name').fill(
          `Step ${step + 1}`,
        );
        for (const note of [0, 1])
          await control(page, 'sections', 0, 'steps', step, 'notes', note).fill(
            `Note ${note + 1}`,
          );
      }
      await browserExpect(page.locator('section.form .error')).toHaveCount(0);

      expect(await save(page)).toBe(200);
      await browserExpect(messages(page)).toHaveCount(0);
      expect(await savedValue(page, key)).toMatchObject({
        tags: ['new'],
        sections: [{ type: 'steps', title: 'How to order' }],
      });
    });
  }, 180_000);
});
