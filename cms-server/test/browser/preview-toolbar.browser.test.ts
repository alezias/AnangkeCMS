// Browser. The preview toolbar of the editor: the width select and Fit scale the frame (a transform from the top left, the same
// iframe element), the choice survives a reload, Click to edit and Show in preview work through a scaled frame, hiding the
// panel refits the frame, and in Spanish the toolbar holds its width. The texts are those of cms-editor/src/strings/en.ts and
// es.ts; this test does not import cms-editor (a cms-server test never does).
import {
  type Browser,
  type BrowserContext,
  chromium,
  type Frame,
  type Page,
} from 'playwright';
import { afterAll, beforeAll, describe, expect, inject, it, vi } from 'vitest';
import { clickInFrame } from './frame-click.ts';
import { withRig } from './rig.ts';

const BUNDLE = inject('bundleDir');
const POST = 'blog/blog-1';
const AUTHOR = 'authors/ana-torres';
const TITLE = 'What you need to know about Photography';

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
function statusLine(page: Page, text: RegExp) {
  return page.locator('footer p[data-level="ok"]').filter({ hasText: text });
}

/** Opens the editor and moves the preview frame to `path`, waiting for its render. */
async function openPage(
  page: Page,
  cmsOrigin: string,
  previewOrigin: string,
  path: string,
): Promise<Frame> {
  await page.goto(`${cmsOrigin}/editor/`);
  await statusLine(page, /^Page \/ rendered in /).waitFor({
    state: 'attached',
  });
  const frame = frameOf(page, previewOrigin);
  await frame.evaluate((next) => {
    location.assign(next);
  }, path);
  await frame.waitForURL(`**${path}`);
  await statusLine(page, new RegExp(`^Page ${path} rendered in `)).waitFor({
    state: 'attached',
  });
  return frame;
}

/** Opens a document of the page from the side panel. */
async function openDocument(page: Page, key: string): Promise<void> {
  await page.locator(`aside li[data-key="${key}"] > button`).first().click();
  await page.locator(`section.form[data-document="${key}"]`).waitFor();
}

/** The form row of the field whose label starts with `label`. */
function fieldRowOf(page: Page, label: RegExp) {
  return page
    .locator('section.form .field')
    .filter({ has: page.locator('.label', { hasText: label }) })
    .first();
}

interface Geometry {
  /** The stage's scroll area: what it shows (client) and what it holds (scroll). */
  readonly clientWidth: number;
  readonly clientHeight: number;
  readonly scrollWidth: number;
  readonly scrollHeight: number;
  /** The frame as drawn, after its transform. */
  readonly frameWidth: number;
  readonly frameHeight: number;
  /** The scale the frame is drawn at, from its drawn width and its own width. */
  readonly scale: number;
}

/** The stage and the frame as drawn now. */
function geometryOf(page: Page): Promise<Geometry> {
  return page.evaluate(() => {
    const stage = document.querySelector<HTMLElement>('.preview-stage');
    const frame = document.querySelector<HTMLIFrameElement>('#preview');
    if (stage === null || frame === null) throw new Error('no preview stage');
    const drawn = frame.getBoundingClientRect();
    return {
      clientWidth: stage.clientWidth,
      clientHeight: stage.clientHeight,
      scrollWidth: stage.scrollWidth,
      scrollHeight: stage.scrollHeight,
      frameWidth: drawn.width,
      frameHeight: drawn.height,
      scale: drawn.width / frame.offsetWidth,
    };
  });
}

/** Waits until the frame is drawn at about `width` px (a scale of 1 draws it at its own width). */
async function waitForDrawnWidth(page: Page, width: number): Promise<void> {
  await page.waitForFunction((expected) => {
    const frame = document.querySelector<HTMLIFrameElement>('#preview');
    return (
      frame !== null &&
      Math.abs(frame.getBoundingClientRect().width - expected) <= 1
    );
  }, width);
}

/** Waits until the frame is drawn at a scale under `limit`. */
async function waitForScaleUnder(page: Page, limit: number): Promise<void> {
  await page.waitForFunction((under) => {
    const frame = document.querySelector<HTMLIFrameElement>('#preview');
    return (
      frame !== null &&
      frame.offsetWidth > 0 &&
      frame.getBoundingClientRect().width / frame.offsetWidth < under
    );
  }, limit);
}

