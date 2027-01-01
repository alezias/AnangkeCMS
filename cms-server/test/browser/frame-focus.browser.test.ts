// Browser. The focus between the form and the previewed page, which is on another origin: a script of the page does not
// take it from a field, and a person's click and Tab still move it into the page.
import { type Browser, chromium, type Frame, type Page } from 'playwright';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { clickInFrame } from './frame-click.ts';
import { renderedAt } from './rendered-at.ts';
import { withRig } from './rig.ts';

const BUNDLE = inject('bundleDir');
const POST = 'blog/blog-1';
/** Longer than a browser counts a frame as just used by a person, which Playwright's scripts in it count as too. */
const IDLE_MS = 6000;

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

/** The post in the form and in the preview, with a search box of the site's own in the page: a button that focuses it,
 *  and a dialog. */
async function withSearchBox(
  check: (at: { page: Page; frame: Frame }) => Promise<void>,
): Promise<void> {
  await withRig(BUNDLE, async ({ cmsOrigin, previewOrigin }) => {
    if (browser === undefined) throw new Error('Chromium did not start');
    const context = await browser.newContext({
      viewport: { width: 1500, height: 900 },
    });
    try {
      const page = await context.newPage();
      await page.goto(`${cmsOrigin}/editor/`);
      await renderedAt(page, '/').waitFor({ state: 'attached' });
      const frame = page
        .frames()
        .find((item) => item.url().startsWith(previewOrigin));
      if (frame === undefined) throw new Error('no preview frame');
      await frame.evaluate((next) => {
        location.assign(next);
      }, `/${POST}`);
      await renderedAt(page, `/${POST}`).waitFor({ state: 'attached' });
      await page.locator(`aside li[data-key="${POST}"] > button`).click();
      await page.locator('#field-title').waitFor();
      await frame.evaluate(() => {
        const holder = document.createElement('div');
        holder.innerHTML =
          '<input id="site-search" aria-label="Search"><button type="button" id="site-open">Open search</button><dialog id="site-dialog"><input></dialog>';
        holder.querySelector('button')?.addEventListener('click', () => {
          document.querySelector<HTMLInputElement>('#site-search')?.focus();
        });
        document.body.prepend(holder);
      });
      await check({ page, frame });
    } finally {
      await context.close();
    }
  });
}

const inEditor = (page: Page) =>
  page.evaluate(() => document.activeElement?.id);
const inPage = (frame: Frame) =>
  frame.evaluate(() => document.activeElement?.id);

describe('the focus between the form and the previewed page', () => {
  it('stays in the field when a script of the page asks for it', async () => {
    await withSearchBox(async ({ page, frame }) => {
      const title = page.locator('#field-title');
      await title.click();
      await title.press('End');
      const before = await title.inputValue();
      // Later, so that nothing counts as a person's act in the page.
      await frame.evaluate((wait) => {
        setTimeout(() => {
          document.querySelector<HTMLInputElement>('#site-search')?.focus();
          document
            .querySelector<HTMLDialogElement>('#site-dialog')
            ?.showModal();
        }, wait);
      }, IDLE_MS);
      await page.waitForTimeout(IDLE_MS + 500);
      expect(await inEditor(page)).toBe('field-title');
      await page.keyboard.type('x');
      expect(await title.inputValue()).toBe(`${before}x`);
    });
  });

  it('goes to the search box of the site with a click in Browse, and into the page with Tab', async () => {
    await withSearchBox(async ({ page, frame }) => {
      await page.getByText('Browse', { exact: true }).click();
      await clickInFrame(page, frame.locator('#site-search'));
      expect(await inEditor(page)).toBe('preview');
      expect(await inPage(frame)).toBe('site-search');
      // The site's own button moves the focus by a script, at a person's click.
      await page.locator('#field-title').click();
      await clickInFrame(page, frame.locator('#site-open'));
      expect(await inEditor(page)).toBe('preview');
      expect(await inPage(frame)).toBe('site-search');

      await frame.evaluate(() =>
        (document.activeElement as HTMLElement).blur(),
      );
      await page.locator('.preview-width select').focus();
      await page.waitForTimeout(IDLE_MS);
      for (
        let presses = 0;
        presses < 20 && (await inEditor(page)) !== 'preview';
        presses += 1
      )
        await page.keyboard.press('Tab');
      expect(await inEditor(page)).toBe('preview');
      await page.keyboard.press('Tab');
      expect(
        await frame.evaluate(
          () =>
            document.activeElement !== null &&
            document.activeElement !== document.body,
        ),
      ).toBe(true);
    });
  });
});
