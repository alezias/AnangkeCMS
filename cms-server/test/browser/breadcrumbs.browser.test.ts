// Browser. Chromium opens the shell at /editor/ on cms.localhost and the product landing page. The breadcrumb line
// above the form names the page and the document, follows a page change, and adds the path of the field that has the focus.
// Its step for a nested group reveals it again after the user closed it. The texts are the English ones of
// cms-editor/src/strings/en.ts; this test does not import cms-editor (a cms-server test never does).
import {
  type Browser,
  type BrowserContext,
  chromium,
  type Frame,
  type Page,
} from 'playwright';
import { expect as browserExpect } from 'playwright/test';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { withRig } from './rig.ts';

const PAGE = 'landing/product';
/** The name the list gives the document: its title. */
const NAME = 'Product launch';
const PATH = '/landing/product';
const LONG_LABEL =
  'Marketing homepage of the Bigspring site for the spring campaign of this year';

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
function statusLine(page: Page, text: string | RegExp) {
  return page.locator('footer p[data-level="ok"]').filter({ hasText: text });
}

/** Moves the frame to a page of the site, as a click inside it would: the frame keeps its preview cookie. */
async function goTo(
  page: Page,
  previewOrigin: string,
  path: string,
): Promise<void> {
  await frameOf(page, previewOrigin).evaluate((next) => {
    location.assign(next);
  }, path);
}

/**
 * Waits until the trail has stopped changing: two reads one frame apart give the same steps and the same boxes. The trail is drawn
 * again when its width or its steps change (the names arriving, a width set by the test), and a button focused during that
 * redraw can be replaced after the focus. A trail that never settles fails and names the part that moved.
 */
async function steadyTrail(page: Page): Promise<void> {
  const read = () =>
    page.evaluate(() =>
      [...document.querySelectorAll('nav.breadcrumbs li')].map((item) => {
        const box = item.getBoundingClientRect();
        return `${item.textContent}|${Math.round(box.left)}|${Math.round(box.width)}`;
      }),
    );
  let before = await read();
  let moved = '';
  for (let tries = 0; tries < 50; tries++) {
    await page.evaluate(
      () => new Promise((resolve) => requestAnimationFrame(resolve)),
    );
    const after = await read();
    moved = after
      .flatMap((entry, index) =>
        entry === before[index]
          ? []
          : [`item ${index}: ${before[index]} -> ${entry}`],
      )
      .concat(
        after.length === before.length
          ? []
          : [`items ${before.length} -> ${after.length}`],
      )
      .join('; ');
    if (moved === '') return;
    before = after;
  }
  throw new Error(`the breadcrumb trail did not settle: ${moved}`);
}

