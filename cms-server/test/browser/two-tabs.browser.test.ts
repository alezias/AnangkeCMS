// Browser. Two tabs on one document: a save over what the other tab saved joins the two changes, and only a field both
// changed is asked about, by its label. The texts are those of cms-editor/src/strings/en.ts; this test does not import
// cms-editor (a cms-server test never does).
import { type Browser, chromium, type Page } from 'playwright';
import { expect as browserExpect } from 'playwright/test';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { withRig } from './rig.ts';

const BUNDLE = inject('bundleDir');
const POST = 'blog/blog-1';
const LONG_TITLE =
  'The first tab gave this post a title far longer than one line of the panel can hold';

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

/** The editor with the post's form open, from the content tree. */
async function openPost(page: Page, cmsOrigin: string): Promise<void> {
  await page.goto(`${cmsOrigin}/editor/`);
  await page.getByRole('tab', { name: 'All site content' }).click();
  await page.locator('[data-tree-id="collection:blog"] > .tree-row').click();
  await page.locator(`[data-tree-id="document:${POST}"]`).click();
  await page.locator(`section.form[data-document="${POST}"]`).waitFor();
}

const field = (page: Page, label: RegExp) =>
  page
    .locator('section.form .field')
    .filter({ has: page.locator('.label', { hasText: label }) })
    .locator('input, textarea')
    .first();

const saveOf = (page: Page) =>
  page.locator('.save-actions > button', { hasText: /^Save/ });

/** The post's front matter as the server holds it. */
const savedData = (page: Page) =>
  page.evaluate(async (key) => {
    const response = await fetch(
      `/api/documents?key=${encodeURIComponent(key)}`,
    );
    const doc: { value: { data: { title: string; description: string } } } =
      await response.json();
    return doc.value.data;
  }, POST);

describe('two tabs on one document', () => {
  it('joins what each tab saved, and asks only for a field both changed', async () => {
    await withRig(BUNDLE, async ({ cmsOrigin }) => {
      if (browser === undefined) throw new Error('Chromium did not start');
      const context = await browser.newContext();
      try {
        const first = await context.newPage();
        const second = await context.newPage();
        await openPost(first, cmsOrigin);
        await openPost(second, cmsOrigin);

        // Each tab changes a field of its own. The second never showed the first one's change.
        await field(first, /^Description/).fill('Described in the first tab');
        await saveOf(first).click();
        await first.getByText('Saved.', { exact: true }).waitFor();
        await field(second, /^Title/).fill('Titled in the second tab');
        await saveOf(second).click();
        await second
          .getByText('Changes made elsewhere were joined.', { exact: true })
          .waitFor();
        await browserExpect(field(second, /^Description/)).toHaveValue(
          'Described in the first tab',
        );
        await expect
          .poll(() => savedData(second))
          .toMatchObject({
            title: 'Titled in the second tab',
            description: 'Described in the first tab',
          });
        expect(await second.locator('.conflict').count()).toBe(0);

        // Both change the title now, and the second also the description, which the first did not touch again.
        await openPost(first, cmsOrigin);
        await field(first, /^Title/).fill(LONG_TITLE);
        await saveOf(first).click();
        await first.getByText('Saved.', { exact: true }).waitFor();
        await field(second, /^Title/).fill('Second title');
        await field(second, /^Description/).fill('Second description');
        // The second tab is scrolled down, as a long form is while it is edited, when its save is refused.
        await second.locator('.pane-scroll').evaluate((pane) => {
          pane.scrollTop = pane.scrollHeight;
        });
        expect(
          await second
            .locator('.pane-scroll')
            .evaluate((pane) => pane.scrollTop),
        ).toBeGreaterThan(0);
        await saveOf(second).click();
        const notice = second.locator('.pane-scroll > .conflict');
        await browserExpect(notice.locator('li button')).toHaveText(['Title']);
        // The notice sits at the top of the area, and it is brought into view when it arrives: its top is inside the area.
        const place = await second.evaluate(() => {
          const pane = document.querySelector('.pane-scroll');
          const shown = document.querySelector('.pane-scroll > .conflict');
          if (pane === null || shown === null)
            throw new Error('no scroll area or conflict notice');
          const paneBox = pane.getBoundingClientRect();
          return {
            paneTop: paneBox.top,
            paneBottom: paneBox.bottom,
            noticeTop: shown.getBoundingClientRect().top,
          };
        });
        expect(place.noticeTop).toBeGreaterThanOrEqual(place.paneTop);
        expect(place.noticeTop).toBeLessThan(place.paneBottom);
        // What the first tab saved shows under the name, cut to one line that does not widen the panel.
        await browserExpect(notice.locator('li p')).toHaveText(
          `Other version: ${LONG_TITLE}`,
        );
        expect(
          await second
            .locator('.pane-scroll')
            .evaluate((pane) => pane.scrollWidth - pane.clientWidth),
        ).toBe(0);
        await notice.getByRole('button', { name: 'Title' }).click();
        await browserExpect(field(second, /^Title/)).toBeFocused();
        await notice.getByRole('button', { name: 'Keep mine' }).click();
        await browserExpect(notice).toHaveCount(0);
        await saveOf(second).click();
        await expect
          .poll(() => savedData(second))
          .toMatchObject({
            title: 'Second title',
            description: 'Second description',
          });
      } finally {
        await context.close();
      }
    });
  }, 240_000);
});
