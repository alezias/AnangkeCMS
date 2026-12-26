// Browser. The box under a resting pointer in the preview, driven through the editor and the real preview of the sample
// site: it shows what a click would open with the field's name, goes as the pointer moves on, and is not drawn on the
// field being edited, in Browse or for a finger. The texts are the English ones of cms-editor/src/strings/en.ts; this test
// does not import cms-editor. With HOVER_CAPTURES set to a folder it also writes screenshots there.
import { join } from 'node:path';
import { type Browser, chromium, type Frame, type Page } from 'playwright';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { chooseClicks } from './clicks-choice.ts';
import { clickInFrame, pointInFrame } from './frame-click.ts';
import { renderedAt } from './rendered-at.ts';
import { withRig } from './rig.ts';

const BUNDLE = inject('bundleDir');
const CAPTURES = process.env.HOVER_CAPTURES;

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

/** Opens the editor and waits until the home page shows in the preview. Counts the questions the page sends for a resting
 *  pointer, and notes whether the module that draws was asked for. */
async function opened(page: Page, cmsOrigin: string, previewOrigin: string) {
  const loaded: string[] = [];
  page.on('request', (request) => {
    if (/\/outline[.-][^/]*\.js$/.test(request.url()))
      loaded.push(request.url());
  });
  await page.addInitScript(() => {
    const counted = window as Window & { hovers?: number };
    counted.hovers = 0;
    window.addEventListener('message', (event) => {
      if (event.data?.type === 'preview:hover')
        counted.hovers = (counted.hovers ?? 0) + 1;
    });
  });
  await page.goto(`${cmsOrigin}/editor/`);
  await renderedAt(page, '/').waitFor({ state: 'attached' });
  const frame = page
    .frames()
    .find((item) => item.url().startsWith(previewOrigin));
  if (frame === undefined) throw new Error('no preview frame');
  const questions = () =>
    page.evaluate(() => (window as Window & { hovers?: number }).hovers ?? 0);
  return { frame, questions, loaded };
}

/** The box under the pointer: its name, and whether it goes round the element with 7 px around it; undefined for none. */
const hoverOn = (frame: Frame, selector: string) =>
  frame.evaluate((query) => {
    const layer = document.querySelector<HTMLElement>('avc-hover');
    const element = document.querySelector(query);
    if (layer === null || element === null || layer.style.display !== 'block')
      return undefined;
    const box = layer.getBoundingClientRect();
    const at = element.getBoundingClientRect();
    return {
      name: layer.textContent,
      round: Math.abs(box.top - (at.top - 7)) < 1 && box.width >= at.width,
    };
  }, selector);

/** Rests the pointer on an element until its box shows. The page's positions can still be on their way, so the pointer
 *  comes to it again until they are there. */
async function restOn(
  page: Page,
  frame: Frame,
  selector: string,
  name: string,
): Promise<void> {
  await expect
    .poll(
      async () => {
        const shown = await hoverOn(frame, selector);
        if (shown !== undefined) return shown;
        await page.mouse.move(2, 2);
        const { x, y } = await pointInFrame(page, frame.locator(selector));
        await page.mouse.move(x, y);
        await page.waitForTimeout(400);
        return hoverOn(frame, selector);
      },
      { timeout: 30_000 },
    )
    .toStrictEqual({ name, round: true });
}

const hidden = (frame: Frame) =>
  frame.evaluate(() => {
    const layer = document.querySelector<HTMLElement>('avc-hover');
    return layer === null || layer.style.display === 'none';
  });

const capture = async (page: Page, name: string): Promise<void> => {
  if (CAPTURES !== undefined)
    await page.screenshot({ path: join(CAPTURES, `${name}.png`) });
};

const TITLE = 'section h1';
const CONTENT = 'section h1 + p';

