// @vitest-environment happy-dom

import type { ProbeToken } from 'preview-protocol';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  buildLocators,
  isHidden,
  matchesValue,
  matchText,
  resolveLocator,
  samePath,
  visibleAncestor,
} from './locate.ts';

// happy-dom has no layout: it reports one 0x0 rect for every element, so the
// zero-size layout check would mark everything hidden. Give elements a real
// box here; the browser test covers the real layout cases (closed details,
// media queries, a visible control).
const originalRects = Element.prototype.getClientRects;
const originalBox = Element.prototype.getBoundingClientRect;
beforeEach(() => {
  Element.prototype.getClientRects = () =>
    [{ width: 10, height: 10 }] as unknown as DOMRectList;
  Element.prototype.getBoundingClientRect = () =>
    ({ width: 10, height: 10 }) as DOMRect;
});
afterEach(() => {
  Element.prototype.getClientRects = originalRects;
  Element.prototype.getBoundingClientRect = originalBox;
});

const token = (
  path: (string | number)[],
  kind: ProbeToken['kind'] = 'string',
): ProbeToken => ({
  document: 'blog/a',
  path,
  kind,
});

const tokens: Record<string, ProbeToken> = {
  xcms1x: token(['title'], 'string'),
  xcms2x: token(['link'], 'link'),
  xcms3x: token(['cover'], 'image'),
  xcms4x: token(['alt'], 'string'),
  xcms5x: token(['meta_title'], 'string'),
  xcms6x: token(['description'], 'string'),
  xcms7x: token(['price'], 'number'),
};

const HTML = [
  '<!DOCTYPE html><html><head><title>xcms5x T</title>',
  '<meta name="description" content="xcms6x desc"></head>',
  '<body><main>',
  '<h1>xcms1x Hello</h1>',
  '<a href="/blog#xcms2x">Read More</a>',
  '<img src="/img.png#xcms3x" alt="xcms4x alt">',
  '<span>900000007</span>',
  '</main></body></html>',
].join('');

