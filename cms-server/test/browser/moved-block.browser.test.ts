// Browser. A row moved with its arrow, driven through the editor and the real preview of the sample site: the same button
// stays under the pointer and keeps the focus, and the page brings the moved item into view and tints it, with an arrow
// that points as the button did. The texts are the English ones of cms-editor/src/strings/en.ts; this test does not import
// cms-editor.
import { type Browser, chromium, type Frame, type Page } from 'playwright';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { withRig } from './rig.ts';

const BUNDLE = inject('bundleDir');
const PAGE = 'landing/product';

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

/** Opens the editor on the product page, with its document open and the row of its pricing block open: its plans stand
 *  side by side in the page. */
async function opened(
  page: Page,
  cmsOrigin: string,
  previewOrigin: string,
): Promise<Frame> {
  const rendered = (at: string) =>
    page
      .locator('footer p[data-level="ok"]')
      .filter({ hasText: new RegExp(`^Page ${at} rendered in `) })
      .waitFor({ state: 'attached' });
  await page.goto(`${cmsOrigin}/editor/`);
  await rendered('/');
  const frame = page
    .frames()
    .find((item) => item.url().startsWith(previewOrigin));
  if (frame === undefined) throw new Error('no preview frame');
  await frame.evaluate((next) => {
    location.assign(next);
  }, `/${PAGE}`);
  await frame.waitForURL(`**/${PAGE}`);
  await rendered(`/${PAGE}`);
  await page.locator(`aside li[data-key="${PAGE}"] > button`).first().click();
  // The probe has answered once a field offers Show in preview.
  await page
    .locator('section.form')
    .getByRole('button', { name: 'Show in preview', includeHidden: true })
    .first()
    .waitFor({ state: 'attached' });
  await page
    .locator('section.form [data-field-path] > .row-head > .row-toggle')
    .nth(2)
    .click();
  return frame;
}

const UP = false;
const DOWN = true;

/** Waits until a tint whose arrow points down (`turned`) or up covers the plan with this title, and not the plans beside it. */
async function tinted(
  frame: Frame,
  title: string,
  turned: boolean,
): Promise<void> {
  await frame.waitForFunction(
    ([name, down]) => {
      const tint = document.querySelector('avc-moved');
      if (tint === null) return false;
      const arrow = tint.querySelector('svg')?.style.transform;
      if (arrow?.includes('180deg') !== down) return false;
      const box = tint.getBoundingClientRect();
      const heading = [...document.querySelectorAll('h1,h2,h3,h4,p,div')].find(
        (node) =>
          node.children.length === 0 && node.textContent?.trim() === name,
      );
      const at = heading?.getBoundingClientRect();
      return (
        at !== undefined &&
        box.width > 0 &&
        box.width < window.innerWidth * 0.75 &&
        box.left <= at.left &&
        box.right >= at.right &&
        box.top <= at.top &&
        box.bottom >= at.bottom
      );
    },
    [title, turned] as const,
    { timeout: 30_000 },
  );
}

describe('a row moved with its arrow', () => {
  it('keeps the button under the pointer and focused, and tints the plan at its new place, down and then up', async () => {
    await withRig(BUNDLE, async ({ cmsOrigin, previewOrigin }) => {
      const context = await browser?.newContext({
        viewport: { width: 1400, height: 900 },
      });
      if (context === undefined) throw new Error('Chromium did not start');
      try {
        const page = await context.newPage();
        const errors: string[] = [];
        page.on('pageerror', (error) => errors.push(error.message));
        const frame = await opened(page, cmsOrigin, previewOrigin);
        const plans = page.locator(
          'section.form [data-path$=\'"plans"]\'] > .list-rows > .list-row',
        );
        const down = plans.first().getByRole('button', { name: /down$/ });
        await down.scrollIntoViewIfNeeded();
        const box = await down.boundingBox();
        if (box === null) throw new Error('no button');
        const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
        const under = () =>
          page.evaluate(
            ([atX, atY]) => {
              const button = document
                .elementFromPoint(atX ?? 0, atY ?? 0)
                ?.closest('button');
              return [
                button?.getAttribute('aria-label'),
                button === document.activeElement,
              ];
            },
            [x, y],
          );
        await page.mouse.click(x, y);
        expect(await under()).toStrictEqual(['Move item 2 down', true]);
        await tinted(frame, 'Basic Plan', DOWN);

        // The pointer has not moved: the second press moves the same plan again, to the end, where the other arrow takes
        // the focus.
        await page.mouse.click(x, y);
        await tinted(frame, 'Basic Plan', DOWN);
        expect(
          await page.evaluate(() =>
            document.activeElement?.getAttribute('aria-label'),
          ),
        ).toBe('Move item 3 up');

        await page.keyboard.press('Enter');
        await tinted(frame, 'Basic Plan', UP);
        expect(
          await page.evaluate(() =>
            document.activeElement?.getAttribute('aria-label'),
          ),
        ).toBe('Move item 2 up');
        await frame.waitForFunction(
          () => document.querySelector('avc-moved') === null,
        );
        expect(errors).toStrictEqual([]);
      } finally {
        await context.close();
      }
    });
  }, 180_000);
});
