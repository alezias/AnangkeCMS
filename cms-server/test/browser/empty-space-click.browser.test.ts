// Browser. A click on the empty space of a section in the preview, driven through the editor and the real preview of the
// sample site: the box under the pointer names the section, and the click opens it at its heading row, with no field
// chosen and the page where it was. The row is shown closed and tinted. The texts are the English ones of cms-editor/src/strings/en.ts; this test does not
// import cms-editor.
import { type Browser, chromium, type Page } from 'playwright';
import { expect as browserExpect } from 'playwright/test';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { waitForChoice } from './clicks-choice.ts';
import { pointInFrame } from './frame-click.ts';
import { renderedAt } from './rendered-at.ts';
import { withRig } from './rig.ts';

const PAGE = '/landing/product';
const LANDING = 'landing/product';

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

/** The name in the box under the resting pointer; undefined for none. */
const hoverName = async (page: Page, previewOrigin: string) =>
  page
    .frames()
    .find((item) => item.url().startsWith(previewOrigin))
    ?.evaluate(() => {
      const layer = document.querySelector<HTMLElement>('avc-hover');
      return layer?.style.display === 'block' ? layer.textContent : undefined;
    });

describe('a click on the empty space of a section', () => {
  it('names the section under the pointer, and shows it closed at its heading row', async () => {
    await withRig(inject('bundleDir'), async ({ cmsOrigin, previewOrigin }) => {
      const context = await (browser as Browser).newContext({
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
        await frame.evaluate((path) => {
          location.assign(path);
        }, PAGE);
        await renderedAt(page, PAGE).waitFor({ state: 'attached' });

        const section = frame.locator('#main-content > section').nth(1);
        const middle = await pointInFrame(page, section);
        const box = await section.evaluate((element) => {
          const { left, width } = element.getBoundingClientRect();
          return { left, width };
        });
        const scale = await page
          .locator('#preview')
          .evaluate(
            (iframe) =>
              iframe.getBoundingClientRect().width /
              (iframe as HTMLElement).offsetWidth,
          );
        // Near the left edge of the section, where it shows nothing.
        const space = {
          x: middle.x - (box.width / 2 - 20) * scale,
          y: middle.y,
        };
        // The page's positions can still be on their way, so the pointer comes again until they are there.
        await expect
          .poll(
            async () => {
              await page.mouse.move(space.x + 3, space.y);
              await page.mouse.move(space.x, space.y);
              await page.waitForTimeout(300);
              return hoverName(page, previewOrigin);
            },
            { timeout: 30_000 },
          )
          .toBe('Highlight: Why teams switch');

        // The wash on the heading row goes away after a moment, so each one is written down as it comes.
        await page.evaluate(() => {
          const washed: (string | null | undefined)[] = [];
          Object.assign(window, { washed });
          new MutationObserver((records) => {
            for (const { target } of records)
              if (target instanceof Element && target.matches('[data-arrival]'))
                washed.push(
                  target.matches('.row-head')
                    ? target.parentElement?.getAttribute('data-path')
                    : target.className,
                );
          }).observe(document, {
            subtree: true,
            attributes: true,
            attributeFilter: ['data-arrival'],
          });
        });

        const before = await frame.evaluate(() => scrollY);
        await page.mouse.click(space.x, space.y);
        await page
          .locator(`section.form[data-document="${LANDING}"]`)
          .waitFor();
        const row = page.locator(
          '.list-row[data-path=\'["blocks",1]\'] > .row-head',
        );
        await browserExpect(row).toHaveText(/Why teams switch/);
        await browserExpect(
          row.locator(':scope > .row-toggle'),
        ).toHaveAttribute('aria-expanded', 'false');
        // The heading of the section has the focus, and no field.
        await expect
          .poll(
            () => row.evaluate((head) => head.contains(document.activeElement)),
            { timeout: 10_000 },
          )
          .toBe(true);
        // It is tinted while it is chosen, so no passing wash marks it.
        expect(
          await page.evaluate(
            () => (window as unknown as { washed: unknown[] }).washed,
          ),
        ).toEqual([]);
        expect(
          await page.evaluate(() =>
            document.activeElement?.matches('input, textarea, select'),
          ),
        ).toBe(false);
        await browserExpect(page.locator('.also')).toHaveCount(0);
        expect(await frame.evaluate(() => scrollY)).toBe(before);
      } finally {
        await context.close();
      }
    });
  }, 240_000);
});
