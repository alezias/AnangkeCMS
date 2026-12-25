// Browser. The bottom of the editor, on the sample site: the light or dark button, which must not reach the previewed
// site, the product line of the status bar, and the two drawer lines. The names and texts are those of
// cms-editor/src/strings/en.ts; this test does not import cms-editor (a cms-server test never does).
import {
  type Browser,
  type BrowserContextOptions,
  chromium,
  type Page,
} from 'playwright';
import { expect as browserExpect } from 'playwright/test';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { withRig } from './rig.ts';

const BUNDLE = inject('bundleDir');
const HOME = 'homepage/-index';
const KEY = 'avc:v1:theme';

// The system's theme is set on the browser itself. Playwright's colour-scheme emulation would also apply to the preview
// frame, so it could not show whether the editor's choice reaches it.
let browser: Browser | undefined;
let darkBrowser: Browser | undefined;

function launch(dark: boolean): Promise<Browser> {
  return chromium.launch({
    headless: true,
    executablePath:
      process.env.CHROME_PATH ??
      'C:/Program Files/Google/Chrome/Application/chrome.exe',
    args: [`--blink-settings=preferredColorScheme=${dark ? 0 : 1}`],
  });
}

beforeAll(async () => {
  browser = await launch(false);
  darkBrowser = await launch(true);
}, 120_000);

afterAll(async () => {
  await browser?.close();
  await darkBrowser?.close();
});

/** The editor in a context of its own, with the home page rendered in its preview. */
async function withEditor(
  options: BrowserContextOptions & { readonly system?: 'light' | 'dark' },
  check: (page: Page, previewOrigin: string) => Promise<void>,
): Promise<void> {
  const { system, ...rest } = options;
  await withRig(BUNDLE, async ({ cmsOrigin, previewOrigin }) => {
    const chosen = system === 'dark' ? darkBrowser : browser;
    if (chosen === undefined) throw new Error('Chromium did not start');
    const context = await chosen.newContext({
      viewport: { width: 1440, height: 900 },
      colorScheme: null,
      ...rest,
    });
    try {
      const page = await context.newPage();
      const errors: string[] = [];
      page.on('pageerror', (error) => errors.push(error.message));
      await page.goto(`${cmsOrigin}/editor/`);
      await rendered(page);
      await check(page, previewOrigin);
      expect(errors).toEqual([]);
    } finally {
      await context.close();
    }
  });
}

async function rendered(page: Page): Promise<void> {
  await page
    .locator('footer p[data-level="ok"]')
    .filter({ hasText: /^Page \/ rendered in / })
    .waitFor({ state: 'attached' });
}

/** What the previewed page is told of the theme. */
function frameIsDark(page: Page, previewOrigin: string): Promise<boolean> {
  const frame = page
    .frames()
    .find((item) => item.url().startsWith(previewOrigin));
  if (frame === undefined) throw new Error('no preview frame');
  return frame.evaluate(
    () => matchMedia('(prefers-color-scheme: dark)').matches,
  );
}

const stored = (page: Page) =>
  page.evaluate((key) => localStorage.getItem(key), KEY);

const background = (page: Page) =>
  page.evaluate(() => getComputedStyle(document.body).backgroundColor);

const LIGHT = 'rgb(246, 248, 248)';
const DARK = 'rgb(22, 28, 29)';

describe('the light or dark button', () => {
  it.each([
    {
      system: 'light' as const,
      other: 'dark',
      press: 'Dark mode',
      back: 'Light mode',
      own: LIGHT,
      chosen: DARK,
    },
    {
      system: 'dark' as const,
      other: 'light',
      press: 'Light mode',
      back: 'Dark mode',
      own: DARK,
      chosen: LIGHT,
    },
  ])(
    'switches the editor of a $system system and not the previewed site, is kept over a reload, and is forgotten on the way back',
    async ({ system, other, press, back, own, chosen }) => {
      await withEditor({ system }, async (page, previewOrigin) => {
        const systemDark = system === 'dark';
        expect(await background(page)).toBe(own);
        expect(await frameIsDark(page, previewOrigin)).toBe(systemDark);

        await page.getByRole('button', { name: press }).click();
        expect(await background(page)).toBe(chosen);
        expect(await stored(page)).toBe(other);
        expect(await frameIsDark(page, previewOrigin)).toBe(systemDark);

        await page.reload();
        await rendered(page);
        expect(await background(page)).toBe(chosen);
        expect(await frameIsDark(page, previewOrigin)).toBe(systemDark);

        await page.getByRole('button', { name: back }).click();
        expect(await background(page)).toBe(own);
        expect(await stored(page)).toBeNull();
        expect(await page.locator('html[data-theme]').count()).toBe(0);
      });
    },
  );

  it('sets the chosen theme before the editor script runs', async () => {
    await withEditor({}, async (page) => {
      await page.getByRole('button', { name: 'Dark mode' }).click();
      await page.route('**/editor/main-*.js', (route) => route.abort());
      await page.reload();
      await browserExpect(page.locator('footer')).toHaveCount(0);
      expect(await background(page)).toBe(DARK);
    });
  });
});

