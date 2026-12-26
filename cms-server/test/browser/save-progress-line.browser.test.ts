// Browser. The line along the top edge of the bar while Save or Publish is busy. It shows during a slow save and a slow
// publish, from 300 ms after the request starts, and goes when the request succeeds and when it fails. It takes no room in
// the bar and no pointer, and its colour is the editor's accent, light and dark. Under reduced motion the ring and the line
// fade in place instead of turning and sliding: the line spans the whole width. The rules are in cms-editor/src/ui/shell.css.
// This test does not import cms-editor.
import { type Browser, chromium, type Page, type Route } from 'playwright';
import { expect as browserExpect } from 'playwright/test';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { withRig } from './rig.ts';

const BUNDLE = inject('bundleDir');
const HOME = 'homepage/-index';

/** The editor's accent, as the browser reports it: `--accent` in shell.css, light first. */
const ACCENT = {
  light: 'rgb(29, 92, 99)',
  dark: 'rgb(124, 196, 204)',
} as const;

type Action = 'save' | 'publish';
type Outcome = 'ok' | 'fail';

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

/** The editor, with its first render done: the home page's documents are listed. */
async function openEditor(page: Page, cmsOrigin: string): Promise<void> {
  await page.goto(`${cmsOrigin}/editor/`);
  await page.locator(`#list-panel-page li[data-key="${HOME}"]`).waitFor();
}

const formOf = (page: Page, key: string) =>
  page.locator(`section.form[data-document="${key}"]`);

/** Edits the first text field of the open home document, so the document has a draft to save. */
async function editHome(page: Page, text: string): Promise<void> {
  await page
    .locator(`#list-panel-page li[data-key="${HOME}"] > button`)
    .first()
    .click();
  await formOf(page, HOME).waitFor();
  await formOf(page, HOME).locator('input[type="text"]').first().fill(text);
}

/** The button of an action: Save is the first, Publish the last. */
const buttonOf = (page: Page, action: Action) =>
  page.locator('.save-actions > button').nth(action === 'save' ? 0 : 1);

/** Saves once without holding, so that Publish has something to publish. */
async function saveOnce(page: Page): Promise<void> {
  await buttonOf(page, 'save').click();
  await page.locator('.save-bar .drawer-saved .drawer-toggle').waitFor();
}

/** Holds each request of one method to `path` until the test calls the returned release, then answers it with `outcome`. */
async function holdRequests(
  page: Page,
  path: string,
  method: string,
  failure: { readonly error: string; readonly message: string },
): Promise<(outcome: Outcome) => void> {
  const waiting: Array<(outcome: Outcome) => void> = [];
  await page.route(`**${path}`, async (route: Route) => {
    if (route.request().method() !== method) return route.continue();
    const outcome = await new Promise<Outcome>((resolve) =>
      waiting.push(resolve),
    );
    if (outcome === 'fail')
      return route.fulfill({ status: 500, json: failure });
    return route.continue();
  });
  return (outcome: Outcome) => {
    for (const resolve of waiting.splice(0)) resolve(outcome);
  };
}

/** Holds the request of Save (PUT /api/changes) or of Publish (POST /api/publish). */
function holdAction(page: Page, action: Action) {
  return action === 'save'
    ? holdRequests(page, '/api/changes', 'PUT', {
        error: 'save-failed',
        message: 'The save failed.',
      })
    : holdRequests(page, '/api/publish', 'POST', {
        error: 'publish-failed',
        message: 'The publish failed.',
      });
}

/** The line along the bar, as the browser computes it now. */
function lineOf(page: Page) {
  return page.evaluate(() => {
    const body = document.querySelector<HTMLElement>(
      '#editor-pane > .save-bar > .bar-body',
    );
    if (body === null) throw new Error('no bar body');
    const line = getComputedStyle(body, '::before');
    return {
      content: line.content,
      position: line.position,
      width: parseFloat(line.width),
      height: line.height,
      barWidth: body.clientWidth,
      background: line.backgroundColor,
      pointerEvents: line.pointerEvents,
      animationName: line.animationName,
      animationDuration: line.animationDuration,
      animationDelay: line.animationDelay,
      animationIterationCount: line.animationIterationCount,
      bodyHeight: body.getBoundingClientRect().height,
    };
  });
}

/** The ring in a busy button: its animation, as the browser computes it now. */
function ringOf(button: ReturnType<typeof buttonOf>) {
  return button.locator('.progress-mark').evaluate((node) => {
    const style = getComputedStyle(node);
    return {
      animationName: style.animationName,
      animationDuration: style.animationDuration,
    };
  });
}

/** Reads the line on each frame for about a second: its animation time (-1 when the named animation is not running), and its
 *  opacity and transform, read in the same frame. */
function sampleLine(page: Page, animationName: string) {
  return page.evaluate(
    (name) =>
      new Promise<Array<{ at: number; opacity: string; transform: string }>>(
        (resolve) => {
          const body = document.querySelector<HTMLElement>(
            '#editor-pane > .save-bar > .bar-body',
          );
          if (body === null) throw new Error('no bar body');
          const samples: Array<{
            at: number;
            opacity: string;
            transform: string;
          }> = [];
          const started = performance.now();
          const frame = (): void => {
            const animation = document
              .getAnimations()
              .find(
                (item) =>
                  item instanceof CSSAnimation &&
                  item.animationName === name &&
                  (item.effect as KeyframeEffect | null)?.pseudoElement ===
                    '::before',
              );
            const time = animation?.currentTime;
            const line = getComputedStyle(body, '::before');
            samples.push({
              at: typeof time === 'number' ? time : -1,
              opacity: line.opacity,
              transform: line.transform,
            });
            if (performance.now() - started < 1000)
              requestAnimationFrame(frame);
            else resolve(samples);
          };
          requestAnimationFrame(frame);
        },
      ),
    animationName,
  );
}

