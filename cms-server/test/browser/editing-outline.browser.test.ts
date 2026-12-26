// Browser. The outline in the preview of the field being edited, driven through the editor and the real preview of the
// sample site: it surrounds the field's element while the field has the focus, flashes on a change, follows a scroll, and
// for a field with no position of its own surrounds its list item. The preview also comes back to a field that is edited
// after a scroll away, and goes to a list item that is opened. The texts are the English ones of
// cms-editor/src/strings/en.ts; this test does not import cms-editor.
import { type Browser, chromium, type Frame, type Page } from 'playwright';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { withRig } from './rig.ts';

const BUNDLE = inject('bundleDir');
const POST = 'blog/blog-1';
const SOCIAL = 'data:src/config/social.json';
const TITLE = 'What you need to know about Photography';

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

/** Opens the editor, moves the preview to `path` and opens a document of that page. */
async function opened(
  page: Page,
  cmsOrigin: string,
  previewOrigin: string,
  path: string,
  key: string,
): Promise<Frame> {
  const rendered = (at: string) =>
    page
      .locator('footer p[data-level="ok"]')
      .filter({ hasText: new RegExp(`^Page ${at} rendered in `) })
      .waitFor({ state: 'attached' });
  await page.goto(`${cmsOrigin}/editor/`);
  await rendered('/');
  const frame = page
    .frames()
    .find((item) => item.url().startsWith(previewOrigin));
  if (frame === undefined) throw new Error('no preview frame');
  await frame.evaluate((next) => {
    location.assign(next);
  }, path);
  await frame.waitForURL(`**${path}`);
  await rendered(path);
  await page.locator(`aside li[data-key="${key}"] > button`).first().click();
  await page.locator(`section.form[data-document="${key}"]`).waitFor();
  return frame;
}

/** Waits until the box surrounds the element: 7 px around it, kept inside the sides of the view. */
async function surrounds(frame: Frame, selector: string): Promise<void> {
  await frame.waitForFunction(
    (query) => {
      const element = document.querySelector(query);
      const outline = document.querySelector('avc-outline');
      if (element === null || outline === null) return false;
      const at = element.getBoundingClientRect();
      const box = outline.getBoundingClientRect();
      const width = document.documentElement.clientWidth;
      const near = (a: number, b: number) => Math.abs(a - b) < 1;
      return (
        box.width > 0 &&
        near(box.left, Math.max(at.left - 7, 3)) &&
        near(box.top, at.top - 7) &&
        near(box.right, Math.min(at.right + 7, width - 3)) &&
        near(box.bottom, at.bottom + 7)
      );
    },
    selector,
    { timeout: 30_000 },
  );
}

const gone = (frame: Frame) =>
  frame.waitForFunction(
    () =>
      document.querySelector<HTMLElement>('avc-outline')?.style.display ===
      'none',
  );