/** Waits until the preview element is inside the frame's viewport. */
async function waitInViewport(frame: Frame, selector: string): Promise<void> {
  await frame.waitForFunction(
    (query) => {
      const element = document.querySelector(query);
      if (element === null) return false;
      const box = element.getBoundingClientRect();
      return (
        box.height > 0 &&
        box.top >= -1 &&
        box.bottom <= window.innerHeight + 1 &&
        box.left >= -1 &&
        box.right <= window.innerWidth + 1
      );
    },
    selector,
    { timeout: 30_000 },
  );
}

/** Counts, in the editor's window, the `preview:ready` messages the frame sends, so a test can tell that it did not load again. */
async function countReady(context: BrowserContext): Promise<void> {
  await context.addInitScript(() => {
    if (window.top !== window) return;
    const counter = { ready: 0 };
    (window as unknown as { counter: typeof counter }).counter = counter;
    window.addEventListener('message', (event) => {
      const data: unknown = event.data;
      if (
        typeof data === 'object' &&
        data !== null &&
        (data as { type?: unknown }).type === 'preview:ready'
      )
        counter.ready += 1;
    });
  });
}

function readyOf(page: Page): Promise<number> {
  return page.evaluate(
    () => (window as unknown as { counter: { ready: number } }).counter.ready,
  );
}

