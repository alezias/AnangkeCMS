// Browser. Fit at a narrow window: the frame is scaled down from its top left corner and its box is the scaled size, so the page
// sits inside the pane, from the pane's left edge to its right edge, with no sideways scroll. At 1440 x 900 the same holds, and a
// frame narrower than the pane is drawn at scale 1, never scaled up. The texts are those of cms-editor/src/strings/en.ts; this
// test does not import cms-editor (a cms-server test never does).
import { type Browser, chromium, type Frame, type Page } from 'playwright';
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
  await page
    .locator('footer p[data-level="ok"]')
    .filter({ hasText: /^Page \/ rendered in / })
    .waitFor({ state: 'attached' });
  const frame = frameOf(page, previewOrigin);
  await frame.evaluate((next) => {
    location.assign(next);
  }, path);
  await frame.waitForURL(`**${path}`);
  await page
    .locator('footer p[data-level="ok"]')
    .filter({ hasText: new RegExp(`^Page ${path} rendered in `) })
    .waitFor({ state: 'attached' });
  return frame;
}

/** Waits until the frame is drawn at a scale under `limit` (a scale of 1 draws it at its own width). */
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

/** Waits until the frame is drawn at about `width` px. */
async function waitForDrawnWidth(page: Page, width: number): Promise<void> {
  await page.waitForFunction((expected) => {
    const frame = document.querySelector<HTMLIFrameElement>('#preview');
    return (
      frame !== null &&
      Math.abs(frame.getBoundingClientRect().width - expected) <= 1
    );
  }, width);
}

interface Edges {
  /** The pane's visible area, horizontally: the stage's border box inside its border and scrollbar. */
  readonly paneLeft: number;
  readonly paneRight: number;
  /** The frame as drawn, after its transform. */
  readonly frameLeft: number;
  readonly frameRight: number;
  readonly scale: number;
  readonly scrollWidth: number;
  readonly clientWidth: number;
}

/** The pane's and the frame's horizontal edges, as the browser draws them now. */
function edgesOf(page: Page): Promise<Edges> {
  return page.evaluate(() => {
    const stage = document.querySelector<HTMLElement>('.preview-stage');
    const frame = document.querySelector<HTMLIFrameElement>('#preview');
    if (stage === null || frame === null) throw new Error('no preview stage');
    const pane = stage.getBoundingClientRect();
    const paneLeft = pane.left + stage.clientLeft;
    const drawn = frame.getBoundingClientRect();
    return {
      paneLeft,
      paneRight: paneLeft + stage.clientWidth,
      frameLeft: drawn.left,
      frameRight: drawn.right,
      scale: drawn.width / frame.offsetWidth,
      scrollWidth: stage.scrollWidth,
      clientWidth: stage.clientWidth,
    };
  });
}

describe('the Fit frame in a pane narrower than the page', () => {
  it('draws the scaled page from the pane left edge to its right edge at 1024 x 768', async () => {
    await withRig(BUNDLE, async ({ cmsOrigin, previewOrigin }) => {
      const context = await browserOf().newContext({
        viewport: { width: 1024, height: 768 },
      });
      try {
        const page = await context.newPage();
        await openPage(page, cmsOrigin, previewOrigin, '/');
        await waitForScaleUnder(page, 1);
        const edges = await edgesOf(page);
        expect(edges.scale).toBeLessThan(1);
        expect(Math.abs(edges.frameLeft - edges.paneLeft)).toBeLessThanOrEqual(
          1,
        );
        expect(edges.frameRight).toBeLessThanOrEqual(edges.paneRight + 0.5);
        expect(
          Math.abs(edges.frameRight - edges.paneRight),
        ).toBeLessThanOrEqual(1);
        expect(edges.scrollWidth).toBeLessThanOrEqual(edges.clientWidth);
      } finally {
        await context.close();
      }
    });
  }, 180_000);

  it('keeps the scaled page inside the pane at 1440 x 900, and draws a tablet frame at scale 1 when the pane is wider', async () => {
    await withRig(BUNDLE, async ({ cmsOrigin, previewOrigin }) => {
      const context = await browserOf().newContext({
        viewport: { width: 1440, height: 900 },
      });
      try {
        const page = await context.newPage();
        await openPage(page, cmsOrigin, previewOrigin, '/');
        await waitForScaleUnder(page, 1);
        const desktop = await edgesOf(page);
        expect(desktop.scale).toBeLessThan(1);
        expect(
          Math.abs(desktop.frameLeft - desktop.paneLeft),
        ).toBeLessThanOrEqual(1);
        expect(desktop.frameRight).toBeLessThanOrEqual(desktop.paneRight + 0.5);
        expect(
          Math.abs(desktop.frameRight - desktop.paneRight),
        ).toBeLessThanOrEqual(1);
        expect(desktop.scrollWidth).toBeLessThanOrEqual(desktop.clientWidth);

        await page.getByLabel(/^Width/).selectOption('tablet');
        await waitForDrawnWidth(page, 768);
        const tablet = await edgesOf(page);
        expect(tablet.paneRight - tablet.paneLeft).toBeGreaterThan(768);
        expect(tablet.scale).toBe(1);
        expect(tablet.frameLeft).toBeGreaterThanOrEqual(tablet.paneLeft - 0.5);
        expect(tablet.frameRight).toBeLessThanOrEqual(tablet.paneRight + 0.5);
        expect(tablet.scrollWidth).toBeLessThanOrEqual(tablet.clientWidth);
      } finally {
        await context.close();
      }
    });
  }, 180_000);
});