describe('the outline of the field being edited', () => {
  it('surrounds the title while its field has the focus, follows a scroll, flashes on a change and goes on leaving', async () => {
    await withRig(BUNDLE, async ({ cmsOrigin, previewOrigin }) => {
      const context = await browser?.newContext();
      if (context === undefined) throw new Error('Chromium did not start');
      try {
        const page = await context.newPage();
        const frame = await opened(
          page,
          cmsOrigin,
          previewOrigin,
          `/${POST}`,
          POST,
        );
        const before = await frame.evaluate(() => {
          const box = document.querySelector('article h1');
          return [box?.outerHTML, box?.getBoundingClientRect().left];
        });
        const title = page.locator('#field-title');
        await title.focus();
        await surrounds(frame, 'article h1');
        const after = await frame.evaluate(() => {
          const box = document.querySelector('article h1');
          return [box?.outerHTML, box?.getBoundingClientRect().left];
        });
        expect(after).toStrictEqual(before);
        await frame.evaluate(() => window.scrollBy(0, 120));
        await surrounds(frame, 'article h1');

        const flashes = () =>
          frame.evaluate(
            () =>
              document.querySelector('avc-outline')?.getAnimations().length ??
              0,
          );
        expect(await flashes()).toBe(0);
        await title.fill(`${TITLE}!`);
        await frame.waitForFunction(
          () =>
            (document.querySelector('avc-outline')?.getAnimations().length ??
              0) > 0,
          undefined,
          { timeout: 30_000 },
        );
        await surrounds(frame, 'article h1');

        await title.blur();
        await gone(frame);
      } finally {
        await context.close();
      }
    });
  }, 180_000);

  it('surrounds the footer icon of a social link whose icon field has the focus', async () => {
    await withRig(BUNDLE, async ({ cmsOrigin, previewOrigin }) => {
      const context = await browser?.newContext();
      if (context === undefined) throw new Error('Chromium did not start');
      try {
        const page = await context.newPage();
        const frame = await opened(
          page,
          cmsOrigin,
          previewOrigin,
          '/faq',
          SOCIAL,
        );
        await page.locator('section.form .row-toggle').first().click();
        // The button says that the probe has answered.
        await page
          .locator('section.form .field')
          .filter({ has: page.locator('.label', { hasText: /^Icon/ }) })
          .first()
          .getByRole('button', { name: 'Show in preview' })
          .waitFor();
        await page.locator('#field-main-0-icon').focus();
        await surrounds(frame, 'footer .social-icons li:nth-child(1) a');
      } finally {
        await context.close();
      }
    });
  }, 180_000);

  it('comes back to the field being edited after a scroll away, on a press and on typing', async () => {
    await withRig(BUNDLE, async ({ cmsOrigin, previewOrigin }) => {
      const context = await browser?.newContext();
      if (context === undefined) throw new Error('Chromium did not start');
      try {
        const page = await context.newPage();
        const frame = await opened(
          page,
          cmsOrigin,
          previewOrigin,
          `/${POST}`,
          POST,
        );
        const inView = () =>
          frame.waitForFunction(
            () => {
              const at = document
                .querySelector('article h1')
                ?.getBoundingClientRect();
              return (
                at !== undefined && at.bottom > 0 && at.top < window.innerHeight
              );
            },
            undefined,
            { timeout: 30_000 },
          );
        const scrollAway = async () => {
          await frame.evaluate(() =>
            window.scrollTo({ top: 1e6, behavior: 'instant' }),
          );
          expect(
            await frame.evaluate(
              () =>
                (document.querySelector('article h1')?.getBoundingClientRect()
                  .bottom ?? 0) <= 0,
            ),
          ).toBe(true);
        };
        const title = page.locator('#field-title');
        await title.click();
        await surrounds(frame, 'article h1');

        await scrollAway();
        await title.click();
        await inView();

        await scrollAway();
        await title.press('End');
        await title.press('!');
        await inView();
        await surrounds(frame, 'article h1');
      } finally {
        await context.close();
      }
    });
  }, 180_000);

  it('goes to a list item that is opened by a key, and outlines the whole of it', async () => {
    await withRig(BUNDLE, async ({ cmsOrigin, previewOrigin }) => {
      const context = await browser?.newContext();
      if (context === undefined) throw new Error('Chromium did not start');
      try {
        const page = await context.newPage();
        const frame = await opened(
          page,
          cmsOrigin,
          previewOrigin,
          '/faq',
          SOCIAL,
        );
        const toggle = page.locator('section.form .row-toggle').first();
        // The first press opens the row once the probe has answered: the button says so.
        await toggle.click();
        await page
          .getByRole('button', { name: 'Show in preview' })
          .first()
          .waitFor();
        await toggle.click();
        await frame.evaluate(() =>
          window.scrollTo({ top: 0, behavior: 'instant' }),
        );
        await toggle.press('Enter');
        await surrounds(frame, 'footer .social-icons li:nth-child(1) a');
        await frame.waitForFunction(
          () => {
            const at = document
              .querySelector('footer .social-icons li a')
              ?.getBoundingClientRect();
            return at !== undefined && at.top < window.innerHeight;
          },
          undefined,
          { timeout: 30_000 },
        );
      } finally {
        await context.close();
      }
    });
  }, 180_000);
});
