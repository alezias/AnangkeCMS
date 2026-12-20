import { describe, expect, it, vi } from 'vitest';
import {
  applyTestFont,
  installTestFont,
  instrumentLaunchWithFont,
  TEST_FONT_FAMILY,
  testFontEnabled,
  testFontRule,
} from './browser-test-font.ts';

function fakeLaunch() {
  const context = { addInitScript: vi.fn(() => Promise.resolve()) };
  const newContext = vi.fn(() => Promise.resolve(context));
  const browser = { newContext };
  const original = vi.fn(() => Promise.resolve(browser));
  const type = { launch: original };
  return { context, newContext, original, type };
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

describe('testFontRule', () => {
  it('forces the family on every element', () => {
    expect(testFontRule()).toBe(
      `*,*::before,*::after{font-family:'${TEST_FONT_FAMILY}' !important;}`,
    );
  });
});

describe('installTestFont', () => {
  const faces = { regular: btoa('REG'), bold: btoa('BOLD') };

  function withPage(top: boolean) {
    const added: Array<{ family: string; bytes: number[]; weight: string }> =
      [];
    const loaded: string[] = [];
    const sheets: unknown[] = [];
    const rules: string[] = [];
    const self: { top?: unknown } = {};
    self.top = top ? self : {};
    vi.stubGlobal('window', self);
    vi.stubGlobal(
      'FontFace',
      class {
        family: string;
        bytes: Uint8Array;
        descriptors: { weight: string };
        constructor(
          family: string,
          bytes: Uint8Array,
          descriptors: { weight: string },
        ) {
          this.family = family;
          this.bytes = bytes;
          this.descriptors = descriptors;
        }
        load() {
          loaded.push(this.descriptors.weight);
          return Promise.resolve(this);
        }
      },
    );
    vi.stubGlobal(
      'CSSStyleSheet',
      class {
        replaceSync(rule: string) {
          rules.push(rule);
        }
      },
    );
    const document = {
      fonts: {
        add: (face: {
          family: string;
          bytes: Uint8Array;
          descriptors: { weight: string };
        }) =>
          added.push({
            family: face.family,
            bytes: [...face.bytes],
            weight: face.descriptors.weight,
          }),
      },
      adoptedStyleSheets: ['existing'] as unknown[],
    };
    vi.stubGlobal('document', document);
    return { added, loaded, rules, document, sheets };
  }

  const arg = { faces, rule: 'a{}', family: 'F' };

  it('adds both faces from their bytes and one style sheet with the rule', () => {
    const { added, loaded, rules, document } = withPage(true);
    installTestFont(arg);
    expect(added).toEqual([
      { family: 'F', bytes: [82, 69, 71], weight: '400' },
      { family: 'F', bytes: [66, 79, 76, 68], weight: '700' },
    ]);
    expect(loaded).toEqual(['400', '700']);
    expect(rules).toEqual(['a{}']);
    expect(document.adoptedStyleSheets).toHaveLength(2);
    expect(document.adoptedStyleSheets[0]).toBe('existing');
    vi.unstubAllGlobals();
  });

  it('leaves a frame alone', () => {
    const { added, rules, document } = withPage(false);
    installTestFont(arg);
    expect(added).toEqual([]);
    expect(rules).toEqual([]);
    expect(document.adoptedStyleSheets).toEqual(['existing']);
    vi.unstubAllGlobals();
  });
});

describe('applyTestFont', () => {
  it('adds the init script with both faces, the rule and the family', async () => {
    const { context } = fakeLaunch();
    await applyTestFont(context as never);
    expect(context.addInitScript).toHaveBeenCalledTimes(1);
    const [script, arg] = context.addInitScript.mock.calls[0] as unknown as [
      unknown,
      {
        faces: { regular: string; bold: string };
        rule: string;
        family: string;
      },
    ];
    expect(script).toBe(installTestFont);
    expect(arg.rule).toBe(testFontRule());
    expect(arg.family).toBe(TEST_FONT_FAMILY);
    expect(arg.faces.regular.length).toBeGreaterThan(1000);
    expect(arg.faces.bold.length).toBeGreaterThan(1000);
    expect(arg.faces.regular).not.toBe(arg.faces.bold);
  });
});

describe('instrumentLaunchWithFont', () => {
  it('gives each context the font', async () => {
    const { type, original, newContext, context } = fakeLaunch();
    instrumentLaunchWithFont(type as never, {});

    const launched = await type.launch();
    const opened = await launched.newContext();

    expect(original).toHaveBeenCalledTimes(1);
    expect(newContext).toHaveBeenCalledTimes(1);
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