describe('buildLocators', () => {
  it('locates body tokens by the chain of child indexes and the tag name', () => {
    const located = buildLocators(window, HTML, tokens);
    expect(located.get('xcms1x')).toEqual({
      locators: [{ indexes: [0, 0], tagName: 'H1' }],
      head: false,
      text: 'Hello',
    });
    expect(located.get('xcms2x')).toEqual({
      locators: [{ indexes: [0, 1], tagName: 'A', attribute: 'href' }],
      head: false,
      text: 'Read More',
    });
    expect(located.get('xcms3x')).toEqual({
      locators: [{ indexes: [0, 2], tagName: 'IMG', attribute: 'src' }],
      head: false,
    });
    // A number token is found by its digits and resolved to its token key.
    expect(located.get('xcms7x')).toEqual({
      locators: [{ indexes: [0, 3], tagName: 'SPAN' }],
      head: false,
    });
  });

  it('marks a token found only in the head as metadata', () => {
    const located = buildLocators(window, HTML, tokens);
    expect(located.get('xcms5x')).toEqual({ locators: [], head: true });
    expect(located.get('xcms6x')).toEqual({ locators: [], head: true });
  });

  it('leaves a token found nowhere with no locators and not head', () => {
    const located = buildLocators(window, HTML, {
      xcms9x: token(['missing']),
    });
    expect(located.get('xcms9x')).toEqual({ locators: [], head: false });
  });

  it('finds a token in data-* attributes and title attributes', () => {
    const located = buildLocators(
      window,
      '<body><div data-label="xcms1x" title="xcms2x"></div></body>',
      tokens,
    );
    expect(located.get('xcms1x')?.locators).toEqual([
      { indexes: [0], tagName: 'DIV', attribute: 'data-label' },
    ]);
    expect(located.get('xcms2x')?.locators).toEqual([
      { indexes: [0], tagName: 'DIV', attribute: 'title' },
    ]);
  });

  it('records several locators for a token that appears more than once', () => {
    const located = buildLocators(
      window,
      '<body><p>xcms1x one</p><p>xcms1x two</p></body>',
      tokens,
    );
    expect(located.get('xcms1x')?.locators).toEqual([
      { indexes: [0], tagName: 'P' },
      { indexes: [1], tagName: 'P' },
    ]);
  });

  it('records the first text of a repeated token and no text for an empty one', () => {
    const located = buildLocators(
      window,
      '<body><p>xcms1x first</p><p>xcms1x second</p><img src="/x#xcms2x"></body>',
      tokens,
    );
    expect(located.get('xcms1x')).toEqual({
      locators: [
        { indexes: [0], tagName: 'P' },
        { indexes: [1], tagName: 'P' },
      ],
      head: false,
      text: 'first',
    });
    expect(located.get('xcms2x')).toEqual({
      locators: [{ indexes: [2], tagName: 'IMG', attribute: 'src' }],
      head: false,
    });
  });

  it('finds tokens in every locator attribute and in data-* attributes, but not in other attributes or comments', () => {
    const all: Record<string, ProbeToken> = {};
    const attrs = [
      'src',
      'srcset',
      'href',
      'alt',
      'title',
      'aria-label',
      'value',
      'content',
      'data-x',
    ];
    attrs.forEach((_name, index) => {
      all[`xcms${index + 1}x`] = token([`field${index + 1}`]);
    });
    all.xcms10x = token(['class-token']);
    all.xcms11x = token(['comment-token']);
    const located = buildLocators(
      window,
      '<body><!-- xcms11x comment --><div src="xcms1x" srcset="xcms2x" href="xcms3x" alt="xcms4x" title="xcms5x" aria-label="xcms6x" value="xcms7x" content="xcms8x" data-x="xcms9x" class="xcms10x"></div></body>',
      all,
    );
    for (let index = 1; index <= 9; index++) {
      expect(located.get(`xcms${index}x`)?.locators).toEqual([
        { indexes: [0], tagName: 'DIV', attribute: attrs[index - 1] },
      ]);
    }
    expect(located.get('xcms10x')).toEqual({ locators: [], head: false });
    expect(located.get('xcms11x')).toEqual({ locators: [], head: false });
  });

  it('matches tokens case-insensitively and ignores unknown and low number strings', () => {
    const located = buildLocators(
      window,
      '<body><p>XCMSAX Hello XCMS8X 123456789 899999999 900000009</p></body>',
      { xcmsax: token(['title']), xcms7x: token(['missing']) },
    );
    expect(located.get('xcmsax')).toEqual({
      locators: [{ indexes: [0], tagName: 'P' }],
      head: false,
      text: 'Hello 123456789 899999999',
    });
    expect(located.get('xcms7x')).toEqual({ locators: [], head: false });
  });

  it('locates a token directly in the body with an empty index chain', () => {
    const located = buildLocators(window, '<body>xcms1x Bare text</body>', {
      xcms1x: token(['title']),
    });
    expect(located.get('xcms1x')).toEqual({
      locators: [{ indexes: [], tagName: 'BODY' }],
      head: false,
      text: 'Bare text',
    });
  });

  it('marks a token in a head data-* attribute as metadata', () => {
    const located = buildLocators(
      window,
      '<html><head><meta data-x="xcms1x"></head><body></body></html>',
      { xcms1x: token(['meta']) },
    );
    expect(located.get('xcms1x')).toEqual({ locators: [], head: true });
  });
});

describe('resolveLocator', () => {
  it('follows the indexes and accepts only a matching tag name', () => {
    document.body.innerHTML = '<main><h1>Hello</h1></main>';
    expect(
      resolveLocator(document, { indexes: [0, 0], tagName: 'H1' })?.tagName,
    ).toBe('H1');
    expect(
      resolveLocator(document, { indexes: [0, 0], tagName: 'DIV' }),
    ).toBeUndefined();
    expect(
      resolveLocator(document, { indexes: [0, 3], tagName: 'H1' }),
    ).toBeUndefined();
  });

  it('resolves the body itself from an empty chain', () => {
    expect(resolveLocator(document, { indexes: [], tagName: 'BODY' })).toBe(
      document.body,
    );
    expect(
      resolveLocator(document, { indexes: [], tagName: 'DIV' }),
    ).toBeUndefined();
  });
});

