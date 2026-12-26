// Browser. Chromium opens the shell at /editor/ on cms.localhost and the product landing page. The trail on the form's top
// line shows the steps of the field that has the focus, and its step for a nested group reveals it again after the user
// closed it. The texts are the English ones of cms-editor/src/strings/en.ts; this test does not import cms-editor (a
// cms-server test never does).
import {
  type Browser,
  type BrowserContext,
  chromium,
  type Frame,
  type Page,
} from 'playwright';
import { expect as browserExpect } from 'playwright/test';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { renderedAt } from './rendered-at.ts';
import { withRig } from './rig.ts';

const PAGE = 'landing/product';
/** The name the list gives the document: its title. */
const NAME = 'Product launch';
const PATH = '/landing/product';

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
  it('shows the steps of the focused field, and a step reveals a nested group the user closed', async () => {
    await withRig(inject('bundleDir'), async ({ cmsOrigin, previewOrigin }) => {
      const context: BrowserContext = await browserOf().newContext();
      try {
        const page = await context.newPage();
        const pageErrors: string[] = [];
        page.on('pageerror', (error) => pageErrors.push(error.message));
        await page.goto(`${cmsOrigin}/editor/`);
        await renderedAt(page, '/').waitFor({
          state: 'attached',
        });
        await goTo(page, previewOrigin, PATH);
        await renderedAt(page, '/landing/product').waitFor({
          state: 'attached',
        });
        await page
          .locator('aside li', { hasText: PAGE })
          .getByRole('button')
          .click();
        await page.locator(`section.form[data-document="${PAGE}"]`).waitFor();

        // The heading names the document by its title, with its key under it in muted type.
        await browserExpect(
          page.getByRole('heading', { name: NAME, level: 2 }),
        ).toBeVisible();
        await browserExpect(page.locator('section.form .doc-id')).toHaveText(
          PAGE,
        );

        // Until a field has the focus the trail is empty: the back link names the page, and the heading the document.
        const nav = page.getByRole('navigation', { name: 'Breadcrumb' });
        const steps = nav.getByRole('listitem');
        await browserExpect(steps).toHaveCount(0);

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
          el.style.flex = '0 0 150px';
        });
        await browserExpect(steps).toHaveText(['Blocks', '…', 'Label']);
        await steadyTrail(page);
        await steps.first().getByRole('button').focus();
        await page.keyboard.press('Tab');
        await browserExpect(
          nav.getByRole('button', { name: 'Show the steps in between' }),
        ).toBeFocused();
        await page.keyboard.press('Enter');
        await browserExpect(steps).toHaveText([
          'Blocks',
          'Item 1',
          'Button',
          'Label',
        ]);
        await browserExpect(
          nav.getByRole('button', { name: 'Item 1' }),
        ).toBeFocused();

        // The group is closed under the focus (the field keeps its place in the line); its step opens it again and puts the focus on
        // its first control.
        await group.evaluate((el: HTMLDetailsElement) => {
          el.open = false;
        });
        await browserExpect(group).not.toHaveAttribute('open', '');
        await nav.getByRole('button', { name: 'Button', exact: true }).click();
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
        await renderedAt(page, '/').waitFor({
          state: 'attached',
        });
        await frameOf(page, previewOrigin).evaluate(() => {
          location.assign('/blog/blog-1');
        });
        await frameOf(page, previewOrigin).waitForURL('**/blog/blog-1');
        await renderedAt(page, '/blog/blog-1').waitFor({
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
        await browserExpect(page.locator('.panel-back')).toContainText(
          'What you need to know about Photography',
        );
        await page.locator('section.form input[type="text"]').first().focus();
        await browserExpect(page.locator('nav.breadcrumbs li')).toHaveCount(1);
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

  it('keeps the fold button and the whole current step in a squeezed trail, at 1440, 640 and 320 px', async () => {
    await withRig(inject('bundleDir'), async ({ cmsOrigin }) => {
      for (const width of [1440, 640, 320]) {
        const context: BrowserContext = await browserOf().newContext({
          viewport: { width, height: 900 },
        });
        try {
          const page = await context.newPage();
          await page.goto(`${cmsOrigin}/editor/`);
          await renderedAt(page, '/').waitFor({
            state: 'attached',
          });
          await page
            .locator('aside li[data-key="homepage/-index"] > button')
            .click();
          await page
            .locator('section.form[data-document="homepage/-index"]')
            .waitFor();
          const nav = page.getByRole('navigation', { name: 'Breadcrumb' });
          // The first feature is a closed row: its toggle opens it.
          await page
            .locator(
              `.list-row[data-path='["data","feature","features",0]'] > .row-head > .row-toggle`,
            )
            .click();
          // The trail shows on the bar, once the heading has scrolled away.
          await page
            .locator('#field-feature-features-0-name')
            .evaluate((el: HTMLElement) => {
              el.focus();
              el.scrollIntoView({ block: 'start' });
            });
          // A line with room for every step but the current one folds, and does not clip the current one.
          await nav.evaluate((el) => {
            el.style.flex = '0 0 1000px';
            el.style.minWidth = '0';
          });
          await browserExpect(nav.getByRole('listitem')).toHaveCount(4);
          await nav.evaluate((el) => {
            const before = [...el.querySelectorAll('li')].slice(0, -1);
            const room = before.reduce(
              (sum, item) => sum + item.getBoundingClientRect().width,
              8,
            );
            el.style.flex = `0 0 ${room}px`;
          });
          await browserExpect(
            nav.getByRole('button', { name: 'Show the steps in between' }),
          ).toBeVisible();
          await nav.evaluate((el) => {
            el.style.flex = '0 0 150px';
          });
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
              page:
                document.documentElement.scrollWidth <=
                document.documentElement.clientWidth,
            };
          });
          expect(shape?.overflow).toBeLessThanOrEqual(0);
          expect(shape?.texts.at(-1)).toBe('Name');
          expect(shape?.fold).toBe(true);
          // The current step is not clipped, not even by a fraction of a pixel (which would show as an ellipsis).
          expect(shape?.currentWhole).toBe(true);
          expect(shape?.current).toBe(true);
          expect(shape?.page).toBe(true);
        } finally {
          await context.close();
        }
      }
    });
  }, 240_000);
});
