// @vitest-environment happy-dom
import type { ProbeToken } from 'preview-protocol';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildLocators } from './locate.ts';
import {
  evidenceOf,
  isInClosedPanel,
  isUnseen,
  type Positions,
  visibleAncestor,
} from './page-evidence.ts';

const DOCUMENT = 'blog/a';
const token = (
  path: ProbeToken['path'],
  kind: ProbeToken['kind'] = 'string',
  more: Partial<ProbeToken> = {},
): ProbeToken => ({ document: DOCUMENT, path, kind, ...more });

const evidence = (
  html: string,
  marked: string,
  tokens: Record<string, ProbeToken>,
  more: Partial<Positions> = {},
) => {
  document.body.innerHTML = html;
  return evidenceOf(document, {
    tokens,
    located: buildLocators(window, marked, tokens),
    trusted: (element) => !element.matches('.changed'),
    ...more,
  });
};
const byId = (id: string) => document.getElementById(id);

afterEach(() => {
  document.body.innerHTML = '';
});

describe('evidenceOf', () => {
  it('says how each position that holds shows its field', () => {
    const found = evidence(
      '<p id="p">Hello</p><img id="i" alt="A boat"><b id="b" data-x="one">b</b>',
      '<body><p>xcms1x Hello</p><img alt="xcms2x A boat"><b data-x="xcms3x one">b</b></body>',
      {
        xcms1x: token(['title']),
        xcms2x: token(['alt']),
        xcms3x: token(['code']),
      },
    );
    expect(found).toEqual({
      evidence: [
        {
          document: DOCUMENT,
          path: ['title'],
          element: byId('p'),
          presence: 'text',
          attribute: undefined,
          source: 'marker',
        },
        {
          document: DOCUMENT,
          path: ['alt'],
          element: byId('i'),
          presence: 'label',
          attribute: 'alt',
          source: 'marker',
        },
        {
          document: DOCUMENT,
          path: ['code'],
          element: byId('b'),
          presence: 'carrier',
          attribute: 'data-x',
          source: 'marker',
        },
      ],
      doubted: [],
      head: [],
      markdown: new Set(),
      bodies: [],
    });
  });

  it('lists the positions of the bodies, and takes no other field for one', () => {
    const found = evidence(
      '<ul><li id="b" title="x">One</li></ul><p>Two</p><p>Three</p><p>Four</p>',
      '<body><ul><li title="xcms1x">xcms1x One</li></ul><p>xcms2x Two</p><p>xcms3x Three</p><p>xcms4x Four</p></body>',
      {
        xcms1x: token(['body'], 'markdown', { list: true }),
        xcms2x: token(['body']),
        xcms3x: token(['lead'], 'markdown'),
        xcms4x: token(['body', 0], 'markdown'),
      },
    );
    expect(found.bodies).toEqual([
      { document: DOCUMENT, path: ['body'], element: byId('b'), list: true },
    ]);
    expect([...found.markdown]).toEqual([DOCUMENT]);
  });

  it('names the fields in the head and the Markdown documents', () => {
    const found = evidence(
      '',
      '<head><title>xcms1x T</title></head><body></body>',
      { xcms1x: token(['data', 'title'], 'string', { frontmatter: true }) },
    );
    expect(found.head).toEqual([
      { document: DOCUMENT, path: ['data', 'title'] },
    ]);
    expect([...found.markdown]).toEqual([DOCUMENT]);
    expect(found.evidence).toEqual([]);
  });

  it('leaves out a position whose element is gone, and one of a token it does not know', () => {
    const located = buildLocators(
      window,
      '<body><p>xcms1x One</p><p>xcms2x Two</p></body>',
      { xcms1x: token(['one']), xcms2x: token(['two']) },
    );
    const found = evidence(
      '<p>x</p>',
      '<body></body>',
      { xcms2x: token(['two']) },
      { located },
    );
    expect(found.evidence).toEqual([]);
    expect(found.doubted).toEqual([]);
  });

  describe('a position that shows something else now', () => {
    const search = (html: string, kind: ProbeToken['kind'] = 'string') =>
      evidence(html, '<body><p>xcms1x Hello</p></body>', {
        xcms1x: token(['title'], kind),
      });

    it.each(['string', 'link'] as const)(
      'is doubted, and a %s is found where its text stands once',
      (kind) => {
        const found = search(
          '<p id="p" class="changed">Other</p><b id="b">Hello</b>',
          kind,
        );
        expect(found.doubted).toEqual([
          { document: DOCUMENT, path: ['title'], element: byId('p') },
        ]);
        expect(found.evidence).toEqual([
          {
            document: DOCUMENT,
            path: ['title'],
            element: byId('b'),
            presence: 'text',
            source: 'marker',
            searched: true,
          },
        ]);
      },
    );

    it.each([
      [
        'its text stands twice',
        '<p class="changed">Other</p><b>Hello</b><i>Hello</i>',
        'string',
      ],
      ['its text is gone', '<p class="changed">Other</p>', 'string'],
      [
        'it is a longer text',
        '<p class="changed">Other</p><b>Hello</b>',
        'markdown',
      ],
    ] as const)('is not searched for when %s', (_, html, kind) => {
      const found = search(html, kind);
      expect(found.evidence).toEqual([]);
      expect(found.doubted).toHaveLength(1);
    });

    it.each([
      [
        'a data attribute on a card',
        '<li class="changed" data-id="b">Ana in Quito</li>',
        '<body><li data-id="xcms1x">Ana in Quito</li></body>',
        'string',
      ],
      [
        'the label of a button',
        '<button class="changed" aria-label="b">Send</button>',
        '<body><button aria-label="xcms1x">Send</button></body>',
        'string',
      ],
      [
        'an address that only contains it',
        '<a class="changed" href="/b">Share</a>',
        '<body><a href="/share?url=/a#xcms1x">Share</a></body>',
        'link',
      ],
    ] as const)(
      'is not searched for by the text around %s',
      (_, html, marked, kind) => {
        const found = evidence(html, marked, { xcms1x: token(['id'], kind) });
        expect(found.evidence).toEqual([]);
        expect(found.doubted).toHaveLength(1);
      },
    );

    it('is searched for by its own text when an attribute of an element around it comes first', () => {
      const found = evidence(
        '<div class="changed" data-name="b"><i>New</i></div><h2 id="t">Ana</h2><p>4</p>',
        '<body><div data-name="xcms1x"><h2>xcms1x Ana</h2><p>4</p></div></body>',
        { xcms1x: token(['name']) },
      );
      expect(found.evidence.map(({ element }) => element)).toEqual([byId('t')]);
    });

    it('is searched for where only a part of the text is in an element of its own', () => {
      const found = evidence(
        '<p id="p" class="changed">A <b>boat</b></p><h2>x</h2>',
        '<body><h2>xcms1x A boat</h2><p></p></body>',
        { xcms1x: token(['title']) },
      );
      expect(found.evidence.map(({ element }) => element)).toEqual([byId('p')]);
    });

    it('is searched for by the text of the link when it is an address', () => {
      const found = evidence(
        '<a class="changed" href="/b">Other</a><a id="a" href="/a">Read on</a>',
        '<body><a href="/a#xcms1x">Read on</a></body>',
        { xcms1x: token(['url'], 'link') },
      );
      expect(found.evidence.map(({ element }) => element)).toEqual([byId('a')]);
    });

    it('is looked up in one reading of the page, however many there are', () => {
      const read = vi.spyOn(document.body, 'getElementsByTagName');
      const tokens = {
        xcms1x: token(['one']),
        xcms2x: token(['two']),
        xcms3x: token(['three']),
      };
      const marked =
        '<body><p>xcms1x One</p><p>xcms2x Two</p><p>xcms3x Three</p></body>';
      const found = evidence(
        '<p class="changed">a</p><p class="changed">b</p><p class="changed">c</p><div><b id="b">Two</b></div><i id="i"> One </i>',
        marked,
        tokens,
      );
      expect(found.evidence.map(({ element }) => element)).toEqual([
        byId('i'),
        byId('b'),
      ]);
      expect(read).toHaveBeenCalledTimes(1);
      read.mockClear();
      evidence('<p>One</p><p>Two</p><p>Three</p>', marked, tokens);
      expect(read).not.toHaveBeenCalled();
    });

    it('is not searched for when another position still holds, or when it had no text', () => {
      const two = evidence(
        '<p class="changed">Other</p><i id="i">Hello</i><b>Words</b>',
        '<body><p>xcms1x Words</p><i>xcms1x Hello</i></body>',
        { xcms1x: token(['title']) },
      );
      expect(two.evidence.map(({ element }) => element)).toEqual([byId('i')]);
      const image = evidence(
        '<img class="changed" src="/b">',
        '<body><img src="/a#xcms1x"></body>',
        { xcms1x: token(['url'], 'link') },
      );
      expect(image.evidence).toEqual([]);
    });
  });

  it('takes the picture for a source in it, and the player for a source of a video', () => {
    const found = evidence(
      '<picture><source srcset="/a"><img id="i" src="/a"></picture><video id="v"><source src="/b"><img src="/c"></video><picture id="p"><source class="changed" srcset="/d"></picture>',
      '<body><picture><source srcset="/a#xcms1x"><img src="/a#xcms1x"></picture><video><source src="/b#xcms2x"><img src="/c"></video><picture><source srcset="/d#xcms3x"></picture></body>',
      {
        xcms1x: token(['cover'], 'image'),
        xcms2x: token(['film'], 'link'),
        xcms3x: token(['wide'], 'image'),
      },
    );
    expect(found.evidence.map(({ element }) => element)).toEqual([
      byId('i'),
      byId('i'),
      byId('v'),
    ]);
    expect(found.doubted.map(({ element }) => element)).toEqual([byId('p')]);
  });

  it('says which file of a picture is not in use at this width', () => {
    vi.spyOn(window, 'matchMedia').mockImplementation(
      (query) => ({ matches: query !== '(min-width: 9in)' }) as MediaQueryList,
    );
    const page = (wide: string, narrow: string, last: string) =>
      `<picture><source media="(min-width: 9in)" srcset="/a${wide}"><source srcset="/b${narrow}"><img src="/c${last}"></picture>`;
    const found = evidence(
      `${page('', '', '')}<img src="/d">`,
      `<body>${page('#xcms1x', '#xcms2x', '#xcms3x')}<img src="/d#xcms4x"></body>`,
      {
        xcms1x: token(['wide'], 'image'),
        xcms2x: token(['narrow'], 'image'),
        xcms3x: token(['last'], 'image'),
        xcms4x: token(['alone'], 'image'),
      },
    );
    // Its words are the same whichever file is in use.
    const words = evidence(
      '<picture><source srcset="/b"><img alt="A boat"></picture>',
      '<body><picture><source srcset="/b"><img alt="xcms1x A boat"></picture></body>',
      { xcms1x: token(['alt']) },
    );
    vi.restoreAllMocks();
    expect(words.evidence).toHaveLength(1);
    expect(words.evidence[0]).not.toHaveProperty('unused');
    expect(found.evidence.map(({ path, unused }) => [path[0], unused])).toEqual(
      [
        ['wide', true],
        ['narrow', undefined],
        ['last', true],
        ['alone', undefined],
      ],
    );
  });

  it("takes the site's own marks, and leaves out one that names no field", () => {
    const found = evidence(
      '<p id="p" data-cms="known">4</p><p data-cms="other">5</p>',
      '<body></body>',
      {},
      {
        marked: (mark) =>
          mark === 'known'
            ? { document: DOCUMENT, path: ['seats'] }
            : undefined,
      },
    );
    expect(found.evidence).toEqual([
      {
        document: DOCUMENT,
        path: ['seats'],
        element: byId('p'),
        presence: 'text',
        source: 'mark',
      },
    ]);
    expect(evidence('<p data-cms="known">4</p>', '', {}).evidence).toEqual([]);
  });
});

