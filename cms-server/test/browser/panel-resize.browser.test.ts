// Browser. The separator between the editing panel and the preview: arrows, Home and End move it within the limits, a pointer
// drag across the frame keeps hold of the pointer, the width survives a reload, a smaller window holds it to half of the
// window, the frame refits when the panel changes, and the separator is gone while the panel is hidden. The texts are those of
// cms-editor/src/strings/en.ts; this test does not import cms-editor (a cms-server test never does).
import { type Browser, chromium, type Page } from 'playwright';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { withRig } from './rig.ts';

const BUNDLE = inject('bundleDir');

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

async function openEditor(page: Page, cmsOrigin: string): Promise<void> {
  await page.goto(`${cmsOrigin}/editor/`);
  await statusLine(page, /^Page \/ rendered in /).waitFor({
    state: 'attached',
  });
}

function separatorOf(page: Page) {
  return page.getByRole('separator', { name: 'Resize panel' });
}

/** The panel's drawn width and the frame's drawn width, in CSS pixels. */
function widthsOf(page: Page): Promise<{ panel: number; frame: number }> {
  return page.evaluate(() => {
    const panel = document.querySelector('#editor-pane');
    const frame = document.querySelector('#preview');
    if (panel === null || frame === null) throw new Error('no panes');
    return {
      panel: Math.round(panel.getBoundingClientRect().width),
      frame: Math.round(frame.getBoundingClientRect().width),
    };
  });
}

describe('the panel separator in the editor', () => {
  it('moves by keyboard within the limits, by drag across the frame, and keeps the width over a reload', async () => {
    await withRig(BUNDLE, async ({ cmsOrigin }) => {
      const context = await browserOf().newContext({
        viewport: { width: 1440, height: 900 },
      });
      try {
        const page = await context.newPage();
        await openEditor(page, cmsOrigin);
        const separator = separatorOf(page);
        expect((await widthsOf(page)).panel).toBe(416);
        await expect(separator.getAttribute('aria-valuenow')).resolves.toBe(
          '416',
        );
        await expect(separator.getAttribute('aria-valuemax')).resolves.toBe(
          '720',
        );

        await separator.focus();
        await page.keyboard.press('ArrowRight');
        expect((await widthsOf(page)).panel).toBe(432);
        await page.keyboard.press('ArrowLeft');
        await page.keyboard.press('ArrowLeft');
        expect((await widthsOf(page)).panel).toBe(400);
        await page.keyboard.press('Home');
        expect((await widthsOf(page)).panel).toBe(320);
        await page.keyboard.press('End');
        expect((await widthsOf(page)).panel).toBe(720);

        // A drag that crosses the frame: the frame takes no pointer events, so the drag follows the pointer to the end.
        const box = await separator.boundingBox();
        if (box === null) throw new Error('no separator box');
        const y = box.y + box.height / 2;
        const grabX = box.x + box.width / 2;
        await page.mouse.move(grabX, y);
        await page.mouse.down();
        await page.mouse.move(600, y, { steps: 8 });
        await page.mouse.move(900, y, { steps: 8 });
        await page.mouse.move(500, y, { steps: 8 });
        expect(
          await page.evaluate(
            () =>
              getComputedStyle(document.querySelector('#preview') as Element)
                .pointerEvents,
          ),
        ).toBe('none');
        await page.mouse.up();
        expect((await widthsOf(page)).panel).toBe(500 - 4);
        expect(
          await page.evaluate(
            () =>
              getComputedStyle(document.querySelector('#preview') as Element)
                .pointerEvents,
          ),
        ).not.toBe('none');

        // A drag to far left or far right stops at the limits.
        await page.mouse.move(496 + 4, y);
        await page.mouse.down();
        await page.mouse.move(5, y, { steps: 4 });
        expect((await widthsOf(page)).panel).toBe(320);
        await page.mouse.move(1430, y, { steps: 4 });
        expect((await widthsOf(page)).panel).toBe(720);
        await page.mouse.move(480, y, { steps: 4 });
        await page.mouse.up();

        await page.reload();
        await statusLine(page, /^Page \/ rendered in /).waitFor({
          state: 'attached',
        });
        expect((await widthsOf(page)).panel).toBe(476);
      } finally {
        await context.close();
      }
    });
  }, 120_000);

  it('holds the width to half of a smaller window, refits the frame, and leaves while the panel is hidden', async () => {
    await withRig(BUNDLE, async ({ cmsOrigin }) => {
      const context = await browserOf().newContext({
        viewport: { width: 1440, height: 900 },
      });
      try {
        const page = await context.newPage();
        await openEditor(page, cmsOrigin);
        const separator = separatorOf(page);
        await separator.focus();
        await page.keyboard.press('End');
        const wide = await widthsOf(page);
        // Hold the window at 1440 first, so the frame has settled beside the 720 px panel.
        await page.setViewportSize({ width: 1100, height: 900 });
        await expect
          .poll(() => separator.getAttribute('aria-valuenow'))
          .toBe('550');
        await expect.poll(async () => (await widthsOf(page)).panel).toBe(550);

        // The frame is scaled to the pane beside the panel, so a wider panel draws it smaller.
        await expect
          .poll(async () => (await widthsOf(page)).frame)
          .toBeLessThan(wide.frame);
        const halfFrame = (await widthsOf(page)).frame;
        await page.keyboard.press('Home');
        await expect
          .poll(async () => (await widthsOf(page)).frame)
          .toBeGreaterThan(halfFrame);
        const narrowFrame = (await widthsOf(page)).frame;
        await page.keyboard.press('End');
        await expect
          .poll(async () => (await widthsOf(page)).frame)
          .toBeLessThan(narrowFrame);

        await page.getByRole('button', { name: 'Hide panel' }).click();
        await expect(separator.isVisible()).resolves.toBe(false);
        await page.getByRole('button', { name: 'Show panel' }).click();
        await expect(separator.isVisible()).resolves.toBe(true);
      } finally {
        await context.close();
      }
    });
  }, 120_000);
});
