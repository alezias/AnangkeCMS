// Browser. A row of one value moved with its arrow, on a list of references: the preview tints the testimonial at its new
// place, also after several quick presses, and the outline of the field goes and stays gone until a field takes the focus
// again. The texts are the English ones of cms-editor/src/strings/en.ts; this test does not import cms-editor.
import { type Browser, chromium, type Frame, type Page } from 'playwright';
import { afterAll, beforeAll, describe, expect, inject, it, vi } from 'vitest';
import { renderedAt } from './rendered-at.ts';
import { withRig } from './rig.ts';

const BUNDLE = inject('bundleDir');
const PAGE = 'landing/long';
const BLOCK = 'What customers say (17)';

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

/** Opens the editor on the page, with the list of references of its testimonials block open. */
async function opened(
  page: Page,
  cmsOrigin: string,
  previewOrigin: string,
): Promise<Frame> {
  const rendered = (at: string) =>
    renderedAt(page, at).waitFor({ state: 'attached' });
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
    .locator('section.form .row-toggle')
    .filter({ hasText: 'What customers say (17)' })
    .click();
  return frame;
}

/** Waits until a tint whose arrow points down (`turned`) or up covers the testimonial of this person, and no other. */
async function tinted(
  frame: Frame,
  name: string,
  turned: boolean,
): Promise<void> {
  await frame.waitForFunction(
    ([person, down, block]) => {
      const tint = document.querySelector('avc-moved');
      if (tint === null) return false;
      const arrow = tint.querySelector('svg')?.style.transform;
      if (arrow?.includes('180deg') !== down) return false;
      const box = tint.getBoundingClientRect();
      const heading = [...document.querySelectorAll('h2')].find(
        (node) => node.textContent === block,
      );
      const covered = [
        ...(heading?.parentElement?.querySelectorAll('figure') ?? []),
      ]
        .filter((figure) => {
          const at = figure.getBoundingClientRect();
          return (
            box.left < at.left + at.width / 2 &&
            box.right > at.left + at.width / 2 &&
            box.top < at.top + at.height / 2 &&
            box.bottom > at.top + at.height / 2
          );
        })
        .map((figure) => figure.querySelector('strong')?.textContent);
      return covered.length === 1 && covered[0] === person;
    },
    [name, turned, BLOCK] as const,
    { timeout: 30_000 },
  );
}

/** Whether the page draws the outline of a field. */
const outlined = (frame: Frame): Promise<boolean> =>
  frame.evaluate(() => {
    const box = document.querySelector<HTMLElement>('avc-outline');
    return box !== null && box.style.display !== 'none';
  });

/** The names of the testimonials of one block, in the page's order: other blocks of the page show the same ones. */
const names = (frame: Frame): Promise<(string | null)[]> =>
  frame.evaluate((block) => {
    const heading = [...document.querySelectorAll('h2')].find(
      (node) => node.textContent === block,
    );
    return [...(heading?.parentElement?.querySelectorAll('strong') ?? [])].map(
      (node) => node.textContent,
    );
  }, BLOCK);

describe('a reference moved with its arrow', () => {
  it('tints the testimonial at its new place, with no outline until a field takes the focus', async () => {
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
        const rows = page.locator(
          'section.form [data-path=\'["blocks",16,"items"]\'] > .list-rows > .list-row',
        );
        const field = rows.first().locator('select');
        await field.focus();
        await frame.locator('avc-outline').waitFor({ state: 'visible' });

        // Down: the outline of the field goes, and the focus that stays on the arrow does not bring it back.
        const down = rows.first().getByRole('button', { name: /down$/ });
        await down.click();
        await tinted(frame, 'Priya Nair', true);
        expect(await names(frame)).toStrictEqual([
          'Tom Becker',
          'Priya Nair',
          'Sofia Alvarez',
          'James Okoro',
        ]);
        expect(await outlined(frame)).toBe(false);

        // Up, back again: here the pressed button is the element the list moves.
        await page.keyboard.press('Shift+Tab');
        await page.keyboard.press('Enter');
        await tinted(frame, 'Priya Nair', false);
        expect(await outlined(frame)).toBe(false);

        // Three presses in a row, with no wait between them.
        const first = rows.first().getByRole('button', { name: /down$/ });
        await first.click();
        await page.keyboard.press('Enter');
        await page.keyboard.press('Enter');
        await vi.waitFor(
          async () => expect((await names(frame)).at(-1)).toBe('Priya Nair'),
          { timeout: 30_000 },
        );
        await tinted(frame, 'Priya Nair', true);
        expect(await outlined(frame)).toBe(false);

        await rows.last().locator('select').focus();
        await frame.locator('avc-outline').waitFor({ state: 'visible' });
        expect(errors).toStrictEqual([]);
      } finally {
        await context.close();
      }
    });
  }, 180_000);
});
