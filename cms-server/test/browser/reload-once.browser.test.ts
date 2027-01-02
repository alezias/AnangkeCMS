// Browser. A page the site marks to reload, with an unsaved change: it loads once for the change and then stays, however
// often the editor sends the same draft to the page that has just loaded.
import { chromium } from 'playwright';
import { expect, inject, it } from 'vitest';
import { renderedAt } from './rendered-at.ts';
import { withRig } from './rig.ts';

it('a marked page with an unsaved change reloads once and then stays', async () => {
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
      await renderedAt(page, '/').waitFor({ state: 'attached' });
      await page
        .frames()
        .find((item) => item.url().startsWith(previewOrigin))
        ?.evaluate(() => {
          location.assign('/landing/home-v2');
        });
      await renderedAt(page, '/landing/home-v2').waitFor({ state: 'attached' });
      await page
        .locator('aside li', { hasText: 'landing/home-v2' })
        .getByRole('button')
        .click();
      const input = page
        .locator(
          'section.form[data-document="landing/home-v2"] input[type=text]',
        )
        .first();
      await input.waitFor();
      let loads = 0;
      // Requests for a page, not navigations: a change of the address within a page is not a load.
      page.on('request', (request) => {
        if (
          request.isNavigationRequest() &&
          request.url().startsWith(previewOrigin)
        )
          loads += 1;
      });
      await input.fill(`${await input.inputValue()} again`);
      await expect.poll(() => loads, { timeout: 30_000 }).toBe(1);
      // A page that reloads without end does so about once a second.
      await page.waitForTimeout(8_000);
      expect(loads).toBe(1);
    } finally {
      await browser.close();
    }
  });
}, 240_000);
