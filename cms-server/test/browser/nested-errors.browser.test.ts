// Browser. Chromium opens the shell at /editor/ on cms.localhost and the product landing page.
// The yearly price of a plan is optional, so clearing it in the form removes its key and nothing is refused. A draft stored by
// an earlier editor can still hold the empty text there, which the preview refuses: its render answers 422 with the path of
// that field, inside a plan (a list item) of the pricing block. The message shows under that field, once, and not on the plans
// list or the block. The texts are the English ones of cms-editor/src/strings/en.ts; this test does not import cms-editor (a
// cms-server test never does).
import {
  type Browser,
  type BrowserContext,
  chromium,
  type Frame,
  type Locator,
  type Page,
} from 'playwright';
import { expect as browserExpect } from 'playwright/test';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { renderedAt } from './rendered-at.ts';
import { withRig } from './rig.ts';

const PAGE = 'landing/product';
const PATH = '/landing/product';
/** The editor's words for a refusal it has no closer words for: the site's schema wants a number, not the empty text. */
const REFUSED = 'the site does not accept this value';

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

/** The control of the field with this key, inside `scope`. The form gives each control an id that ends with its key. */
function fieldIn(scope: Locator, key: string): Locator {
  return scope.locator(`input[id$="-${key}"], textarea[id$="-${key}"]`).first();
}

describe('a 422 on a field of a list item at /editor/ on the CMS origin', () => {
  it('shows the message of a refused price under that field, inside its plan', async () => {
    await withRig(inject('bundleDir'), async ({ cmsOrigin, previewOrigin }) => {
      const context: BrowserContext = await browserOf().newContext();
      try {
        const page = await context.newPage();
        const pageErrors: string[] = [];
        page.on('pageerror', (error) => pageErrors.push(error.message));
        await page.goto(`${cmsOrigin}/editor/`);
        await renderedAt(page, '/').waitFor({
          state: 'attached',
        });

        // The frame goes to the page, and the editor opens its form from the side panel. The pricing block and its first
        // plan are closed rows: each opens from its toggle.
        const form = page.locator('section.form');
        const openPlan = async (): Promise<void> => {
          await goTo(page, previewOrigin, PATH);
          await frameOf(page, previewOrigin).waitForURL(`**${PATH}`);
          await renderedAt(page, '/landing/product').waitFor({
            state: 'attached',
          });
          await page
            .locator('aside li', { hasText: PAGE })
            .getByRole('button')
            .click();
          await page.locator(`section.form[data-document="${PAGE}"]`).waitFor();
          // The editor keeps which rows were open over a reload, so only a closed one is clicked.
          for (const row of ['["blocks",2]', '["blocks",2,"plans",0]']) {
            const toggle = form.locator(
              `.list-row[data-path='${row}'] > .row-head > .row-toggle`,
            );
            if ((await toggle.getAttribute('aria-expanded')) === 'false')
              await toggle.click();
          }
        };
        await openPlan();

        // The stored draft gets the empty text where a number was typed, and the editor is loaded again with it.
        await fieldIn(form, 'price_yearly').fill('500');
        await page.waitForFunction(() =>
          Object.values(localStorage).some((value) =>
            value.includes('"price_yearly":500'),
          ),
        );
        await page.evaluate(() => {
          for (const [key, value] of Object.entries(localStorage))
            localStorage.setItem(
              key,
              value.replace('"price_yearly":500', '"price_yearly":""'),
            );
        });
        await page.reload();
        await renderedAt(page, '/').waitFor({ state: 'attached' });
        await openPlan();
        const field = form
          .locator('.field')
          .filter({ has: page.locator('.label', { hasText: /^Yearly price/ }) })
          .first();
        await browserExpect(field).toHaveAttribute('data-invalid', 'true', {
          timeout: 30_000,
        });
        await browserExpect(field.locator('.error')).toHaveText(REFUSED);
        // Shown once: on the field, not again on the plans list or the block.
        await browserExpect(form.getByText(REFUSED)).toHaveCount(1);
        expect(pageErrors).toEqual([]);
      } finally {
        await context.close();
      }
    });
  }, 180_000);
});
