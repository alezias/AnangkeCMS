// Browser. Patch mode, on an unmarked page with Swiper carousels (the homepage). After edits to its banner title, each
// carousel stays initialised and as it was, and the wrappers keep the nodes the first patch built: a morph must not leave a
// carousel as the server rendered it, without its script's wrappers. The landing page is marked to reload, so its
// carousels are checked after reloads in reload-mode.browser.test.ts instead.
import { chromium } from 'playwright';
import { expect, inject, it } from 'vitest';
import { withRig } from './rig.ts';

interface CarouselState {
  readonly initialized: boolean;
  readonly active: number;
  readonly bullets: number;
}

it('the carousels of an unmarked page stay initialised after edits, and keep their nodes', async () => {
  await withRig(inject('bundleDir'), async ({ cmsOrigin, previewOrigin }) => {
    const browser = await chromium.launch({
      headless: true,
      executablePath:
        process.env.CHROME_PATH ??
        'C:/Program Files/Google/Chrome/Application/chrome.exe',
    });
    try {
      const page = await browser.newPage();
      await page.goto(`${cmsOrigin}/editor/`);
      await page
        .locator('footer p[data-level="ok"]')
        .filter({ hasText: /^Page \/ rendered in / })
        .waitFor({ state: 'attached' });
      const frame = page
        .frames()
        .find((item) => item.url().startsWith(previewOrigin));
      if (frame === undefined) throw new Error('no preview frame');
      await page
        .locator('aside li', { hasText: 'homepage/-index' })
        .getByRole('button')
        .click();
      await page
        .getByRole('heading', { name: 'Editing homepage/-index' })
        .waitFor();
      const carousels = (): Promise<CarouselState[]> =>
        frame.evaluate(() =>
          Array.from(document.querySelectorAll('.swiper'), (swiper) => ({
            initialized: swiper.classList.contains('swiper-initialized'),
            active: swiper.querySelectorAll('.swiper-slide-active').length,
            bullets: swiper.querySelectorAll('.swiper-pagination-bullet')
              .length,
          })),
        );
      await frame.waitForFunction(
        () =>
          document.querySelectorAll('.swiper').length > 0 &&
          document.querySelectorAll('.swiper:not(.swiper-initialized)')
            .length === 0,
        undefined,
        { timeout: 30_000 },
      );
      const before = await carousels();
      expect(before.length).toBeGreaterThanOrEqual(1);
      const input = page
        .locator('section.form .field')
        .filter({ has: page.locator('.label', { hasText: /^Title/ }) })
        .locator('input')
        .first();
      await input.focus();
      await input.press('End');
      let expected = await input.inputValue();
      // The first patch of a load builds each carousel again; the later ones must keep the elements it built.
      const kept = async (): Promise<boolean[]> =>
        frame.evaluate(() =>
          Array.from(document.querySelectorAll('astro-swiper'), (swiper) =>
            swiper.hasAttribute('data-kept'),
          ),
        );
      for (const character of 'abc') {
        expected += character;
        await input.press(character);
        await frame.waitForFunction(
          (value) =>
            document.querySelector('h1')?.textContent?.trim() === value,
          expected,
          { timeout: 30_000 },
        );
        // Let a following body morph and the carousel scripts settle.
        await frame.waitForTimeout(500);
        expect(await carousels()).toEqual(before);
        if (character === 'a') {
          await frame.evaluate(() => {
            for (const swiper of document.querySelectorAll('astro-swiper'))
              swiper.setAttribute('data-kept', '1');
          });
        } else {
          const nodes = await kept();
          expect(nodes.length).toBeGreaterThanOrEqual(1);
          expect(nodes).not.toContain(false);
        }
      }
    } finally {
      await browser.close();
    }
  });
}, 240_000);