describe('isUnseen', () => {
  const originalRects = Element.prototype.getClientRects;
  const originalBox = Element.prototype.getBoundingClientRect;
  let rects: number;
  let box: { width: number; height: number };
  beforeEach(() => {
    rects = 1;
    box = { width: 10, height: 10 };
    // The test DOM has no layout, so each test says what an element measures.
    Element.prototype.getClientRects = () =>
      Array.from({ length: rects }, () => box) as unknown as DOMRectList;
    Element.prototype.getBoundingClientRect = () => box as DOMRect;
    document.body.innerHTML =
      '<p id="p">a</p><p id="h" hidden>a</p><a id="s"><svg></svg></a>';
  });
  afterEach(() => {
    Element.prototype.getClientRects = originalRects;
    Element.prototype.getBoundingClientRect = originalBox;
  });
  const unseen = (id: string) => isUnseen(byId(id) as Element);

  it('sees an element with a box, and not a hidden one', () => {
    expect(unseen('p')).toBe(false);
    expect(unseen('h')).toBe(true);
  });

  it.each([
    [1, 1, true],
    [1, 2, false],
    [2, 1, false],
  ])('a box of %i by %i: %s', (width, height, answer) => {
    box = { width, height };
    expect(unseen('p')).toBe(answer);
  });

  it('sees an element with no box of its own, as what it holds can have one', () => {
    const element = byId('p') as Element;
    element.setAttribute('style', 'display:contents');
    element.getClientRects = () => [] as unknown as DOMRectList;
    element.getBoundingClientRect = () => ({ width: 0, height: 0 }) as DOMRect;
    expect(unseen('p')).toBe(false);
  });

  it('sees an element that only holds a picture, whatever its own box', () => {
    box = { width: 1, height: 1 };
    expect(unseen('s')).toBe(false);
  });

  it('has the nearest element around it that is seen, or itself', () => {
    document.body.innerHTML =
      '<div id="panel"><div style="display:none"><span id="leaf">x</span></div></div>';
    expect(visibleAncestor(byId('leaf') as Element).id).toBe('panel');
    expect(visibleAncestor(byId('panel') as Element).id).toBe('panel');
  });
});