describe('matchText', () => {
  it('returns the deepest elements whose text equals the query', () => {
    document.body.innerHTML =
      '<div>Hello<span>Hello</span></div><p>Hello</p><p>Other</p>';
    const matches = matchText(document, 'Hello');
    expect(matches.map((element) => element.tagName)).toEqual(['SPAN', 'P']);
  });

  it('returns one match, collapsing whitespace but keeping case', () => {
    document.body.innerHTML = '<main><p>  Hello\n  world  </p></main>';
    expect(matchText(document, 'Hello world').map((el) => el.tagName)).toEqual([
      'P',
    ]);
    expect(matchText(document, 'hello world')).toEqual([]);
  });

  it('returns none when nothing matches', () => {
    document.body.innerHTML = '<p>Not it</p>';
    expect(matchText(document, 'Hello')).toEqual([]);
  });

  it('folds a missing text content as empty', () => {
    document.body.innerHTML = '<p>x</p>';
    const paragraph = document.querySelector('p')!;
    Object.defineProperty(paragraph, 'textContent', { value: null });
    expect(matchText(document, '')).toEqual([paragraph]);
  });
});

describe('matchesValue', () => {
  it('matches a string or text with whitespace collapsed and case ignored', () => {
    document.body.innerHTML = '<h1>Hello   World</h1>';
    const element = document.querySelector('h1')!;
    expect(matchesValue(element, 'string', 'hello world')).toBe(true);
    expect(matchesValue(element, 'string', 'HELLO\nworld')).toBe(true);
    expect(matchesValue(element, 'string', 'Other')).toBe(false);
  });

  it('matches a long string by its first 40 characters', () => {
    const long = 'The first forty characters are what matter after a long edit';
    document.body.innerHTML = `<p>${long.slice(0, 40)} and a changed ending</p>`;
    const element = document.querySelector('p')!;
    expect(matchesValue(element, 'string', long)).toBe(true);
    expect(matchesValue(element, 'string', 'A different start')).toBe(false);
  });

  it('matches a number by its digits', () => {
    document.body.innerHTML = '<span>Price: 1200</span>';
    const element = document.querySelector('span')!;
    expect(matchesValue(element, 'number', 1200)).toBe(true);
    expect(matchesValue(element, 'number', 5)).toBe(false);
  });

  it('matches a link when the href ends with the current value without its fragment', () => {
    document.body.innerHTML =
      '<a id="base" href="/site/blog/contact#token">Contact</a>' +
      '<a id="other" href="/site/blog/about">About</a>';
    const base = document.getElementById('base')!;
    const other = document.getElementById('other')!;
    expect(matchesValue(base, 'link', '/blog/contact')).toBe(true);
    expect(matchesValue(base, 'link', 'https://example.com/blog/contact')).toBe(
      false,
    );
    expect(matchesValue(other, 'link', '/blog/contact')).toBe(false);
    expect(matchesValue(base, 'link', '/blog/contact#section')).toBe(true);
  });

  it('rejects non-string, empty and whitespace-only string values', () => {
    document.body.innerHTML = '<p>Hello world</p>';
    const element = document.querySelector('p')!;
    expect(matchesValue(element, 'string', null)).toBe(false);
    expect(matchesValue(element, 'string', 42)).toBe(false);
    expect(matchesValue(element, 'string', '')).toBe(false);
    expect(matchesValue(element, 'string', '   \n\t ')).toBe(false);
  });

  it('validates an attribute-backed string against that attribute, not its text', () => {
    document.body.innerHTML =
      '<p id="alt" alt="Current  Alt" title="Other" data-label="Label">Different text</p>';
    const element = document.getElementById('alt')!;
    expect(matchesValue(element, 'string', 'current alt', 'alt')).toBe(true);
    expect(matchesValue(element, 'string', 'Different text', 'alt')).toBe(
      false,
    );
    expect(matchesValue(element, 'string', 'Other', 'title')).toBe(true);
    expect(matchesValue(element, 'string', 'Label', 'data-label')).toBe(true);
    expect(matchesValue(element, 'string', 'Missing', 'aria-label')).toBe(
      false,
    );

    const forty = '1234567890123456789012345678901234567890';
    document.body.innerHTML = `<p id="long" aria-label="${forty}EXTRA">Different</p>`;
    const long = document.getElementById('long')!;
    expect(matchesValue(long, 'string', forty, 'aria-label')).toBe(true);
    expect(matchesValue(long, 'string', `${forty}CHANGED`, 'aria-label')).toBe(
      true,
    );
    expect(matchesValue(long, 'string', 'Not there', 'aria-label')).toBe(false);
  });

  it('treats a missing text content as empty text', () => {
    const element = document.createElement('p');
    Object.defineProperty(element, 'textContent', { value: null });
    expect(matchesValue(element, 'string', 'Hello')).toBe(false);
    expect(matchesValue(element, 'number', 10)).toBe(false);
  });

  it('uses the whole value at exactly 40 characters and the first 40 beyond that', () => {
    const forty = '1234567890123456789012345678901234567890';
    const beyond = `${forty}EXTRA`;
    document.body.innerHTML = `<p>${forty} changed</p>`;
    const element = document.querySelector('p')!;
    expect(matchesValue(element, 'string', forty)).toBe(true);
    expect(matchesValue(element, 'string', beyond)).toBe(true);
    document.body.innerHTML = `<p>${forty.slice(0, 39)}</p>`;
    expect(matchesValue(document.querySelector('p')!, 'string', forty)).toBe(
      false,
    );
  });

  it('matches numbers only for finite numbers, including zero', () => {
    document.body.innerHTML = '<span>count 0 Infinity NaN</span>';
    const element = document.querySelector('span')!;
    expect(matchesValue(element, 'number', 0)).toBe(true);
    expect(matchesValue(element, 'number', '0')).toBe(false);
    expect(matchesValue(element, 'number', Number.NaN)).toBe(false);
    expect(matchesValue(element, 'number', Number.POSITIVE_INFINITY)).toBe(
      false,
    );
  });

  it('rejects non-string, empty and href-less links', () => {
    document.body.innerHTML =
      '<a href="/blog/contact#token">Contact</a><p>x</p>';
    const link = document.querySelector('a')!;
    expect(matchesValue(link, 'link', null)).toBe(false);
    expect(matchesValue(link, 'link', '#section')).toBe(false);
    expect(matchesValue(link, 'link', '')).toBe(false);
    expect(matchesValue(document.querySelector('p')!, 'link', '/contact')).toBe(
      false,
    );
    expect(matchesValue(link, 'link', '/BLOG/Contact')).toBe(true);
  });

  it('relies on the tag check alone for images and Markdown', () => {
    document.body.innerHTML = '<img src="/changed.png"><p>Changed text</p>';
    expect(matchesValue(document.querySelector('img')!, 'image', '')).toBe(
      true,
    );
    expect(
      matchesValue(document.querySelector('p')!, 'markdown', 'Original'),
    ).toBe(true);
    expect(matchesValue(document.querySelector('img')!, 'image', null)).toBe(
      true,
    );
  });
});

