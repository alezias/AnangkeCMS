// Browser. The status bar, with no build running, shows the sync line and, on a site with builds off, that they are off. It
// has no live region, so the status poll that runs every few seconds announces nothing. A failed build's line is covered by the editor's unit tests. The texts are
// those of cms-editor/src/strings/en.ts; this test does not import cms-editor (a cms-server test never does).
import {
  type Browser,
  type BrowserContext,
  chromium,
  type Page,
} from 'playwright';
import { expect as browserExpect } from 'playwright/test';
import { afterAll, beforeAll, describe, inject, it } from 'vitest';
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

async function openEditor(page: Page, cmsOrigin: string): Promise<void> {
  await page.goto(`${cmsOrigin}/editor/`);
  await page.locator(`#list-panel-page li[data-key="${HOME}"]`).waitFor();
}

describe('the status bar, with nothing running', () => {
  it('shows the sync line and that builds are off, with no live region that an idle poll could announce', async () => {
    await withRig(BUNDLE, async ({ cmsOrigin }) => {
      const context: BrowserContext = await browserOf().newContext({
        viewport: { width: 1024, height: 768 },
      });
      try {
        const page = await context.newPage();
        await openEditor(page, cmsOrigin);
        const lines = page.locator('footer > ul > li');
        await browserExpect(lines).toHaveText(
          [/^Synced \d{2}:\d{2}$|^Not synced yet$/, 'Builds are off'],
          { timeout: 30_000 },
        );
        const sync = lines.first();
        // A sync that happened shows its hours and minutes, and its tooltip has the full time with seconds.
        if ((await sync.textContent())?.startsWith('Synced ') === true)
          await browserExpect(sync).toHaveAttribute(
            'title',
            /^Synced \d{2}:\d{2}:\d{2}$/,
          );
        await browserExpect(
          page.locator('footer [aria-live], footer [role="status"]'),
        ).toHaveCount(0);
      } finally {
        await context.close();
      }
    });
  }, 120_000);
});
