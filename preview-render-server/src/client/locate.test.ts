// @vitest-environment happy-dom

import type { ProbeToken } from 'preview-protocol';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  buildLocators,
  isHidden,
  matchesValue,
  matchText,
  resolveLocator,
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
      locators: [{ indexes: [0, 1], tagName: 'A' }],
      head: false,
      text: 'Read More',
    });
    expect(located.get('xcms3x')).toEqual({
      locators: [{ indexes: [0, 2], tagName: 'IMG' }],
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
      { indexes: [0], tagName: 'DIV' },
    ]);
    expect(located.get('xcms2x')?.locators).toEqual([
      { indexes: [0], tagName: 'DIV' },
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
});

describe('matchText', () => {
  it('returns the deepest elements whose text equals the query', () => {
    document.body.innerHTML =
      '<div>Hello<span>Hello</span></div><p>Hello</p><p>Other</p>';
    const matches = matchText(document, 'Hello');
    expect(matches.map((element) => element.tagName)).toEqual(['SPAN', 'P']);
  });

  it('returns none when nothing matches', () => {
    document.body.innerHTML = '<p>Not it</p>';
    expect(matchText(document, 'Hello')).toEqual([]);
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

  it('relies on the tag check alone for images and Markdown', () => {
    document.body.innerHTML = '<img src="/changed.png"><p>Changed text</p>';
    expect(matchesValue(document.querySelector('img')!, 'image', '')).toBe(
      true,
    );
    expect(
      matchesValue(document.querySelector('p')!, 'markdown', 'Original'),
    ).toBe(true);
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
});

describe('visibleAncestor', () => {
  it('returns the nearest ancestor that is not hidden', () => {
    document.body.innerHTML =
      '<div id="panel"><div style="display:none"><span id="leaf">x</span></div></div>';
    const leaf = document.getElementById('leaf')!;
    expect(visibleAncestor(leaf).id).toBe('panel');
  });
});
