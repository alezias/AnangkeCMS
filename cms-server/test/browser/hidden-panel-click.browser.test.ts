// Browser. With the panel hidden, a click in the preview that opens something shows the panel, with the focus on what was
// opened and the clicked element still in view. A click that opens nothing, and a click in Browse, leave the panel hidden.
// The texts are the English ones of cms-editor/src/strings/en.ts; this test does not import cms-editor.
import { type Browser, chromium, type Frame, type Page } from 'playwright';
import { expect as browserExpect } from 'playwright/test';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { chooseClicks, waitForChoice } from './clicks-choice.ts';
import { clickInFrame } from './frame-click.ts';
import { renderedAt } from './rendered-at.ts';
import { withRig } from './rig.ts';

const BUNDLE = inject('bundleDir');
const HOMEPAGE = 'homepage/-index';
const STORED = 'avc:v1:panel-hidden';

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

/** Runs `check` on the editor at the home page, once the positions of the page's fields are known and the panel is hidden. */
async function onHiddenPanel(
  check: (page: Page, frame: Frame) => Promise<void>,
): Promise<void> {
  await withRig(BUNDLE, async ({ cmsOrigin, previewOrigin }) => {
    if (browser === undefined) throw new Error('Chromium did not start');
    const context = await browser.newContext({
      viewport: { width: 1440, height: 900 },
    });
    try {
      const page = await context.newPage();
      await page.goto(`${cmsOrigin}/editor/`);
      await renderedAt(page, '/').waitFor({ state: 'attached' });
      await waitForChoice(page, 'Edit');
      const frame = page
        .frames()
        .find((item) => item.url().startsWith(previewOrigin));
      if (frame === undefined) throw new Error('no preview frame');
      await hidePanel(page);
      await check(page, frame);
    } finally {
      await context.close();
    }
  });
}

async function hidePanel(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Hide panel' }).click();
  await browserExpect(page.locator('#editor-pane')).toBeHidden();
}

const stored = (page: Page): Promise<string | null> =>
  page.evaluate((key) => localStorage.getItem(key), STORED);

/** Whether the middle of a preview element is drawn inside the part of the preview's pane that shows. */
async function inView(
  page: Page,
  frame: Frame,
  selector: string,
): Promise<boolean> {
  const inside = await frame
    .locator(selector)
    .first()
    .evaluate((element) => {
      const box = element.getBoundingClientRect();
      return { x: box.left + box.width / 2, y: box.top + box.height / 2 };
    });
  return page.evaluate(({ x, y }) => {
    const iframe = document.querySelector<HTMLIFrameElement>('#preview');
    const stage = document.querySelector('.preview-stage');
    if (iframe === null || stage === null) throw new Error('no preview');
    const frameBox = iframe.getBoundingClientRect();
    const shown = stage.getBoundingClientRect();
    const scale = frameBox.width / iframe.offsetWidth;
    const atX = frameBox.left + x * scale;
    const atY = frameBox.top + y * scale;
    return (
      atX >= shown.left &&
      atX <= shown.right &&
      atY >= shown.top &&
      atY <= shown.bottom
    );
  }, inside);
}

