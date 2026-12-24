// Browser. The line under a disabled Publish: it appears with an unsaved draft and is tied to the button, goes after Save, and in
// Spanish at 320 px it holds its text within the width. The texts are those of cms-editor/src/strings/en.ts and es.ts; this
// test does not import cms-editor (a cms-server test never does).
import { type Browser, chromium, type Page } from 'playwright';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { withRig } from './rig.ts';

const bundle = inject('bundleDir');
const post = 'blog/blog-1';
let browser: Browser;

beforeAll(async () => {
  browser = await chromium.launch({
    headless: true,
    executablePath:
      process.env.CHROME_PATH ||
      'C:/Program Files/Google/Chrome/Application/chrome.exe',
  });
}, 120_000);
afterAll(async () => {
  await browser?.close();
});

async function openPost(
  page: Page,
  cmsOrigin: string,
  previewOrigin: string,
  rendered: RegExp,
  key: string,
) {
  await page.goto(`${cmsOrigin}/editor/`);
  await page
    .locator('footer p[data-level="ok"]')
    .first()
    .waitFor({ state: 'attached' });
  const frame = page
    .frames()
    .find((item) => item.url().startsWith(previewOrigin));
  if (!frame) throw new Error('preview frame missing');
  await frame.evaluate(() => location.assign('/blog/blog-1'));
  await page
    .locator('footer p[data-level="ok"]')
    .filter({ hasText: rendered })
    .waitFor({ state: 'attached' });
  await page
    .locator('aside li', { hasText: post })
    .getByRole('button', { name: post })
    .click();
  await page.locator(`section.form[data-document="${key}"]`).waitFor();
}

function title(page: Page) {
  return page
    .locator('section.form .field')
    .filter({ has: page.locator('.label', { hasText: /^Title/ }) })
    .locator('input, textarea')
    .first();
}

describe('the reason under a disabled Publish', () => {
  it('shows with an unsaved draft, is tied to the button, and goes after Save', async () => {
    await withRig(bundle, async ({ cmsOrigin, previewOrigin }) => {
      const context = await browser.newContext();
      try {
        const page = await context.newPage();
        await openPost(
          page,
          cmsOrigin,
          previewOrigin,
          /^Page \/blog\/blog-1 rendered in /,
          post,
        );
        const publish = page.getByRole('button', {
          name: /^Publish( \(\d+\))?$/,
        });
        const reason = page.locator('#publish-reason');
        // Nothing is saved yet: Publish is off, and the line of the saved drawer says why.
        await page.locator('#drawer-note-saved').waitFor();
        await expect
          .poll(() => publish.getAttribute('aria-disabled'))
          .toBe('true');
        expect(await publish.getAttribute('aria-describedby')).toBe(
          'drawer-note-saved',
        );
        expect(await reason.count()).toBe(0);
        await title(page).fill('A draft title');
        await reason.waitFor();
        expect(await reason.textContent()).toBe(
          'Save your changes to publish them.',
        );
        expect(await publish.getAttribute('aria-disabled')).toBe('true');
        expect(await publish.getAttribute('aria-describedby')).toBe(
          'publish-reason',
        );
        // Records every text the line takes from the click on: a busy Save must show no line other than the unsaved one.
        await page.evaluate(() => {
          const seen: string[] = [];
          (window as unknown as { seenReasons: string[] }).seenReasons = seen;
          new MutationObserver(() => {
            const text = document.querySelector('#publish-reason')?.textContent;
            if (text !== undefined && text !== null) seen.push(text);
          }).observe(document.body, {
            childList: true,
            subtree: true,
            characterData: true,
          });
        });
        await page.getByRole('button', { name: /^Save( \(\d+\))?$/ }).click();
        await reason.waitFor({ state: 'detached' });
        const seen = await page.evaluate(
          () => (window as unknown as { seenReasons: string[] }).seenReasons,
        );
        expect(
          seen.filter((text) => text !== 'Save your changes to publish them.'),
        ).toStrictEqual([]);
        await page
          .locator('button[aria-disabled="false"]', { hasText: 'Publish' })
          .waitFor();
        expect(await publish.getAttribute('aria-describedby')).toBeNull();
      } finally {
        await context.close();
      }
    });
  }, 240_000);

  it('holds the Spanish line within its width at 320 px', async () => {
    await withRig(bundle, async ({ cmsOrigin, previewOrigin }) => {
      const context = await browser.newContext({
        locale: 'es-ES',
        viewport: { width: 320, height: 800 },
      });
      try {
        const page = await context.newPage();
        await openPost(
          page,
          cmsOrigin,
          previewOrigin,
          /^Página \/blog\/blog-1 renderizada en /,
          post,
        );
        await title(page).fill('Un borrador');
        const reason = page.locator('#publish-reason');
        await reason.waitFor();
        expect(await reason.textContent()).toBe(
          'Guarda tus cambios para publicarlos.',
        );
        const fits = await page.evaluate(() => {
          const line = document.querySelector('#publish-reason');
          return {
            line: line !== null && line.scrollWidth <= line.clientWidth,
            page:
              document.documentElement.scrollWidth <=
              document.documentElement.clientWidth,
          };
        });
        expect(fits).toStrictEqual({ line: true, page: true });
      } finally {
        await context.close();
      }
    });
  }, 240_000);
});