describe('isInClosedPanel', () => {
  /** An element in a panel with these measures and styles. */
  const inside = (width: number, height: number, style = '', boxes = 1) => {
    document.body.innerHTML = `<div id="panel" style="${style}"><p id="leaf">x</p></div>`;
    const panel = byId('panel') as Element;
    for (const element of [panel, byId('leaf') as Element]) {
      const box =
        element === panel ? { width, height } : { width: 9, height: 9 };
      element.getBoundingClientRect = () => box as DOMRect;
      element.getClientRects = () =>
        Array.from({ length: boxes }, () => box) as unknown as DOMRectList;
    }
    return isInClosedPanel(byId('leaf') as Element);
  };

  it.each([
    ['folded to no height', 9, 0, 'overflow:hidden', 1, true],
    ['folded to no width', 0, 9, 'overflow:clip', 1, true],
    ['folded to nothing', 0, 0, 'overflow:hidden', 1, true],
    ['open', 9, 9, 'overflow:hidden', 1, false],
    ['of no height that shows what overflows it', 9, 0, '', 1, false],
    ['with no box, as at another width', 0, 0, 'overflow:hidden', 0, false],
  ])('a panel %s', (_name, width, height, style, boxes, answer) => {
    expect(inside(width, height, style, boxes)).toBe(answer);
  });

  it('says nothing of a flat box around an element that has none, as one hidden at this width', () => {
    inside(9, 0, 'overflow:hidden');
    const leaf = byId('leaf') as Element;
    expect(isInClosedPanel(leaf)).toBe(true);
    leaf.getClientRects = () => [] as unknown as DOMRectList;
    expect(isInClosedPanel(leaf)).toBe(false);
  });

  it.each([
    ['<details><p id="leaf">x</p></details>', true],
    ['<details open><p id="leaf">x</p></details>', false],
    ['<div hidden><p id="leaf">x</p></div>', true],
    ['<div style="display:none"><p id="leaf">x</p></div>', false],
  ])('%s', (html, answer) => {
    document.body.innerHTML = html;
    expect(isInClosedPanel(byId('leaf') as Element)).toBe(answer);
  });
});
