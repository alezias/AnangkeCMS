// Browser. The side panel's shared group on the sample site's home page: a row names the landmark elements where the page
// shows its document, after the document's name, on the same line. The Social row, a data document the footer shows, reads
// "footer". The place shows while the pointer is on the row or its button has keyboard focus, and always where there is no
// hover; at rest the name keeps its position and the row its height. The group's heading has the tooltip and the description.
// The texts are the English ones of cms-editor/src/strings/en.ts; this test does not import cms-editor.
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

const BUNDLE = inject('bundleDir');
const SOCIAL = 'data:src/config/social.json';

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
function statusLine(page: Page, text: RegExp) {
  return page.locator('footer p[data-level="ok"]').filter({ hasText: text });
}

/** The button of a row of the shared group. */
function sharedRow(page: Page, key: string) {
  return page.locator(
    `.list-group-shared > details > ul > li[data-key="${key}"] > button`,
  );
}

/** Opens the shared group. A group of more than five rows starts closed, so its rows are not laid out until it is opened. */
async function openShared(page: Page): Promise<void> {
  const group = page.locator('.list-group-shared > details');
  await group.waitFor({ state: 'attached' });
  if (
    !(await group.evaluate(
      (element) => element instanceof HTMLDetailsElement && element.open,
    ))
  )
    await page.locator('.list-group-shared > details > summary').click();
  await browserExpect(group).toHaveAttribute('open', '');
}

/** What a row shows: its place's opacity, and where its name sits in the row, with the row's height. */
interface RowLook {
  readonly placeOpacity: string;
  readonly nameOffset: { readonly x: number; readonly y: number };
  readonly height: number;
}

/** The look of a row now. Offsets are inside the row, so a scrolled list gives the same numbers. */
function lookOf(row: Locator): Promise<RowLook> {
  return row.evaluate((button): RowLook => {
    const name = button.querySelector<HTMLElement>('.row-name');
    const place = button.querySelector<HTMLElement>('.row-place');
    if (name === null || place === null)
      throw new Error('the row has no name or no place');
    const rowBox = button.getBoundingClientRect();
    const nameBox = name.getBoundingClientRect();
    return {
      placeOpacity: getComputedStyle(place).opacity,
      nameOffset: {
        x: nameBox.left - rowBox.left,
        y: nameBox.top - rowBox.top,
      },
      height: rowBox.height,
    };
  });
}

describe('the shared group of the side panel names the places of its documents', () => {
  it('reads the footer after the Social row name, on the name line, and keeps the name whole', async () => {
    await withRig(BUNDLE, async ({ cmsOrigin }) => {
      const context: BrowserContext = await browserOf().newContext();
      try {
        const page = await context.newPage();
        await page.goto(`${cmsOrigin}/editor/`);
        await statusLine(page, /^Page \/ rendered in /).waitFor({
          state: 'attached',
        });
        await openShared(page);
        const row = sharedRow(page, SOCIAL);
        await row.waitFor();
        expect(
          await row.evaluate((button) => {
            const name = button.querySelector<HTMLElement>('.row-name');
            const place = button.querySelector<HTMLElement>('.row-place');
            if (name === null || place === null)
              throw new Error('the row has no name or no place');
            return {
              text: button.textContent,
              name: name.textContent,
              place: place.textContent,
              nameCut: name.scrollWidth > name.clientWidth,
              sameLine:
                Math.abs(
                  name.getBoundingClientRect().top -
                    place.getBoundingClientRect().top,
                ) < 1,
            };
          }),
        ).toStrictEqual({
          text: 'Social · footer',
          name: 'Social',
          place: '· footer',
          nameCut: false,
          sameLine: true,
        });
      } finally {
        await context.close();
      }
    });
  }, 180_000);

  it('hides the place at rest, shows it on the pointer and on keyboard focus, and moves neither the name nor the row', async () => {
    await withRig(BUNDLE, async ({ cmsOrigin }) => {
      const context: BrowserContext = await browserOf().newContext();
      try {
        const page = await context.newPage();
        await page.goto(`${cmsOrigin}/editor/`);
        await statusLine(page, /^Page \/ rendered in /).waitFor({
          state: 'attached',
        });
        await openShared(page);
        const row = sharedRow(page, SOCIAL);
        await row.waitFor();
        // The place arrives after the row, with the page's render.
        await row.locator('.row-place').waitFor();
        const atRest = await lookOf(row);
        expect(atRest.placeOpacity).toBe('0');
        await browserExpect(row).toHaveAccessibleName(/Social.*footer/);

        await row.hover();
        expect(await lookOf(row)).toStrictEqual({
          ...atRest,
          placeOpacity: '1',
        });
        await page.mouse.move(0, 0);
        expect(await lookOf(row)).toStrictEqual(atRest);

        await row.focus();
        expect(
          await row.evaluate((button) => button.matches(':focus-visible')),
        ).toBe(true);
        expect(await lookOf(row)).toStrictEqual({
          ...atRest,
          placeOpacity: '1',
        });
        await row.evaluate((button) => button.blur());
        expect(await lookOf(row)).toStrictEqual(atRest);
      } finally {
        await context.close();
      }
    });
  }, 180_000);

  it('shows every place where there is no hover, and keeps the place in the accessible name', async () => {
    await withRig(BUNDLE, async ({ cmsOrigin }) => {
      // A touch device: the mobile emulation of Chromium reports no hover.
      const context: BrowserContext = await browserOf().newContext({
        isMobile: true,
        hasTouch: true,
      });
      try {
        const page = await context.newPage();
        await page.goto(`${cmsOrigin}/editor/`);
        await statusLine(page, /^Page \/ rendered in /).waitFor({
          state: 'attached',
        });
        expect(
          await page.evaluate(() => matchMedia('(hover: none)').matches),
        ).toBe(true);
        await openShared(page);
        const row = sharedRow(page, SOCIAL);
        await row.waitFor();
        await row.locator('.row-place').waitFor();
        expect((await lookOf(row)).placeOpacity).toBe('1');
        await browserExpect(row).toHaveAccessibleName(/Social.*footer/);
      } finally {
        await context.close();
      }
    });
  }, 180_000);

  it('gives the group heading the tooltip on hover and the description to assistive technology', async () => {
    await withRig(BUNDLE, async ({ cmsOrigin }) => {
      const context: BrowserContext = await browserOf().newContext();
      try {
        const page = await context.newPage();
        await page.goto(`${cmsOrigin}/editor/`);
        await statusLine(page, /^Page \/ rendered in /).waitFor({
          state: 'attached',
        });
        const heading = page.locator('#list-group-shared');
        await heading.waitFor();
        const tooltip = (): Promise<string> =>
          heading.evaluate(
            (element) => getComputedStyle(element, '::after').content,
          );
        expect(await tooltip()).toBe('none');
        await heading.hover();
        expect(await tooltip()).toBe('"Also used on other pages." / ""');
        // Above the heading, by its own height and a gap, so it covers no row.
        expect(
          await heading.evaluate(
            (element) => getComputedStyle(element, '::after').translate,
          ),
        ).toBe('0px calc(-100% - 4px)');
        await page.mouse.move(0, 0);
        expect(await tooltip()).toBe('none');
        await browserExpect(heading).toHaveAccessibleDescription(
          'Also used on other pages.',
        );
        await browserExpect(heading).toHaveAccessibleName(
          'Shared across the site: 4',
        );
      } finally {
        await context.close();
      }
    });
  }, 180_000);
});
