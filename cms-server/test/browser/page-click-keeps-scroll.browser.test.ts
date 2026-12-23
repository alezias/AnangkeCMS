// Browser. A click on the page never moves the page: the form brings the field into the band from 15 % to 75 % of its
// height, and sends no scroll request back to the preview. The texts are the English ones of cms-editor/src/strings/en.ts;
// this test does not import cms-editor.
import {
  type Browser,
  type BrowserContext,
  chromium,
  type Frame,
  type Page,
} from 'playwright';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { clickInFrame } from './frame-click.ts';
import { withRig } from './rig.ts';

const BUNDLE = inject('bundleDir');
const POST = '/blog/blog-1';
/** A landing page whose services block holds a long text above a short button link, in each of its closed rows. */
const LONG_PAGE = '/landing/long';
const TOLERANCE = 3;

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

function frameOf(page: Page, previewOrigin: string): Frame {
  const frame = page
    .frames()
    .find((item) => item.url().startsWith(previewOrigin));
  if (frame === undefined) throw new Error('no preview frame');
  return frame;
}

/** Opens the editor on the post page and turns Click to edit on. It waits for the preview's list of the page's fields:
 *  before the preview knows where they are, a click only looks for its text, and two posts have the same title. */
async function openClickToEdit(
  page: Page,
  cmsOrigin: string,
  previewOrigin: string,
  path = POST,
): Promise<Frame> {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.addInitScript(() => {
    const store = window as unknown as { shownPages: unknown[] };
    store.shownPages = [];
    window.addEventListener('message', (event) => {
      const data = event.data as { type?: unknown; path?: unknown } | null;
      if (data?.type === 'preview:shown') store.shownPages.push(data.path);
    });
  });
  await page.goto(`${cmsOrigin}/editor/`);
  const status = (text: RegExp) =>
    page.locator('footer p[data-level="ok"]').filter({ hasText: text });
  await status(/^Page \/ rendered in /).waitFor({ state: 'attached' });
  const frame = frameOf(page, previewOrigin);
  await frame.evaluate((next) => {
    location.assign(next);
  }, path);
  await frame.waitForURL(`**${path}`);
  await status(new RegExp(`^Page ${path} rendered in `)).waitFor({
    state: 'attached',
  });
  await page.waitForFunction(
    (shown) =>
      (window as unknown as { shownPages: unknown[] }).shownPages.includes(
        shown,
      ),
    path,
  );
  await page.getByRole('button', { name: 'Click to edit' }).click();
  await page
    .getByRole('button', { name: 'Click to edit', pressed: true })
    .waitFor();
  return frame;
}

/** Records the scroll requests the editor sends to the preview. */
async function watchScrollTo(frame: Frame): Promise<void> {
  await frame.evaluate(() => {
    const store = window as unknown as { scrollRequests: string[] };
    store.scrollRequests = [];
    window.addEventListener('message', (event) => {
      const data = event.data as { type?: unknown } | null;
      if (data?.type === 'preview:scroll-to') store.scrollRequests.push('sent');
    });
  });
}

function scrollRequestCount(frame: Frame): Promise<number> {
  return frame.evaluate(
    () =>
      (window as unknown as { scrollRequests?: string[] }).scrollRequests
        ?.length ?? 0,
  );
}

/** The distance of an element's top from the preview window's top. */
function topOf(frame: Frame, selector: string, index: number): Promise<number> {
  return frame.evaluate(
    ([query, nth]) =>
      document
        .querySelectorAll(query as string)
        [nth as number]?.getBoundingClientRect().top ?? Number.NaN,
    [selector, index] as const,
  );
}

/** Puts a preview element in the middle of the preview window, so a page that moved shows. */
async function centre(
  frame: Frame,
  selector: string,
  index: number,
): Promise<void> {
  await frame.evaluate(
    ([query, nth]) => {
      const box = document
        .querySelectorAll(query as string)
        [nth as number]?.getBoundingClientRect();
      if (box === undefined) throw new Error('no such element');
      window.scrollBy(0, box.top - window.innerHeight / 2 + box.height / 2);
    },
    [selector, index] as const,
  );
}

interface Landing {
  readonly id: string;
  readonly top: number;
  readonly bottom: number;
  readonly viewTop: number;
  readonly viewHeight: number;
}

/** Waits for a form field to hold focus and reads where its row sits in the form's scrolling pane. */
async function focusedLanding(page: Page, id: RegExp): Promise<Landing> {
  try {
    await page.waitForFunction(
      (source) => new RegExp(source).test(document.activeElement?.id ?? ''),
      id.source,
      { timeout: 8000 },
    );
  } catch (error) {
    const state = await page.evaluate(() => ({
      active: document.activeElement?.id,
      matches: document.querySelector('.click-matches')?.textContent,
      ids: [...document.querySelectorAll('section.form [id]')]
        .map((e) => e.id)
        .slice(0, 30),
    }));
    throw new Error(`${JSON.stringify(state)} ${String(error)}`);
  }
  // The place is read after two frames, so a late change of the form's height would show.
  await page.evaluate(
    () =>
      new Promise<void>((done) => {
        requestAnimationFrame(() => requestAnimationFrame(() => done()));
      }),
  );
  return page.evaluate(() => {
    const active = document.activeElement as HTMLElement;
    const row = active.closest('.field') ?? active;
    let scroller: HTMLElement | null = row.parentElement;
    while (scroller !== null) {
      const overflow = getComputedStyle(scroller).overflowY;
      if (
        (overflow === 'auto' || overflow === 'scroll') &&
        scroller.scrollHeight > scroller.clientHeight
      )
        break;
      scroller = scroller.parentElement;
    }
    const view = scroller?.getBoundingClientRect() ?? {
      top: 0,
      height: window.innerHeight,
    };
    const box = row.getBoundingClientRect();
    return {
      id: active.id,
      top: box.top,
      bottom: box.bottom,
      viewTop: view.top,
      viewHeight: view.height,
    };
  });
}

