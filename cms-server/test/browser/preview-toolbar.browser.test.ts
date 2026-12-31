// Browser. The preview toolbar of the editor: the width select and Fit scale the frame (a transform from the top left, the same
// iframe element), the Edit or Browse choice survives a reload and a page change, a click in Edit opens its field, Show in
// preview works through a scaled frame, hiding the panel refits the frame, and in Spanish the toolbar holds its width. The texts are those of cms-editor/src/strings/en.ts and
// es.ts; this test does not import cms-editor (a cms-server test never does).
import {
  type Browser,
  type BrowserContext,
  chromium,
  type Frame,
  type Page,
} from 'playwright';
import { afterAll, beforeAll, describe, expect, inject, it, vi } from 'vitest';
import { chooseClicks, waitForChoice } from './clicks-choice.ts';
import { clickInFrame } from './frame-click.ts';
import { renderedAt } from './rendered-at.ts';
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

/** Opens the editor and moves the preview frame to `path`, waiting for its render. */
async function openPage(
  page: Page,
  cmsOrigin: string,
  previewOrigin: string,
  path: string,
): Promise<Frame> {
  await page.goto(`${cmsOrigin}/editor/`);
  await renderedAt(page, '/').waitFor({
    state: 'attached',
  });
  const frame = frameOf(page, previewOrigin);
  await frame.evaluate((next) => {
    location.assign(next);
  }, path);
  await frame.waitForURL(`**${path}`);
  await renderedAt(page, path).waitFor({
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
  /** The stage's scroll area with its padding: what it shows (client) and what it holds (scroll). */
  readonly clientWidth: number;
  readonly clientHeight: number;
  readonly scrollWidth: number;
  readonly scrollHeight: number;
  /** The stage's content box, where the frame is drawn: its client size less the padding of the Edit edge's room. */
  readonly contentWidth: number;
  readonly contentHeight: number;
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
    const room = Number.parseFloat(getComputedStyle(stage).paddingLeft);
    return {
      clientWidth: stage.clientWidth,
      clientHeight: stage.clientHeight,
      scrollWidth: stage.scrollWidth,
      scrollHeight: stage.scrollHeight,
      contentWidth: stage.clientWidth - 2 * room,
      contentHeight: stage.clientHeight - 2 * room,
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

interface SeenWidth {
  /** The width of the page's viewport, as the page inside the frame reads it. */
  readonly innerWidth: number;
  /** A `min-width` query at that width holds. */
  readonly atWidth: boolean;
  /** The same query one pixel wider does not hold, so the width is exact. */
  readonly pastWidth: boolean;
}

/** The viewport width of the page in the frame, and whether a `min-width` query at that width holds exactly there. */
function widthSeenBy(frame: Frame, width: number): Promise<SeenWidth> {
  return frame.evaluate(
    (px: number): SeenWidth => ({
      innerWidth: window.innerWidth,
      atWidth: matchMedia(`(min-width: ${px}px)`).matches,
      pastWidth: matchMedia(`(min-width: ${px + 1}px)`).matches,
    }),
    width,
  );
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

interface Rectangle {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}

/** The Edit edge and the box it goes round, as drawn now. The stage is the area the edge may be seen in. */
interface EdgeView {
  readonly offset: string;
  readonly width: number;
  readonly box: Rectangle;
  readonly frame: Rectangle;
  readonly stage: Rectangle;
  readonly tools: Rectangle;
  readonly sideways: boolean;
}

function edgeOf(page: Page): Promise<EdgeView> {
  return page.evaluate(() => {
    const box = document.querySelector<HTMLElement>('.preview-box');
    const stage = document.querySelector<HTMLElement>('.preview-stage');
    const frame = document.querySelector<HTMLIFrameElement>('#preview');
    const tools = document.querySelector<HTMLElement>('.preview-tools');
    if (box === null || stage === null || frame === null || tools === null)
      throw new Error('no preview stage');
    const edge = getComputedStyle(box, '::after');
    const rect = (element: Element) => {
      const area = element.getBoundingClientRect();
      return {
        left: area.left,
        top: area.top,
        right: area.right,
        bottom: area.bottom,
      };
    };
    return {
      offset: edge.outlineOffset,
      width: Number.parseFloat(edge.outlineWidth),
      box: rect(box),
      frame: rect(frame),
      stage: rect(stage),
      tools: rect(tools),
      sideways: stage.scrollWidth > stage.clientWidth,
    };
  });
}

/** Whether `inner` lies inside `outer`, with half a pixel of rounding. */
function insideOf(outer: Rectangle, inner: Rectangle): boolean {
  return (
    inner.left >= outer.left - 0.5 &&
    inner.top >= outer.top - 0.5 &&
    inner.right <= outer.right + 0.5 &&
    inner.bottom <= outer.bottom + 0.5
  );
}

/** The WCAG contrast ratio of two colours written as `rgb(r, g, b)`: from 1 to 21. */
function contrastOf(first: string, second: string): number {
  const luminance = (css: string): number => {
    const [red = 0, green = 0, blue = 0] = (css.match(/\d+(?:\.\d+)?/g) ?? [])
      .slice(0, 3)
      .map(Number);
    const [r, g, b] = [red, green, blue].map((channel) => {
      const value = channel / 255;
      return value <= 0.03928
        ? value / 12.92
        : ((value + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * (r ?? 0) + 0.7152 * (g ?? 0) + 0.0722 * (b ?? 0);
  };
  const [lighter, darker] = [luminance(first), luminance(second)].sort(
    (a, b) => b - a,
  );
  return ((lighter ?? 0) + 0.05) / ((darker ?? 0) + 0.05);
}

/** The bubble of a button's tooltip, in the window. The pseudo-element is not in the page's own tree, so the browser's
 *  protocol is asked for its box. */
async function bubbleBox(
  page: Page,
  name: string,
): Promise<{ left: number; top: number; width: number }> {
  const cdp = await page.context().newCDPSession(page);
  const { result } = await cdp.send('Runtime.evaluate', {
    expression: `document.querySelector('button[data-tip="${name}"]')`,
  });
  const { node } = await cdp.send('DOM.describeNode', {
    objectId: result.objectId ?? '',
  });
  const after = node.pseudoElements?.find(
    (item) => item.pseudoType === 'after',
  );
  if (after === undefined) throw new Error('no tooltip');
  await cdp.send('DOM.getDocument');
  const { nodeIds } = await cdp.send('DOM.pushNodesByBackendIdsToFrontend', {
    backendNodeIds: [after.backendNodeId],
  });
  const { model } = await cdp.send('DOM.getBoxModel', {
    nodeId: nodeIds[0] ?? 0,
  });
  const [left = 0, top = 0, right = 0] = model.border;
  return { left, top, width: right - left };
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
          Math.abs(geometry.frameWidth - geometry.contentWidth),
        ).toBeLessThanOrEqual(1);
        expect(
          Math.abs(geometry.frameHeight - geometry.contentHeight),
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
          Math.abs(real.frameHeight - real.contentHeight),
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

  it('gives the page inside the frame the width of each size, scaled by Fit or not, so a breakpoint at that width holds', async () => {
    await withRig(BUNDLE, async ({ cmsOrigin, previewOrigin }) => {
      const context = await browserOf().newContext({
        viewport: { width: 1100, height: 800 },
      });
      try {
        const page = await context.newPage();
        const frame = await openPage(page, cmsOrigin, previewOrigin, '/');
        await waitForScaleUnder(page, 1);
        for (const [choice, width] of [
          ['desktop', 1024],
          ['tablet', 768],
          ['mobile', 390],
        ] as const) {
          await page.getByLabel(/^Width/).selectOption(choice);
          await page.waitForFunction(
            (expected) =>
              document.querySelector<HTMLIFrameElement>('#preview')
                ?.offsetWidth === expected,
            width,
          );
          // Fit is on by default: the frame is drawn scaled, and the page inside keeps the width of the size.
          await page
            .getByRole('button', { name: 'Fit', pressed: true })
            .waitFor();
          expect(await widthSeenBy(frame, width)).toStrictEqual({
            innerWidth: width,
            atWidth: true,
            pastWidth: false,
          });

          await page
            .getByRole('button', { name: 'Fit', pressed: true })
            .click();
          await page
            .getByRole('button', { name: 'Fit', pressed: false })
            .waitFor();
          await waitForDrawnWidth(page, width);
          expect(await widthSeenBy(frame, width)).toStrictEqual({
            innerWidth: width,
            atWidth: true,
            pastWidth: false,
          });

          await page
            .getByRole('button', { name: 'Fit', pressed: false })
            .click();
          await page
            .getByRole('button', { name: 'Fit', pressed: true })
            .waitFor();
        }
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

  it('opens the right field on a click in Edit, which a first visit starts in, and scrolls to the element on Show in preview, in a scaled frame', async () => {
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

        // A first visit has no stored choice, so the page opens in Edit: a click in the page needs no step before it.
        await waitForChoice(page, 'Edit');
        await clickInFrame(page, frame.locator('article h1'));
        await page.locator(`section.form[data-document="${POST}"]`).waitFor();
        await page.waitForFunction(
          () => document.activeElement?.id === 'field-title',
        );
        expect(await page.locator('#field-title').inputValue()).toBe(TITLE);

        // Show in preview scrolls the frame's page to the element, and the element shows inside what the stage shows.
        // The page starts at its end, with the element above the view: an element already in the comfortable part would not move.
        const start = await frame.evaluate(() => {
          window.scrollTo({
            top: document.documentElement.scrollHeight,
            behavior: 'instant',
          });
          return {
            scrollY: window.scrollY,
            bottom: document
              .querySelector('.content p')
              ?.getBoundingClientRect().bottom,
          };
        });
        expect(start.bottom).toBeLessThan(0);
        const bodyRow = fieldRowOf(page, /^Content/);
        await bodyRow
          .getByRole('button', { name: 'Show in preview' })
          .waitFor();
        await bodyRow.getByRole('button', { name: 'Show in preview' }).click();
        await waitInViewport(frame, '.content p');
        expect(await frame.evaluate(() => window.scrollY)).toBeLessThan(
          start.scrollY,
        );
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
          Math.abs(shown.frameWidth - shown.contentWidth),
        ).toBeLessThanOrEqual(1);
      } finally {
        await context.close();
      }
    });
  }, 180_000);

  it.each([
    { locale: 'en-US', width: 1024, height: 768, hide: 'Hide panel', rows: 72 },
    { locale: 'en-US', width: 1440, height: 900, hide: 'Hide panel', rows: 32 },
    {
      locale: 'es-ES',
      width: 1024,
      height: 768,
      hide: 'Ocultar panel',
      rows: 72,
    },
    {
      locale: 'es-ES',
      width: 1440,
      height: 900,
      hide: 'Ocultar panel',
      rows: 32,
    },
  ])(
    'keeps the tools on one row, and gives the address group its own row only where it does not fit: $locale at $width x $height',
    async ({ locale, width, height, hide, rows }) => {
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
          // The longest path of the sample site.
          await frameOf(page, previewOrigin).evaluate(() => {
            location.assign('/blog/blog-1');
          });
          await page
            .locator('.page-trail .trail-current', { hasText: 'blog-1' })
            .waitFor();
          await page.getByRole('button', { name: hide }).waitFor();
          const row = await page.evaluate(() => {
            const tools = document.querySelector<HTMLElement>('.preview-tools');
            if (tools === null) throw new Error('no toolbar');
            const boxes = (selector: string) =>
              [...tools.querySelectorAll(selector)].map((child) =>
                child.getBoundingClientRect(),
              );
            const bands = (selector: string) =>
              new Set(
                boxes(selector).map((box) =>
                  Math.round(box.y + box.height / 2),
                ),
              ).size;
            return {
              height: tools.getBoundingClientRect().height,
              toolRows: bands('.preview-controls > *'),
              buttons: boxes('.btn-icon').map((box) => box.width),
              right: boxes('.preview-nav')[0]?.right,
              pane: document
                .querySelector('.preview-pane')
                ?.getBoundingClientRect().right,
            };
          });
          expect(row.height).toBe(rows);
          expect(row.toolRows).toBe(1);
          // The buttons keep their 32 px, and the group ends inside the pane.
          expect(row.buttons).toStrictEqual([32, 32, 32, 32]);
          expect(row.right).toBeLessThanOrEqual((row.pane ?? 0) - 16 + 0.5);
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

  it('keeps a tooltip at its button in the one-column layout with the page scrolled', async () => {
    await withRig(BUNDLE, async ({ cmsOrigin, previewOrigin }) => {
      const context = await browserOf().newContext({
        viewport: { width: 800, height: 600 },
      });
      try {
        const page = await context.newPage();
        await openPage(page, cmsOrigin, previewOrigin, '/');
        const button = page.getByRole('button', { name: 'Reload preview' });
        await button.evaluate((element) =>
          element.scrollIntoView({ block: 'center' }),
        );
        await button.hover();
        expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(100);
        const at = await button.boundingBox();
        const bubble = await bubbleBox(page, 'Reload preview');
        if (at === null) throw new Error('no button box');
        // Centred on the button, and just under its top edge by the tooltip's own offset.
        expect(
          Math.abs(bubble.left + bubble.width / 2 - (at.x + at.width / 2)),
        ).toBeLessThanOrEqual(2);
        expect(bubble.top - at.y).toBeGreaterThan(at.height - 8);
        expect(bubble.top - at.y).toBeLessThan(at.height + 24);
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
          await page
            .locator('.page-trail .trail-current', { hasText: 'blog-1' })
            .waitFor();
          await page.getByLabel(/^Ancho/).waitFor();
          await page.getByRole('button', { name: 'Ajustar' }).waitFor();
          const overflow = await page.evaluate(() => {
            const tools = document.querySelector<HTMLElement>('.preview-tools');
            const pane = document.querySelector<HTMLElement>('.preview-pane');
            if (tools === null || pane === null) throw new Error('no toolbar');
            const paneBox = pane.getBoundingClientRect();
            const outside = [
              ...tools.querySelectorAll('.preview-controls > *, .preview-nav'),
            ].filter((child) => {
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

  it('in Browse, a link in the page navigates and the list follows each page, the focus stays on the choice, and a reload keeps Browse', async () => {
    await withRig(BUNDLE, async ({ cmsOrigin, previewOrigin }) => {
      const context = await browserOf().newContext({
        viewport: { width: 1100, height: 800 },
      });
      try {
        const page = await context.newPage();
        await openPage(page, cmsOrigin, previewOrigin, '/');
        await waitForScaleUnder(page, 1);
        // The choice works from the keyboard: Edit has the focus, and the arrow key selects Browse and keeps the focus on it.
        await page.getByRole('radio', { name: 'Edit', exact: true }).focus();
        await page.keyboard.press('ArrowRight');
        await waitForChoice(page, 'Browse');
        expect(
          await page.evaluate(
            () => document.activeElement?.closest('label')?.textContent,
          ),
        ).toBe('Browse');

        await clickInFrame(
          page,
          frameOf(page, previewOrigin)
            .locator('a[href="/blog"]:visible')
            .first(),
        );
        await renderedAt(page, '/blog').waitFor({
          state: 'attached',
        });
        await page
          .locator('aside li[data-key="blog/blog-2"]')
          .waitFor({ state: 'attached' });
        expect(
          await frameOf(page, previewOrigin).evaluate(() => window.scrollY),
        ).toBe(0);

        // A page change with the focus on the choice moves the focus neither to the list nor into the preview.
        await page.getByRole('radio', { name: 'Browse', exact: true }).focus();
        await frameOf(page, previewOrigin).evaluate(() => {
          location.assign('/blog/blog-1');
        });
        await renderedAt(page, '/blog/blog-1').waitFor({
          state: 'attached',
        });
        await page
          .locator(`aside li[data-key="${POST}"]`)
          .first()
          .waitFor({ state: 'attached' });
        expect(
          await page.evaluate(
            () => document.activeElement?.closest('label')?.textContent,
          ),
        ).toBe('Browse');
        expect(
          await frameOf(page, previewOrigin).evaluate(() => window.scrollY),
        ).toBe(0);

        await page.reload();
        await page.locator('.preview-clicks').waitFor();
        await waitForChoice(page, 'Browse');
        expect(
          await page.locator('.preview-box').getAttribute('data-clicks'),
        ).toBe('browse');
      } finally {
        await context.close();
      }
    });
  }, 180_000);

  it('draws the frame in the same box in Edit and in Browse, and draws the Edit edge only in Edit', async () => {
    await withRig(BUNDLE, async ({ cmsOrigin, previewOrigin }) => {
      const context = await browserOf().newContext({
        viewport: { width: 1100, height: 800 },
      });
      try {
        const page = await context.newPage();
        await openPage(page, cmsOrigin, previewOrigin, '/');
        await waitForScaleUnder(page, 1);
        const drawn = () =>
          page.evaluate(() => {
            const box = document.querySelector<HTMLElement>('.preview-box');
            const iframe =
              document.querySelector<HTMLIFrameElement>('#preview');
            if (box === null || iframe === null) throw new Error('no frame');
            const rect = (element: Element) => {
              const area = element.getBoundingClientRect();
              return [area.left, area.top, area.width, area.height];
            };
            return {
              clicks: box.dataset.clicks,
              edge: getComputedStyle(box, '::after').outlineStyle,
              box: rect(box),
              frame: rect(iframe),
            };
          });
        const edit = await drawn();
        expect(edit.clicks).toBe('edit');
        expect(edit.edge).toBe('solid');

        await chooseClicks(page, 'Browse');
        const browse = await drawn();
        expect(browse.clicks).toBe('browse');
        expect(browse.edge).toBe('none');
        expect(browse.box).toStrictEqual(edit.box);
        expect(browse.frame).toStrictEqual(edit.frame);
      } finally {
        await context.close();
      }
    });
  }, 180_000);

  it('draws the Edit edge outside the frame, in the stage, at a fit scale and with Fit off at both ends of the scroll', async () => {
    await withRig(BUNDLE, async ({ cmsOrigin, previewOrigin }) => {
      const context = await browserOf().newContext({
        viewport: { width: 1100, height: 800 },
      });
      try {
        const page = await context.newPage();
        await openPage(page, cmsOrigin, previewOrigin, '/');
        await waitForScaleUnder(page, 1);
        const fitted = await edgeOf(page);
        expect(fitted.offset).toBe('0px');
        expect(fitted.width).toBe(5);
        expect(insideOf(fitted.box, fitted.frame)).toBe(true);
        // The edge sits the pane's gap of 8 px below the toolbar; the page is 5 px further in.
        expect(fitted.box.top - fitted.width - fitted.tools.bottom).toBeCloseTo(
          8,
          0,
        );
        expect(fitted.frame.top - fitted.tools.bottom).toBeCloseTo(13, 0);
        expect(
          insideOf(fitted.stage, {
            left: fitted.box.left - fitted.width,
            top: fitted.box.top - fitted.width,
            right: fitted.box.right + fitted.width,
            bottom: fitted.box.bottom + fitted.width,
          }),
        ).toBe(true);

        await page.getByRole('button', { name: 'Fit', pressed: true }).click();
        await waitForDrawnWidth(page, 1024);
        // At the top left the edge's left and top sides are in view; at the bottom right its right and bottom sides are.
        for (const [to, sides] of [
          [0, 'top left'],
          [Number.MAX_SAFE_INTEGER, 'bottom right'],
        ] as const) {
          await page.evaluate((position) => {
            const stage = document.querySelector<HTMLElement>('.preview-stage');
            if (stage === null) throw new Error('no preview stage');
            stage.scrollLeft = position;
            stage.scrollTop = position;
          }, to);
          const real = await edgeOf(page);
          const edge = {
            left: real.box.left - real.width,
            top: real.box.top - real.width,
            right: real.box.right + real.width,
            bottom: real.box.bottom + real.width,
          };
          expect(real.sideways, `scrolled to ${sides}: sideways`).toBe(true);
          expect(insideOf(real.box, real.frame), `scrolled to ${sides}`).toBe(
            true,
          );
          if (to === 0)
            expect(
              edge.left >= real.stage.left - 0.5 &&
                edge.top >= real.stage.top - 0.5,
              `scrolled to ${sides}: edge in view`,
            ).toBe(true);
          else
            expect(
              edge.right <= real.stage.right + 0.5 &&
                edge.bottom <= real.stage.bottom + 0.5,
              `scrolled to ${sides}: edge in view`,
            ).toBe(true);
        }
      } finally {
        await context.close();
      }
    });
  }, 180_000);

  it.each(['light', 'dark'] as const)(
    'draws the Edit edge in %s with at least 3 to 1 contrast against the stage behind the frame',
    async (scheme) => {
      await withRig(BUNDLE, async ({ cmsOrigin, previewOrigin }) => {
        const context = await browserOf().newContext({
          colorScheme: scheme,
          viewport: { width: 1100, height: 800 },
        });
        try {
          const page = await context.newPage();
          await openPage(page, cmsOrigin, previewOrigin, '/');
          await waitForScaleUnder(page, 1);
          const colours = await page.evaluate(() => {
            const box = document.querySelector<HTMLElement>('.preview-box');
            if (box === null) throw new Error('no frame box');
            let behind: Element | null = box.parentElement;
            while (
              behind !== null &&
              getComputedStyle(behind).backgroundColor === 'rgba(0, 0, 0, 0)'
            )
              behind = behind.parentElement;
            if (behind === null) throw new Error('no background behind');
            const edge = getComputedStyle(box, '::after');
            return {
              edge: edge.outlineColor,
              outline: edge.outlineStyle,
              behind: getComputedStyle(behind).backgroundColor,
            };
          });
          // An opaque colour: a transparent edge would have no contrast to measure.
          expect(colours.outline).toBe('solid');
          expect(colours.edge).toMatch(/^rgb\(/);
          expect(
            contrastOf(colours.edge, colours.behind),
          ).toBeGreaterThanOrEqual(3);
        } finally {
          await context.close();
        }
      });
    },
    180_000,
  );

  it('fills only the chosen segment when the system replaces the colours', async () => {
    await withRig(BUNDLE, async ({ cmsOrigin, previewOrigin }) => {
      const context = await browserOf().newContext({
        viewport: { width: 1100, height: 800 },
        forcedColors: 'active',
      });
      try {
        const page = await context.newPage();
        await openPage(page, cmsOrigin, previewOrigin, '/');
        const fills = () =>
          page.evaluate(() => {
            const probe = document.createElement('div');
            probe.style.cssText =
              'forced-color-adjust: none; background: Highlight';
            document.body.append(probe);
            const highlight = getComputedStyle(probe).backgroundColor;
            probe.remove();
            return [...document.querySelectorAll('.preview-clicks-option')].map(
              (segment) =>
                getComputedStyle(segment).backgroundColor === highlight,
            );
          });
        expect(await fills()).toStrictEqual([true, false]);
        await chooseClicks(page, 'Browse');
        await expect.poll(fills).toStrictEqual([false, true]);
      } finally {
        await context.close();
      }
    });
  }, 180_000);

  it('makes each segment of the choice 44 px high on a coarse pointer, and keeps the fine toolbar at 32 px', async () => {
    await withRig(BUNDLE, async ({ cmsOrigin, previewOrigin }) => {
      const measureWith = async (
        options: NonNullable<Parameters<Browser['newContext']>[0]>,
      ) => {
        const context = await browserOf().newContext({
          viewport: { width: 1100, height: 800 },
          ...options,
        });
        try {
          const page = await context.newPage();
          await openPage(page, cmsOrigin, previewOrigin, '/');
          return await page.evaluate(() => {
            const heightOf = (selector: string) => {
              const element = document.querySelector(selector);
              if (element === null) throw new Error(`no ${selector}`);
              return element.getBoundingClientRect().height;
            };
            return {
              coarse: matchMedia('(pointer: coarse)').matches,
              segments: [
                ...document.querySelectorAll<HTMLElement>(
                  '.preview-clicks-option',
                ),
              ].map((segment) => segment.getBoundingClientRect().height),
              toolbar: heightOf('.preview-tools'),
            };
          });
        } finally {
          await context.close();
        }
      };
      const fine = await measureWith({});
      expect(fine).toStrictEqual({
        coarse: false,
        segments: [28, 28],
        toolbar: 32,
      });
      const coarse = await measureWith({ hasTouch: true });
      expect(coarse.coarse).toBe(true);
      expect(coarse.segments).toStrictEqual([44, 44]);
    });
  }, 180_000);
});
