// Browser. A click in the preview right after a page change comes before the positions of the page's fields are known. It
// waits for them, and then opens the field at that place, also for a text that several fields hold. The texts are the
// English ones of cms-editor/src/strings/en.ts; this test does not import cms-editor.
import { type Browser, chromium, type Frame } from 'playwright';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { waitForChoice } from './clicks-choice.ts';
import { clickInFrame } from './frame-click.ts';
import { withRig } from './rig.ts';

const BUNDLE = inject('bundleDir');
const MENU = 'data:src/config/menu.json';
/** How long the positions of a page are held back, so the click comes first on any machine. */
const PROBE_HOLD_MS = 2_000;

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

describe('a click before the positions of a page are known', () => {
  it('opens the field at that place when they arrive', async () => {
    await withRig(BUNDLE, async ({ cmsOrigin, previewOrigin }) => {
      if (browser === undefined) throw new Error('Chromium did not start');
      const page = await browser.newPage();
      let answered = 0;
      await page.route('**/__preview/render**', async (route) => {
        if (!('probe' in route.request().postDataJSON()))
          return route.continue();
        await new Promise((resolve) => setTimeout(resolve, PROBE_HOLD_MS));
        answered += 1;
        await route.continue();
      });
      const rendered = (path: string) =>
        page
          .locator('footer p[data-level="ok"]')
          .filter({ hasText: new RegExp(`^Page ${path} rendered in `) })
          .waitFor({ state: 'attached' });

      await page.goto(`${cmsOrigin}/editor/`);
      await rendered('/');
      await waitForChoice(page, 'Edit');
      const frame = page
        .frames()
        .find((item): item is Frame => item.url().startsWith(previewOrigin));
      if (frame === undefined) throw new Error('no preview frame');
      await frame.evaluate(() => {
        location.assign('/blog/blog-1');
      });
      await frame.waitForURL('**/blog/blog-1');
      await rendered('/blog/blog-1');

      // The word is in the header's menu and twice in the footer's.
      const before = answered;
      const link = frame.locator('footer a[href="/pricing"]').first();
      expect(await link.textContent()).toContain('Pricing');
      await clickInFrame(page, link);
      expect(answered).toBe(before);

      const form = page.locator(`section.form[data-document="${MENU}"]`);
      await form.waitFor();
      expect(answered).toBeGreaterThan(before);
      await page.waitForFunction(
        () => document.activeElement instanceof HTMLInputElement,
      );
      const focused = await page.evaluate(() => {
        const input = document.activeElement as HTMLInputElement;
        return { id: input.id, value: input.value };
      });
      expect(focused.value).toBe('Pricing');
      expect(focused.id).toMatch(/footer.*0.*menu.*0.*text/);
      expect(await page.getByText(/^Several fields match/).count()).toBe(0);
      expect(frame.url()).toContain('/blog/blog-1');
    });
  }, 120_000);
});
