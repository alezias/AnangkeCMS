// Browser. Lists as rows, and the arrival pulse, in the editor on the CMS origin, on the landing/product page: its blocks are a list
// of closed rows, and the faq block holds a list of rows of its own. A click in Edit in the preview brings the user to a field
// in the inner list: both rows open on the way, the field takes the focus, and its card shows the ring. The texts are the
// English ones of cms-editor/src/strings/en.ts; this test does not import cms-editor.
import {
  type Browser,
  type BrowserContext,
  chromium,
  type Frame,
  type Locator,
  type Page,
} from 'playwright';
import { expect as browserExpect } from 'playwright/test';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { waitForChoice } from './clicks-choice.ts';
import { clickInFrame } from './frame-click.ts';
import { withRig } from './rig.ts';

const PAGE = 'landing/product';
const PATH = '/landing/product';
const QUESTION = 'Discounts for students and Non Profit Organizations?';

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

/** The frame on the preview origin, whatever its path is now. */
function frameOf(page: Page, previewOrigin: string): Frame {
  const frame = page
    .frames()
    .find((item) => item.url().startsWith(previewOrigin));
  if (frame === undefined) throw new Error('no preview frame');
  return frame;
}

/** The status line of the footer whose text matches (its `ok` level). */
function statusLine(page: Page, text: RegExp) {
  return page.locator('footer p[data-level="ok"]').filter({ hasText: text });
}

/** Opens the editor on the product page, with its document open in the form. */
async function openProduct(
  page: Page,
  cmsOrigin: string,
  previewOrigin: string,
): Promise<Frame> {
  await page.goto(`${cmsOrigin}/editor/`);
  await statusLine(page, /^Page \/ rendered in /).waitFor({
    state: 'attached',
  });
  const frame = frameOf(page, previewOrigin);
  await frame.evaluate((next) => {
    location.assign(next);
  }, PATH);
  await frame.waitForURL(`**${PATH}`);
  await statusLine(page, /^Page \/landing\/product rendered in /).waitFor({
    state: 'attached',
  });
  await page.locator('aside li', { hasText: PAGE }).getByRole('button').click();
  await page.locator(`section.form[data-document="${PAGE}"]`).waitFor();
  // The page's probe has answered once a field of the form can offer Show in preview (a field in a closed row has its button in
  // the page, hidden). Before that a click in the preview finds no field to open, so a test that clicks there waits for it.
  await page
    .locator('section.form')
    .getByRole('button', { name: 'Show in preview', includeHidden: true })
    .first()
    .waitFor({ state: 'attached' });
  return frame;
}

/** The rows of a list, directly in it. */
function rowsOf(list: Locator): Locator {
  return list.locator(':scope > .list-rows > .list-row');
}

/** The toggle in the header of a row. */
function toggleOf(row: Locator): Locator {
  return row.locator(':scope > .row-head > .row-toggle');
}

/** The body of a row, which is hidden while the row is closed. */
function bodyOf(row: Locator): Locator {
  return row.locator(':scope > .row-body');
}

/** One sighting of the ring on a card: what the page showed the moment it was set, and a moment later. */
interface Sighting {
  readonly id: string;
  readonly animation: string;
  readonly wash: string;
  readonly outline: string;
  readonly later: string;
  readonly rectAtStart: string;
  readonly rectLater: string;
  readonly rectAfter: string;
}

/** Records every arrival ring on a field's card from now on: the animation and background when it is set, the background 900 ms later,
 *  and the card's box before, during and after (the ring moves nothing). */
async function watchRings(page: Page): Promise<void> {
  await page.evaluate(() => {
    const store = window as unknown as { rings: unknown[] };
    store.rings = [];
    const box = (element: Element) => {
      const { x, y, width, height } = element.getBoundingClientRect();
      return JSON.stringify([x, y, width, height]);
    };
    new MutationObserver((records) => {
      for (const record of records) {
        const card = record.target;
        if (
          !(card instanceof HTMLElement) ||
          !card.hasAttribute('data-arrival')
        )
          continue;
        const styled = getComputedStyle(card);
        const sighting = {
          id: card.querySelector('[id]')?.id ?? '',
          animation: styled.animationName,
          wash: styled.backgroundColor,
          outline: `${styled.outlineStyle} ${styled.outlineColor}`,
          later: '',
          rectAtStart: box(card),
          rectLater: '',
          rectAfter: '',
        };
        store.rings.push(sighting);
        setTimeout(() => {
          sighting.later = getComputedStyle(card).backgroundColor;
          sighting.rectLater = box(card);
        }, 900);
        setTimeout(() => {
          sighting.rectAfter = box(card);
        }, 1600);
      }
    }).observe(document.body, {
      subtree: true,
      attributes: true,
      attributeFilter: ['data-arrival'],
    });
  });
}

