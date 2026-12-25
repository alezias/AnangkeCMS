// Browser. The editor's shortcuts with the focus inside the preview frame, by real key presses: Ctrl+S saves a change,
// Ctrl+backslash hides and shows the panel, and any other key stays the page's. An event a site script makes does nothing.
// The texts are the English ones of cms-editor/src/strings/en.ts; this test does not import cms-editor (a cms-server
// test never does).
import {
  type Browser,
  type BrowserContext,
  chromium,
  type Frame,
  type Page,
} from 'playwright';
import { expect as browserExpect } from 'playwright/test';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { withRig } from './rig.ts';

const BUNDLE = inject('bundleDir');
const HOME = 'homepage/-index';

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

/** The frame of the previewed page. */
async function previewFrame(page: Page): Promise<Frame> {
  const handle = await page.locator('#preview').elementHandle();
  const frame = await handle?.contentFrame();
  if (!frame) throw new Error('no preview frame');
  return frame;
}

/** Puts the focus on a link of the previewed page, and notes each key the page gets from then on. */
async function focusPage(page: Page): Promise<Frame> {
  const frame = await previewFrame(page);
  await frame.locator('a[href]:visible').first().focus();
  await frame.evaluate(() => {
    const seen: [string, boolean][] = [];
    Object.assign(window, { seenKeys: seen });
    // On the window after the bridge, so the note shows whether the bridge stopped the browser's own action.
    window.addEventListener(
      'keydown',
      (event) => seen.push([event.key, event.defaultPrevented]),
      true,
    );
  });
  expect(await page.evaluate(() => document.activeElement?.id)).toBe('preview');
  return frame;
}

const seenKeys = (frame: Frame) =>
  frame.evaluate(() =>
    (window as unknown as { seenKeys: [string, boolean][] }).seenKeys.splice(0),
  );

describe('the shortcuts inside the preview frame', () => {
  it('saves a change, hides and shows the panel, and leaves other keys to the page', async () => {
    await withRig(BUNDLE, async ({ cmsOrigin }) => {
      const context: BrowserContext = await browserOf().newContext({
        viewport: { width: 1280, height: 800 },
      });
      try {
        const page = await context.newPage();
        const saves: string[] = [];
        page.on('request', (request) => {
          if (
            request.url().includes('/api/changes') &&
            request.method() === 'PUT'
          )
            saves.push(request.url());
        });
        await page.goto(`${cmsOrigin}/editor/`);
        await page.locator(`#list-panel-page li[data-key="${HOME}"]`).waitFor();
        await page
          .locator(`#list-panel-page li[data-key="${HOME}"] > button`)
          .first()
          .click();
        await page
          .locator(`section.form[data-document="${HOME}"] input[type="text"]`)
          .first()
          .fill('Saved from the preview');
        const save = page
          .locator('#editor-pane > section.save-bar')
          .getByRole('button', { name: /^Save/ });
        await browserExpect(save).toHaveText(/Save \(1\)/);
        await browserExpect(
          page.frameLocator('#preview').getByText('Saved from the preview'),
        ).toBeVisible({ timeout: 30_000 });

        const frame = await focusPage(page);
        await page.keyboard.press('a');
        await page.keyboard.press('Control+f');
        expect(await seenKeys(frame)).toEqual([
          ['a', false],
          ['Control', false],
          ['f', false],
        ]);
        // A site script cannot make the bridge send one.
        await frame.evaluate(() => {
          document.body.dispatchEvent(
            new KeyboardEvent('keydown', {
              key: '\\',
              ctrlKey: true,
              bubbles: true,
              cancelable: true,
            }),
          );
        });
        await seenKeys(frame);

        await page.keyboard.press('Control+s');
        expect(await seenKeys(frame)).toEqual([
          ['Control', false],
          ['s', true],
        ]);
        await browserExpect(
          page.locator('.save-bar .drawer-saved .drawer-toggle'),
        ).toHaveText('Saved, not published (1)', { timeout: 30_000 });
        expect(saves).toHaveLength(1);
        const main = page.locator('main');
        await browserExpect(main).not.toHaveAttribute('data-panel', 'hidden');

        const again = await focusPage(page);
        await page.keyboard.press('Control+\\');
        await browserExpect(main).toHaveAttribute('data-panel', 'hidden');
        expect((await seenKeys(again)).at(-1)).toEqual(['\\', true]);
        await focusPage(page);
        await page.keyboard.press('Control+\\');
        await browserExpect(main).not.toHaveAttribute('data-panel', 'hidden');
      } finally {
        await context.close();
      }
    });
  }, 240_000);
});