describe('isHidden', () => {
  it('sees display:none on the element and on an ancestor', () => {
    document.body.innerHTML =
      '<div style="display:none"><span id="in">x</span></div>' +
      '<span id="self" style="display:none">y</span>' +
      '<span id="shown">z</span>';
    const inner = document.getElementById('in')!;
    const self = document.getElementById('self')!;
    const shown = document.getElementById('shown')!;
    expect(isHidden(inner)).toBe(true);
    expect(isHidden(self)).toBe(true);
    expect(isHidden(shown)).toBe(false);
  });

  it('sees a stylesheet display:none, visibility:hidden and the hidden attribute', () => {
    const style = document.createElement('style');
    style.textContent = '.by-class { display: none; }';
    document.head.append(style);
    try {
      document.body.innerHTML =
        '<div id="by-class" class="by-class">x</div>' +
        '<div id="by-visibility" style="visibility:hidden">y</div>' +
        '<div id="by-attr" hidden>z</div>';
      expect(isHidden(document.getElementById('by-class')!)).toBe(true);
      expect(isHidden(document.getElementById('by-visibility')!)).toBe(true);
      expect(isHidden(document.getElementById('by-attr')!)).toBe(true);
    } finally {
      style.remove();
    }
  });

  it('sees visibility:hidden and the hidden attribute on an ancestor', () => {
    document.body.innerHTML =
      '<div style="visibility:hidden"><span id="in-vis">x</span></div>' +
      '<div hidden><span id="in-hidden">y</span></div>';
    expect(isHidden(document.getElementById('in-vis')!)).toBe(true);
    expect(isHidden(document.getElementById('in-hidden')!)).toBe(true);
  });

  it('sees no client rects and a zero-size box as hidden', () => {
    document.body.innerHTML = '<div id="box">x</div>';
    const box = document.getElementById('box')!;
    Element.prototype.getClientRects = () => [] as unknown as DOMRectList;
    expect(isHidden(box)).toBe(true);

    Element.prototype.getClientRects = () =>
      [{ width: 10, height: 10 }] as unknown as DOMRectList;
    Element.prototype.getBoundingClientRect = () =>
      ({ width: 0, height: 0 }) as DOMRect;
    expect(isHidden(box)).toBe(true);

    Element.prototype.getBoundingClientRect = () =>
      ({ width: 0, height: 10 }) as DOMRect;
    expect(isHidden(box)).toBe(false);
    Element.prototype.getBoundingClientRect = () =>
      ({ width: 10, height: 0 }) as DOMRect;
    expect(isHidden(box)).toBe(false);
  });

  it('handles closed, open and summary-less details elements', () => {
    document.body.innerHTML =
      '<details id="closed"><summary id="summary">Summary</summary><p id="inside">Closed body</p></details>' +
      '<details id="open" open><summary>Summary</summary><p id="open-inside">Open body</p></details>' +
      '<details id="bare"><span id="bare-inside">x</span></details>' +
      '<details id="nested"><summary><span id="summary-span">S</span></summary><p id="outside">P</p></details>';
    expect(isHidden(document.getElementById('closed')!)).toBe(false);
    expect(isHidden(document.getElementById('summary')!)).toBe(false);
    expect(isHidden(document.getElementById('inside')!)).toBe(true);
    expect(isHidden(document.getElementById('open-inside')!)).toBe(false);
    expect(isHidden(document.getElementById('bare')!)).toBe(false);
    expect(isHidden(document.getElementById('bare-inside')!)).toBe(true);
    expect(isHidden(document.getElementById('summary-span')!)).toBe(false);
    expect(isHidden(document.getElementById('outside')!)).toBe(true);
  });

  it('works when the document has no default view for computed styles', () => {
    const parsed = new DOMParser().parseFromString(
      '<body><div>ok</div></body>',
      'text/html',
    );
    expect(isHidden(parsed.querySelector('div')!)).toBe(false);
  });
});

describe('visibleAncestor', () => {
  it('returns the nearest ancestor that is not hidden', () => {
    document.body.innerHTML =
      '<div id="panel"><div style="display:none"><span id="leaf">x</span></div></div>';
    const leaf = document.getElementById('leaf')!;
    expect(visibleAncestor(leaf).id).toBe('panel');
  });

  it('returns the element itself when it is visible', () => {
    document.body.innerHTML = '<div id="panel"><span id="leaf">x</span></div>';
    const leaf = document.getElementById('leaf')!;
    expect(visibleAncestor(leaf)).toBe(leaf);
  });
});

describe('samePath', () => {
  it.each([
    [['title'], ['title'], true],
    [['blocks', 0, 'title'], ['blocks', 0, 'title'], true],
    [['title'], ['name'], false],
    [['blocks', 0], ['blocks', 1], false],
    [['title'], ['title', 'extra'], false],
    [[0], ['0'], false],
  ])('%j and %j is %s', (a, b, expected) => {
    expect(samePath(a, b)).toBe(expected);
  });
});