async function ringsOf(page: Page): Promise<Sighting[]> {
  return page.evaluate(
    () => (window as unknown as { rings: Sighting[] }).rings,
  );
}

describe('lists as rows at /editor/ on the CMS origin', () => {
  it('draws the blocks as closed rows with their titles, and a click in the preview opens the rows on the way to a field of an inner list', async () => {
    await withRig(inject('bundleDir'), async ({ cmsOrigin, previewOrigin }) => {
      const context: BrowserContext = await browserOf().newContext();
      try {
        const page = await context.newPage();
        const pageErrors: string[] = [];
        page.on('pageerror', (error) => pageErrors.push(error.message));
        await openProduct(page, cmsOrigin, previewOrigin);

        // One card of rows: each closed, with its block type and its title in the header, and nothing in the body in sight.
        const blocks = page.getByRole('group', { name: /^Blocks/ });
        const rows = rowsOf(blocks);
        await browserExpect(rows).toHaveCount(6);
        await browserExpect(
          rows.locator(':scope > .row-head .row-title'),
        ).toHaveText([
          'Meet the new way to build websites',
          'Why teams switch',
          'Pick a plan',
          'Loved by teams',
          'Questions',
          'Ready when you are',
        ]);
        for (let at = 0; at < 6; at += 1) {
          const row = rows.nth(at);
          await browserExpect(toggleOf(row)).toHaveAttribute(
            'aria-expanded',
            'false',
          );
          await browserExpect(bodyOf(row)).toBeHidden();
        }
        // The first field of the page is in the first row, which is closed: it is not in sight yet.
        await browserExpect(rows.nth(4).locator('input').first()).toBeHidden();

        // A row opens from its toggle and closes from it again, by the keyboard too.
        const faq = rows.nth(4);
        await toggleOf(faq).click();
        await browserExpect(bodyOf(faq)).toBeVisible();

        // Every icon in a button that is in sight (the row's arrows and bin, the plus of Add) is drawn at 18 px, and the hidden words
        // of the buttons never make the page itself scroll.
        const drawn = await page.evaluate(() => ({
          icons: [...document.querySelectorAll('button > svg')]
            .filter((icon) => icon.getClientRects().length > 0)
            .map((icon) => {
              // The layout size, not the box: a chevron that is turning has a larger bounding box for a moment.
              const { width, height } = getComputedStyle(icon);
              return [Number.parseFloat(width), Number.parseFloat(height)];
            }),
          pageScroll:
            document.documentElement.scrollHeight -
            document.documentElement.clientHeight,
        }));
        expect(drawn.icons.length).toBeGreaterThan(10);
        expect(
          drawn.icons.filter(
            ([width, height]) => width !== 18 || height !== 18,
          ),
        ).toEqual([]);
        expect(drawn.pageScroll).toBe(0);
        // The row buttons are small: 28 px each with a 2 px gap, so a title keeps its room in the 416 px panel.
        const actions = await page.evaluate(() =>
          [...document.querySelectorAll('.row-actions')]
            .filter((group) => group.getClientRects().length > 0)
            .map((group) => {
              const box = group.getBoundingClientRect();
              return [
                box.width,
                ...[...group.querySelectorAll('button')].map(
                  (button) => button.getBoundingClientRect().height,
                ),
              ];
            }),
        );
        expect(actions.length).toBeGreaterThan(5);
        expect(
          actions.filter((sizes) =>
            sizes.some((size, at) => size !== (at === 0 ? 88 : 28)),
          ),
        ).toEqual([]);

        // The body is a plain block, whatever box a fieldset has: no border, no card padding, no margin.
        const box = await bodyOf(faq).evaluate((element) => {
          const styled = getComputedStyle(element);
          return [
            element.tagName,
            styled.display,
            styled.borderTopWidth,
            styled.borderLeftWidth,
            styled.marginTop,
            styled.paddingLeft,
          ];
        });
        expect(box).toEqual(['FIELDSET', 'block', '0px', '0px', '0px', '6px']);
        // A fieldset that is disabled disables every control in it, also those of a widget that ignores its own prop.
        await bodyOf(faq).evaluate((element: HTMLFieldSetElement) => {
          element.disabled = true;
        });
        await browserExpect(
          bodyOf(faq).locator('input').first(),
        ).toBeDisabled();
        await bodyOf(faq).evaluate((element: HTMLFieldSetElement) => {
          element.disabled = false;
        });
        await browserExpect(bodyOf(faq).locator('input').first()).toBeEnabled();
        const questions = rowsOf(faq.getByRole('group', { name: /^Items/ }));
        await browserExpect(questions.first()).toBeVisible();
        for (let at = 0; at < (await questions.count()); at += 1)
          await browserExpect(bodyOf(questions.nth(at))).toBeHidden();
        await toggleOf(faq).focus();
        await page.keyboard.press('Enter');
        await browserExpect(bodyOf(faq)).toBeHidden();
        await page.keyboard.press('Space');
        await browserExpect(bodyOf(faq)).toBeVisible();

        // The title follows what is typed, and the dot shows on the closed row that holds the change.
        const second = questions.nth(1);
        await toggleOf(second).click();
        const input = page.locator('#field-blocks-4-items-1-question');
        await input.fill('Is the student discount real?');
        await browserExpect(toggleOf(second).locator('.row-title')).toHaveText(
          'Is the student discount real?',
        );
        await toggleOf(second).click();
        await toggleOf(faq).click();
        await browserExpect(bodyOf(faq)).toBeHidden();
        await browserExpect(toggleOf(faq).locator('.draft-dot')).toHaveCount(1);
        await browserExpect(
          toggleOf(rows.nth(0)).locator('.draft-dot'),
        ).toHaveCount(0);
        // Back to what it was: the dot goes.
        await toggleOf(faq).click();
        await toggleOf(second).click();
        await input.fill(QUESTION);
        await toggleOf(second).click();
        await toggleOf(faq).click();
        await browserExpect(toggleOf(faq).locator('.draft-dot')).toHaveCount(0);

        // In Edit, a click on the second question in the preview opens the block and the item, and the field takes the
        // focus; the card of that field shows the ring, and no other. The page is opened again first: a click that comes
        // straight after the drafts can land before the preview has answered them, and then it finds the text alone, which
        // five documents of the page share.
        const reopened = await openProduct(page, cmsOrigin, previewOrigin);
        await watchRings(page);
        await waitForChoice(page, 'Edit');
        await clickInFrame(
          page,
          reopened.getByText(QUESTION, { exact: true }).first(),
        );
        await browserExpect(
          page.locator('#field-blocks-4-items-1-question'),
        ).toBeFocused();
        await browserExpect(bodyOf(faq)).toBeVisible();
        await browserExpect(bodyOf(second)).toBeVisible();
        await browserExpect(bodyOf(questions.first())).toBeHidden();
        for (const at of [0, 1, 2, 3, 5])
          await browserExpect(bodyOf(rows.nth(at))).toBeHidden();
        await browserExpect
          .poll(async () => (await ringsOf(page)).length)
          .toBeGreaterThan(0);
        await page.waitForTimeout(1700);
        const rings = await ringsOf(page);
        expect(rings.map((ring) => ring.id)).toEqual([
          'field-blocks-4-items-1-question',
        ]);
        const [ring] = rings;
        // With motion, the wash fades; the card moves nowhere while it shows and after it goes.
        expect(ring?.animation).toBe('arrival-wash');
        expect(ring?.later).not.toBe(ring?.wash);
        expect(ring?.rectLater).toBe(ring?.rectAtStart);
        expect(ring?.rectAfter).toBe(ring?.rectAtStart);
        await browserExpect(page.locator('[data-arrival]')).toHaveCount(0);
        await browserExpect(
          page.locator('#field-blocks-4-items-1-question'),
        ).toBeFocused();
        expect(pageErrors).toEqual([]);
      } finally {
        await context.close();
      }
    });
  }, 240_000);

  it('redraws the title of the row being typed in and nothing else of the form, and keeps the focus and the caret', async () => {
    await withRig(inject('bundleDir'), async ({ cmsOrigin, previewOrigin }) => {
      const context: BrowserContext = await browserOf().newContext();
      try {
        const page = await context.newPage();
        const pageErrors: string[] = [];
        page.on('pageerror', (error) => pageErrors.push(error.message));
        await openProduct(page, cmsOrigin, previewOrigin);
        const rows = rowsOf(page.getByRole('group', { name: /^Blocks/ }));
        const faq = rows.nth(4);
        await toggleOf(faq).click();
        const second = rowsOf(faq.getByRole('group', { name: /^Items/ })).nth(
          1,
        );
        await toggleOf(second).click();
        const input = page.locator('#field-blocks-4-items-1-question');
        await input.focus();
        await input.evaluate((element: HTMLInputElement) => {
          element.setSelectionRange(8, 8);
        });

        // The first keystroke flips the dots above the field. The rest of the typing flips nothing, so nothing but the title
        // may change on the page's form from here.
        await page.keyboard.type('X');
        const title = toggleOf(second).locator('.row-title');
        await browserExpect(title).toHaveText(
          `${QUESTION.slice(0, 8)}X${QUESTION.slice(8)}`,
        );
        await page.waitForTimeout(500);
        await page.evaluate(() => {
          const store = window as unknown as { outside: string[] };
          store.outside = [];
          const form = document.querySelector('section.form');
          const row = document.querySelector(
            '.list-row[data-path=\'["blocks",4,"items",1]\'] > .row-head .row-title',
          );
          if (form === null || row === null) throw new Error('no form');
          new MutationObserver((records) => {
            for (const record of records) {
              if (!row.contains(record.target))
                store.outside.push(
                  `${record.type} ${record.target.nodeName} ${
                    record.target instanceof Element
                      ? record.target.className
                      : ''
                  }`,
                );
            }
          }).observe(form, {
            subtree: true,
            childList: true,
            characterData: true,
            attributes: true,
          });
        });
        await page.keyboard.type('YZ');
        await browserExpect(title).toHaveText(
          `${QUESTION.slice(0, 8)}XYZ${QUESTION.slice(8)}`,
        );
        const outside = await page.evaluate(
          () => (window as unknown as { outside: string[] }).outside,
        );
        expect(outside).toEqual([]);
        await browserExpect(input).toBeFocused();
        expect(
          await input.evaluate((element: HTMLInputElement) => [
            element.selectionStart,
            element.selectionEnd,
          ]),
        ).toEqual([11, 11]);
        expect(pageErrors).toEqual([]);
      } finally {
        await context.close();
      }
    });
  }, 240_000);

  it('shows a steady outline for its 1.4 s when the user asks for reduced motion', async () => {
    await withRig(inject('bundleDir'), async ({ cmsOrigin, previewOrigin }) => {
      const context: BrowserContext = await browserOf().newContext({
        reducedMotion: 'reduce',
      });
      try {
        const page = await context.newPage();
        const frame = await openProduct(page, cmsOrigin, previewOrigin);
        await watchRings(page);
        await waitForChoice(page, 'Edit');
        await clickInFrame(
          page,
          frame.getByText(QUESTION, { exact: true }).first(),
        );
        await browserExpect(
          page.locator('#field-blocks-4-items-1-question'),
        ).toBeFocused();
        await browserExpect
          .poll(async () => (await ringsOf(page)).length)
          .toBeGreaterThan(0);
        await page.waitForTimeout(1700);
        const [ring] = await ringsOf(page);
        expect(ring?.animation).toBe('none');
        // No wash at all: an outline that stays as it is while the attribute is there.
        expect(ring?.wash).toBe('rgba(0, 0, 0, 0)');
        expect(ring?.later).toBe(ring?.wash);
        expect(ring?.outline).toMatch(/^solid /);
        expect(ring?.rectLater).toBe(ring?.rectAtStart);
        await browserExpect(page.locator('[data-arrival]')).toHaveCount(0);
      } finally {
        await context.close();
      }
    });
  }, 240_000);
});
