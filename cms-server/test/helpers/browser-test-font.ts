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

/** The two faces of the font, as base64 text. */
export interface TestFontFaces {
  readonly regular: string;
  readonly bold: string;
}

function readBase64(file: string): string {
  return readFileSync(path.join(FONT_DIR, file)).toString('base64');
}

/** The style rule that applies the font to every element. */
export function testFontRule(): string {
  return `*,*::before,*::after{font-family:'${TEST_FONT_FAMILY}' !important;}`;
}

/**
 * Runs in each page before its scripts: loads the faces and applies the rule in the top document only (the preview frame
 * keeps the site's fonts). The faces come from bytes and the rule from a constructed style sheet, because the editor's
 * content security policy allows neither inline styles nor data URLs.
 */
export function installTestFont(arg: {
  readonly faces: TestFontFaces;
  readonly rule: string;
  readonly family: string;
}): void {
  if (window.top !== window) return;
  const bytesOf = (base64: string): Uint8Array<ArrayBuffer> => {
    const text = atob(base64);
    const bytes = new Uint8Array(text.length);
    for (let index = 0; index < text.length; index += 1)
      bytes[index] = text.charCodeAt(index);
    return bytes;
  };
  const faces: ReadonlyArray<readonly [string, string]> = [
    [arg.faces.regular, '400'],
    [arg.faces.bold, '700'],
  ];
  for (const [base64, weight] of faces) {
    const face = new FontFace(arg.family, bytesOf(base64), { weight });
    document.fonts.add(face);
    void face.load();
  }
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(arg.rule);
  document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
}

let cachedFaces: TestFontFaces | undefined;

function faces(): TestFontFaces {
  cachedFaces ??= {
    regular: readBase64('dejavu-sans-latin-400-normal.woff2'),
    bold: readBase64('dejavu-sans-latin-700-normal.woff2'),
  };
  return cachedFaces;
}

/** Gives `context` the test font in its top pages, before any page script runs. */
export async function applyTestFont(context: BrowserContext): Promise<void> {
  await context.addInitScript(installTestFont, {
    faces: faces(),
    rule: testFontRule(),
    family: TEST_FONT_FAMILY,
  });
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
