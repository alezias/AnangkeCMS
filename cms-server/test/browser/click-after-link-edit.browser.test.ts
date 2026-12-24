// Browser. An answer whose value now starts with a link is still found by a click in the preview: the click opens
// that answer's field. The page is the sample site's FAQ. The texts are the English ones of cms-editor/src/strings/en.ts;
// this test does not import cms-editor.
import {
  type Browser,
  type BrowserContext,
  chromium,
  type Frame,
  type Locator,
  type Page,
} from 'playwright';
import { afterAll, beforeAll, describe, expect, inject, it, vi } from 'vitest';
import { waitForChoice } from './clicks-choice.ts';
import { clickInFrame } from './frame-click.ts';
import { withRig } from './rig.ts';

const BUNDLE = inject('bundleDir');
const LINK = '[Start here](https://www.example.com) ';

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
  const frame = page
    .frames()
    .find((item) => item.url().startsWith(previewOrigin));
  if (frame === undefined) throw new Error('no preview frame');
  await frame.evaluate((next) => {
    location.assign(next);
  }, path);
  await frame.waitForURL(`**${path}`);
  await statusLine(page, new RegExp(`^Page ${path} rendered in `)).waitFor({
    state: 'attached',
  });
  return frame;
}

/** The id and the start of the value of the form control that has the focus. The id is empty when no control has it. */
function focused(page: Page): Promise<{ id: string; start: string }> {
  return page.evaluate(() => {
    const control = document.activeElement;
    if (
      !(control instanceof HTMLTextAreaElement) &&
      !(control instanceof HTMLInputElement)
    )
      return { id: '', start: '' };
    return { id: control.id, start: control.value.slice(0, 40) };
  });
}

/** Clicks an answer until the control with the id `wanted` has the focus. The save renders the page again, and a click
 *  that comes before the new positions are known opens no field, so one click is not enough on a slow machine. A click
 *  that opens any other field fails the test. */
async function clickUntil(
  page: Page,
  answer: Locator,
  wanted: string,
): Promise<void> {
  const before = (await focused(page)).id;
  const wrong: string[] = [];
  await vi.waitFor(
    async () => {
      await clickInFrame(page, answer);
      await vi.waitFor(
        async () => {
          const { id } = await focused(page);
          if (![wanted, before, ''].includes(id)) wrong.push(id);
          if (id !== wanted) throw new Error(`the focus is on "${id}"`);
        },
        { timeout: 2_000 },
      );
    },
    { timeout: 60_000, interval: 100 },
  );
  expect(wrong).toEqual([]);
}

describe('click on an answer that starts with a link', () => {
  it('opens that answer after the edit is saved', async () => {
    await withRig(BUNDLE, async ({ cmsOrigin, previewOrigin }) => {
      const context: BrowserContext = await browserOf().newContext();
      try {
        const page = await context.newPage();
        const frame = await openPage(page, cmsOrigin, previewOrigin, '/faq');
        // A new browser context has nothing stored, so the editor starts in Edit.
        await waitForChoice(page, 'Edit');

        const answers = frame.locator('.faq-body');
        await clickInFrame(page, answers.nth(1));
        await page.waitForFunction(
          () => document.activeElement?.tagName === 'TEXTAREA',
        );
        const second = await focused(page);
        await clickInFrame(page, answers.nth(0));
        await page.waitForFunction(
          (id) =>
            document.activeElement?.tagName === 'TEXTAREA' &&
            document.activeElement.id !== id,
          second.id,
        );
        const first = await focused(page);

        await page.keyboard.press('Control+Home');
        await page.keyboard.type(LINK);
        await frame.waitForFunction(
          () =>
            document.querySelector('.faq-body a')?.textContent === 'Start here',
          undefined,
          { timeout: 30_000 },
        );
        await page.keyboard.press('ControlOrMeta+s');
        await page.locator('.save-bar .drawer-saved .drawer-toggle').waitFor();

        // Another answer takes the focus, so the click on the first one has to bring it back.
        await clickUntil(page, answers.nth(1), second.id);
        await clickUntil(page, answers.nth(0), first.id);
        expect((await focused(page)).start.startsWith(LINK.trim())).toBe(true);
      } finally {
        await context.close();
      }
    });
  }, 180_000);
});
