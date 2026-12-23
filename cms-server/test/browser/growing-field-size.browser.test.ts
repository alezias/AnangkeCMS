// Browser. A growing text field in the form on the CMS origin, on the landing/long page: its blocks are rows of a list that open
// and close, and the texts in a closed row are drawn while the row is closed. A field that opens shows its whole text (up to its
// cap of eight rows), and typing lines into a long field keeps the caret in the visible part of the form. The texts are the
// English ones of cms-editor/src/strings/en.ts; this test does not import cms-editor.
import {
  type Browser,
  type BrowserContext,
  chromium,
  type Locator,
  type Page,
} from 'playwright';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { withRig } from './rig.ts';

const PAGE = 'landing/long';
const PATH = '/landing/long';
/** The fewest characters of a text that makes it a long one for these tests. */
const LONG = 300;
/** The number of typing steps: each types CHUNK into the field, which adds about one row of wrapped text. */
const STEPS = 14;
/** The text typed at each step: long enough to wrap onto about one more row of the field. */
const CHUNK = 'lorem ipsum dolor sit amet consectetur adipiscing elit sed do ';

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

/** Runs the test body on a page of the desktop size, and closes the page's context after it. */
async function withPage(run: (page: Page) => Promise<void>): Promise<void> {
  if (browser === undefined) throw new Error('Chromium did not start');
  const context: BrowserContext = await browser.newContext({
    viewport: { width: 1440, height: 900 },
  });
  try {
    await run(await context.newPage());
  } finally {
    await context.close();
  }
}

/** Opens the editor on the long landing page, with its document open in the form. */
async function openPage(
  page: Page,
  cmsOrigin: string,
  previewOrigin: string,
): Promise<void> {
  await page.goto(`${cmsOrigin}/editor/`);
  await page
    .locator('footer p[data-level="ok"]')
    .filter({ hasText: /^Page \/ rendered in / })
    .waitFor({ state: 'attached' });
  const frame = page
    .frames()
    .find((item) => item.url().startsWith(previewOrigin));
  if (frame === undefined) throw new Error('no preview frame');
  await frame.evaluate((next) => {
    location.assign(next);
  }, PATH);
  await frame.waitForURL(`**${PATH}`);
  await page.locator('aside li', { hasText: PAGE }).getByRole('button').click();
  await page.locator(`section.form[data-document="${PAGE}"]`).waitFor();
}

/** Opens the closed rows on the way to a growing field with a long text in a closed row, from the outside in: the first such field,
 *  or the last one when `last` is set. Returns the place of that field among the form's growing fields. */
async function openLongField(
  page: Page,
  minimum: number,
  last: boolean,
): Promise<number> {
  const index = await page.evaluate(
    ([length, fromEnd]) => {
      const areas = [
        ...document.querySelectorAll<HTMLTextAreaElement>(
          'section.form textarea.grow',
        ),
      ];
      const candidates = areas
        .map((_, place) => place)
        .filter(
          (place) =>
            (areas[place]?.value.length ?? 0) >= length &&
            areas[place]?.closest('fieldset.row-body[hidden]') !== null,
        );
      const found = fromEnd ? candidates[candidates.length - 1] : candidates[0];
      if (found === undefined) return -1;
      const toggles: HTMLElement[] = [];
      for (
        let row = areas[found]?.closest<HTMLElement>('.list-row');
        row !== undefined && row !== null;
        row = row.parentElement?.closest<HTMLElement>('.list-row')
      ) {
        const toggle = row.querySelector<HTMLElement>(
          ':scope > .row-head > .row-toggle',
        );
        if (toggle?.getAttribute('aria-expanded') === 'false')
          toggles.unshift(toggle);
      }
      for (const [step, toggle] of toggles.entries())
        toggle.setAttribute('data-open-step', String(step));
      return found;
    },
    [minimum, last] as const,
  );
  if (index < 0) throw new Error('no closed field with a long text');
  const steps = await page.locator('[data-open-step]').count();
  for (let step = 0; step < steps; step += 1) {
    await page.locator(`[data-open-step="${step}"]`).click();
  }
  return index;
}

/** The growing field at a place among the form's growing fields. */
function fieldAt(page: Page, index: number): Locator {
  return page.locator('section.form textarea.grow').nth(index);
}

