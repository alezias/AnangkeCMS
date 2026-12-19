// Browser. Chromium opens the shell at /editor/ on cms.localhost and the product landing page. The breadcrumb line
// above the form names the page and the document, follows a page change, and adds the path of the field that has the focus.
// Its step for a nested group reveals it again after the user closed it. The texts are the English ones of
// cms-editor/src/strings/en.ts; this test does not import cms-editor (a cms-server test never does).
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

const PAGE = 'landing/product';
const PATH = '/landing/product';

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

/** The frame on the preview origin, whatever its path is now. */
function frameOf(page: Page, previewOrigin: string): Frame {
  const frame = page
    .frames()
    .find((item) => item.url().startsWith(previewOrigin));
  if (frame === undefined) throw new Error('no preview frame');
  return frame;
}

/** The status line of the footer whose text matches (its `ok` level). */
function statusLine(page: Page, text: string | RegExp) {
  return page.locator('footer p[data-level="ok"]').filter({ hasText: text });
}

/** Moves the frame to a page of the site, as a click inside it would: the frame keeps its preview cookie. */
async function goTo(
  page: Page,
  previewOrigin: string,
  path: string,
): Promise<void> {
  await frameOf(page, previewOrigin).evaluate((next) => {
    location.assign(next);
  }, path);
}

describe('the breadcrumb line at /editor/ on the CMS origin', () => {
  it('follows a page change, and a step reveals a nested group the user closed', async () => {
    await withRig(inject('bundleDir'), async ({ cmsOrigin, previewOrigin }) => {
      const context: BrowserContext = await browserOf().newContext();
      try {
        const page = await context.newPage();
        const pageErrors: string[] = [];
        page.on('pageerror', (error) => pageErrors.push(error.message));
        await page.goto(`${cmsOrigin}/editor/`);
        await statusLine(page, /^Page \/ rendered in /).waitFor({
          state: 'attached',
        });
        await goTo(page, previewOrigin, PATH);
        await statusLine(page, /^Page \/landing\/product rendered in /).waitFor(
          { state: 'attached' },
        );
        await page
          .locator('aside li', { hasText: PAGE })
          .getByRole('button')
          .click();
        await page.getByRole('heading', { name: `Editing ${PAGE}` }).waitFor();

        // The page and the document, the document the current step.
        const nav = page.getByRole('navigation', { name: 'Breadcrumb' });
        const steps = nav.getByRole('listitem');
        await browserExpect(steps).toHaveText([`Page ${PATH}`, PAGE]);
        await browserExpect(steps.last()).toHaveAttribute(
          'aria-current',
          'location',
        );

        // The focus gives the field path: the label of the button of the first block (a banner).
        const form = page.locator('section.form');
        const group = form.locator(
          'details[data-path=\'["blocks",0,"button"]\']',
        );
        const label = group.locator('input[id$="-label"]').first();
        await label.focus();
        await browserExpect(steps).toHaveText([
          `Page ${PATH}`,
          PAGE,
          'blocks',
          'Item 1',
          'button',
          'label',
        ]);

        // The user closes the group; its step opens it again and puts the focus on its first control.
        await group.locator('> summary').click();
        await browserExpect(group).not.toHaveAttribute('open', '');
        await nav.getByRole('button', { name: 'button', exact: true }).click();
        await browserExpect(group).toHaveAttribute('open', '');
        await browserExpect(label).toBeFocused();

        // The page changes: the line shows the new page, or the document has closed with it.
        await goTo(page, previewOrigin, '/');
        await frameOf(page, previewOrigin).waitForURL('**/');
        await statusLine(page, /^Page \/ rendered in /).waitFor({
          state: 'attached',
        });
        await browserExpect
          .poll(async () => {
            const first = nav.getByRole('listitem').first();
            return (await first.count()) === 0
              ? 'Page /'
              : await first.textContent();
          })
          .toBe('Page /');
        expect(pageErrors).toEqual([]);
      } finally {
        await context.close();
      }
    });
  }, 180_000);
});