describe('the breadcrumb line at /editor/ on the CMS origin', () => {
  it('follows a page change, and a step reveals a nested group the user closed', async () => {
    await withRig(inject('bundleDir'), async ({ cmsOrigin, previewOrigin }) => {
      const context: BrowserContext = await browserOf().newContext();
      try {
        const page = await context.newPage();
        const pageErrors: string[] = [];
        page.on('pageerror', (error) => pageErrors.push(error.message));
        await page.goto(`${cmsOrigin}/editor/`);
        await statusLine(page, /^Page \/ rendered in /).waitFor({
          state: 'attached',
        });
        await goTo(page, previewOrigin, PATH);
        await statusLine(page, /^Page \/landing\/product rendered in /).waitFor(
          { state: 'attached' },
        );
        await page
          .locator('aside li', { hasText: PAGE })
          .getByRole('button')
          .click();
        await page.locator(`section.form[data-document="${PAGE}"]`).waitFor();

        // The heading names the document by its title, with its key under it in muted type.
        await browserExpect(
          page.getByRole('heading', { name: `Editing ${NAME}`, level: 2 }),
        ).toBeVisible();
        await browserExpect(page.locator('section.form > .doc-id')).toHaveText(
          PAGE,
        );

        // The page by its name, a button to the page's list, and the document by its name, the current step, as plain text.
        const nav = page.getByRole('navigation', { name: 'Breadcrumb' });
        const steps = nav.getByRole('listitem');
        await browserExpect(steps).toHaveText([NAME, NAME]);
        await browserExpect(nav.getByRole('button')).toHaveCount(1);
        await browserExpect(steps.first().getByRole('button')).toHaveText(NAME);
        await browserExpect(steps.last()).toHaveAttribute(
          'aria-current',
          'location',
        );

        // The focus gives the field path: the label of the button of the first block (a banner).
        const form = page.locator('section.form');
        // The first block is a closed row: its toggle opens it, and the group of its button is inside.
        const firstBlock = form.locator(
          '.list-row[data-path=\'["blocks",0]\']',
        );
        await firstBlock.locator(':scope > .row-head > .row-toggle').click();
        const group = form.locator(
          'details[data-path=\'["blocks",0,"button"]\']',
        );
        const label = group.locator('input[id$="-label"]').first();
        await label.focus();
        // The path is long for the line, which is squeezed further: the middle steps fold into one button. Tab reaches it and Enter shows them in place, with the
        // focus on the first of them.
        await nav.evaluate((el) => {
          el.style.width = '250px';
        });
        await browserExpect(steps).toHaveText([NAME, NAME, '…', 'label']);
        await steadyTrail(page);
        await steps.nth(1).getByRole('button').focus();
        await page.keyboard.press('Tab');
        await browserExpect(
          nav.getByRole('button', { name: 'Show the steps in between' }),
        ).toBeFocused();
        await page.keyboard.press('Enter');
        await browserExpect(steps).toHaveText([
          NAME,
          NAME,
          'blocks',
          'Item 1',
          'button',
          'label',
        ]);
        await browserExpect(
          nav.getByRole('button', { name: 'blocks' }),
        ).toBeFocused();

        // The group is closed under the focus (the field keeps its place in the line); its step opens it again and puts the focus on
        // its first control.
        await group.evaluate((el: HTMLDetailsElement) => {
          el.open = false;
        });
        await browserExpect(group).not.toHaveAttribute('open', '');
        await nav.getByRole('button', { name: 'button', exact: true }).click();
        await browserExpect(group).toHaveAttribute('open', '');
        await browserExpect(label).toBeFocused();

        // A row that is closed under the focus opens again from its own step, with the focus on its first field. The toggle is
        // clicked by script, so the focus (and the line) does not move to it.
        const body = firstBlock.locator(':scope > .row-body');
        await firstBlock
          .locator(':scope > .row-head > .row-toggle')
          .evaluate((el: HTMLElement) => {
            el.click();
          });
        await browserExpect(body).toBeHidden();
        await nav.getByRole('button', { name: 'Item 1' }).click();
        await browserExpect(body).toBeVisible();
        await browserExpect(body.locator(':focus')).toHaveCount(1);

        // The page changes: the line shows the new page, or the document has closed with it.
        await goTo(page, previewOrigin, '/');
        await frameOf(page, previewOrigin).waitForURL('**/');
        await statusLine(page, /^Page \/ rendered in /).waitFor({
          state: 'attached',
        });
        // The line is gone when the document has closed with the page change; while the document stays open, its first step names the home page.
        await browserExpect
          .poll(async () => {
            const first = steps.first();
            return (await first.count()) === 0
              ? 'closed'
              : await first.textContent();
          })
          .toMatch(/^(closed|Home)$/);
        expect(pageErrors).toEqual([]);
      } finally {
        await context.close();
      }
    });
  }, 180_000);

  it('keeps the page within a 320 px window when the document has a long name, in a wider font than this machine has', async () => {
    await withRig(inject('bundleDir'), async ({ cmsOrigin, previewOrigin }) => {
      const context: BrowserContext = await browserOf().newContext({
        viewport: { width: 320, height: 800 },
      });
      try {
        const page = await context.newPage();
        await page.goto(`${cmsOrigin}/editor/`);
        await statusLine(page, /^Page \/ rendered in /).waitFor({
          state: 'attached',
        });
        await frameOf(page, previewOrigin).evaluate(() => {
          location.assign('/blog/blog-1');
        });
        await frameOf(page, previewOrigin).waitForURL('**/blog/blog-1');
        await statusLine(page, /^Page \/blog\/blog-1 rendered in /).waitFor({
          state: 'attached',
        });
        await page
          .locator('aside li', { hasText: 'blog/blog-1' })
          .getByRole('button')
          .first()
          .click();
        await page
          .locator('section.form[data-document="blog/blog-1"]')
          .waitFor();
        const nav = page.getByRole('navigation', { name: 'Breadcrumb' });
        await browserExpect(nav).toContainText(
          'What you need to know about Photography',
        );
        // A wider font than this machine's, as on another system: the line must not be what widens the page.
        await page.evaluate(() => {
          document.documentElement.style.fontSize = '18px';
        });
        const widths = await page.evaluate(() => ({
          page: document.documentElement.scrollWidth,
          window: document.documentElement.clientWidth,
          nav: document
            .querySelector('nav.breadcrumbs')
            ?.getBoundingClientRect().width,
          line: document
            .querySelector('nav.breadcrumbs ol')
            ?.getBoundingClientRect().height,
        }));
        expect(widths.page).toBeLessThanOrEqual(widths.window);
        expect(widths.nav).toBeLessThanOrEqual(widths.window);
        // Still one line.
        expect(widths.line).toBeLessThan(40);
      } finally {
        await context.close();
      }
    });
  }, 180_000);

  it('shrinks a long document name with an ellipsis, so the fold button and the current step stay in the line, at 1440, 640 and 320 px', async () => {
    const LONG = LONG_LABEL;
    await withRig(
      inject('bundleDir'),
      async ({ cmsOrigin }) => {
        for (const width of [1440, 640, 320]) {
          const context: BrowserContext = await browserOf().newContext({
            viewport: { width, height: 900 },
          });
          try {
            const page = await context.newPage();
            await page.goto(`${cmsOrigin}/editor/`);
            await statusLine(page, /^Page \/ rendered in /).waitFor({
              state: 'attached',
            });
            await page
              .locator('aside li[data-key="homepage/-index"] > button')
              .click();
            await page
              .locator('section.form[data-document="homepage/-index"]')
              .waitFor();
            // The index document of a collection takes the collection's label as its name.
            const nav = page.getByRole('navigation', { name: 'Breadcrumb' });
            await browserExpect(nav).toContainText(LONG.slice(0, 20));
            // The first feature is a closed row: its toggle opens it.
            await page
              .locator(
                `.list-row[data-path='["data","feature","features",0]'] > .row-head > .row-toggle`,
              )
              .click();
            await page.locator('#field-feature-features-0-name').focus();
            await browserExpect(
              nav.getByRole('button', { name: 'Show the steps in between' }),
            ).toBeVisible();
            const shape = await page.evaluate(() => {
              const line = document.querySelector('nav.breadcrumbs ol');
              if (line === null) return undefined;
              const box = line.getBoundingClientRect();
              const inside = (element: Element | null | undefined) => {
                if (element === null || element === undefined) return false;
                const rect = element.getBoundingClientRect();
                return (
                  rect.left >= box.left - 0.5 && rect.right <= box.right + 0.5
                );
              };
              const items = [...line.querySelectorAll('li')];
              // The page's own step comes first; the document is the step after it.
              const documentStep = line.querySelectorAll(
                'li button:not([aria-label])',
              )[1];
              return {
                overflow: line.scrollWidth - line.clientWidth,
                texts: items.map((item) => item.textContent),
                fold: inside(line.querySelector('button[aria-label]')),
                current: inside(items.at(-1)),
                currentWhole: (() => {
                  const item = items.at(-1);
                  const text = item?.lastChild;
                  if (item === undefined || text === null || text === undefined)
                    return false;
                  const range = document.createRange();
                  range.selectNodeContents(text);
                  return (
                    range.getBoundingClientRect().right <=
                    item.getBoundingClientRect().right + 0.01
                  );
                })(),
                documentTitle: documentStep?.getAttribute('title'),
                documentFits: inside(documentStep),
                page:
                  document.documentElement.scrollWidth <=
                  document.documentElement.clientWidth,
              };
            });
            expect(shape?.overflow).toBeLessThanOrEqual(0);
            expect(shape?.texts.at(-1)).toBe('name');
            expect(shape?.fold).toBe(true);
            // The current step is not clipped, not even by a fraction of a pixel (which would show as an ellipsis).
            expect(shape?.currentWhole).toBe(true);
            expect(shape?.current).toBe(true);
            expect(shape?.documentFits).toBe(true);
            expect(shape?.documentTitle).toBe(LONG);
            expect(shape?.page).toBe(true);
          } finally {
            await context.close();
          }
        }
      },
      { labels: { homepage: LONG_LABEL } },
    );
  }, 240_000);
});