describe('a growing field at /editor/ on the CMS origin', () => {
  it('has its whole text, up to its cap, when the row that holds it opens', async () => {
    await withRig(inject('bundleDir'), async ({ cmsOrigin, previewOrigin }) => {
      await withPage(async (page) => {
        await openPage(page, cmsOrigin, previewOrigin);
        const index = await openLongField(page, LONG, false);

        // A field is fitted when it shows: its height is its text's height, or the stylesheet's cap when the text is longer.
        const fit = await fieldAt(page, index).evaluate(
          (area: HTMLTextAreaElement) => {
            const style = getComputedStyle(area);
            const border =
              parseFloat(style.borderTopWidth) +
              parseFloat(style.borderBottomWidth);
            const padding =
              parseFloat(style.paddingTop) + parseFloat(style.paddingBottom);
            const cap =
              parseFloat(style.maxHeight) +
              (style.boxSizing === 'border-box' ? 0 : padding + border);
            return {
              height: area.offsetHeight,
              wanted: Math.min(area.scrollHeight + border, cap),
            };
          },
        );
        expect(fit.height).toBeGreaterThan(LONG / 2);
        expect(Math.abs(fit.height - fit.wanted)).toBeLessThanOrEqual(1);
      });
    });
  }, 120_000);

  it('keeps the caret in the visible part of the form while lines are typed into a long field', async () => {
    await withRig(inject('bundleDir'), async ({ cmsOrigin, previewOrigin }) => {
      await withPage(async (page) => {
        await openPage(page, cmsOrigin, previewOrigin);
        const index = await openLongField(page, LONG, true);
        const field = fieldAt(page, index);
        // The form is scrolled until the field's top is just above the line three quarters down the pane, so the caret passes that
        // line after a few typed lines. The field is focused without a click, which would scroll it into the middle.
        await field.evaluate((area: HTMLTextAreaElement) => {
          const pane = document.querySelector<HTMLElement>('.pane-scroll');
          if (pane === null) throw new Error('no pane');
          const limit =
            pane.getBoundingClientRect().top +
            pane.clientTop +
            0.75 * pane.clientHeight;
          pane.scrollTop += area.getBoundingClientRect().top - (limit - 40);
          area.focus({ preventScroll: true });
        });
        await page.keyboard.press('Control+Home');

        // The long field holds no line break, so Enter is refused and the typed text wraps onto rows instead. The caret's row is
        // measured with a copy of the field's text, laid out in a box of the field's width and placed over the field.
        const caret = () =>
          fieldAt(page, index).evaluate((area: HTMLTextAreaElement) => {
            const style = getComputedStyle(area);
            const box = area.getBoundingClientRect();
            const contentWidth =
              area.clientWidth -
              parseFloat(style.paddingLeft) -
              parseFloat(style.paddingRight);
            const mirror = document.createElement('div');
            for (const name of Array.from(style))
              mirror.style.setProperty(name, style.getPropertyValue(name));
            mirror.style.cssText +=
              `;position:fixed;left:${box.left + area.clientLeft}px;` +
              `top:${box.top + area.clientTop}px;width:${contentWidth}px;` +
              'height:auto;max-height:none;border:0;margin:0;box-sizing:content-box;' +
              'white-space:pre-wrap;overflow-wrap:break-word;overflow:hidden;' +
              'visibility:hidden;pointer-events:none;';
            const marker = document.createElement('span');
            marker.textContent = '\u200b';
            mirror.append(
              document.createTextNode(area.value.slice(0, area.selectionEnd)),
              marker,
            );
            document.body.append(mirror);
            const markerBox = marker.getBoundingClientRect();
            mirror.remove();
            const lineHeight = parseFloat(style.lineHeight);
            const centre =
              markerBox.top + markerBox.height / 2 - area.scrollTop;
            const pane = document.querySelector<HTMLElement>('.pane-scroll');
            const paneTop = pane?.getBoundingClientRect().top ?? 0;
            return {
              top: centre - lineHeight / 2,
              bottom: centre + lineHeight / 2,
              paneTop,
              limit: paneTop + 0.75 * (pane?.clientHeight ?? innerHeight),
            };
          });

        for (let step = 1; step <= STEPS; step += 1) {
          await page.keyboard.type(CHUNK);
          // Two frames let the form draw the typed text and move the form, when it moves.
          await page.evaluate(
            () =>
              new Promise<void>((done) => {
                requestAnimationFrame(() =>
                  requestAnimationFrame(() => done()),
                );
              }),
          );
          const at = await caret();
          expect(at.top).toBeGreaterThanOrEqual(at.paneTop);
          // The measure is approximate to about two pixels, so a caret line may sit that far past the limit.
          expect(at.bottom).toBeLessThanOrEqual(at.limit + 2);
        }
      });
    });
  }, 240_000);
});
