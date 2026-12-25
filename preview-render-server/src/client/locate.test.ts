// @vitest-environment happy-dom

import { PROBE_EXCLUDE_CAP, type ProbeToken } from 'preview-protocol';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  blockOf,
  blockText,
  buildLocators,
  elementHash,
  elementKey,
  excludeUnlocated,
  firstBlock,
  hashPositions,
  isHidden,
  linkHash,
  matchText,
  nearness,
  resolveLocator,
  samePath,
  showsValue,
  visibleAncestor,
  wordsHash,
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
};

const HTML = [
  '<!DOCTYPE html><html><head><title>xcms5x T</title>',
  '<meta name="description" content="xcms6x desc"></head>',
  '<body><main>',
  '<h1>xcms1x Hello</h1>',
  '<a href="/blog#xcms2x">Read More</a>',
  '<img src="/img.png#xcms3x" alt="xcms4x alt">',
  '</main></body></html>',
].join('');

describe('buildLocators', () => {
  it('locates body tokens by the chain of child indexes and the tag name', () => {
    const located = buildLocators(window, HTML, tokens);
    expect(located.get('xcms1x')).toEqual({
      locators: [
        {
          indexes: [0, 0],
          tagName: 'H1',
          words: wordsHash('Hello'),
          landmark: 'main',
        },
      ],
      head: false,
      text: 'Hello',
    });
    expect(located.get('xcms2x')).toEqual({
      locators: [
        {
          indexes: [0, 1],
          tagName: 'A',
          attribute: 'href',
          words: linkHash('/blog'),
          landmark: 'main',
        },
      ],
      head: false,
      text: 'Read More',
    });
    expect(located.get('xcms3x')).toEqual({
      locators: [
        {
          indexes: [0, 2],
          tagName: 'IMG',
          attribute: 'src',
          words: wordsHash('/img.png#'),
          landmark: 'main',
        },
      ],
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
      { indexes: [0], tagName: 'P', words: wordsHash('one') },
      { indexes: [1], tagName: 'P', words: wordsHash('two') },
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
        { indexes: [0], tagName: 'P', words: wordsHash('first') },
        {
          indexes: [1],
          tagName: 'P',
          words: wordsHash('second'),
        },
      ],
      head: false,
      text: 'first',
    });
    expect(located.get('xcms2x')).toEqual({
      locators: [
        {
          indexes: [2],
          tagName: 'IMG',
          attribute: 'src',
          words: linkHash('/x'),
        },
      ],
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

  it('matches tokens case-insensitively and leaves the numbers of the site in the text', () => {
    const located = buildLocators(
      window,
      '<body><p>XCMSAX Hello XCMS8X 123456789 899999999 900000009</p></body>',
      { xcmsax: token(['title']), xcms7x: token(['missing']) },
    );
    expect(located.get('xcmsax')).toEqual({
      locators: [
        {
          indexes: [0],
          tagName: 'P',
          words: wordsHash('Hello 123456789 899999999 900000009'),
        },
      ],
      head: false,
      text: 'Hello 123456789 899999999 900000009',
    });
    expect(located.get('xcms7x')).toEqual({ locators: [], head: false });
  });

  it('locates a token directly in the body with an empty index chain', () => {
    const located = buildLocators(window, '<body>xcms1x Bare text</body>', {
      xcms1x: token(['title']),
    });
    expect(located.get('xcms1x')).toEqual({
      locators: [
        {
          indexes: [],
          tagName: 'BODY',
          words: wordsHash('Bare text'),
        },
      ],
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
    expect(
      resolveLocator(document, {
        indexes: [],
        tagName: 'BODY',
        words: wordsHash('Bare text'),
      }),
    ).toBe(document.body);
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

describe('elementHash', () => {
  it('ignores whitespace layout and tells different text apart', () => {
    document.body.innerHTML =
      '<p id="a">Hello   world</p><p id="b"> Hello\nworld </p><p id="c">hello world</p><p id="d">Hello</p>';
    const hash = (id: string) => elementHash(document.getElementById(id)!);
    expect(hash('a')).toBe(hash('b'));
    expect(hash('a')).not.toBe(hash('c'));
    expect(hash('a')).not.toBe(hash('d'));
  });

  it('hashes the text of every descendant, so a link or bold part counts', () => {
    document.body.innerHTML =
      '<p id="a"><a href="/x">Read</a> and <b>learn</b></p><p id="b">Read and learn</p><p id="c"><a href="/x">Read</a> and learn</p>';
    const hash = (id: string) => elementHash(document.getElementById(id)!);
    expect(hash('a')).toBe(hash('b'));
    expect(hash('a')).toBe(hash('c'));
  });

  it('leaves out a noscript, whose content is raw text on a page that runs scripts', () => {
    document.body.innerHTML =
      '<a id="live">Read <noscript></noscript>more</a><a id="parsed">Read <noscript><img src="/a.png"></noscript>more</a>';
    const live = document.getElementById('live')!;
    live.querySelector('noscript')!.textContent = '<img src="/a.png">';
    expect(live.textContent).toContain('<img');
    expect(elementHash(live)).toBe(
      elementHash(document.getElementById('parsed')!),
    );
  });

  it('is the same for an element with no text and for a missing text content', () => {
    document.body.innerHTML = '<img id="a"><p id="b"></p>';
    const missing = document.createElement('p');
    Object.defineProperty(missing, 'textContent', { value: null });
    const hash = elementHash(document.getElementById('a')!);
    expect(elementHash(document.getElementById('b')!)).toBe(hash);
    expect(elementHash(missing)).toBe(hash);
  });
});

describe('showsValue', () => {
  it('matches a string or text with whitespace collapsed and case ignored', () => {
    document.body.innerHTML = '<h1>Hello   World</h1>';
    const element = document.querySelector('h1')!;
    expect(showsValue(element, 'string', 'hello world')).toBe(true);
    expect(showsValue(element, 'string', 'HELLO\nworld')).toBe(true);
    expect(showsValue(element, 'string', 'Other')).toBe(false);
  });

  it('matches a long string by its first 40 letters and digits', () => {
    const long =
      'The first forty characters are what matter after a very long edit';
    document.body.innerHTML = `<p>${long.slice(0, 52)} and a changed ending</p>`;
    const element = document.querySelector('p')!;
    expect(showsValue(element, 'string', long)).toBe(true);
    expect(showsValue(element, 'string', 'A different start')).toBe(false);
  });

  it('matches a link when the href ends with the current value without its fragment', () => {
    document.body.innerHTML =
      '<a id="base" href="/site/blog/contact#token">Contact</a>' +
      '<a id="other" href="/site/blog/about">About</a>';
    const base = document.getElementById('base')!;
    const other = document.getElementById('other')!;
    expect(showsValue(base, 'link', '/blog/contact')).toBe(true);
    expect(showsValue(base, 'link', 'https://example.com/blog/contact')).toBe(
      false,
    );
    expect(showsValue(other, 'link', '/blog/contact')).toBe(false);
    expect(showsValue(base, 'link', '/blog/contact#section')).toBe(true);
  });

  it('rejects non-string, empty and whitespace-only string values', () => {
    document.body.innerHTML = '<p>Hello world</p>';
    const element = document.querySelector('p')!;
    expect(showsValue(element, 'string', null)).toBe(false);
    expect(showsValue(element, 'string', 42)).toBe(false);
    expect(showsValue(element, 'string', '')).toBe(false);
    expect(showsValue(element, 'string', '   \n\t ')).toBe(false);
  });

  it('validates an attribute-backed string against that attribute, not its text', () => {
    document.body.innerHTML =
      '<p id="alt" alt="Current  Alt" title="Other" data-label="Label">Different text</p>';
    const element = document.getElementById('alt')!;
    expect(showsValue(element, 'string', 'current alt', 'alt')).toBe(true);
    expect(showsValue(element, 'string', 'Different text', 'alt')).toBe(false);
    expect(showsValue(element, 'string', 'Other', 'title')).toBe(true);
    expect(showsValue(element, 'string', 'Label', 'data-label')).toBe(true);
    expect(showsValue(element, 'string', 'Missing', 'aria-label')).toBe(false);

    const forty = '1234567890123456789012345678901234567890';
    document.body.innerHTML = `<p id="long" aria-label="${forty}EXTRA">Different</p>`;
    const long = document.getElementById('long')!;
    expect(showsValue(long, 'string', forty, 'aria-label')).toBe(true);
    expect(showsValue(long, 'string', `${forty}CHANGED`, 'aria-label')).toBe(
      true,
    );
    expect(showsValue(long, 'string', 'Not there', 'aria-label')).toBe(false);
  });

  it('treats a missing text content as empty text', () => {
    const element = document.createElement('p');
    Object.defineProperty(element, 'textContent', { value: null });
    expect(showsValue(element, 'string', 'Hello')).toBe(false);
  });

  it('uses the whole value at exactly 40 characters and the first 40 beyond that', () => {
    const forty = '1234567890123456789012345678901234567890';
    const beyond = `${forty}EXTRA`;
    document.body.innerHTML = `<p>${forty} changed</p>`;
    const element = document.querySelector('p')!;
    expect(showsValue(element, 'string', forty)).toBe(true);
    expect(showsValue(element, 'string', beyond)).toBe(true);
    document.body.innerHTML = `<p>${forty.slice(0, 39)}</p>`;
    expect(showsValue(document.querySelector('p')!, 'string', forty)).toBe(
      false,
    );
  });

  it('looks for the address of a value that is one Markdown link', () => {
    document.body.innerHTML = '<a href="/plans">See the plans</a>';
    const link = document.querySelector('a')!;
    expect(showsValue(link, 'link', '[Plans](/plans#top)')).toBe(true);
    expect(showsValue(link, 'link', '[Plans](/contact)')).toBe(false);
    expect(showsValue(link, 'link', '[Plans]()')).toBe(false);
  });

  it('ignores the markup of a string and compares letters and digits only', () => {
    document.body.innerHTML =
      '<p><a href="/start">Start here</a>, <b>señal</b> &amp; más: 24/7</p>';
    const element = document.querySelector('p')!;
    for (const value of [
      '[Start here](https://example.com/a) **señal** &amp; más',
      '![A photo](/a.png)[Start here](/start), <b class="x">SEÑAL</b> & más: 24/7',
      'Start here señal',
    ])
      expect(showsValue(element, 'string', value), value).toBe(true);
    for (const value of ['Start here senal', 'Start here señal & mas', '24/8'])
      expect(showsValue(element, 'string', value), value).toBe(false);
  });

  it('cannot tell apart a string with no letter or digit, so it passes', () => {
    document.body.innerHTML = '<p>Text</p>';
    expect(showsValue(document.querySelector('p')!, 'string', '***')).toBe(
      true,
    );
  });

  it('rejects non-string, empty and href-less links', () => {
    document.body.innerHTML =
      '<a href="/blog/contact#token">Contact</a><p>x</p>';
    const link = document.querySelector('a')!;
    expect(showsValue(link, 'link', null)).toBe(false);
    expect(showsValue(link, 'link', '#section')).toBe(false);
    expect(showsValue(link, 'link', '')).toBe(false);
    expect(showsValue(document.querySelector('p')!, 'link', '/contact')).toBe(
      false,
    );
    expect(showsValue(link, 'link', '/BLOG/Contact')).toBe(true);
  });

  it('relies on the tag check alone for images and Markdown', () => {
    document.body.innerHTML = '<img src="/changed.png"><p>Changed text</p>';
    expect(showsValue(document.querySelector('img')!, 'image', '')).toBe(true);
    expect(
      showsValue(document.querySelector('p')!, 'markdown', 'Original'),
    ).toBe(true);
    expect(showsValue(document.querySelector('img')!, 'image', null)).toBe(
      true,
    );
  });
});

describe('hashPositions', () => {
  const locator = (tagName: string, ...indexes: number[]) => ({
    tagName,
    indexes,
  });

  it('hashes the text each position has in the render html, by position key', () => {
    const html =
      '<html><body><ul><li>One</li><li>Two <b>bold</b></li></ul></body></html>';
    const hashes = hashPositions(
      window,
      html,
      [locator('LI', 0, 0), locator('LI', 0, 1)],
      html,
    );
    document.body.innerHTML = '<li id="one">One</li><li id="two">Two bold</li>';
    expect(hashes.get(elementKey('LI', [0, 0]))).toBe(
      elementHash(document.getElementById('one')!),
    );
    expect(hashes.get(elementKey('LI', [0, 1]))).toBe(
      elementHash(document.getElementById('two')!),
    );
  });

  it('leaves out a position when the probe has other elements beside its path, and keeps the rest', () => {
    const probe =
      '<body><header><p>Top</p></header><main><p>Beta</p></main></body>';
    const html =
      '<body><header><p>Top</p></header><main><p>News</p><p>Beta</p></main></body>';
    const hashes = hashPositions(
      window,
      html,
      [locator('P', 0, 0), locator('P', 1, 0), locator('MAIN', 1)],
      probe,
    );
    expect([...hashes.keys()]).toEqual([
      elementKey('P', [0, 0]),
      elementKey('MAIN', [1]),
    ]);
  });

  it('leaves out a position that is missing or has another tag in the render', () => {
    const html = '<html><body><p>One</p></body></html>';
    const hashes = hashPositions(
      window,
      html,
      [locator('P', 0), locator('P', 1), locator('DIV', 0)],
      html,
    );
    expect([...hashes.keys()]).toEqual([elementKey('P', [0])]);
  });

  it('gives a reordered list other hashes at the same positions', () => {
    const render = '<html><body><ul><li>A</li><li>B</li></ul></body></html>';
    const reordered = '<html><body><ul><li>B</li><li>A</li></ul></body></html>';
    const positions = [locator('LI', 0, 0), locator('LI', 0, 1)];
    const before = hashPositions(window, render, positions, render);
    const after = hashPositions(window, reordered, positions, render);
    for (const position of positions) {
      const key = elementKey(position.tagName, position.indexes);
      expect(after.get(key)).not.toBe(before.get(key));
    }
  });

  it('keeps a position whose value starts with a link or bold text', () => {
    const long =
      '<a href="/start">Start here</a> and then a <b>long answer</b> that goes well past the first forty characters';
    const html = `<html><body><div>${long}</div></body></html>`;
    const hashes = hashPositions(window, html, [locator('DIV', 0)], html);
    document.body.innerHTML = `<div id="live">${long}</div>`;
    expect(hashes.get(elementKey('DIV', [0]))).toBe(
      elementHash(document.getElementById('live')!),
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

describe('the landmark of a position', () => {
  it.each([
    ['<header><p>xcms1x</p></header>', 'header'],
    ['<nav><p>xcms1x</p></nav>', 'nav'],
    ['<main><p>xcms1x</p></main>', 'main'],
    ['<aside><p>xcms1x</p></aside>', 'aside'],
    ['<footer>xcms1x</footer>', 'footer'],
    ['<header><nav><a>xcms1x</a></nav></header>', 'header'],
    ['<main><article><header>xcms1x</header></article></main>', 'main'],
    ['<section><p>xcms1x</p></section>', undefined],
  ])('%s: %s', (body, landmark) => {
    const located = buildLocators(window, `<body>${body}</body>`, {
      xcms1x: { document: 'blog/a', path: ['title'], kind: 'string' },
    });
    const [locator] = located.get('xcms1x')!.locators;
    expect(locator?.landmark).toBe(landmark);
    expect(Object.hasOwn(locator!, 'landmark')).toBe(landmark !== undefined);
  });
});

describe('nearness', () => {
  it.each([
    // The same list item, then the group around it.
    [['main', 0, 'icon'], ['main', 0, 'link'], 2],
    [['main', 0, 'icon'], ['main', 0, 'image', 'alt'], 2],
    [['hero', 'cta', 'label'], ['hero', 'title'], 1],
    [['data', 'hero', 'title'], ['data', 'hero', 'text'], 2],
    // Another item of the list.
    [['main', 0, 'icon'], ['main', 1, 'icon'], 0],
    [['tags', 0], ['tags', 1], 0],
    // Only the document is shared.
    [['title'], ['text'], 0],
    [['data', 'title'], ['body'], 0],
    // The field itself, and a field that holds the other.
    [['hero', 'title'], ['hero', 'title'], 0],
    [['hero'], ['hero', 'title'], 0],
    [['hero', 'title'], ['hero'], 1],
    [[], ['title'], 0],
    // A group named data is a group like any other.
    [['data', 'title'], ['data', 'text'], 1],
  ])('%j and %j: %i', (path, other, expected) => {
    expect(nearness(path, other)).toBe(expected);
  });

  it.each([
    [['data', 'title'], ['data', 'text'], 0],
    [['data', 'hero', 'title'], ['data', 'hero', 'text'], 2],
  ])(
    'takes data in a frontmatter for no group: %j and %j: %i',
    (path, other, expected) => {
      expect(nearness(path, other, true)).toBe(expected);
    },
  );
});

describe('the blocks of a body', () => {
  const at = (id: string) => document.getElementById(id)!;

  it.each([
    ['<p id="want"><b id="from">x</b></p>'],
    ['<h2 id="want"><a id="from">x</a></h2>'],
    ['<ul id="want"><li id="from">x</li></ul>'],
    ['<ol id="want"><li><em id="from">x</em></li></ol>'],
    ['<table id="want"><tr><td id="from">x</td></tr></table>'],
    ['<table id="want"><tr><th id="from">x</th></tr></table>'],
    ['<ul><li><p id="want"><i id="from">x</i></p></li></ul>'],
    ['<div><span id="want">x</span></div>'],
  ])('starts at the top element of the first one: %s', (html) => {
    document.body.innerHTML = html;
    const from = document.getElementById('from') ?? at('want');
    expect(firstBlock(from)).toBe(at('want'));
  });

  it.each([
    ['<ul id="want"><li><p id="from">x</p></li></ul>'],
    ['<li><ol id="want"><li><p><b id="from">x</b></p></li></ol></li>'],
    ['<p id="want">x</p>'],
  ])('starts at the list for a body that starts with one: %s', (html) => {
    document.body.innerHTML = html;
    const from = document.getElementById('from') ?? at('want');
    expect(firstBlock(from, true)).toBe(at('want'));
  });

  it('finds the block around a click, no larger than the given element', () => {
    document.body.innerHTML =
      '<ul id="list"><li id="item"><b id="bold">x</b></li></ul><li id="site"><div id="body"><i id="plain">y</i></div></li>';
    expect(blockOf(at('bold'), at('list'))).toBe(at('item'));
    expect(blockOf(at('item'), at('item'))).toBe(at('item'));
    expect(blockOf(at('list'), at('list'))).toBe(at('list'));
    expect(blockOf(at('plain'), at('body'))).toBe(at('body'));
  });

  describe('the text and the position in it', () => {
    const block = () => {
      document.body.innerHTML =
        '<p id="p">\n  One <b>two</b>\n  three </p><p id="other">x</p>';
      return at('p');
    };

    it.each([
      ['the start of the block', 0, 0, 0],
      ['the first letter', 0, 3, 0],
      ['inside the first text', 0, 5, 2],
      ['after the space that ends a text', 0, 7, 4],
      ['inside the nested element', 1, 2, 6],
      ['after folded whitespace', 2, 3, 8],
      ['the end of the text', 2, 8, 13],
      ['the space after the text', 2, 9, 13],
      ['past the end of a text that got shorter', 2, 99, 13],
    ])('%s', (_, child, offset, expected) => {
      const p = block();
      const node = p.childNodes[child]!;
      const text = node.nodeType === 3 ? node : node.firstChild!;
      expect(blockText(p, { offsetNode: text, offset })).toEqual({
        text: 'One two three',
        offset: expected,
      });
    });

    it('has no position without a caret, on an element, or in another block', () => {
      const p = block();
      const text = { text: 'One two three' };
      expect(blockText(p, null)).toEqual(text);
      expect(blockText(p, undefined)).toEqual(text);
      expect(blockText(p, { offsetNode: p, offset: 1 })).toEqual(text);
      expect(
        blockText(p, { offsetNode: at('other').firstChild!, offset: 1 }),
      ).toEqual(text);
    });
  });
});

describe('excludeUnlocated', () => {
  const nowhere: Record<string, ProbeToken> = {
    xcms1x: token(['title']),
    xcms2x: token(['icon']),
  };
  const excluded = (
    probe: string,
    render: string,
    options?: Parameters<typeof excludeUnlocated>[4],
    keys = nowhere,
  ) =>
    excludeUnlocated(
      window,
      { probe, render },
      keys,
      buildLocators(window, probe, keys),
      options,
    );
  const PROBE = '<body><h1>xcms1x Hello</h1><p>Icon not found</p></body>';
  const RENDER = '<body><h1>Hello</h1><svg></svg></body>';

  it('excludes the fields found nowhere when the elements differ', () => {
    expect(excluded(PROBE, RENDER)).toEqual({
      exclude: { 'blog/a': [['icon']] },
    });
  });

  it.each([
    [
      'only the texts and attributes differ',
      '<body><h1 class="a">A</h1><p>B</p></body>',
    ],
    [
      'only what a noscript holds differs',
      '<body><h1>A</h1><p>B</p><noscript><img></noscript></body>',
    ],
  ])('gives nothing when %s', (_, render) => {
    const probe = `${PROBE.replace('</body>', '')}${render.includes('noscript') ? '<noscript><p><b></b></p></noscript>' : ''}</body>`;
    expect(excluded(probe, render)).toBeUndefined();
  });

  it('sees elements in another order', () => {
    expect(
      excluded(
        '<body><p>xcms1x</p><i></i></body>',
        '<body><i></i><p></p></body>',
      ),
    ).toBeDefined();
  });

  it('keeps a field that is only in the head, and one with one located token of two', () => {
    const keys = {
      ...nowhere,
      xcms3x: token(['meta_title']),
      xcms4x: token(['title']),
    };
    expect(
      excluded(
        `<head><title>xcms3x T</title></head>${PROBE}`,
        RENDER,
        undefined,
        keys,
      ),
    ).toEqual({ exclude: { 'blog/a': [['icon']] } });
  });

  it('adds to the list and keeps the other options, also for a key of the object prototype', () => {
    expect(
      excluded(
        PROBE.replace('</body>', '<b>xcms4x</b></body>'),
        RENDER,
        { json: false, exclude: { 'blog/a': [['old']] } },
        {
          ...nowhere,
          xcms3x: { document: '__proto__', path: ['x'], kind: 'string' },
          xcms4x: { document: '__proto__', path: ['y'], kind: 'string' },
        },
      ),
    ).toEqual({
      json: false,
      exclude: Object.fromEntries([
        ['blog/a', [['old'], ['icon']]],
        ['__proto__', [['x']]],
      ]),
    });
  });

  it('keeps the fields of a document of which nothing is found', () => {
    expect(
      excluded(PROBE, RENDER, undefined, {
        ...nowhere,
        xcms3x: { document: 'blog/b', path: ['title'], kind: 'string' },
      }),
    ).toEqual({ exclude: { 'blog/a': [['icon']] } });
  });

  it('keeps the fields of a document that is found only in the head', () => {
    expect(
      excluded(
        `<head><title>xcms3x T</title></head>${PROBE}`,
        RENDER,
        undefined,
        {
          ...nowhere,
          xcms3x: { document: 'blog/b', path: ['meta_title'], kind: 'string' },
          xcms4x: { document: 'blog/b', path: ['title'], kind: 'string' },
        },
      ),
    ).toEqual({ exclude: { 'blog/a': [['icon']] } });
  });

  it('gives nothing when every field was found', () => {
    expect(
      excluded(PROBE, RENDER, undefined, { xcms1x: token(['title']) }),
    ).toBeUndefined();
  });

  it.each([
    [PROBE_EXCLUDE_CAP - 1, true],
    [PROBE_EXCLUDE_CAP, false],
  ])('with %i fields listed already, stays under the cap', (count, fits) => {
    const listed = Array.from({ length: count }, (_, index) => ['old', index]);
    expect(
      excluded(PROBE, RENDER, { exclude: { 'blog/a': listed } }) !== undefined,
    ).toBe(fits);
  });
});

describe('isHidden on an element with no box of its own', () => {
  it('does not hide what such an element holds', () => {
    document.body.innerHTML =
      '<div style="display:contents"><span id="held">x</span></div>';
    expect(isHidden(document.getElementById('held')!)).toBe(false);
  });
});
