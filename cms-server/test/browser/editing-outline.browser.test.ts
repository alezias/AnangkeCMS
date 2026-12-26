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
const META = 'fixtures-meta/guide';
const META_TAG = 'Meta título: Guía de fotografía para principiantes';
const SECTIONS = 'fixtures-sections/sections';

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
  const row = page.locator(`aside li[data-key="${key}"] > button`).first();
  await row.waitFor({ state: 'attached' });
  // A document that only the page's head shows sits in a group that is closed at first. The list is redrawn when the page
  // answers, which closes the group again, so the group is opened and the row clicked again until the form of the document shows.
  const group = page
    .locator('aside details')
    .filter({ has: page.locator(`li[data-key="${key}"]`) });
  const form = page.locator(`section.form[data-document="${key}"]`);
  await expect
    .poll(
      async () => {
        if (await form.isVisible()) return true;
        if (!(await row.isVisible())) {
          const open = await group
            .evaluate((item) => (item as HTMLDetailsElement).open)
            .catch(() => true);
          if (!open)
            await group
              .locator('summary')
              .click({ timeout: 1_000 })
              .catch(() => undefined);
          return false;
        }
        await row.click({ timeout: 5_000 }).catch(() => undefined);
        return form.isVisible();
      },
      { timeout: 15_000 },
    )
    .toBe(true);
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

/** The tag the preview shows alone on the top left corner of the view, with its text and its place; undefined for none. */
const cornerOf = (frame: Frame) =>
  frame.evaluate(() => {
    const shown = [...document.querySelectorAll<HTMLElement>('avc-tag')].find(
      (tag) =>
        tag.parentElement === document.documentElement &&
        tag.style.display === 'block',
    );
    if (shown === undefined) return undefined;
    const at = shown.getBoundingClientRect();
    return {
      text: shown.textContent,
      left: at.left,
      top: at.top,
      hidden: shown.getAttribute('aria-hidden'),
    };
  });

/** Waits until the corner shows `text` at the top left corner of the view, or, for undefined, shows nothing. */
const cornerReads = (frame: Frame, text: string | undefined) =>
  frame.waitForFunction(
    (expected) => {
      const shown = [...document.querySelectorAll<HTMLElement>('avc-tag')].find(
        (tag) =>
          tag.parentElement === document.documentElement &&
          tag.style.display === 'block',
      );
      if (expected === undefined) return shown === undefined;
      if (shown === undefined) return false;
      const at = shown.getBoundingClientRect();
      return (
        shown.textContent === expected &&
        Math.abs(at.left) < 1 &&
        Math.abs(at.top) < 1
      );
    },
    text,
    { timeout: 30_000 },
  );

describe('the tag of a field with no place on the page', () => {
  it('stands alone on the top left corner of the view while its field has the focus, stays there on a scroll, follows the typing and goes on leaving', async () => {
    await withRig(BUNDLE, async ({ cmsOrigin, previewOrigin }) => {
      const context = await browser?.newContext();
      if (context === undefined) throw new Error('Chromium did not start');
      try {
        const page = await context.newPage();
        const frame = await opened(
          page,
          cmsOrigin,
          previewOrigin,
          '/fixtures/meta',
          META,
        );
        const meta = page.locator('#field-metaTitle');
        await meta.focus();
        await cornerReads(frame, META_TAG);
        expect((await cornerOf(frame))?.hidden).toBe('true');
        // Neither the field nor its tag is in the page: no box, and nothing moves.
        expect(
          await frame.evaluate(
            () =>
              document.querySelector<HTMLElement>('avc-outline')?.style
                .display ?? '',
          ),
        ).not.toBe('block');

        await frame.evaluate(() => window.scrollBy(0, 300));
        expect(await frame.evaluate(() => window.scrollY)).toBeGreaterThan(0);
        await cornerReads(frame, META_TAG);

        await meta.press('End');
        await meta.press('!');
        await cornerReads(frame, `${META_TAG}!`);

        await meta.blur();
        await cornerReads(frame, undefined);
      } finally {
        await context.close();
      }
    });
  }, 180_000);

  it('gives a switch with no place of its own the same corner tag', async () => {
    await withRig(BUNDLE, async ({ cmsOrigin, previewOrigin }) => {
      const context = await browser?.newContext();
      if (context === undefined) throw new Error('Chromium did not start');
      try {
        const page = await context.newPage();
        const frame = await opened(
          page,
          cmsOrigin,
          previewOrigin,
          '/fixtures/meta',
          META,
        );
        await page.locator('#field-published').focus();
        await cornerReads(frame, 'Publicada: no');
      } finally {
        await context.close();
      }
    });
  }, 180_000);

  it('keeps the tag of a field in a section on its section, and shows no corner tag', async () => {
    await withRig(BUNDLE, async ({ cmsOrigin, previewOrigin }) => {
      const context = await browser?.newContext();
      if (context === undefined) throw new Error('Chromium did not start');
      try {
        const page = await context.newPage();
        const frame = await opened(
          page,
          cmsOrigin,
          previewOrigin,
          '/fixtures/sections',
          SECTIONS,
        );
        await page.locator('section.form .row-toggle').first().click();
        // The button says that the probe has answered.
        await page
          .getByRole('button', { name: 'Show in preview' })
          .first()
          .waitFor();
        await page.locator('#field-sections-0-hidden').focus();
        await surrounds(frame, 'section#seccion-1');
        expect(
          await frame.evaluate(
            () => document.querySelector('avc-outline avc-tag')?.textContent,
          ),
        ).toBe('Oculta: no');
        await cornerReads(frame, undefined);
      } finally {
        await context.close();
      }
    });
  }, 180_000);

  it('keeps its tag through a switch turned on and then off, takes the new text each time, and never hides in between', async () => {
    await withRig(BUNDLE, async ({ cmsOrigin, previewOrigin }) => {
      const context = await browser?.newContext();
      if (context === undefined) throw new Error('Chromium did not start');
      try {
        const page = await context.newPage();
        const frame = await opened(
          page,
          cmsOrigin,
          previewOrigin,
          '/fixtures/meta',
          META,
        );
        const published = page.locator('#field-published');
        await published.focus();
        await cornerReads(frame, 'Publicada: no');
        // Every change of the corner tag's display is recorded from here on, with the display it has then.
        await frame.evaluate(() => {
          const shown: string[] = [];
          Object.assign(window, { cornerDisplay: shown });
          new MutationObserver(() => {
            shown.push(
              document.documentElement.querySelector<HTMLElement>(
                ':scope > avc-tag',
              )?.style.display ?? 'none',
            );
          }).observe(document.documentElement, {
            subtree: true,
            childList: true,
            attributes: true,
            characterData: true,
          });
        });
        await published.click();
        await cornerReads(frame, 'Publicada: yes');
        await published.click();
        await cornerReads(frame, 'Publicada: no');
        const shown = await frame.evaluate(
          () =>
            (window as unknown as { cornerDisplay: string[] }).cornerDisplay,
        );
        expect(shown.length).toBeGreaterThan(0);
        expect(shown).not.toContain('none');
      } finally {
        await context.close();
      }
    });
  }, 180_000);
});