const CASES = [
  { action: 'save', outcome: 'ok', scheme: 'light' },
  { action: 'save', outcome: 'fail', scheme: 'dark' },
  { action: 'publish', outcome: 'ok', scheme: 'dark' },
  { action: 'publish', outcome: 'fail', scheme: 'light' },
] as const;

describe('the line along the bar while Save or Publish is busy (Chromium)', () => {
  it.each(CASES)(
    'shows the line and the ring while $action is slow, in the $scheme theme, and clears both when it $outcome',
    async ({ action, outcome, scheme }) => {
      await withRig(BUNDLE, async ({ cmsOrigin }) => {
        const context = await browserOf().newContext({
          locale: 'en-US',
          viewport: { width: 1440, height: 900 },
          colorScheme: scheme,
        });
        try {
          const page = await context.newPage();
          await openEditor(page, cmsOrigin);
          await editHome(page, `Edited for ${action}`);
          if (action === 'publish') await saveOnce(page);
          const button = buttonOf(page, action);
          const release = await holdAction(page, action);
          const rest = await lineOf(page);
          expect(rest.content).toBe('none');

          await button.click();
          await browserExpect(button).toHaveAttribute('aria-busy', 'true');

          // The ring turns once in 1.4 s, and the line is the editor's accent, a 3 px band over 35% of the bar, in its one pass.
          expect(await ringOf(button)).toStrictEqual({
            animationName: 'progress-turn',
            animationDuration: '1.4s',
          });
          const busy = await lineOf(page);
          expect(busy.content).toBe('""');
          expect(busy.position).toBe('absolute');
          expect(busy.height).toBe('3px');
          expect(
            Math.abs(busy.width - 0.35 * busy.barWidth),
          ).toBeLessThanOrEqual(1);
          expect(busy.background).toBe(ACCENT[scheme]);
          expect(busy.pointerEvents).toBe('none');
          expect(busy.animationName).toBe('progress-pass');
          expect(busy.animationDuration).toBe('2.4s');
          expect(busy.animationDelay).toBe('0.3s');
          expect(busy.animationIterationCount).toBe('infinite');
          // The line takes no room: the bar is as tall as at rest.
          expect(busy.bodyHeight).toBe(rest.bodyHeight);

          // In the first 300 ms the line is hidden, so a quick save shows none. After that it is seen and moves.
          const samples = await sampleLine(page, 'progress-pass');
          const early = samples.filter(
            (sample) => sample.at >= 0 && sample.at < 300,
          );
          const late = samples.filter((sample) => sample.at >= 300);
          expect(early.length).toBeGreaterThan(0);
          expect(early.every((sample) => sample.opacity === '0')).toBe(true);
          expect(late.some((sample) => Number(sample.opacity) > 0)).toBe(true);
          expect(
            new Set(late.map((sample) => sample.transform)).size,
          ).toBeGreaterThan(1);

          release(outcome);
          await browserExpect(button).not.toHaveAttribute('aria-busy', 'true');
          const done = await lineOf(page);
          expect(done.content).toBe('none');
          expect(done.animationName).toBe('none');
        } finally {
          await context.close();
        }
      });
    },
    240_000,
  );

  it.each(['save', 'publish'] as const)(
    'fades the ring and the line in place under reduced motion, while $action is slow',
    async (action) => {
      await withRig(BUNDLE, async ({ cmsOrigin }) => {
        const context = await browserOf().newContext({
          locale: 'en-US',
          viewport: { width: 1440, height: 900 },
          reducedMotion: 'reduce',
        });
        try {
          const page = await context.newPage();
          await openEditor(page, cmsOrigin);
          await editHome(page, `Edited for ${action}`);
          if (action === 'publish') await saveOnce(page);
          const button = buttonOf(page, action);
          const release = await holdAction(page, action);
          await button.click();
          await browserExpect(button).toHaveAttribute('aria-busy', 'true');

          // The ring fades over 1.8 s, and does not turn.
          expect(await ringOf(button)).toStrictEqual({
            animationName: 'progress-fade',
            animationDuration: '1.8s',
          });
          // The line spans the whole bar, fades over 1.8 s and keeps its place.
          const line = await lineOf(page);
          expect(line.animationName).toBe('progress-line-fade');
          expect(line.animationDuration).toBe('1.8s');
          expect(line.animationDelay).toBe('0.3s');
          expect(Math.abs(line.width - line.barWidth)).toBeLessThanOrEqual(1);

          const samples = await sampleLine(page, 'progress-line-fade');
          expect(
            new Set(samples.map((sample) => sample.transform)),
          ).toStrictEqual(new Set(['none']));
          expect(
            new Set(samples.map((sample) => sample.opacity)).size,
          ).toBeGreaterThan(1);

          release('ok');
          await browserExpect(button).not.toHaveAttribute('aria-busy', 'true');
          expect((await lineOf(page)).animationName).toBe('none');
        } finally {
          await context.close();
        }
      });
    },
    240_000,
  );
});