/** The heights of the two drawer lines, the unsaved one first, and the gap under the drawers. */
function drawerLines(page: Page): Promise<number[]> {
  return page.evaluate(() => {
    const boxOf = (selector: string) => {
      const found = document.querySelector(selector);
      if (found === null) throw new Error(`no ${selector}`);
      return found.getBoundingClientRect();
    };
    return [
      boxOf('.drawer-unsaved > .drawer-line').height,
      boxOf('.drawer-saved > .drawer-line').height,
      boxOf('.bar-body').top - boxOf('.drawers').bottom,
    ];
  });
}

/** Changes the first text field of a document of the page's list, then goes back to the list. */
async function change(page: Page, text: string): Promise<void> {
  await page
    .locator(`#list-panel-page li[data-key="${HOME}"] > button`)
    .click();
  const form = page.locator(`section.form[data-document="${HOME}"]`);
  await form.locator('input[type="text"]:visible').first().fill(text);
  await page.locator('.panel-back').click();
}

describe('the two drawer lines', () => {
  it.each([
    { pointer: 'mouse', height: 36, options: {} },
    {
      pointer: 'finger',
      height: 44,
      options: { hasTouch: true, isMobile: true },
    },
  ])(
    'are $height px each with a $pointer, with and without rows, and meet the buttons',
    async ({ height, options }) => {
      await withEditor(options, async (page) => {
        await page.getByText('Nothing waiting to publish').waitFor();
        expect(await drawerLines(page)).toEqual([height, height, 0]);

        await change(page, 'Saved title');
        await page.keyboard.press('ControlOrMeta+s');
        await page.locator('.drawer-saved .drawer-toggle').waitFor();
        await change(page, 'Unsaved title');
        await page.locator('.drawer-unsaved .drawer-toggle').waitFor();
        await browserExpect(page.locator('.bar-messages')).toHaveCount(0);
        expect(await drawerLines(page)).toEqual([height, height, 0]);
      });
    },
  );
});

/** Whether the product text is on the line the bar shows, not on the cut one below it. */
function productShows(page: Page): Promise<boolean> {
  return page.evaluate(() => {
    const room = document.querySelector('footer .product-line');
    const text = room?.firstElementChild;
    if (!room || !text) throw new Error('no product line');
    return (
      text.getBoundingClientRect().top < room.getBoundingClientRect().bottom - 1
    );
  });
}

describe('the product line', () => {
  it('sits between the status texts and the language, and gives way to a long status', async () => {
    await withEditor({}, async (page) => {
      expect(await productShows(page)).toBe(true);
      expect(await page.locator('.pane-scroll .product-line').count()).toBe(0);
      const boxOf = async (selector: string) => {
        const box = await page.locator(selector).boundingBox();
        if (box === null) throw new Error(`no ${selector}`);
        return box;
      };
      const before = await boxOf('footer');
      const status = await boxOf('footer > ul');
      const product = await boxOf('footer .product-line > span');
      const language = await boxOf('footer .language');
      // Level with the other texts of the bar.
      const details = await boxOf('footer .status-details > summary');
      expect(
        Math.abs(
          product.y + product.height / 2 - (details.y + details.height / 2),
        ),
      ).toBeLessThanOrEqual(2);
      expect(product.x).toBeGreaterThan(status.x + status.width);
      expect(product.x + product.width).toBeLessThan(language.x);

      const status0 = await page.evaluate(async () =>
        (await fetch('/api/status')).json(),
      );
      await page.route('**/api/status', (route) =>
        route.fulfill({
          json: {
            ...status0,
            syncError: 'The remote refused the connection. '.repeat(2),
          },
        }),
      );
      await page.getByText('The remote refused').waitFor({ timeout: 30_000 });
      // A window just wide enough for the other parts on one line, with less room left than the product needs.
      let taken = 0;
      for (const part of [
        'footer > ul',
        'footer .status-details',
        'footer .language',
        'footer .theme-toggle',
        'footer .report-problem',
      ])
        taken += (await boxOf(part)).width;
      // The bar's side padding, its five gaps of 24 px, the theme button's margin, and 40 px to spare.
      const width = Math.ceil(taken + 32 + 5 * 24 - 12 + 40);
      await page.setViewportSize({ width, height: 900 });
      await browserExpect.poll(() => productShows(page)).toBe(false);
      expect((await boxOf('footer')).height).toBe(before.height);
    });
  });
});

describe('two groups of one name in All site content', () => {
  it('says the folder of the data folder', async () => {
    await withRig(
      BUNDLE,
      async ({ cmsOrigin }) => {
        if (browser === undefined) throw new Error('Chromium did not start');
        const page = await browser.newPage();
        try {
          await page.goto(`${cmsOrigin}/editor/`);
          await page.getByRole('tab', { name: 'All site content' }).click();
          const folder = page.locator(
            '[data-tree-id="collection:data:src/config"] > .tree-row',
          );
          await browserExpect(folder).toHaveText('Config src/config');
          await browserExpect(
            page.locator('[data-tree-id="collection:faq"] > .tree-row'),
          ).toHaveText('Config');
        } finally {
          await page.close();
        }
      },
      { labels: { faq: 'Config' } },
    );
  });
});