describe('a click in the preview with the panel hidden', () => {
  it('shows the panel with the field focused and in view, and remembers it', async () => {
    await onHiddenPanel(async (page, frame) => {
      const selector = 'header a[href="/pricing"]';
      await clickInFrame(page, frame.locator(selector).first());
      const name = page.locator('#field-main-2-name');
      await browserExpect(name).toBeFocused();
      await browserExpect(name).toBeInViewport();
      await browserExpect(
        page.getByRole('button', { name: 'Hide panel' }),
      ).toBeVisible();
      await expect.poll(() => inView(page, frame, selector)).toBe(true);
      expect(await stored(page)).toBe('false');

      await page.reload();
      await renderedAt(page, '/').waitFor({ state: 'attached' });
      await browserExpect(page.locator('#editor-pane')).toBeVisible();
    });
  }, 240_000);

  it('keeps a clicked element at the edge in view when the preview gets narrower without Fit', async () => {
    await onHiddenPanel(async (page, frame) => {
      // Narrow enough that the panel takes part of the frame's fixed width out of the pane.
      await page.setViewportSize({ width: 1280, height: 900 });
      await page.getByRole('button', { name: 'Fit' }).click();
      // The last link of the header's menu, the one furthest right.
      const selector = 'header a[data-at-edge]';
      await frame.locator('header a').evaluateAll((links) => {
        const rightOf = (link: Element) => link.getBoundingClientRect().right;
        const shown = links.filter((link) => rightOf(link) > 0);
        shown.sort((a, b) => rightOf(b) - rightOf(a));
        shown[0]?.setAttribute('data-at-edge', '');
      });
      await expect.poll(() => inView(page, frame, selector)).toBe(true);
      await clickInFrame(page, frame.locator(selector));
      await browserExpect(page.locator('#editor-pane')).toBeVisible();
      await expect.poll(() => inView(page, frame, selector)).toBe(true);
    });
  }, 240_000);

  it('shows the panel at the top of a document, with the focus on its heading', async () => {
    await onHiddenPanel(async (page, frame) => {
      const link = frame.locator('header a[href="/pricing"]').first();
      await link.evaluate(
        (element, mark) => element.setAttribute('data-cms', mark),
        HOMEPAGE,
      );
      await clickInFrame(page, link);
      const form = page.locator(`section.form[data-document="${HOMEPAGE}"]`);
      await browserExpect(form).toBeVisible();
      await browserExpect(
        form.locator('[data-document-heading]'),
      ).toBeFocused();
      await expect
        .poll(() =>
          page.locator('.pane-scroll').evaluate((pane) => pane.scrollTop),
        )
        .toBe(0);

      // The same document again, scrolled away and hidden: its top comes back, with the focus.
      await page.locator('.pane-scroll').evaluate((pane) => {
        pane.scrollTop = pane.scrollHeight;
      });
      await hidePanel(page);
      await clickInFrame(page, link);
      await browserExpect(
        form.locator('[data-document-heading]'),
      ).toBeFocused();
      await browserExpect(
        form.locator('[data-document-heading]'),
      ).toBeInViewport();
    });
  }, 240_000);

  it('leaves the panel hidden for a click that opens nothing, and in Browse', async () => {
    await onHiddenPanel(async (page, frame) => {
      await frame.evaluate(() => {
        const added = document.createElement('img');
        added.id = 'decoration';
        added.src = '/images/banner-art.png';
        added.width = 300;
        document.body.append(added);
      });
      await clickInFrame(page, frame.locator('#decoration'));
      await browserExpect(page.locator('.click-note')).toHaveText(
        'Not editable',
      );
      await browserExpect(page.locator('#editor-pane')).toBeHidden();

      await chooseClicks(page, 'Browse');
      await clickInFrame(
        page,
        frame.locator('header a[href="/pricing"]').first(),
      );
      await renderedAt(page, '/pricing').waitFor({ state: 'attached' });
      await browserExpect(page.locator('#editor-pane')).toBeHidden();
      expect(await stored(page)).toBe('true');
    });
  }, 240_000);

  it('shows the panel on the answer of the bubble, not on its question', async () => {
    await onHiddenPanel(async (page, frame) => {
      await frame.evaluate(() => location.assign('/landing/product'));
      await renderedAt(page, '/landing/product').waitFor({ state: 'attached' });
      const name = frame.locator('.testimonial strong').first();
      await name.scrollIntoViewIfNeeded();
      await clickInFrame(page, name);
      const choices = page.locator('.item-choices button');
      await browserExpect(choices.first()).toBeVisible();
      await browserExpect(page.locator('#editor-pane')).toBeHidden();

      await choices.first().click();
      await browserExpect(page.locator('#editor-pane')).toBeVisible();
      await browserExpect(page.locator('section.form :focus')).toHaveCount(1);
    });
  }, 240_000);
});
