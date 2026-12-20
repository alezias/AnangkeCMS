// A fixed, deliberately wide font for the browser specs. Layout checks (one row, no overflow) depend on text widths, and the
// system fonts differ between Windows and Linux; a spec that passes in one can fail in the other. Every context a launched
// Chromium opens gets DejaVu Sans (from test/fixtures/fonts) as the font of the top page, so the widths are the same on every
// machine. DejaVu Sans is wider than Segoe UI and the usual Linux fonts: what fits in it fits in them. With
// BROWSER_TEST_FONT=off nothing is wrapped, and the pages keep the real fonts (for screenshots).
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { type BrowserContext, type BrowserType, chromium } from 'playwright';

export const TEST_FONT_FAMILY = 'Test Wide Sans';

const FONT_DIR = path.resolve(import.meta.dirname, '../fixtures/fonts');

/** True unless `BROWSER_TEST_FONT` is `off`. */
export function testFontEnabled(
  env: Readonly<Record<string, string | undefined>> = process.env,
): boolean {
  return env.BROWSER_TEST_FONT !== 'off';
}

function dataUrl(file: string): string {
  const bytes = readFileSync(path.join(FONT_DIR, file));
  return `data:font/woff2;base64,${bytes.toString('base64')}`;
}

/** The style sheet that declares the font (regular and bold) and applies it to every element. */
export function testFontCss(regularUrl: string, boldUrl: string): string {
  const face = (weight: number, url: string): string =>
    `@font-face{font-family:'${TEST_FONT_FAMILY}';font-weight:${weight};src:url(${url}) format('woff2');}`;
  return `${face(400, regularUrl)}${face(700, boldUrl)}*,*::before,*::after{font-family:'${TEST_FONT_FAMILY}' !important;}`;
}

/** Runs in each page before its scripts: puts `css` in the top document only (the preview frame keeps the site's fonts). */
export function installTestFont(css: string): void {
  if (window.top !== window) return;
  const style = document.createElement('style');
  style.dataset.testFont = 'true';
  style.textContent = css;
  const add = (): void => {
    document.documentElement.append(style);
  };
  if (document.documentElement) add();
  else document.addEventListener('DOMContentLoaded', add, { once: true });
}

let cachedCss: string | undefined;

function css(): string {
  cachedCss ??= testFontCss(
    dataUrl('dejavu-sans-latin-400-normal.woff2'),
    dataUrl('dejavu-sans-latin-700-normal.woff2'),
  );
  return cachedCss;
}

/** Gives `context` the test font in its top pages, before any page script runs. */
export async function applyTestFont(context: BrowserContext): Promise<void> {
  await context.addInitScript(installTestFont, css());
}

const SHARED = '__browserTestFontInstalled';

/**
 * Makes every context opened through `type.launch(...)` carry the test font, unless `BROWSER_TEST_FONT` is `off`. Patches
 * `type`, once per process: a worker that runs several spec files loads this module once per file, but Playwright once.
 */
export function instrumentLaunchWithFont(
  type: Pick<BrowserType, 'launch'> = chromium,
  env: Readonly<Record<string, string | undefined>> = process.env,
): void {
  if (!testFontEnabled(env)) return;
  const shared = type as unknown as Record<string, boolean | undefined>;
  if (shared[SHARED] === true) return;
  shared[SHARED] = true;
  const launch = type.launch.bind(type);
  type.launch = async (...args: Parameters<BrowserType['launch']>) => {
    const browser = await launch(...args);
    const newContext = browser.newContext.bind(browser);
    browser.newContext = async (...options: Parameters<typeof newContext>) => {
      const context = await newContext(...options);
      await applyTestFont(context);
      return context;
    };
    return browser;
  };
}
