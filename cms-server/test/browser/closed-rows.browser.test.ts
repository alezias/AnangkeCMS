// Browser. What a click in the preview leaves open in the form, on the sample site: a click on the empty space of a row
// shows it closed and tinted among its neighbours, a click on a text closes the other rows of its list, and a closed row
// with a refused value says so under its heading. The texts are the English ones of cms-editor/src/strings/en.ts; this
// test does not import cms-editor.
import {
  type Browser,
  chromium,
  type Frame,
  type Locator,
  type Page,
} from 'playwright';
import { expect as browserExpect } from 'playwright/test';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { waitForChoice } from './clicks-choice.ts';
import { clickInFrame, pointInFrame } from './frame-click.ts';
import { renderedAt } from './rendered-at.ts';
import { withRig } from './rig.ts';

const PAGE = '/landing/product';
const LANDING = 'landing/product';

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

/** Opens the editor on the sample's product page, and gives its preview frame. */
async function openPage(
  page: Page,
  cmsOrigin: string,
  previewOrigin: string,
): Promise<Frame> {
  await page.goto(`${cmsOrigin}/editor/`);
  await renderedAt(page, '/').waitFor({ state: 'attached' });
  await waitForChoice(page, 'Edit');
  const frame = page
    .frames()
    .find((item) => item.url().startsWith(previewOrigin));
  if (frame === undefined) throw new Error('no preview frame');
  await frame.evaluate((path) => {
    location.assign(path);
  }, PAGE);
  await renderedAt(page, PAGE).waitFor({ state: 'attached' });
  return frame;
}

/** Clicks near the left edge of an element of the page, where it shows nothing, once the pointer names a part there.
 *  Gives how far the preview was scrolled at the click. */
async function clickEmptySpace(
  page: Page,
  frame: Frame,
  target: Locator,
  inset: number,
): Promise<number> {
  const middle = await pointInFrame(page, target);
  const width = await target.evaluate(
    (element) => element.getBoundingClientRect().width,
  );
  const scale = await page
    .locator('#preview')
    .evaluate(
      (iframe) =>
        iframe.getBoundingClientRect().width /
        (iframe as HTMLElement).offsetWidth,
    );
  const x = middle.x - (width / 2 - inset) * scale;
  // The page's positions can still be on their way, so the pointer comes again until they are there.
  await expect
    .poll(
      async () => {
        await page.mouse.move(x + 3, middle.y);
        await page.mouse.move(x, middle.y);
        await page.waitForTimeout(300);
        return frame.evaluate(
          () => document.querySelector<HTMLElement>('avc-hover')?.style.display,
        );
      },
      { timeout: 30_000 },
    )
    .toBe('block');
  const scrolled = await frame.evaluate(() => scrollY);
  await page.mouse.click(x, middle.y);
  return scrolled;
}

const sectionOf = (frame: Frame, index: number): Locator =>
  frame.locator('#main-content > section').nth(index);

const rowAt = (page: Page, path: string): Locator =>
  page.locator(`.list-row[data-path='${path}']`);

const toggleAt = (page: Page, path: string): Locator =>
  rowAt(page, path).locator(':scope > .row-head > .row-toggle');

const block = (index: number): string => `["blocks",${index}]`;

/** Which of the blocks of the form are open. */
const openBlocks = (page: Page): Promise<number[]> =>
  page.evaluate(() =>
    [
      ...document.querySelectorAll<HTMLElement>(
        '.list-row[data-path^=\'["blocks",\']',
      ),
    ]
      .filter((row) => /^\["blocks",\d+\]$/.test(row.dataset.path ?? ''))
      .flatMap((row, index) =>
        row.querySelector(':scope > .row-body:not([hidden])') ? [index] : [],
      ),
  );