describe('the preview toolbar', () => {
  it('fits the frame at 1440x900 with no sideways scrollbar, and remembers Width and Fit across a reload', async () => {
    await withRig(BUNDLE, async ({ cmsOrigin, previewOrigin }) => {
      const context = await browserOf().newContext({
        viewport: { width: 1440, height: 900 },
      });
      try {
        const page = await context.newPage();
        await openPage(page, cmsOrigin, previewOrigin, '/');
        await waitForScaleUnder(page, 1);
        const geometry = await geometryOf(page);
        expect(geometry.scrollWidth).toBeLessThanOrEqual(geometry.clientWidth);
        expect(geometry.scrollHeight).toBeLessThanOrEqual(
          geometry.clientHeight,
        );
        expect(
          Math.abs(geometry.frameWidth - geometry.clientWidth),
        ).toBeLessThanOrEqual(1);
        expect(
          Math.abs(geometry.frameHeight - geometry.clientHeight),
        ).toBeLessThanOrEqual(1);
        expect(geometry.scale).toBeLessThan(1);
        expect(await page.getByLabel(/^Width/).inputValue()).toBe('desktop');
        expect(
          await page
            .getByRole('button', { name: 'Fit', pressed: true })
            .count(),
        ).toBe(1);

        await page.getByLabel(/^Width/).selectOption('mobile');
        await page.getByRole('button', { name: 'Fit', pressed: true }).click();
        await page
          .getByRole('button', { name: 'Fit', pressed: false })
          .waitFor();
        await waitForDrawnWidth(page, 390);

        await page.reload();
        await page
          .getByRole('button', { name: 'Fit', pressed: false })
          .waitFor();
        expect(await page.getByLabel(/^Width/).inputValue()).toBe('mobile');
        await waitForDrawnWidth(page, 390);
      } finally {
        await context.close();
      }
    });
  }, 180_000);

  it('shows the real size and scrolls sideways with Fit off, and fits again with Fit on', async () => {
    await withRig(BUNDLE, async ({ cmsOrigin, previewOrigin }) => {
      const context = await browserOf().newContext({
        viewport: { width: 1100, height: 800 },
      });
      try {
        const page = await context.newPage();
        await openPage(page, cmsOrigin, previewOrigin, '/');
        await waitForScaleUnder(page, 1);
        await page.getByRole('button', { name: 'Fit', pressed: true }).click();
        await waitForDrawnWidth(page, 1024);
        const real = await geometryOf(page);
        expect(real.scrollWidth).toBeGreaterThan(real.clientWidth);
        expect(real.scale).toBe(1);
        // With a sideways scrollbar the frame still fills what the stage shows.
        expect(
          Math.abs(real.frameHeight - real.clientHeight),
        ).toBeLessThanOrEqual(1);
        await page.getByRole('button', { name: 'Fit', pressed: false }).click();
        await waitForScaleUnder(page, 1);
        const fitted = await geometryOf(page);
        expect(fitted.scrollWidth).toBeLessThanOrEqual(fitted.clientWidth);
      } finally {
        await context.close();
      }
    });
  }, 180_000);

  it('resizes the same iframe on a width change: it does not load again and sends no new preview:ready', async () => {
    await withRig(BUNDLE, async ({ cmsOrigin, previewOrigin }) => {
      const context = await browserOf().newContext({
        viewport: { width: 1440, height: 900 },
      });
      try {
        await countReady(context);
        const page = await context.newPage();
        const frame = await openPage(page, cmsOrigin, previewOrigin, '/blog');
        const readyBefore = await readyOf(page);
        expect(readyBefore).toBeGreaterThan(0);
        await page.evaluate(() => {
          const iframe = document.querySelector('#preview');
          (iframe as unknown as { sameElement: boolean }).sameElement = true;
        });
        await frame.evaluate(() => {
          (window as unknown as { sameDocument: boolean }).sameDocument = true;
        });

        for (const [choice, width] of [
          ['tablet', 768],
          ['mobile', 390],
          ['desktop', 1024],
        ] as const) {
          await page.getByLabel(/^Width/).selectOption(choice);
          await page.waitForFunction(
            (expected) =>
              document.querySelector<HTMLIFrameElement>('#preview')
                ?.offsetWidth === expected,
            width,
          );
        }
        await page.waitForTimeout(500);

        expect(
          await page.evaluate(
            () =>
              (
                document.querySelector('#preview') as unknown as {
                  sameElement?: boolean;
                }
              ).sameElement,
          ),
        ).toBe(true);
        expect(
          await frame.evaluate(
            () =>
              (window as unknown as { sameDocument?: boolean }).sameDocument,
          ),
        ).toBe(true);
        expect(await readyOf(page)).toBe(readyBefore);
        expect(frameOf(page, previewOrigin)).toBe(frame);
      } finally {
        await context.close();
      }
    });
  }, 180_000);

  it('opens the right field on Click to edit, and scrolls to the element on Show in preview, in a scaled frame', async () => {
    await withRig(BUNDLE, async ({ cmsOrigin, previewOrigin }) => {
      const context = await browserOf().newContext({
        viewport: { width: 1100, height: 800 },
      });
      try {
        const page = await context.newPage();
        const frame = await openPage(
          page,
          cmsOrigin,
          previewOrigin,
          `/${POST}`,
        );
        await waitForScaleUnder(page, 0.8);
        await openDocument(page, AUTHOR);
        await fieldRowOf(page, /^Avatar/)
          .getByRole('button', { name: 'Show in preview' })
          .waitFor();

        await page.getByRole('button', { name: 'Click to edit' }).click();
        await page
          .getByRole('button', { name: 'Click to edit', pressed: true })
          .waitFor();
        await clickInFrame(page, frame.locator('article h1'));
        await page.locator(`section.form[data-document="${POST}"]`).waitFor();
        await page.waitForFunction(
          () => document.activeElement?.id === 'field-title',
        );
        expect(await page.locator('#field-title').inputValue()).toBe(TITLE);

        // Show in preview scrolls the frame's page to the element, and the element shows inside what the stage shows.
        await frame.evaluate(() => window.scrollTo(0, 0));
        const bodyRow = fieldRowOf(page, /^Body/);
        await bodyRow
          .getByRole('button', { name: 'Show in preview' })
          .waitFor();
        await bodyRow.getByRole('button', { name: 'Show in preview' }).click();
        await waitInViewport(frame, '.content p');
        expect(await frame.evaluate(() => window.scrollY)).toBeGreaterThan(0);
        // Where the paragraph is drawn in the editor's window: its place in the frame, scaled, from the frame's top left corner.
        const drawn = await page.evaluate(() => {
          const iframe = document.querySelector<HTMLIFrameElement>('#preview');
          const stage = document.querySelector<HTMLElement>('.preview-stage');
          if (iframe === null || stage === null) throw new Error('no stage');
          const frameBox = iframe.getBoundingClientRect();
          const stageBox = stage.getBoundingClientRect();
          return {
            scale: frameBox.width / iframe.offsetWidth,
            left: frameBox.left,
            top: frameBox.top,
            stageTop: stageBox.top,
            stageBottom: stageBox.bottom,
            stageRight: stageBox.right,
          };
        });
        const inFrame = await frame.evaluate(() => {
          const box = document
            .querySelector('.content p')
            ?.getBoundingClientRect();
          if (box === undefined) throw new Error('no paragraph');
          return { top: box.top, bottom: box.bottom, right: box.right };
        });
        expect(drawn.scale).toBeLessThan(0.8);
        expect(drawn.top + inFrame.top * drawn.scale).toBeGreaterThanOrEqual(
          drawn.stageTop - 1,
        );
        expect(drawn.top + inFrame.bottom * drawn.scale).toBeLessThanOrEqual(
          drawn.stageBottom + 1,
        );
        expect(drawn.left + inFrame.right * drawn.scale).toBeLessThanOrEqual(
          drawn.stageRight + 1,
        );
      } finally {
        await context.close();
      }
    });
  }, 180_000);

  it('refits the frame when the panel is hidden and shown', async () => {
    await withRig(BUNDLE, async ({ cmsOrigin, previewOrigin }) => {
      const context = await browserOf().newContext({
        viewport: { width: 1100, height: 800 },
      });
      try {
        const page = await context.newPage();
        await openPage(page, cmsOrigin, previewOrigin, '/');
        await waitForScaleUnder(page, 0.8);
        const withPanel = await geometryOf(page);
        await page.getByRole('button', { name: 'Hide panel' }).click();
        // The pane is now 1068 px wide: the 1024 px frame fits at its real size, and is never scaled up.
        await waitForDrawnWidth(page, 1024);
        const hidden = await geometryOf(page);
        expect(hidden.scale).toBe(1);
        expect(hidden.scrollWidth).toBeLessThanOrEqual(hidden.clientWidth);
        expect(hidden.clientWidth).toBeGreaterThan(withPanel.clientWidth);
        await page.getByRole('button', { name: 'Show panel' }).click();
        await waitForScaleUnder(page, 0.8);
        const shown = await geometryOf(page);
        expect(shown.scrollWidth).toBeLessThanOrEqual(shown.clientWidth);
        expect(
          Math.abs(shown.frameWidth - shown.clientWidth),
        ).toBeLessThanOrEqual(1);
      } finally {
        await context.close();
      }
    });
  }, 180_000);

  it.each([
    { locale: 'en-US', width: 1024, height: 768, hide: 'Hide panel' },
    { locale: 'en-US', width: 1440, height: 900, hide: 'Hide panel' },
    { locale: 'es-ES', width: 1024, height: 768, hide: 'Ocultar panel' },
    { locale: 'es-ES', width: 1440, height: 900, hide: 'Ocultar panel' },
  ])(
    'keeps the toolbar on one row, with only the page path shrinking: $locale at $width x $height',
    async ({ locale, width, height, hide }) => {
      await withRig(BUNDLE, async ({ cmsOrigin, previewOrigin }) => {
        const context = await browserOf().newContext({
          locale,
          viewport: { width, height },
        });
        try {
          const page = await context.newPage();
          await page.goto(`${cmsOrigin}/editor/`);
          await vi.waitFor(() => frameOf(page, previewOrigin), {
            timeout: 30_000,
          });
          // The longest path of the sample site, so the chip has to give way.
          await frameOf(page, previewOrigin).evaluate(() => {
            location.assign('/blog/blog-1');
          });
          await page.locator('.preview-tools .crumb-page').waitFor();
          await page.getByRole('button', { name: hide }).waitFor();
          const row = await page.evaluate(() => {
            const tools = document.querySelector<HTMLElement>('.preview-tools');
            if (tools === null) throw new Error('no toolbar');
            const items = [...tools.children].map((child) => {
              const box = child.getBoundingClientRect();
              return {
                name: child.className,
                top: box.top,
                bottom: box.bottom,
                width: box.width,
                left: box.left,
                right: box.right,
              };
            });
            return {
              tools: tools.getBoundingClientRect().height,
              items,
              pane: document
                .querySelector('.preview-pane')
                ?.getBoundingClientRect().right,
            };
          });
          // One row: every item sits inside the first button's band, and the bar is as tall as a 32 px button.
          expect(row.tools).toBe(32);
          const band = row.items[0];
          if (band === undefined) throw new Error('no first item');
          for (const item of row.items) {
            expect(item.top).toBeGreaterThanOrEqual(band.top);
            expect(item.bottom).toBeLessThanOrEqual(band.bottom);
          }
          // The buttons keep their 32 px, and the path takes what is left, inside the pane.
          const buttons = row.items.filter((item) =>
            item.name.includes('btn-icon'),
          );
          expect(buttons).toHaveLength(4);
          for (const button of buttons) expect(button.width).toBe(32);
          const path = row.items.at(-1);
          expect(path?.name).toBe('preview-page');
          expect(path?.right).toBeLessThanOrEqual((row.pane ?? 0) - 16 + 0.5);
          expect(path?.width).toBeGreaterThan(48);
        } finally {
          await context.close();
        }
      });
    },
    180_000,
  );

  it('shows the name of an icon button in a tooltip on hover and on keyboard focus, and the shortcut on the panel toggle', async () => {
    await withRig(BUNDLE, async ({ cmsOrigin, previewOrigin }) => {
      const context = await browserOf().newContext({
        viewport: { width: 1024, height: 768 },
      });
      try {
        const page = await context.newPage();
        await openPage(page, cmsOrigin, previewOrigin, '/');
        const tip = (name: string) =>
          page.getByRole('button', { name, exact: true }).evaluate((button) => {
            const after = getComputedStyle(button, '::after');
            return { text: after.content, position: after.position };
          });
        // Nothing shows while the pointer and the focus are elsewhere.
        expect((await tip('Reload preview')).text).toBe('none');
        await page.getByRole('button', { name: 'Reload preview' }).hover();
        expect(await tip('Reload preview')).toStrictEqual({
          text: '"Reload preview" / ""',
          position: 'fixed',
        });
        await page.mouse.move(2, 2);
        await expect
          .poll(async () => (await tip('Reload preview')).text)
          .toBe('none');
        // The panel toggle is reached by keyboard, from the width select that follows it.
        await page.getByLabel(/^Width/).focus();
        await page.keyboard.press('Shift+Tab');
        expect(await tip('Hide panel')).toStrictEqual({
          // CSS writes the backslash of the shortcut doubled.
          text: '"Hide panel (Ctrl+\\\\)" / ""',
          position: 'fixed',
        });
      } finally {
        await context.close();
      }
    });
  }, 180_000);

  it.each([
    [1024, 768],
    [320, 800],
  ])(
    'wraps the toolbar without overflow in Spanish at %i px',
    async (width, height) => {
      await withRig(BUNDLE, async ({ cmsOrigin, previewOrigin }) => {
        const context = await browserOf().newContext({
          locale: 'es-ES',
          viewport: { width, height },
        });
        try {
          const page = await context.newPage();
          await page.goto(`${cmsOrigin}/editor/`);
          await vi.waitFor(() => frameOf(page, previewOrigin), {
            timeout: 30_000,
          });
          const frame = frameOf(page, previewOrigin);
          await frame.evaluate(() => {
            location.assign('/blog/blog-1');
          });
          await page.locator('.preview-tools .crumb-page').waitFor();
          await page.getByLabel(/^Ancho/).waitFor();
          await page.getByRole('button', { name: 'Ajustar' }).waitFor();
          const overflow = await page.evaluate(() => {
            const tools = document.querySelector<HTMLElement>('.preview-tools');
            const pane = document.querySelector<HTMLElement>('.preview-pane');
            if (tools === null || pane === null) throw new Error('no toolbar');
            const paneBox = pane.getBoundingClientRect();
            const outside = [...tools.children].filter((child) => {
              const box = child.getBoundingClientRect();
              return box.right > paneBox.right + 0.5 || box.left < paneBox.left;
            });
            return {
              tools: tools.scrollWidth - tools.clientWidth,
              pane: pane.scrollWidth - pane.clientWidth,
              page:
                document.documentElement.scrollWidth -
                document.documentElement.clientWidth,
              outside: outside.map((child) => child.className),
            };
          });
          expect(overflow).toStrictEqual({
            tools: 0,
            pane: 0,
            page: 0,
            outside: [],
          });
        } finally {
          await context.close();
        }
      });
    },
    180_000,
  );
});
