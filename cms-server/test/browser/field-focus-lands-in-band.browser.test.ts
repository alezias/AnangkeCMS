// Browser. A field focused in the editor brings its element of the preview into the band from 15 % to 75 % of the preview
// window, with the question above a FAQ answer in view. An element already in the band does not move the preview. The page
// is the sample site's long landing page, whose last block is a FAQ. The texts are the English ones of
// cms-editor/src/strings/en.ts; this test does not import cms-editor.
import {
  type Browser,
  type BrowserContext,
  chromium,
  type Frame,
  type Page,
} from 'playwright';
import { afterAll, beforeAll, describe, expect, inject, it, vi } from 'vitest';
import { waitForChoice } from './clicks-choice.ts';
import { clickInFrame } from './frame-click.ts';
import { withRig } from './rig.ts';

const BUNDLE = inject('bundleDir');
const LONG_PAGE = '/landing/long';
/** The answer of the last of the four items of the last FAQ block, which is block 42 of the page. */
const LAST_ANSWER_FIELD = 'field-blocks-42-items-3-answer';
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

/** Opens the editor on the page, which starts in Edit. It waits for the preview's list of the page's fields, so a focus
 *  already has the fields' places. It records the preview's answers to the editor's scroll requests. */
async function openEditor(
  page: Page,
  cmsOrigin: string,
  previewOrigin: string,
  path: string,
): Promise<Frame> {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.addInitScript(() => {
    const store = window as unknown as {
      shownPages: unknown[];
      scrollResults: unknown[];
    };
    store.shownPages = [];
    store.scrollResults = [];
    window.addEventListener('message', (event) => {
      const data = event.data as { type?: unknown; path?: unknown } | null;
      if (data?.type === 'preview:shown') store.shownPages.push(data.path);
      if (data?.type === 'preview:scroll-result')
        store.scrollResults.push(data);
    });
  });
  await page.goto(`${cmsOrigin}/editor/`);
  const status = (text: RegExp) =>
    page.locator('footer p[data-level="ok"]').filter({ hasText: text });
  await status(/^Page \/ rendered in /).waitFor({ state: 'attached' });
  const frame = page
    .frames()
    .find((item) => item.url().startsWith(previewOrigin));
  if (frame === undefined) throw new Error('no preview frame');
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
  await waitForChoice(page, 'Edit');
  return frame;
}

/** Clicks the last answer in the preview. The click opens its row and focuses its field, and then the focus is taken away,
 *  so that a focus of the field from the form asks the preview to scroll. */
async function openLastAnswer(page: Page, frame: Frame): Promise<void> {
  await clickInFrame(page, frame.locator('.faq-body').last());
  await page.waitForFunction(
    (id) => document.activeElement?.id === id,
    LAST_ANSWER_FIELD,
  );
  await page.evaluate(() => {
    (document.activeElement as HTMLElement | null)?.blur();
  });
}

function scrollResultCount(page: Page): Promise<number> {
  return page.evaluate(
    () =>
      (window as unknown as { scrollResults: unknown[] }).scrollResults.length,
  );
}

/** Puts the last element matching a selector in the middle of the preview window, so a page that moves shows. */
async function centreLast(frame: Frame, selector: string): Promise<void> {
  await frame.evaluate((query) => {
    const elements = document.querySelectorAll(query);
    const box = elements[elements.length - 1]?.getBoundingClientRect();
    if (box === undefined) throw new Error('no such element');
    window.scrollBy(0, box.top - window.innerHeight / 2 + box.height / 2);
  }, selector);
}

interface Rows {
  readonly answerTop: number;
  readonly answerBottom: number;
  readonly questionTop: number;
  readonly viewHeight: number;
}

/** Where the last FAQ answer and its question sit in the preview window. */
function rowsOf(frame: Frame): Promise<Rows> {
  return frame.evaluate(() => {
    const answers = document.querySelectorAll('.faq-body');
    const answer = answers[answers.length - 1];
    const question = answer?.parentElement?.querySelector('h4');
    if (answer === undefined || question === null || question === undefined)
      throw new Error('no FAQ answer');
    const box = answer.getBoundingClientRect();
    return {
      answerTop: box.top,
      answerBottom: box.bottom,
      questionTop: question.getBoundingClientRect().top,
      viewHeight: window.innerHeight,
    };
  });
}

/** Whether an answer sits inside the band from 15 % to 75 % of the view, or has its top at 15 % when taller than the band. */
function expectInBand({ answerTop, answerBottom, viewHeight }: Rows): void {
  const bandTop = viewHeight * 0.15;
  const bandBottom = viewHeight * 0.75;
  if (answerBottom - answerTop > bandBottom - bandTop) {
    expect(Math.abs(answerTop - bandTop)).toBeLessThanOrEqual(TOLERANCE);
    return;
  }
  expect(answerTop).toBeGreaterThanOrEqual(bandTop - TOLERANCE);
  expect(answerBottom).toBeLessThanOrEqual(bandBottom + TOLERANCE);
}

describe('a field focused in the editor', () => {
  it('brings the answer of the last FAQ item into the band, with its question in view', async () => {
    await withRig(BUNDLE, async ({ cmsOrigin, previewOrigin }) => {
      const context: BrowserContext = await browserOf().newContext();
      try {
        const page = await context.newPage();
        const frame = await openEditor(
          page,
          cmsOrigin,
          previewOrigin,
          LONG_PAGE,
        );
        await openLastAnswer(page, frame);
        await frame.evaluate(() => window.scrollTo(0, 0));
        await page.locator(`#${LAST_ANSWER_FIELD}`).focus();
        await page.waitForFunction(
          (id) => document.activeElement?.id === id,
          LAST_ANSWER_FIELD,
        );
        await vi.waitFor(
          async () => {
            const rows = await rowsOf(frame);
            expectInBand(rows);
            expect(rows.questionTop).toBeGreaterThanOrEqual(0);
            expect(rows.questionTop).toBeLessThan(rows.viewHeight);
          },
          { timeout: 15_000, interval: 100 },
        );
      } finally {
        await context.close();
      }
    });
  }, 180_000);

  it('does not move the preview when the answer is in the band already', async () => {
    await withRig(BUNDLE, async ({ cmsOrigin, previewOrigin }) => {
      const context: BrowserContext = await browserOf().newContext();
      try {
        const page = await context.newPage();
        const frame = await openEditor(
          page,
          cmsOrigin,
          previewOrigin,
          LONG_PAGE,
        );
        await openLastAnswer(page, frame);
        await centreLast(frame, '.faq-body');
        await vi.waitFor(async () => expectInBand(await rowsOf(frame)), {
          timeout: 15_000,
          interval: 100,
        });
        const before = await frame.evaluate(() => window.scrollY);
        const answers = await scrollResultCount(page);
        await page.locator(`#${LAST_ANSWER_FIELD}`).focus();
        await page.waitForFunction(
          (id) => document.activeElement?.id === id,
          LAST_ANSWER_FIELD,
        );
        // The preview has answered the editor's scroll request once its answer is counted.
        await page.waitForFunction(
          (count) =>
            (window as unknown as { scrollResults: unknown[] }).scrollResults
              .length > count,
          answers,
        );
        expect(await frame.evaluate(() => window.scrollY)).toBe(before);
      } finally {
        await context.close();
      }
    });
  }, 180_000);
});
