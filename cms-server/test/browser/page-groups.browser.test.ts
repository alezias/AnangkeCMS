// Browser. The side panel groups the documents by the page: a document of the page is under This page, a changed document of
// another page is under Unsaved changes with its Discard, and the breadcrumb's root names the page and returns to its list.
// The texts are the English ones of cms-editor/src/strings/en.ts; this test does not import cms-editor (a cms-server test never does).
import {
  type Browser,
  type BrowserContext,
  chromium,
  type Frame,
  type Page,
} from 'playwright';
import { expect as browserExpect } from 'playwright/test';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { renderedAt } from './rendered-at.ts';
import { withRig } from './rig.ts';

const BUNDLE = inject('bundleDir');
const HOME = 'homepage/-index';
const CONTACT = 'contact/-index';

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

/** Moves the frame to a page of the site, and waits for its render to be reported. */
async function goTo(
  page: Page,
  previewOrigin: string,
  path: string,
): Promise<void> {
  await frameOf(page, previewOrigin).evaluate((next) => {
    location.assign(next);
  }, path);
  await frameOf(page, previewOrigin).waitForURL(`**${path}`);
  await renderedAt(page, path).waitFor({
    state: 'attached',
  });
}

describe('the side panel groups the documents of the page, and the breadcrumb names it', () => {
  it('lists a changed document of another page in the unsaved drawer only, and the root of the breadcrumb returns to the list', async () => {
    await withRig(BUNDLE, async ({ cmsOrigin, previewOrigin }) => {
      const context: BrowserContext = await browserOf().newContext();
      try {
        const page = await context.newPage();
        const pageErrors: string[] = [];
        page.on('pageerror', (error) => pageErrors.push(error.message));
        await page.goto(`${cmsOrigin}/editor/`);
        await renderedAt(page, '/').waitFor({
          state: 'attached',
        });
        const thisPage = page.locator(
          'section[aria-labelledby="list-group-this-page"]',
        );
        const unsaved = page.locator('.drawer-unsaved');

        // The home page's document is a document of this page: changed, and then left by a Back, with its draft kept.
        await thisPage.locator(`li[data-key="${HOME}"] > button`).click();
        await page.locator(`section.form[data-document="${HOME}"]`).waitFor();
        await page
          .locator('section.form input[type="text"]')
          .first()
          .fill('Draft home title');
        await page.locator('.panel-back').click();
        await browserExpect(thisPage).toBeVisible();

        // On the contact page the home page's document is not this page's: it is listed in the unsaved drawer, with Discard.
        await goTo(page, previewOrigin, '/contact');
        await browserExpect(unsaved).toContainText('Unsaved changes (1)');
        await unsaved.locator('.drawer-toggle').click();
        await browserExpect(
          unsaved.locator(`li[data-key="${HOME}"]`),
        ).toHaveCount(1);
        await browserExpect(
          unsaved
            .locator(`li[data-key="${HOME}"]`)
            .getByRole('button', { name: /^Discard / }),
        ).toBeVisible();
        await browserExpect(
          thisPage.locator(`li[data-key="${HOME}"]`),
        ).toHaveCount(0);

        // The contact document opens from This page; the back button names the tab, and the picker the page.
        await thisPage.locator(`li[data-key="${CONTACT}"] > button`).click();
        await page
          .locator(`section.form[data-document="${CONTACT}"]`)
          .waitFor();
        const back = page.locator('.panel-back');
        await browserExpect(back).toHaveText('By page');
        await browserExpect(page.locator('.page-button')).toHaveText(
          'Contact Us',
        );

        // The back link goes to the list of the page.
        await back.click();
        await browserExpect(page.locator('section.form')).toHaveCount(0);
        await browserExpect(page.locator('#list-view')).toBeVisible();
        await browserExpect(page.locator('#list-tab-page')).toHaveAttribute(
          'aria-selected',
          'true',
        );
        expect(pageErrors).toEqual([]);
      } finally {
        await context.close();
      }
    });
  }, 180_000);

  it('adds no row for a changed post that a page reads and does not show, and marks the row of one it shows', async () => {
    await withRig(BUNDLE, async ({ cmsOrigin, previewOrigin }) => {
      const context: BrowserContext = await browserOf().newContext();
      try {
        const page = await context.newPage();
        await page.goto(`${cmsOrigin}/editor/`);
        await renderedAt(page, '/').waitFor({
          state: 'attached',
        });
        const thisPage = page.locator(
          'section[aria-labelledby="list-group-this-page"]',
        );
        const rowOf = (key: string) =>
          thisPage.locator(`li[data-key="${key}"]`);
        /** Opens a post from the page's list, changes its title and goes back. */
        const change = async (key: string) => {
          await rowOf(key).locator(':scope > button').click();
          await page.locator(`section.form[data-document="${key}"]`).waitFor();
          await page
            .locator('section.form input[type="text"]')
            .first()
            .fill('A changed title');
          await page.locator('.panel-back').click();
          await browserExpect(thisPage).toBeVisible();
        };

        // The second page of the blog shows this post; the first reads it and does not show it.
        await goTo(page, previewOrigin, '/blog/page/2');
        await change('blog/blog-1');
        await browserExpect(
          rowOf('blog/blog-1').locator('.draft-dot'),
        ).toHaveCount(1);
        await goTo(page, previewOrigin, '/blog');
        await change('blog/blog-2');
        await browserExpect(
          rowOf('blog/blog-2').locator('.draft-dot'),
        ).toHaveCount(1);
        await browserExpect(rowOf('blog/blog-1')).toHaveCount(0);

        // The drawer still holds the post that has no row, and opens it.
        const unsaved = page.locator('.drawer-unsaved');
        await unsaved.locator('.drawer-toggle').click();
        await unsaved
          .locator('li[data-key="blog/blog-1"] button')
          .first()
          .click();
        await page
          .locator('section.form[data-document="blog/blog-1"]')
          .waitFor();
      } finally {
        await context.close();
      }
    });
  }, 180_000);

  it('says beside the key of a shared document that other pages use it, and wraps that under the key in a narrow panel', async () => {
    await withRig(BUNDLE, async ({ cmsOrigin }) => {
      const context: BrowserContext = await browserOf().newContext({
        viewport: { width: 1280, height: 720 },
      });
      try {
        const page = await context.newPage();
        await page.goto(`${cmsOrigin}/editor/`);
        await renderedAt(page, '/').waitFor({
          state: 'attached',
        });
        const chip = page.locator('section.form .doc-chip');
        const heading = page.locator('section.form .doc-title > h2');
        /** How far below the middle of the name the middle of the chip is, in pixels. */
        const drop = async () => {
          const [name, mark] = await Promise.all([
            heading.boundingBox(),
            chip.boundingBox(),
          ]);
          if (name === null || mark === null) throw new Error('not drawn');
          return mark.y + mark.height / 2 - (name.y + name.height / 2);
        };
        const open = async (key: string) => {
          await page
            .locator(`#list-panel-page li[data-key="${key}"] > button`)
            .click();
          await page.locator(`section.form[data-document="${key}"]`).waitFor();
        };

        await open(HOME);
        await browserExpect(chip).toHaveCount(0);
        await page.locator('.panel-back').click();

        await open('data:src/config/menu.json');
        await browserExpect(chip).toHaveText('Also used on other pages');
        await browserExpect(heading).toHaveAccessibleDescription(
          'Also used on other pages',
        );
        // One line with the name at the panel's own width, in the longer of the two languages too.
        await page.locator('footer select').selectOption('es');
        await browserExpect(chip).toHaveText('También se usa en otras páginas');
        expect(Math.abs(await drop())).toBeLessThan(6);
        // A narrow panel puts it under the name, and it stays within the panel.
        await page.locator('[role="separator"]').press('Home');
        await browserExpect.poll(drop).toBeGreaterThan(12);
        const past = await page.evaluate(() => {
          const right = (selector: string) =>
            document.querySelector(selector)?.getBoundingClientRect().right ??
            Number.NaN;
          return right('.doc-chip') - right('section.form');
        });
        expect(past).toBeLessThanOrEqual(0);
      } finally {
        await context.close();
      }
    });
  }, 180_000);

  it('reads the schema again once the site is built, after a first read that answered while it was building', async () => {
    await withRig(BUNDLE, async ({ cmsOrigin }) => {
      const context: BrowserContext = await browserOf().newContext();
      try {
        const page = await context.newPage();
        const pageErrors: string[] = [];
        page.on('pageerror', (error) => pageErrors.push(error.message));
        let schemaReads = 0;
        let answered: () => void = () => undefined;
        const firstAnswered = new Promise<void>((resolve) => {
          answered = resolve;
        });
        await page.route('**/api/schema', async (route) => {
          schemaReads += 1;
          if (schemaReads > 1) return route.continue();
          await route.fulfill({
            status: 503,
            contentType: 'text/plain',
            body: 'The site is still being built',
          });
          answered();
          return undefined;
        });
        // The first status answer waits until the 503 is delivered, so the site is built after the first read.
        let statusHeld = false;
        await page.route('**/api/status', async (route) => {
          if (!statusHeld) {
            statusHeld = true;
            await firstAnswered;
          }
          await route.continue();
        });
        await page.goto(`${cmsOrigin}/editor/`);
        await renderedAt(page, '/').waitFor({
          state: 'attached',
        });
        await expect.poll(() => schemaReads).toBe(2);

        // The schema the second read kept is shared: opening All site content reads nothing.
        await page.getByRole('tab', { name: 'All site content' }).click();
        await browserExpect(page.locator('#list-tab-all')).toHaveAttribute(
          'aria-selected',
          'true',
        );
        expect(schemaReads).toBe(2);
        expect(pageErrors).toEqual([]);
      } finally {
        await context.close();
      }
    });
  }, 180_000);
});