/** Whether the heading of the row is wholly inside the form's scroller. */
const inView = (row: Locator): Promise<boolean> =>
  row.locator(':scope > .row-head').evaluate((head) => {
    const box = head.getBoundingClientRect();
    const view = head.closest('.form')?.parentElement?.getBoundingClientRect();
    return (
      view !== undefined &&
      box.top >= Math.max(view.top, 0) &&
      box.bottom <= Math.min(view.bottom, innerHeight)
    );
  });

/** The WCAG contrast of a row's name against the tint under it, which lies over the first opaque colour behind. */
const titleContrast = (row: Locator): Promise<number> =>
  row.locator(':scope > .row-head').evaluate((head) => {
    const channels = (css: string): number[] =>
      (css.match(/[\d.]+/g) ?? []).map(Number);
    const tint = channels(getComputedStyle(head).backgroundColor);
    let behind: number[] = [];
    for (let node = head.parentElement; node; node = node.parentElement) {
      const colour = channels(getComputedStyle(node).backgroundColor);
      if ((colour[3] ?? 1) === 1 && colour.length) {
        behind = colour;
        break;
      }
    }
    const alpha = tint[3] ?? 1;
    const under = [0, 1, 2].map(
      (i) => (tint[i] ?? 0) * alpha + (behind[i] ?? 0) * (1 - alpha),
    );
    const text = head.querySelector('.row-title') as Element;
    const over = channels(getComputedStyle(text).color).slice(0, 3);
    const luminance = (rgb: number[]): number =>
      rgb
        .map((value) => value / 255)
        .map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
        .reduce((sum, v, i) => sum + v * ([0.2126, 0.7152, 0.0722][i] ?? 0), 0);
    const [light, dark] = [luminance(over), luminance(under)].sort(
      (a, b) => b - a,
    );
    return ((light ?? 0) + 0.05) / ((dark ?? 0) + 0.05);
  });

