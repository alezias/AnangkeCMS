// Browser. The editor's language: the status bar's select switches the editor's own texts to Spanish and back without a
// reload, and sets the page's `lang`; a browser in Spanish starts in Spanish with no English shown first; and in Spanish, in
// a narrow window, the status bar, the select and the form's buttons hold their text without overflowing. The texts are those
// of cms-editor/src/strings/en.ts and es.ts; this test does not import cms-editor (a cms-server test never does).
import {
  type Browser,
  type BrowserContext,
  chromium,
  type Frame,
  type Page,
} from 'playwright';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { withRig } from './rig.ts';

const BUNDLE = inject('bundleDir');
const POST = 'blog/blog-1';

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

function pageLang(page: Page): Promise<string> {
  return page.evaluate(() => document.documentElement.lang);
}

describe('the language of the editor at /editor/', () => {
  it('switches to Spanish and back from the status bar, without a reload', async () => {
    await withRig(BUNDLE, async ({ cmsOrigin }) => {
      const context: BrowserContext = await browserOf().newContext({
        locale: 'en-US',
      });
      try {
        const page = await context.newPage();
        const pageErrors: string[] = [];
        page.on('pageerror', (error) => pageErrors.push(error.message));
        await page.goto(`${cmsOrigin}/editor/`);
        await statusLine(page, /^Rendered \/ in /).waitFor();
        await page
          .getByRole('heading', { name: 'Documents on this page' })
          .waitFor();
        expect(await pageLang(page)).toBe('en');
        // A mark on the window: a reload would lose it.
        await page.evaluate(() => {
          (window as unknown as { languageMark: number }).languageMark = 1;
        });

        await page.getByLabel('Language').selectOption('es');
        await page
          .getByRole('heading', { name: 'Documentos de esta página' })
          .waitFor();
        expect(await pageLang(page)).toBe('es');
        await page
          .getByRole('button', { name: 'Guardar', exact: true })
          .waitFor();
        await page
          .locator('footer', { hasText: 'Ningún documento cambiado' })
          .waitFor();
        expect(
          await page.evaluate(() => localStorage.getItem('avc:v1:locale')),
        ).toBe('es');

        await page.getByLabel('Idioma').selectOption('en');
        await page
          .getByRole('heading', { name: 'Documents on this page' })
          .waitFor();
        expect(await pageLang(page)).toBe('en');
        await page.getByRole('button', { name: 'Save', exact: true }).waitFor();
        expect(
          await page.evaluate(
            () => (window as unknown as { languageMark?: number }).languageMark,
          ),
        ).toBe(1);
        expect(
          await page.evaluate(() => localStorage.getItem('avc:v1:locale')),
        ).toBe('en');
        expect(pageErrors).toEqual([]);
      } finally {
        await context.close();
      }
    });
  }, 180_000);

  it('starts in Spanish for a browser in Spanish, with no English shown first', async () => {
    await withRig(BUNDLE, async ({ cmsOrigin }) => {
      const context: BrowserContext = await browserOf().newContext({
        locale: 'es-MX',
      });
      try {
        // Records whether the English heading is ever in the page, from the first node on.
        await context.addInitScript(() => {
          const seen = { english: false };
          (window as unknown as { seen: typeof seen }).seen = seen;
          new MutationObserver(() => {
            if (document.body?.textContent?.includes('Documents on this page'))
              seen.english = true;
          }).observe(document, { childList: true, subtree: true });
        });
        const page = await context.newPage();
        await page.goto(`${cmsOrigin}/editor/`);
        await statusLine(page, /^Página \/ renderizada en /).waitFor();
        await page
          .getByRole('heading', { name: 'Documentos de esta página' })
          .waitFor();
        expect(await pageLang(page)).toBe('es');
        expect(
          await page.evaluate(
            () => (window as unknown as { seen: { english: boolean } }).seen,
          ),
        ).toStrictEqual({ english: false });
        expect(await page.getByLabel('Idioma').inputValue()).toBe('es');
      } finally {
        await context.close();
      }
    });
  }, 180_000);

  it('keeps the status bar, the select and the form buttons within their width in Spanish, at 320 px', async () => {
    await withRig(BUNDLE, async ({ cmsOrigin, previewOrigin }) => {
      const context: BrowserContext = await browserOf().newContext({
        locale: 'es-ES',
        viewport: { width: 320, height: 800 },
      });
      try {
        const page = await context.newPage();
        await page.goto(`${cmsOrigin}/editor/`);
        await statusLine(page, /^Página \/ renderizada en /).waitFor();
        await frameOf(page, previewOrigin).evaluate(() => {
          location.assign('/blog/blog-1');
        });
        await frameOf(page, previewOrigin).waitForURL('**/blog/blog-1');
        await statusLine(
          page,
          /^Página \/blog\/blog-1 renderizada en /,
        ).waitFor();
        await page
          .locator('aside li', { hasText: POST })
          .getByRole('button')
          .first()
          .click();
        await page.getByRole('heading', { name: `Editando ${POST}` }).waitFor();
        await page
          .getByRole('group', { name: 'Tags' })
          .getByRole('button', { name: 'Añadir elemento' })
          .waitFor();

        const overflow = await page.evaluate(() => {
          const wide = (element: Element) =>
            element.scrollWidth > element.clientWidth;
          const describe = (element: Element) =>
            `${element.tagName.toLowerCase()} "${(element.textContent ?? '').trim()}" ${element.scrollWidth}>${element.clientWidth}`;
          const footer = document.querySelector('footer');
          const select = document.querySelector('footer .language select');
          const buttons = [
            ...document.querySelectorAll('section.form button'),
          ].filter((button) => (button as HTMLElement).offsetParent !== null);
          return {
            footer: footer === null ? 'missing' : wide(footer),
            select: select === null ? 'missing' : wide(select),
            buttons: buttons.length,
            wideButtons: buttons.filter(wide).map(describe),
            page:
              document.documentElement.scrollWidth <=
              document.documentElement.clientWidth,
          };
        });
        expect(overflow.buttons).toBeGreaterThan(0);
        expect(overflow).toStrictEqual({
          footer: false,
          select: false,
          buttons: overflow.buttons,
          wideButtons: [],
          page: true,
        });
      } finally {
        await context.close();
      }
    });
  }, 180_000);
});
