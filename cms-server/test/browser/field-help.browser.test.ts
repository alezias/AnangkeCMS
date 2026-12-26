// Browser. The help text and the titles of the site's schema, in the form of the sample site's flagged build: a field with only a
// description (its label is the key split into words), a field with its own title, a union-array item whose two types name
// a field alike with different text, and the type of a root union. Each description is a note under its label whose id the
// control (or the group) names in aria-describedby. The texts are the English ones of cms-editor/src/strings/en.ts and the
// words of the fixtures-help and fixtures-union collections of sample-site/src/content.config.ts.
import {
  type Browser,
  type BrowserContext,
  chromium,
  type Locator,
  type Page,
} from 'playwright';
import { expect as browserExpect } from 'playwright/test';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { withRig } from './rig.ts';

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

/** Opens the content tree, unless it is open: its "New document" button is there once its schema is read. */
async function openTree(page: Page): Promise<void> {
  const back = page.locator('.panel-back');
  if ((await back.count()) > 0) await back.click();
  const create = page.getByRole('button', { name: 'New document' });
  if (!(await create.isVisible())) {
    await page.getByRole('tab', { name: 'All site content' }).click();
  }
  await create.waitFor();
}

/** Opens a document of a collection from the content tree, and waits for its form. */
async function openFromTree(
  page: Page,
  collection: string,
  key: string,
): Promise<void> {
  await openTree(page);
  const document = page.locator(`[data-tree-id="document:${key}"] > .tree-row`);
  if (!(await document.isVisible())) {
    await page
      .locator(`[data-tree-id="collection:${collection}"] > .tree-row`)
      .click();
  }
  await document.click();
  await page.locator(`section.form[data-document="${key}"]`).waitFor();
}

/** The note a control names in aria-describedby: its text, and that the note is the one on the page with that id. */
async function noteOf(control: Locator): Promise<string> {
  const id = await control.getAttribute('aria-describedby');
  expect(id).not.toBeNull();
  const note = control.page().locator(`[id="${id}"]`);
  await browserExpect(note).toHaveCount(1);
  await browserExpect(note).toBeVisible();
  // The id is on the text inside its paragraph, which is the one with the class.
  await browserExpect(note.locator('xpath=..')).toHaveClass(
    /field-description/,
  );
  return (await note.textContent()) ?? '';
}

describe('the help text of the schema at /editor/ on the CMS origin', () => {
  it('shows a description under a label and under a union-array item and a root-union branch, each named by aria-describedby', async () => {
    await withRig(inject('bundleDir'), async ({ cmsOrigin }) => {
      const context: BrowserContext = await browserOf().newContext();
      try {
        const page = await context.newPage();
        await page.goto(`${cmsOrigin}/editor/`);
        await statusLine(page, /^Page \/ rendered in /).waitFor({
          state: 'attached',
        });

        // A field with a description and no title: the label is the key split into words.
        await openFromTree(page, 'fixtures-help', 'fixtures-help/welcome');
        const greeting = page.locator('input[id$="-greetingTemplate"]');
        await browserExpect(
          greeting.locator('xpath=ancestor::div[@class="field"]/div/label'),
        ).toHaveText(/^Greeting template\*?$/);
        expect(await noteOf(greeting)).toBe(
          'Keep {store} and {qty} as they are: the page replaces them with the store name and the quantity.',
        );

        // A field with its own title and description: the title is the label.
        const headline = page.locator('input[id$="-headline"]');
        await browserExpect(
          headline.locator('xpath=ancestor::div[@class="field"]/div/label'),
        ).toHaveText(/^Main heading\*?$/);
        expect(await noteOf(headline)).toBe('Shown at the top of the page.');

        // The items of a list of blocks: each row names the note of its own type, and a field both types name has its own
        // title and note in each.
        const blocks = page.getByRole('group', { name: /^Blocks/ });
        const toggles = blocks.locator('.row-toggle');
        await browserExpect(toggles).toHaveCount(2);
        for (const index of [0, 1]) await toggles.nth(index).click();
        const rows = blocks.locator('.row-body');
        expect(await noteOf(rows.nth(0))).toBe(
          'A large banner at the top of the page.',
        );
        expect(await noteOf(rows.nth(1))).toBe('A closing call to action.');
        const heroButton = rows.nth(0).locator('input[id$="-buttonLabel"]');
        const closingButton = rows.nth(1).locator('input[id$="-buttonLabel"]');
        await browserExpect(
          heroButton.locator('xpath=ancestor::div[@class="field"]/div/label'),
        ).toHaveText(/^Hero button\*?$/);
        expect(await noteOf(heroButton)).toBe('The text on the banner button.');
        await browserExpect(
          closingButton.locator(
            'xpath=ancestor::div[@class="field"]/div/label',
          ),
        ).toHaveText(/^Closing button\*?$/);
        expect(await noteOf(closingButton)).toBe(
          'The text on the last button of the page.',
        );

        // The note sits under the label and above the control, and a long text is shown whole (no clipping).
        const box = async (locator: Locator) => {
          const found = await locator.boundingBox();
          if (found === null) throw new Error('not visible');
          return found;
        };
        const field = greeting.locator('xpath=ancestor::div[@class="field"]');
        const label = await box(field.locator('label'));
        const note = await box(field.locator('.field-description'));
        const input = await box(greeting);
        expect(note.y).toBeGreaterThanOrEqual(label.y + label.height - 1);
        expect(input.y).toBeGreaterThanOrEqual(note.y + note.height - 1);
        const clipped = await field
          .locator('.field-description')
          .evaluate((element) => element.scrollHeight > element.clientHeight);
        expect(clipped).toBe(false);

        // The type of a root union: its note is on the group of the form's fields.
        await openFromTree(page, 'fixtures-union', 'fixtures-union/text-note');
        const group = page.locator(
          'section.form [role="group"][aria-describedby]',
        );
        await browserExpect(group).toHaveCount(1);
        expect(await noteOf(group)).toBe(
          'A short note with a title and a text.',
        );
      } finally {
        await context.close();
      }
    });
  }, 240_000);
});