describe('the box under a resting pointer in the preview', () => {
  it('shows what a click would open, goes as the pointer moves on, and is not on what is edited nor in Browse', async () => {
    await withRig(BUNDLE, async ({ cmsOrigin, previewOrigin }) => {
      const context = await browser?.newContext({
        viewport: { width: 1280, height: 800 },
      });
      if (context === undefined) throw new Error('Chromium did not start');
      try {
        const page = await context.newPage();
        const { frame, questions } = await opened(
          page,
          cmsOrigin,
          previewOrigin,
        );

        await restOn(page, frame, TITLE, 'Title');
        // The pointer opens nothing.
        expect(await page.locator('section.form').count()).toBe(0);
        await capture(page, 'hover-light');

        // Moving asks nothing and takes the box away.
        const before = await questions();
        const from = await pointInFrame(page, frame.locator(TITLE));
        const to = await pointInFrame(page, frame.locator(CONTENT));
        await page.mouse.move(to.x, to.y, { steps: 10 });
        expect(await hidden(frame)).toBe(true);
        expect(await questions()).toBe(before);
        await restOn(page, frame, CONTENT, 'Content');
        await page.mouse.move(from.x, from.y);
        expect(await hidden(frame)).toBe(true);

        // On a dark section, which the sample site has none of.
        await frame.addStyleTag({
          content:
            'section:has(> .container h1) { background: #1f2a33 } section h1, section h1 + p { color: #fff !important }',
        });
        await restOn(page, frame, CONTENT, 'Content');
        await capture(page, 'hover-dark');

        // A click still opens the field, and the box is not drawn on the field being edited.
        await clickInFrame(page, frame.locator(TITLE));
        await page.locator('section.form').first().waitFor();
        await expect
          .poll(() => page.evaluate(() => document.activeElement?.id))
          .toMatch(/title$/);
        await frame.waitForFunction(
          () =>
            document.querySelector<HTMLElement>('avc-outline')?.style
              .display === 'block',
        );
        await page.mouse.move(2, 2);
        const asked = await questions();
        const title = await pointInFrame(page, frame.locator(TITLE));
        await page.mouse.move(title.x, title.y);
        await expect.poll(questions).toBeGreaterThan(asked);
        await page.waitForTimeout(400);
        expect(await hidden(frame)).toBe(true);

        // Another field, beside the box of the one being edited.
        await restOn(page, frame, CONTENT, 'Content');
        await capture(page, 'hover-beside-editing');

        await chooseClicks(page, 'Browse');
        await page.mouse.move(2, 2);
        const browsing = await questions();
        const again = await pointInFrame(page, frame.locator(CONTENT));
        await page.mouse.move(again.x, again.y);
        await page.waitForTimeout(600);
        expect(await hidden(frame)).toBe(true);
        expect(await questions()).toBe(browsing);
      } finally {
        await context.close();
      }
    });
  }, 180_000);

  it('loads nothing and draws nothing for a finger', async () => {
    await withRig(BUNDLE, async ({ cmsOrigin, previewOrigin }) => {
      const context = await browser?.newContext({ hasTouch: true });
      if (context === undefined) throw new Error('Chromium did not start');
      try {
        const page = await context.newPage();
        const { frame, questions, loaded } = await opened(
          page,
          cmsOrigin,
          previewOrigin,
        );
        await frame.evaluate(() => {
          const seen = window as Window & { kinds?: string[] };
          seen.kinds = [];
          document.addEventListener('pointermove', (event) => {
            seen.kinds?.push(event.pointerType);
          });
        });
        const at = await pointInFrame(page, frame.locator(TITLE));
        const session = await context.newCDPSession(page);
        const touch = (type: string, x: number, y: number) =>
          session.send('Input.dispatchTouchEvent', {
            type: type as 'touchStart',
            touchPoints: type === 'touchCancel' ? [] : [{ x, y }],
          });
        await touch('touchStart', at.x, at.y);
        await touch('touchMove', at.x + 3, at.y);
        await page.waitForTimeout(600);
        // Cancelled, not lifted: a lifted finger is a click, which opens the field and draws its outline.
        await touch('touchCancel', at.x, at.y);
        expect(
          await frame.evaluate(
            () => (window as Window & { kinds?: string[] }).kinds,
          ),
        ).toContain('touch');
        expect(await hidden(frame)).toBe(true);
        expect(await questions()).toBe(0);
        expect(loaded).toStrictEqual([]);
        // A mouse on the same page does load it.
        await page.mouse.move(2, 2);
        await page.mouse.move(at.x, at.y, { steps: 3 });
        await expect.poll(() => loaded.length).toBeGreaterThan(0);
      } finally {
        await context.close();
      }
    });
  }, 180_000);
});
