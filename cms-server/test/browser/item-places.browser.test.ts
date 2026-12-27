// Browser. A page that shows the same item twice: the click says which list was clicked, and when it cannot prove it, the
// bubble names every list. The texts are the English ones of cms-editor/src/strings/en.ts; this test does not import cms-editor.
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import {
  type Browser,
  type BrowserContext,
  chromium,
  type Page,
} from 'playwright';
import { expect as browserExpect } from 'playwright/test';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { waitForChoice } from './clicks-choice.ts';
import { clickInFrame } from './frame-click.ts';
import { renderedAt } from './rendered-at.ts';
import { withRig } from './rig.ts';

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

/** Gives the product page a second list of testimonials, under its own heading, with one of the first list's. */
async function secondList(siteFolder: string): Promise<void> {
  const file = path.join(siteFolder, 'src/content/landing/product.json');
  const page = JSON.parse(await readFile(file, 'utf8')) as {
    blocks: unknown[];
  };
  page.blocks.push({
    type: 'testimonials',
    title: 'Heard again',
    items: ['t-lena'],
  });
  await writeFile(file, `${JSON.stringify(page, null, 2)}\n`);
}

/** The path of the field the focus is in. */
const focusedField = (page: Page): Promise<string | null> =>
  page.evaluate(
    () =>
      document.activeElement
        ?.closest('[data-field-path]')
        ?.getAttribute('data-field-path') ?? null,
  );

/** How many pixels of the bubble stand outside the preview's frame, above it or under it. */
const bubbleOverflow = (page: Page): Promise<number> =>
  page.evaluate(() => {
    const edges = (selector: string) =>
      (document.querySelector(selector) as Element).getBoundingClientRect();
    const frame = edges('.preview-box');
    const bubble = edges('.item-bubble');
    return Math.round(
      Math.max(0, frame.top - bubble.top) +
        Math.max(0, bubble.bottom - frame.bottom),
    );
  });

describe('a click on an item that two lists of the page hold', () => {
  it('opens the clicked list, and names both, the clicked one first, when it cannot prove it', async () => {
    await withRig(
      inject('bundleDir'),
      async ({ cmsOrigin, previewOrigin }) => {
        const context: BrowserContext = await (browser as Browser).newContext();
        try {
          const page = await context.newPage();
          await page.goto(`${cmsOrigin}/editor/`);
          await renderedAt(page, '/').waitFor({ state: 'attached' });
          const frame = page
            .frames()
            .find((item) => item.url().startsWith(previewOrigin));
          if (frame === undefined) throw new Error('no preview frame');
          await frame.evaluate(() => location.assign('/landing/product'));
          await renderedAt(page, '/landing/product').waitFor({
            state: 'attached',
          });
          await waitForChoice(page, 'Edit');

          const name = frame
            .locator('.testimonial strong', { hasText: 'Sofia Alvarez' })
            .nth(1);
          await name.scrollIntoViewIfNeeded();
          await clickInFrame(page, name);
          const choices = page.locator('.item-choices button');
          await browserExpect(choices).toHaveCount(2);
          await browserExpect(page.locator('.item-where')).toHaveCount(0);
          await choices.nth(1).click();
          await expect
            .poll(() => focusedField(page))
            .toContain('["blocks",6,"items"');

          // Without its heading the first list is shown by no copy, so the clicked list is only the likely one: it stands
          // first of the two.
          await frame.evaluate(() => {
            for (const heading of document.querySelectorAll('h2'))
              if (heading.textContent?.trim() === 'Loved by teams')
                heading.remove();
          });
          await clickInFrame(page, name);
          await browserExpect(choices).toHaveCount(3);
          await browserExpect(page.locator('.item-where')).toHaveText([
            'Blocks › Heard again › Items',
            'Blocks › Loved by teams › Items',
          ]);

          // A click half way down a short frame has no room under it or over it: the bubble stays whole inside the frame,
          // and scrolls inside itself in a frame shorter than it is.
          for (const height of [600, 400]) {
            await page.keyboard.press('Escape');
            await page.setViewportSize({ width: 1280, height });
            await name.evaluate((element) =>
              element.scrollIntoView({ block: 'center' }),
            );
            await clickInFrame(page, name);
            await browserExpect(choices).toHaveCount(3);
            await expect.poll(() => bubbleOverflow(page)).toBe(0);
            await choices.last().focus();
            await browserExpect(choices.last()).toBeInViewport({ ratio: 1 });
          }
        } finally {
          await context.close();
        }
      },
      { edit: secondList },
    );
  }, 240_000);
});
