// Browser. A field that the page hides at the size of the preview, in the editor on the CMS origin: the note, its link, the
// search through the real sizes, and what never changes the size. The page's own CSS and scripts hide the heading here, each
// in the way a site does it. The texts are the English ones of cms-editor/src/strings/en.ts.
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { type Browser, chromium, type Frame, type Page } from 'playwright';
import { expect } from 'playwright/test';
import { afterAll, beforeAll, describe, inject, it } from 'vitest';
import { clickInFrame } from './frame-click.ts';
import { renderedAt } from './rendered-at.ts';
import { withRig } from './rig.ts';

const BUNDLE = inject('bundleDir');
const POST = 'blog/blog-1';
const NOTE = 'Not visible at this screen size.';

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

/** Leaves the post without its picture, which has the title as its text for readers: a place that is seen comes before one
 *  that is not. */
async function withoutPicture(siteFolder: string): Promise<void> {
  const file = join(siteFolder, `src/content/${POST}.md`);
  const text = await readFile(file, 'utf8');
  await writeFile(file, text.replace(/^(image|cover): .*\n/gm, ''));
}

/** The post in the form and in the preview, whose heading `hide` hides in the page. */
async function withPost(
  hide: (frame: Frame) => Promise<unknown>,
  check: (at: {
    page: Page;
    frame: Frame;
    title: ReturnType<Page['locator']>;
    size: ReturnType<Page['locator']>;
  }) => Promise<void>,
): Promise<void> {
  await withRig(
    BUNDLE,
    async ({ cmsOrigin, previewOrigin }) => {
      if (browser === undefined) throw new Error('Chromium did not start');
      const context = await browser.newContext({
        viewport: { width: 1500, height: 900 },
      });
      try {
        const page = await context.newPage();
        await page.goto(`${cmsOrigin}/editor/`);
        await renderedAt(page, '/').waitFor({ state: 'attached' });
        const frame = page
          .frames()
          .find((item) => item.url().startsWith(previewOrigin));
        if (frame === undefined) throw new Error('no preview frame');
        await frame.evaluate((next) => {
          location.assign(next);
        }, `/${POST}`);
        await renderedAt(page, `/${POST}`).waitFor({ state: 'attached' });
        await page.locator(`aside li[data-key="${POST}"] > button`).click();
        const title = page.locator('section.form .field:has(#field-title)');
        await title.locator('.preview-icon').waitFor();
        await hide(frame);
        await check({
          page,
          frame,
          title,
          size: page.locator('.preview-width select'),
        });
      } finally {
        await context.close();
      }
    },
    { edit: withoutPicture },
  );
}

/** Adds a rule to the page as one of its own stylesheets. */
const addRule = (rule: string) => (frame: Frame) =>
  frame.evaluate((text) => {
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(text);
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
  }, rule);

/** Puts the heading of the post in the panel that `make` gives, as a script of the page would. The editor can render the
 *  page again at any time, which puts the page's own elements back, so the panel is put in again after that. */
const inPanel = (html: string) => (frame: Frame) =>
  frame.evaluate((markup) => {
    const template = document.createElement('template');
    template.innerHTML = markup;
    const panel = template.content.firstElementChild;
    const holder = panel?.querySelector('[data-holder]') ?? panel;
    const put = () => {
      const heading = document.querySelector('article h1');
      if (!panel || !heading || panel.contains(heading)) return;
      panel.remove();
      heading.replaceWith(panel);
      holder?.replaceChildren(heading);
    };
    put();
    new MutationObserver(put).observe(document.body, {
      childList: true,
      subtree: true,
    });
  }, html);

