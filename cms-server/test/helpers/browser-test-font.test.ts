import { describe, expect, it, vi } from 'vitest';
import {
  applyTestFont,
  installTestFont,
  instrumentLaunchWithFont,
  TEST_FONT_FAMILY,
  testFontCss,
  testFontEnabled,
} from './browser-test-font.ts';

function fakeLaunch() {
  const context = { addInitScript: vi.fn(() => Promise.resolve()) };
  const browser = { newContext: vi.fn(() => Promise.resolve(context)) };
  const original = vi.fn(() => Promise.resolve(browser));
  const type = { launch: original };
  return { context, browser, original, type };
}

describe('testFontEnabled', () => {
  it('is on unless the variable is exactly off', () => {
    expect(testFontEnabled({})).toBe(true);
    expect(testFontEnabled({ BROWSER_TEST_FONT: '' })).toBe(true);
    expect(testFontEnabled({ BROWSER_TEST_FONT: 'on' })).toBe(true);
    expect(testFontEnabled({ BROWSER_TEST_FONT: 'OFF' })).toBe(true);
    expect(testFontEnabled({ BROWSER_TEST_FONT: 'off' })).toBe(false);
  });
});

describe('testFontCss', () => {
  it('declares a regular and a bold face and forces the family on every element', () => {
    expect(testFontCss('data:r', 'data:b')).toBe(
      `@font-face{font-family:'${TEST_FONT_FAMILY}';font-weight:400;src:url(data:r) format('woff2');}` +
        `@font-face{font-family:'${TEST_FONT_FAMILY}';font-weight:700;src:url(data:b) format('woff2');}` +
        `*,*::before,*::after{font-family:'${TEST_FONT_FAMILY}' !important;}`,
    );
  });
});

describe('installTestFont', () => {
  function withWindow(top: boolean, hasRoot: boolean) {
    const appended: unknown[] = [];
    const listeners: Array<() => void> = [];
    const style: { dataset: Record<string, string>; textContent?: string } = {
      dataset: {},
    };
    const self: { top?: unknown } = {};
    self.top = top ? self : {};
    vi.stubGlobal('window', self);
    vi.stubGlobal('document', {
      createElement: () => style,
      documentElement: hasRoot
        ? { append: (el: unknown) => appended.push(el) }
        : null,
      addEventListener: (_name: string, listener: () => void) =>
        listeners.push(listener),
    });
    return { appended, listeners, style };
  }

  it('appends a marked style to the root of the top document', () => {
    const { appended, style } = withWindow(true, true);
    installTestFont('a{}');
    expect(appended).toEqual([style]);
    expect(style.textContent).toBe('a{}');
    expect(style.dataset.testFont).toBe('true');
    vi.unstubAllGlobals();
  });

  it('waits for the document when it has no root yet', () => {
    const { appended, listeners } = withWindow(true, false);
    installTestFont('a{}');
    expect(appended).toEqual([]);
    expect(listeners).toHaveLength(1);
    vi.unstubAllGlobals();
  });

  it('leaves a frame alone', () => {
    const { appended, listeners } = withWindow(false, true);
    installTestFont('a{}');
    expect(appended).toEqual([]);
    expect(listeners).toEqual([]);
    vi.unstubAllGlobals();
  });
});

describe('applyTestFont', () => {
  it('adds the init script with the style sheet that carries both faces', async () => {
    const { context } = fakeLaunch();
    await applyTestFont(context as never);
    expect(context.addInitScript).toHaveBeenCalledTimes(1);
    const [script, css] = context.addInitScript.mock.calls[0] as unknown as [
      unknown,
      string,
    ];
    expect(script).toBe(installTestFont);
    expect(css).toContain('font-weight:400');
    expect(css).toContain('font-weight:700');
    expect(css.match(/data:font\/woff2;base64,[A-Za-z0-9+/=]{1000,}/g)).toHaveLength(2);
  });
});

describe('instrumentLaunchWithFont', () => {
  it('gives each context the font', async () => {
    const { type, original, browser, context } = fakeLaunch();
    instrumentLaunchWithFont(type as never, {});

    const launched = await type.launch();
    const opened = await launched.newContext();

    expect(original).toHaveBeenCalledTimes(1);
    expect(browser.newContext).toHaveBeenCalledTimes(1);
    expect(opened).toBe(context);
    expect(context.addInitScript).toHaveBeenCalledTimes(1);
  });

  it('wraps a type once however often it is called', async () => {
    const { type, context } = fakeLaunch();
    instrumentLaunchWithFont(type as never, {});
    instrumentLaunchWithFont(type as never, {});

    const launched = await type.launch();
    await launched.newContext();

    expect(context.addInitScript).toHaveBeenCalledTimes(1);
  });

  it('wraps nothing when BROWSER_TEST_FONT is off', async () => {
    const { type, original, context } = fakeLaunch();
    instrumentLaunchWithFont(type as never, { BROWSER_TEST_FONT: 'off' });

    expect(type.launch).toBe(original);
    const launched = await type.launch();
    await launched.newContext();
    expect(context.addInitScript).not.toHaveBeenCalled();
  });
});
