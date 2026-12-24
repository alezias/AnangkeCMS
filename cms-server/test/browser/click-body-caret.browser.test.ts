// Browser. A click on a paragraph of a blog post opens the body of that post with the caret in that paragraph. The third
// paragraph of the post repeats the end of the first one, so the caret shows which one was found. The texts are the
// English ones of cms-editor/src/strings/en.ts; this test does not import cms-editor.
import { type Browser, chromium, type Frame } from 'playwright';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { waitForChoice } from './clicks-choice.ts';
import { clickInFrame } from './frame-click.ts';
import { withRig } from './rig.ts';

const BUNDLE = inject('bundleDir');
const POST = '/blog/blog-1';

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

describe('a click in the body of a blog post', () => {
  it('opens the body of that post with the caret in the clicked paragraph, in view', async () => {
    await withRig(BUNDLE, async ({ cmsOrigin, previewOrigin }) => {
      if (browser === undefined) throw new Error('Chromium did not start');
      const page = await browser.newPage();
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
      const rendered = (path: string) =>
        page
          .locator('footer p[data-level="ok"]')
          .filter({ hasText: new RegExp(`^Page ${path} rendered in `) })
          .waitFor({ state: 'attached' });
      await rendered('/');
      await waitForChoice(page, 'Edit');
      const frame = page
        .frames()
        .find((item): item is Frame => item.url().startsWith(previewOrigin));
      if (frame === undefined) throw new Error('no preview frame');
      await frame.evaluate((next) => {
        location.assign(next);
      }, POST);
      await frame.waitForURL(`**${POST}`);
      await rendered(POST);
      await page.waitForFunction(
        (path) =>
          (window as unknown as { shownPages: unknown[] }).shownPages.includes(
            path,
          ),
        POST,
      );

      const third = frame
        .locator('p', { hasText: /^Nam ut rutrum ex/ })
        .first();
      await clickInFrame(page, third);

      await page.locator('section.form[data-document="blog/blog-1"]').waitFor();
      await page.waitForFunction(
        () => document.activeElement?.id === 'body-field',
      );
      const caret = await page.evaluate(() => {
        const area = document.activeElement as HTMLTextAreaElement;
        const paragraph = area.value.indexOf('\nNam ut rutrum ex') + 1;
        return {
          at: area.selectionStart,
          length: area.selectionEnd - area.selectionStart,
          from: paragraph,
          to: area.value.indexOf('\n', paragraph),
          scrolled: area.scrollTop,
        };
      });
      expect(caret.from).toBeGreaterThan(0);
      expect(caret.at).toBeGreaterThan(caret.from);
      expect(caret.at).toBeLessThan(caret.to);
      expect(caret.length).toBe(0);
      expect(caret.scrolled).toBeGreaterThan(0);
      expect(await page.locator('section.click-matches').count()).toBe(0);
    });
  }, 120_000);
});
