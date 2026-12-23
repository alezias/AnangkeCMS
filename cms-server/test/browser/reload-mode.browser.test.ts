// Browser. Reload mode: a page the site marks to reload (the landing page and `/`) is loaded again after an edit, at its own
// URL, with its scripts running as on a normal load; a page that is not marked is patched in place. The reload timings of the
// last test are printed, for the pull request.
import { type Browser, chromium, type Frame, type Page } from 'playwright';
import { expect, inject, it } from 'vitest';
import { chooseClicks } from './clicks-choice.ts';
import { clickInFrame } from './frame-click.ts';
import { withRig } from './rig.ts';

const LANDING = '/landing/home-v2';
const CAROUSEL_LABEL = 'landing/home-v2';

interface Opened {
  readonly page: Page;
  readonly frame: Frame;
}

function launch(): Promise<Browser> {
  return chromium.launch({
    headless: true,
    executablePath:
      process.env.CHROME_PATH ??
      'C:/Program Files/Google/Chrome/Application/chrome.exe',
  });
}

/** Opens the editor, moves its preview frame to `path`, and opens `document` in the editor when one is named. */
async function open(
  browser: Browser,
  cmsOrigin: string,
  previewOrigin: string,
  path: string,
  document?: string,
): Promise<Opened> {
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
  if (path !== '/') {
    await frame.evaluate((target) => location.assign(target), path);
    await frame.waitForURL(`**${path}`);
    await page
      .locator('footer p[data-level="ok"]')
      .filter({ hasText: new RegExp(`^Page ${path} rendered in `) })
      .waitFor({ state: 'attached' });
  }
  if (document !== undefined) {
    await page
      .locator('aside li', { hasText: document })
      .getByRole('button')
      .click();
    await page.locator(`section.form[data-document="${document}"]`).waitFor();
  }
  return { page, frame };
}

/** The Title field of the open document. */
function titleInput(page: Page) {
  return page
    .locator('section.form .field')
    .filter({ has: page.locator('.label', { hasText: /^Title/ }) })
    .locator('input')
    .first();
}

/** Waits until every carousel of the frame's page is built, and there are some. */
function carouselsBuilt(frame: Frame): Promise<void> {
  return frame.waitForFunction(
    () =>
      document.querySelectorAll('.swiper').length > 0 &&
      document.querySelectorAll('.swiper:not(.swiper-initialized)').length ===
        0,
    undefined,
    { timeout: 30_000 },
  ) as unknown as Promise<void>;
}

function percentile(sorted: readonly number[], p: number): number {
  return (
    sorted[
      Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)
    ] ?? 0
  );
}

it('a marked page is loaded again after an edit, at its own URL, and keeps its scroll position', async () => {
  await withRig(inject('bundleDir'), async ({ cmsOrigin, previewOrigin }) => {
    const browser = await launch();
    try {
      const { page, frame } = await open(
        browser,
        cmsOrigin,
        previewOrigin,
        LANDING,
        CAROUSEL_LABEL,
      );
      await carouselsBuilt(frame);
      await frame.evaluate(() => {
        (window as unknown as { marker: string }).marker = 'first load';
        window.scrollTo(0, 300);
      });
      const input = titleInput(page);
      await input.focus();
      await input.press('End');
      await input.press('x');
      const expected = `${await input.inputValue()}`;
      await frame.waitForFunction(
        () => (window as unknown as { marker?: string }).marker === undefined,
        undefined,
        { timeout: 30_000 },
      );
      await frame.waitForFunction(
        (value) => document.title.trim() === value,
        expected,
        { timeout: 30_000 },
      );
      await carouselsBuilt(frame);
      expect(new URL(frame.url()).pathname).toBe(LANDING);
      const scrollY = await frame.evaluate(() => window.scrollY);
      // A loaded page is back at the scroll position it had: the browser restores it on a reload.
      expect(Math.abs(scrollY - 300)).toBeLessThanOrEqual(5);
    } finally {
      await browser.close();
    }
  });
}, 120_000);

it('a page that is not marked is patched in place, and is not loaded again', async () => {
  await withRig(inject('bundleDir'), async ({ cmsOrigin, previewOrigin }) => {
    const browser = await launch();
    try {
      const { page, frame } = await open(
        browser,
        cmsOrigin,
        previewOrigin,
        '/privacy-policy',
        'pages/privacy-policy',
      );
      await frame.evaluate(() => {
        (window as unknown as { marker: string }).marker = 'kept';
      });
      const input = titleInput(page);
      await input.focus();
      await input.press('End');
      await input.press('x');
      const expected = `${await input.inputValue()}`;
      await frame.waitForFunction(
        (value) => document.title.trim() === value,
        expected,
        { timeout: 30_000 },
      );
      expect(
        await frame.evaluate(
          () => (window as unknown as { marker: string }).marker,
        ),
      ).toBe('kept');
    } finally {
      await browser.close();
    }
  });
}, 120_000);