describe('a click in the preview and the rows of the form', () => {
  it.each(['light', 'dark'] as const)(
    'shows a row closed and tinted among its neighbours, and moves it, in the %s theme',
    async (colorScheme) => {
      await withRig(
        inject('bundleDir'),
        async ({ cmsOrigin, previewOrigin }) => {
          const context = await (browser as Browser).newContext({
            viewport: { width: 1440, height: 900 },
            colorScheme,
          });
          try {
            const page = await context.newPage();
            const frame = await openPage(page, cmsOrigin, previewOrigin);
            await clickEmptySpace(page, frame, sectionOf(frame, 1), 20);
            const highlight = rowAt(page, block(1));
            await browserExpect(highlight).toHaveClass(/is-tinted/);
            expect(await openBlocks(page)).toEqual([]);

            // Rows opened by hand close too, the clicked one with them.
            await toggleAt(page, block(1)).click();
            await toggleAt(page, block(2)).click();
            expect(await openBlocks(page)).toEqual([1, 2]);
            const scrolled = await clickEmptySpace(
              page,
              frame,
              sectionOf(frame, 1),
              20,
            );
            await expect
              .poll(() => openBlocks(page), { timeout: 10_000 })
              .toEqual([]);
            await browserExpect(toggleAt(page, block(1))).toBeFocused();
            await browserExpect(toggleAt(page, block(1))).toHaveAttribute(
              'aria-expanded',
              'false',
            );
            expect(await inView(highlight)).toBe(true);
            expect(await inView(rowAt(page, block(0)))).toBe(true);
            expect(await inView(rowAt(page, block(2)))).toBe(true);
            expect(await titleContrast(highlight)).toBeGreaterThanOrEqual(4.5);
            const stays = await frame.evaluate(() => scrollY);
            expect(Math.abs(stays - scrolled)).toBeLessThanOrEqual(1);

            await highlight.locator(':scope > .row-head .row-up').click();
            await browserExpect(rowAt(page, block(0))).toHaveClass(/is-tinted/);
            await browserExpect(
              page.locator('.list-row.is-tinted'),
            ).toHaveCount(1);
          } finally {
            await context.close();
          }
        },
      );
    },
    240_000,
  );

  it('closes the other rows above and below what it opens, at each list on the way', async () => {
    await withRig(inject('bundleDir'), async ({ cmsOrigin, previewOrigin }) => {
      const context = await (browser as Browser).newContext({
        viewport: { width: 1440, height: 900 },
      });
      try {
        const page = await context.newPage();
        const frame = await openPage(page, cmsOrigin, previewOrigin);
        const highlightTitle = frame.getByText('Why teams switch');
        await clickInFrame(page, highlightTitle);
        await page
          .locator(`section.form[data-document="${LANDING}"]`)
          .waitFor();
        await expect
          .poll(() => openBlocks(page), { timeout: 10_000 })
          .toEqual([1]);

        // A click below a long open row, and one above it.
        for (const [text, open] of [
          [frame.getByText('Loved by teams'), 3],
          [highlightTitle, 1],
        ] as const) {
          await toggleAt(page, block(2)).click();
          await clickInFrame(page, text);
          await expect
            .poll(() => openBlocks(page), { timeout: 10_000 })
            .toEqual([open]);
          await expect
            .poll(
              () =>
                page.evaluate(() => {
                  const field = document.activeElement;
                  const box = field?.getBoundingClientRect();
                  return (
                    field?.matches('input, textarea') === true &&
                    box !== undefined &&
                    box.top >= 0 &&
                    box.bottom <= innerHeight
                  );
                }),
              { timeout: 10_000 },
            )
            .toBe(true);
        }

        // A card in a section: the section's row is closed by the click, and so is every other card of it.
        await toggleAt(page, block(2)).click();
        const plans = (index: number) => `["blocks",2,"plans",${index}]`;
        await toggleAt(page, plans(0)).click();
        await clickEmptySpace(
          page,
          frame,
          sectionOf(frame, 2).locator('.card').nth(1),
          6,
        );
        await browserExpect(rowAt(page, plans(1))).toHaveClass(/is-tinted/);
        expect(await openBlocks(page)).toEqual([2]);
        for (const index of [0, 1, 2])
          await browserExpect(toggleAt(page, plans(index))).toHaveAttribute(
            'aria-expanded',
            'false',
          );
      } finally {
        await context.close();
      }
    });
  }, 240_000);

  it('says the refusal of a closed row under its heading', async () => {
    await withRig(inject('bundleDir'), async ({ cmsOrigin, previewOrigin }) => {
      const context = await (browser as Browser).newContext({
        viewport: { width: 1440, height: 900 },
      });
      try {
        const page = await context.newPage();
        await page.route('**/api/changes', async (route) => {
          if (route.request().method() !== 'PUT') return route.continue();
          return route.fulfill({
            status: 422,
            json: {
              error: 'invalid',
              errors: [
                {
                  key: LANDING,
                  path: ['blocks', 0, 'title'],
                  message: 'Say this in fewer words',
                },
              ],
            },
          });
        });
        const frame = await openPage(page, cmsOrigin, previewOrigin);
        await clickInFrame(page, frame.getByText('Why teams switch'));
        const title = page.locator('input#field-blocks-1-title');
        await title.fill('Why teams switch now');
        await page.locator('.save-actions > button').first().click();
        await browserExpect(toggleAt(page, block(0))).toHaveAttribute(
          'aria-expanded',
          'true',
        );
        await clickEmptySpace(page, frame, sectionOf(frame, 1), 20);
        await browserExpect(rowAt(page, block(1))).toHaveClass(/is-tinted/);
        const line = rowAt(page, block(0)).locator(':scope > .row-refusal');
        await browserExpect(line).toHaveText(
          'Heading: Say this in fewer words',
        );
        await browserExpect(
          toggleAt(page, block(0)),
        ).toHaveAccessibleDescription('Heading: Say this in fewer words');
        await toggleAt(page, block(0)).click();
        await browserExpect(line).toHaveCount(0);
      } finally {
        await context.close();
      }
    });
  }, 240_000);
});