describe('a field that shows only at another screen size', () => {
  it('has a note and a link that takes the preview to the size, and a broken line until then', async () => {
    await withPost(
      addRule('@media (min-width: 900px) { article h1 { display: none } }'),
      async ({ page, frame, title, size }) => {
        const outline = frame.locator('avc-outline');
        await page.locator('#field-title').focus();
        await expect(title.getByText(NOTE)).toBeVisible();
        await expect(outline).toHaveCSS('outline-style', 'dashed');
        await expect(outline).toContainText('· hidden');
        await expect(size).toHaveValue('desktop');

        // Typing, Undo and a click in the page keep the size.
        await page.keyboard.press('End');
        await page.keyboard.type('!');
        await expect(size).toHaveValue('desktop');
        await page.keyboard.press('Control+z');
        await clickInFrame(page, frame.locator('.content p').first());
        await expect(page.locator('#body-field')).toBeFocused();
        await expect(size).toHaveValue('desktop');

        await page.locator('#field-title').focus();
        const link = title.getByRole('button', { name: 'Try another size' });
        await link.click();
        await expect(size).toHaveValue('mobile');
        await expect(title.getByText(NOTE)).toHaveCount(0);
        await expect(page.locator('#field-title')).toBeFocused();
        await expect(frame.locator('article h1')).toBeInViewport();
        await expect(outline).not.toHaveCSS('outline-style', 'dashed');

        // The size stays where the search left it. Back at the first one, the link knows the size.
        await size.focus();
        await size.selectOption('desktop');
        await expect(frame.locator('article h1')).toBeHidden();
        await page.locator('#field-title').focus();
        await title.getByRole('button', { name: 'See it in Mobile' }).click();
        await expect(size).toHaveValue('mobile');
      },
    );
  }, 180_000);

  it('is found by Show in preview alone, from a small size to a large one', async () => {
    await withPost(
      addRule('@media (max-width: 800px) { article h1 { display: none } }'),
      async ({ title, size }) => {
        await size.selectOption('mobile');
        await title.locator('.preview-icon').click();
        await expect(size).toHaveValue('desktop');
        await expect(title.getByText(NOTE)).toHaveCount(0);
      },
    );
  }, 180_000);

  it('is found in a wrapper that cuts off its overflow and is left with no height', async () => {
    await withPost(
      async (frame) => {
        await inPanel('<div style="overflow: hidden"></div>')(frame);
        await addRule(
          '@media (min-width: 900px) { article h1 { display: none } }',
        )(frame);
      },
      async ({ page, title, size }) => {
        await page.locator('#field-title').focus();
        await expect(title.getByText(NOTE)).toBeVisible();
        await title.getByRole('button', { name: 'Try another size' }).click();
        await expect(size).toHaveValue('mobile');
        await expect(title.getByText(NOTE)).toHaveCount(0);
      },
    );
  }, 180_000);

  it('is found when a script of the page follows the width, a little later than its styles', async () => {
    await withPost(
      (frame) =>
        frame.evaluate(() => {
          // On the root, which a render leaves as it is.
          const sheet = new CSSStyleSheet();
          sheet.replaceSync('.wide article h1 { display: none }');
          document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
          const wide = matchMedia('(min-width: 500px)');
          const follow = () =>
            document.documentElement.classList.toggle('wide', wide.matches);
          follow();
          wide.addEventListener('change', () => setTimeout(follow, 250));
        }),
      async ({ title, size }) => {
        await title.locator('.preview-icon').click();
        await expect(size).toHaveValue('mobile');
        await expect(title.getByText(NOTE)).toHaveCount(0);
        await expect(title.getByText('hidden on this page')).toHaveCount(0);
      },
    );
  }, 180_000);

  it('goes back to its size and stays hidden when no size shows it', async () => {
    await withPost(
      addRule('article h1 { display: none }'),
      async ({ page, title, size }) => {
        await title.locator('.preview-icon').click();
        await expect(title.getByText('hidden on this page')).toBeVisible();
        await expect(size).toHaveValue('desktop');
        await page.locator('#field-title').focus();
        await expect(title.getByText('hidden on this page')).toBeVisible();
        await expect(title.locator('[data-preview-action="size"]')).toHaveCount(
          0,
        );
      },
    );
  }, 180_000);

  it('offers no size for a field in a closed panel', async () => {
    await withPost(
      inPanel('<details></details>'),
      async ({ page, frame, title, size }) => {
        await page.locator('#field-title').focus();
        await expect(title.getByText('hidden on this page')).toBeVisible();
        await title.locator('.preview-icon').click();
        await expect(size).toHaveValue('desktop');
        await expect(title.locator('[data-preview-action="size"]')).toHaveCount(
          0,
        );
        // Opened by hand, it is there: the broken line turns into a solid one with no new render.
        await page.locator('#field-title').focus();
        await expect(frame.locator('avc-outline')).toHaveCSS(
          'outline-style',
          'dashed',
        );
        await frame.evaluate(() =>
          document.querySelector('article details')?.setAttribute('open', ''),
        );
        await expect(frame.locator('avc-outline')).not.toHaveCSS(
          'outline-style',
          'dashed',
        );
      },
    );
  }, 180_000);

  it('offers no size for a field in an accordion of the site that a script folds, and follows it as it opens', async () => {
    await withPost(
      // The markup of the site's own accordion, whose styles fold it to no height.
      inPanel(
        '<div class="accordion"><button class="accordion-header">Open</button><div class="accordion-content" data-holder></div></div>',
      ),
      async ({ page, frame, title, size }) => {
        const outline = frame.locator('avc-outline');
        const toggle = () =>
          frame.evaluate(() => {
            // As the site's script does it: a class, and here a text too.
            const open = document
              .querySelector('.accordion')
              ?.classList.toggle('active');
            const button = document.querySelector('.accordion-header');
            if (button) button.textContent = open ? 'Close' : 'Open';
          });
        await page.locator('#field-title').focus();
        await expect(title.getByText('hidden on this page')).toBeVisible();
        await expect(title.locator('[data-preview-action="size"]')).toHaveCount(
          0,
        );
        await expect(outline).toContainText('· hidden');
        await title.locator('.preview-icon').click();
        await expect(size).toHaveValue('desktop');
        await page.locator('#field-title').focus();
        for (const open of [true, false, true]) {
          await toggle();
          await expect(outline).toHaveCSS(
            'outline-style',
            open ? 'none' : 'dashed',
          );
        }
      },
    );
  }, 180_000);
});
