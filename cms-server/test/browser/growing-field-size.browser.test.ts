// Browser. A growing text field in the form on the CMS origin, on the landing/long page: its blocks are rows of a list that open
// and close, and the texts in a closed row are drawn while the row is closed. A field that opens shows its whole text (up to its
// cap of eight rows), and typing lines into a long field keeps the caret in the visible part of the form. The texts are the
// English ones of cms-editor/src/strings/en.ts; this test does not import cms-editor.
import {
  type Browser,
  type BrowserContext,
  chromium,
  type Frame,
  type Locator,
  type Page,
} from 'playwright';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { withRig } from './rig.ts';

const PAGE = 'landing/long';
const PATH = '/landing/long';
/** The field of the last answer in the page's last block, a list of questions with long answers. */
const LAST_ANSWER = 'field-blocks-42-items-2-answer';
/** The fewest characters of a text that makes it a long one for these tests. */
const LONG = 300;
/** The number of typing steps: each types CHUNK into the field, which adds about one row of wrapped text. */
const STEPS = 14;
/** The text typed at each step: long enough to wrap onto about one more row of the field. */
const CHUNK = 'lorem ipsum dolor sit amet consectetur adipiscing elit sed do ';
/** The keys typed one at a time in the measured run: each letter is unlike the text around it, so its keystroke is found in the preview. */
const KEYS = [...'qzxjkvwybpfghmcdnrst'];
/** The budget of the p95 of one key, from the keystroke to the preview that shows it (the same budget as the typing lag gate). */
const P95_BUDGET_MS = 250;

/** A keystroke in the form: the last characters before the caret, and the time of the input event. */
interface Keystroke {
  suffix: string;
  time: number;
}

/** A change of the preview's text, and the time it was made. */
interface Patch {
  text: string;
  time: number;
}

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

/** Scrolls the form until the field's top is just above the line three quarters down the pane, and focuses the field without
 *  a click, which would scroll it into the middle. */
function placeAboveLimit(area: HTMLTextAreaElement): void {
  const pane = document.querySelector<HTMLElement>('.pane-scroll');
  if (pane === null) throw new Error('no pane');
  const limit =
    pane.getBoundingClientRect().top +
    pane.clientTop +
    0.75 * pane.clientHeight;
  pane.scrollTop += area.getBoundingClientRect().top - (limit - 40);
  area.focus({ preventScroll: true });
}

/** The caret's line, in viewport coordinates, with the top of the pane and the limit three quarters down it. The line is
 *  measured with a copy of the field's text, laid out in a box of the field's width and placed over the field. */
function caretLine(field: Locator): Promise<{
  top: number;
  bottom: number;
  paneTop: number;
  limit: number;
}> {
  return field.evaluate((area: HTMLTextAreaElement) => {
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
    const centre = markerBox.top + markerBox.height / 2 - area.scrollTop;
    const pane = document.querySelector<HTMLElement>('.pane-scroll');
    const paneTop = pane?.getBoundingClientRect().top ?? 0;
    return {
      top: centre - lineHeight / 2,
      bottom: centre + lineHeight / 2,
      paneTop,
      limit: paneTop + 0.75 * (pane?.clientHeight ?? innerHeight),
    };
  });
}

/** The preview frame of the CMS page, which shows the document being edited. */
function previewOf(page: Page, previewOrigin: string): Frame {
  const frame = page
    .frames()
    .find((item) => item.url().startsWith(previewOrigin));
  if (frame === undefined) throw new Error('no preview frame');
  return frame;
}