it('after a reload, a link on the landing page that goes to / swaps the page: the client router still works', async () => {
  await withRig(inject('bundleDir'), async ({ cmsOrigin, previewOrigin }) => {
    const browser = await launch();
    try {
      const { page, frame } = await open(
        browser,
        cmsOrigin,
        previewOrigin,
        LANDING,
        CAROUSEL_LABEL,
      );
      await carouselsBuilt(frame);
      await frame.evaluate(() => {
        (window as unknown as { marker: string }).marker = 'before the edit';
      });
      const input = titleInput(page);
      await input.focus();
      await input.press('End');
      await input.press('x');
      // The edit reloads the landing page: wait for the new document, with its carousels built.
      await frame.waitForFunction(
        () => (window as unknown as { marker?: string }).marker === undefined,
        undefined,
        { timeout: 30_000 },
      );
      await carouselsBuilt(frame);
      await frame.evaluate(() => {
        const log = { swaps: [] as string[] };
        (window as unknown as { swaps: string[] }).swaps = log.swaps;
        document.addEventListener('astro:before-swap', () =>
          log.swaps.push('before-swap'),
        );
        document.addEventListener('astro:page-load', () =>
          log.swaps.push('page-load'),
        );
      });
      await chooseClicks(page, 'Browse');
      await clickInFrame(page, frame.locator('a[href="/"]').first());
      await frame.waitForFunction(
        () =>
          (window as unknown as { swaps: string[] }).swaps.includes(
            'page-load',
          ),
        undefined,
        { timeout: 30_000 },
      );
      expect(
        await frame.evaluate(
          () => (window as unknown as { swaps: string[] }).swaps,
        ),
      ).toEqual(['before-swap', 'page-load']);
      expect(new URL(frame.url()).pathname).toBe('/');
      expect(
        await frame.evaluate(
          () => document.querySelector('a[href="/contact"]') !== null,
        ),
      ).toBe(true);
    } finally {
      await browser.close();
    }
  });
}, 120_000);

it('typing ten characters in one run on a marked page causes at most two reloads', async () => {
  await withRig(inject('bundleDir'), async ({ cmsOrigin, previewOrigin }) => {
    const browser = await launch();
    try {
      const { page, frame } = await open(
        browser,
        cmsOrigin,
        previewOrigin,
        LANDING,
        CAROUSEL_LABEL,
      );
      // Count the frame's reloads from inside it: sessionStorage survives a reload, so an init script can add one
      // per load, and the editor page (the parent) is never reloaded.
      await page.addInitScript(() => {
        sessionStorage.setItem(
          '__avcReloadCount',
          String(Number(sessionStorage.getItem('__avcReloadCount') ?? '0') + 1),
        );
      });
      await carouselsBuilt(frame);
      const input = titleInput(page);
      await input.focus();
      await input.press('End');
      await frame.evaluate(() =>
        sessionStorage.setItem('__avcReloadCount', '0'),
      );
      const start = await input.inputValue();
      // Ten characters as one run of typing, then the final title and the rebuilt carousels.
      const characters = 'abcdefghij';
      for (const character of characters) await input.press(character);
      await frame.waitForFunction(
        (value) => document.title.trim() === value,
        start + characters,
        { timeout: 30_000 },
      );
      await carouselsBuilt(frame);
      const reloads = await frame.evaluate(() =>
        Number(sessionStorage.getItem('__avcReloadCount') ?? '0'),
      );
      expect(reloads).toBeLessThanOrEqual(2);
    } finally {
      await browser.close();
    }
  });
}, 120_000);

it('twenty edit-and-reload cycles add no console errors and leave the carousels built', async () => {
  await withRig(inject('bundleDir'), async ({ cmsOrigin, previewOrigin }) => {
    const browser = await launch();
    try {
      const { page, frame } = await open(
        browser,
        cmsOrigin,
        previewOrigin,
        LANDING,
        CAROUSEL_LABEL,
      );
      await carouselsBuilt(frame);
      const errors: string[] = [];
      page.on('console', (message) => {
        if (message.type() === 'error') errors.push(message.text());
      });
      page.on('pageerror', (error) => errors.push(String(error)));
      const input = titleInput(page);
      await input.focus();
      await input.press('End');
      let expected = await input.inputValue();
      const durations: number[] = [];
      let baseline = -1;
      for (let cycle = 1; cycle <= 20; cycle++) {
        const character = String.fromCharCode(97 + (cycle % 26));
        expected += character;
        await frame.evaluate(() => {
          (window as unknown as { marker: string }).marker = 'before';
        });
        const started = Date.now();
        await input.press(character);
        await frame.waitForFunction(
          (value) => document.title.trim() === value,
          expected,
          { timeout: 30_000 },
        );
        await carouselsBuilt(frame);
        durations.push(Date.now() - started);
        if (cycle === 1) baseline = errors.length;
      }
      expect(frame.isDetached()).toBe(false);
      expect(page.isClosed()).toBe(false);
      expect(errors.length).toBe(baseline);
      const sorted = [...durations].sort((a, b) => a - b);
      console.log(
        `reload cycles: median ${percentile(sorted, 50)} ms, p95 ${percentile(sorted, 95)} ms, n ${sorted.length}; console errors ${errors.length}`,
      );
    } finally {
      await browser.close();
    }
  });
}, 300_000);