/** Whether a row sits inside the band from 15 % to 75 % of the view, or has its top at 15 % when taller than the band. */
function expectInBand(landing: Landing): void {
  const bandTop = landing.viewTop + landing.viewHeight * 0.15;
  const bandBottom = landing.viewTop + landing.viewHeight * 0.75;
  if (landing.bottom - landing.top > bandBottom - bandTop) {
    expect(Math.abs(landing.top - bandTop)).toBeLessThanOrEqual(TOLERANCE);
    return;
  }
  expect(landing.top).toBeGreaterThanOrEqual(bandTop - TOLERANCE);
  expect(landing.bottom).toBeLessThanOrEqual(bandBottom + TOLERANCE);
}

describe('a click on the page', () => {
  it('leaves the page where it is and lands the field in the band', async () => {
    await withRig(BUNDLE, async ({ cmsOrigin, previewOrigin }) => {
      const context: BrowserContext = await browserOf().newContext();
      try {
        const page = await context.newPage();
        const frame = await openClickToEdit(page, cmsOrigin, previewOrigin);
        for (const [selector, index, field] of [
          ['article h1', 0, /^field-title$/],
          ['article img', 0, /^field-cover/],
          ['article h1', 0, /^field-title$/],
        ] as const) {
          await centre(frame, selector, index);
          await watchScrollTo(frame);
          const before = await topOf(frame, selector, index);
          await clickInFrame(page, frame.locator(selector).nth(index));
          expectInBand(await focusedLanding(page, field));
          expect(await topOf(frame, selector, index)).toBeCloseTo(before, 0);
          expect(await scrollRequestCount(frame)).toBe(0);
        }
      } finally {
        await context.close();
      }
    });
  }, 180_000);

  it('brings the field into the band when the form was scrolled to the bottom', async () => {
    await withRig(BUNDLE, async ({ cmsOrigin, previewOrigin }) => {
      const context: BrowserContext = await browserOf().newContext();
      try {
        const page = await context.newPage();
        const frame = await openClickToEdit(page, cmsOrigin, previewOrigin);
        await clickInFrame(page, frame.locator('article h1'));
        await focusedLanding(page, /^field-title$/);
        await page.evaluate(() => {
          for (const element of document.querySelectorAll('.pane-scroll'))
            element.scrollTop = element.scrollHeight;
        });
        await frame.evaluate(() => window.scrollTo(0, 0));
        await watchScrollTo(frame);
        const before = await topOf(frame, 'article h1', 0);
        await clickInFrame(page, frame.locator('article h1'));
        expectInBand(await focusedLanding(page, /^field-title$/));
        expect(await topOf(frame, 'article h1', 0)).toBeCloseTo(before, 0);
        expect(await scrollRequestCount(frame)).toBe(0);
      } finally {
        await context.close();
      }
    });
  }, 180_000);

  it('lands a button link in a closed row below a long text, the row opening on the click', async () => {
    await withRig(BUNDLE, async ({ cmsOrigin, previewOrigin }) => {
      const context: BrowserContext = await browserOf().newContext();
      try {
        const page = await context.newPage();
        const frame = await openClickToEdit(
          page,
          cmsOrigin,
          previewOrigin,
          LONG_PAGE,
        );
        await watchScrollTo(frame);
        await clickInFrame(page, frame.getByText('Check it out').first());
        expectInBand(
          await focusedLanding(page, /^field-blocks-2-items-0-button-link$/),
        );
        expect(await scrollRequestCount(frame)).toBe(0);
      } finally {
        await context.close();
      }
    });
  }, 180_000);

  it('does not move the form near its end when the clicked field is in the band already', async () => {
    await withRig(BUNDLE, async ({ cmsOrigin, previewOrigin }) => {
      const context: BrowserContext = await browserOf().newContext();
      try {
        const page = await context.newPage();
        const frame = await openClickToEdit(
          page,
          cmsOrigin,
          previewOrigin,
          LONG_PAGE,
        );
        // Every question of the last block is opened: together their texts are tall enough to shorten the form past its end.
        const questions = frame
          .locator('section:has(.faq-head)')
          .last()
          .locator('.faq-head h4');
        const last = (await questions.count()) - 1;
        for (let item = 0; item <= last; item += 1) {
          await clickInFrame(page, questions.nth(item));
          await focusedLanding(
            page,
            new RegExp(`^field-blocks-42-items-${item}-question$`),
          );
        }
        const question = questions.nth(last);
        const field = new RegExp(`^field-blocks-42-items-${last}-question$`);
        const { id } = await focusedLanding(page, field);
        // The field is put at 20 % of the pane, inside the band, with the end of the form close below.
        const before = await page.evaluate((fieldId) => {
          const pane = document.querySelector<HTMLElement>('.pane-scroll');
          const control = document.getElementById(fieldId);
          if (pane === null || control === null) throw new Error('no field');
          const view = pane.getBoundingClientRect();
          pane.scrollTop +=
            control.getBoundingClientRect().top - view.top - 0.2 * view.height;
          control.blur();
          return pane.scrollTop;
        }, id);
        await clickInFrame(page, question);
        await focusedLanding(page, field);
        const after = await page.evaluate(
          () => document.querySelector('.pane-scroll')?.scrollTop,
        );
        expect(after).toBe(before);
      } finally {
        await context.close();
      }
    });
  }, 180_000);
});
