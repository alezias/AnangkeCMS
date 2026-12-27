// Browser. A save sent while the preview node is down is not lost: the editor keeps it, says in the status bar that it
// will be saved when the preview is ready, and sends it again once the node is back. The texts are those of
// cms-editor/src/strings/en.ts; this test does not import cms-editor (a cms-server test never does).
import path from 'node:path';
import { type Browser, chromium } from 'playwright';
import { expect as browserExpect } from 'playwright/test';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { git } from '../helpers/git.ts';
import { renderedAt } from './rendered-at.ts';
import { withRig } from './rig.ts';

const BUNDLE = inject('bundleDir');
const HOME = 'homepage/-index';
const WAITS = 'It will be saved when the preview is ready.';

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

describe('a save while the preview node is down', () => {
  it('waits, says so, and saves once when the node is back', async () => {
    await withRig(BUNDLE, async ({ cmsOrigin, remote, running }) => {
      const context = await browserOf().newContext();
      try {
        const page = await context.newPage();
        const answers: number[] = [];
        page.on('response', (response) => {
          if (
            response.request().method() === 'PUT' &&
            response.url().endsWith('/api/changes')
          )
            answers.push(response.status());
        });
        const { bundleId } = running.supervisor.status();
        if (bundleId === null) throw new Error('the node serves no bundle');
        // The node stops as the save leaves the page, so the editor still takes it for ready.
        let stopped = false;
        await page.route('**/api/changes', async (route) => {
          if (route.request().method() === 'PUT' && !stopped) {
            stopped = true;
            await running.supervisor.stop();
          }
          await route.continue();
        });
        await page.goto(`${cmsOrigin}/editor/`);
        await renderedAt(page, '/').waitFor({ state: 'attached' });
        await page.locator(`aside li[data-key="${HOME}"]`).waitFor();
        await page
          .locator(`aside li[data-key="${HOME}"] button`)
          .first()
          .click();
        await page
          .locator(`section.form[data-document="${HOME}"] input`)
          .first()
          .fill('Saved late');
        await page.getByRole('button', { name: /^Save( \(\d+\))?$/ }).click();

        const line = page.locator('footer [role="status"]');
        await browserExpect(line).toHaveText(WAITS, { timeout: 15_000 });
        // The editor may have tried again already: it takes the node for ready until it reads the status.
        expect(new Set(answers)).toStrictEqual(new Set([503]));
        const started = await running.supervisor.start({
          bundleId,
          dir: BUNDLE,
        });
        expect(started).toStrictEqual({ ok: true });
        await browserExpect(line).toHaveCount(0, { timeout: 30_000 });
        expect(answers.filter((status) => status !== 503)).toStrictEqual([200]);
        expect(answers.at(-1)).toBe(200);
        const repo = path.join(path.dirname(remote), '.cms/sample-site/repo');
        expect(
          (
            await git(repo, ['rev-list', '--count', 'origin/main..cms/work'])
          ).trim(),
        ).toBe('1');
      } finally {
        await context.close();
      }
    });
  }, 120_000);
});