describe('a growing field at /editor/ on the CMS origin', () => {
  it('has its whole text, up to its cap, when the row that holds it opens', async () => {
    await withRig(inject('bundleDir'), async ({ cmsOrigin, previewOrigin }) => {
      await withPage(async (page) => {
        await openPage(page, cmsOrigin, previewOrigin);
        const index = await openLongField(page, LONG, false);

        // A field is fitted when it shows: its height is its text's height, or the stylesheet's cap when the text is longer.
        // The fit is made in the frame in which the row shows, so the measure is polled until the field agrees with its text.
        const measure = (): Promise<{ height: number; wanted: number }> =>
          fieldAt(page, index).evaluate((area: HTMLTextAreaElement) => {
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
          });
        await expect
          .poll(
            async () => {
              const settled = await measure();
              return (
                settled.height > LONG / 2 &&
                Math.abs(settled.height - settled.wanted) <= 1
              );
            },
            { timeout: 5000 },
          )
          .toBe(true);
        const fit = await measure();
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
        // The form is scrolled until the field's top is just above the limit, so the caret passes that line after a few typed lines.
        await field.evaluate(placeAboveLimit);
        await page.keyboard.press('Control+Home');

        // The long field holds no line break, so Enter is refused and the typed text wraps onto rows instead.
        const caret = () => caretLine(fieldAt(page, index));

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

  it('does not move the form when a key is typed into a long field at the end of the form', async () => {
    await withRig(inject('bundleDir'), async ({ cmsOrigin, previewOrigin }) => {
      await withPage(async (page) => {
        await page.setViewportSize({ width: 1280, height: 1300 });
        await openPage(page, cmsOrigin, previewOrigin);
        // Every question of the last block is opened: together their texts are tall enough that the form is shorter than its
        // scroll while one of them is measured.
        const rows = await page
          .locator(`#${LAST_ANSWER}`)
          .evaluate((area: HTMLElement) => {
            const own = area.closest<HTMLElement>('.list-row');
            const block = own?.parentElement?.closest<HTMLElement>('.list-row');
            const found = [
              block,
              ...(own?.parentElement?.querySelectorAll<HTMLElement>(
                ':scope > .list-row',
              ) ?? []),
            ];
            found.forEach((row, step) => {
              row
                ?.querySelector(':scope > .row-head > .row-toggle')
                ?.setAttribute('data-open-step', String(step));
            });
            return found.length;
          });
        for (let step = 0; step < rows; step += 1) {
          const toggle = page.locator(`[data-open-step="${step}"]`);
          if ((await toggle.getAttribute('aria-expanded')) === 'false')
            await toggle.click();
        }
        const field = page.locator(`#${LAST_ANSWER}`);
        await field.evaluate((area: HTMLTextAreaElement) => {
          area.focus({ preventScroll: true });
          area.setSelectionRange(area.value.length, area.value.length);
        });
        const pane = page.locator('.pane-scroll').filter({ has: field });
        // The rows are fitted in the frames after they open, so the form is put at its end until it stays there.
        const offEnd = () =>
          pane.evaluate(async (element: HTMLElement) => {
            element.scrollTop = element.scrollHeight;
            await new Promise<void>((done) => {
              requestAnimationFrame(() => requestAnimationFrame(() => done()));
            });
            return (
              element.scrollHeight - element.clientHeight - element.scrollTop
            );
          });
        await expect.poll(offEnd, { timeout: 15_000 }).toBeLessThanOrEqual(1);
        // At the end of the form the caret is above the view, and the browser brings its line into view at the first key. The
        // form is measured after that, so a later move is not the browser's own.
        await page.keyboard.type('x');
        await expect
          .poll(
            async () => {
              const at = await pane.evaluate((element) => element.scrollTop);
              await page.waitForTimeout(300);
              return (
                (await pane.evaluate((element) => element.scrollTop)) === at
              );
            },
            { timeout: 15_000 },
          )
          .toBe(true);
        const before = await pane.evaluate((element) => element.scrollTop);
        expect(before).toBeGreaterThan(0);
        for (const key of ['q', 'z']) {
          await page.keyboard.type(key);
          await expect
            .poll(
              () => field.evaluate((area: HTMLTextAreaElement) => area.value),
              { timeout: 15_000 },
            )
            .toMatch(new RegExp(`${key}$`));
          await page.evaluate(
            () =>
              new Promise<void>((done) => {
                requestAnimationFrame(() =>
                  requestAnimationFrame(() => done()),
                );
              }),
          );
          expect(await pane.evaluate((element) => element.scrollTop)).toBe(
            before,
          );
        }
      });
    });
  }, 120_000);

  it('types one key at a time into a long field with the caret at the limit, at a p95 under the budget', async () => {
    await withRig(inject('bundleDir'), async ({ cmsOrigin, previewOrigin }) => {
      await withPage(async (page) => {
        // The render mode of the preview's last response, as the typing lag test reads it.
        const modes: string[] = [];
        page.on('response', (response) => {
          const mode = response.headers()['x-avc-render-mode'];
          if (mode !== undefined) modes.push(mode);
        });
        await openPage(page, cmsOrigin, previewOrigin);
        const preview = previewOf(page, previewOrigin);
        const index = await openLongField(page, LONG, true);
        const field = fieldAt(page, index);
        await field.evaluate(placeAboveLimit);
        await page.keyboard.press('Control+Home');
        // Typed lines carry the caret down to the limit, where the form then holds it: each key below is typed at that line.
        for (let step = 1; step <= STEPS; step += 1) {
          await page.keyboard.type(CHUNK);
          await page.evaluate(
            () =>
              new Promise<void>((done) => {
                requestAnimationFrame(() =>
                  requestAnimationFrame(() => done()),
                );
              }),
          );
        }
        const at = await caretLine(field);
        expect(at.bottom).toBeGreaterThan(at.limit - 30);

        // The keystroke is timed in the form when its input event fires, and the preview is timed when its text changes to show
        // the text before the caret. The timings are read after the run, so the timing itself does nothing but read the clock.
        await field.evaluate((area: HTMLTextAreaElement) => {
          const target = window as unknown as Window & {
            growingKeystrokes: Keystroke[];
          };
          target.growingKeystrokes = [];
          area.addEventListener('input', () =>
            target.growingKeystrokes.push({
              suffix: area.value.slice(
                Math.max(0, area.selectionEnd - 16),
                area.selectionEnd,
              ),
              time: performance.timeOrigin + performance.now(),
            }),
          );
        });
        await preview.evaluate(() => {
          const target = window as unknown as Window & {
            growingPatches: Patch[];
          };
          target.growingPatches = [];
          new MutationObserver(() =>
            target.growingPatches.push({
              text: document.body.textContent ?? '',
              time: performance.timeOrigin + performance.now(),
            }),
          ).observe(document.body, {
            subtree: true,
            childList: true,
            characterData: true,
          });
        });

        for (const key of KEYS) {
          await field.press(key);
          const suffix = await page.evaluate(() => {
            const target = window as unknown as Window & {
              growingKeystrokes: Keystroke[];
            };
            return target.growingKeystrokes.at(-1)?.suffix ?? '';
          });
          await preview.waitForFunction(
            (text: string) =>
              document.body.textContent?.includes(text) === true,
            suffix,
            { timeout: 30_000 },
          );
        }
        const typed = await page.evaluate(
          () =>
            (window as unknown as Window & { growingKeystrokes: Keystroke[] })
              .growingKeystrokes,
        );
        const patched = await preview.evaluate(
          () =>
            (window as unknown as Window & { growingPatches: Patch[] })
              .growingPatches,
        );
        const samples = typed
          .map((event) => {
            const match = patched.find(
              (entry) =>
                entry.time >= event.time && entry.text.includes(event.suffix),
            );
            if (match === undefined)
              throw new Error(`no patched text for ${event.suffix}`);
            return match.time - event.time;
          })
          .sort((a, b) => a - b);
        expect(samples).toHaveLength(KEYS.length);
        const median = ((samples[9] ?? 0) + (samples[10] ?? 0)) / 2;
        const p95 = samples[18] ?? 0;
        const mode = modes.at(-1) ?? 'unknown';
        process.stdout.write(
          `GROWING_LAG mode=${mode} median_ms=${median.toFixed(2)} p95_ms=${p95.toFixed(2)} samples=${samples.length}\n`,
        );
        expect(mode).toBe('shared');
        expect(p95).toBeLessThan(P95_BUDGET_MS);
      });
    });
  }, 240_000);
});
