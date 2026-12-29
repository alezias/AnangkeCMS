// @vitest-environment happy-dom
import type { ProbeToken } from 'preview-protocol';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  buildLocators,
  elementHash,
  elementKey,
  hashPositions,
} from './locate.ts';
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

  it('gives each body the marks of its end and whether it starts with a quote, and takes a mark for no position', () => {
    const found = evidence(
      '<p id="a">One</p><p id="b" title="x">Two</p><p id="c">Three</p>',
      '<body><p>xcms1x One</p><p title="xcms2x">Two xcms2x</p><p>Three xcms3x</p></body>',
      {
        xcms1x: token(['body'], 'markdown', { quote: true }),
        xcms2x: token(['body'], 'markdown', { end: 'last' }),
        xcms3x: token(['body'], 'markdown', {
          end: 'more',
          document: 'blog/b',
        }),
      },
    );
    expect(found.bodies).toStrictEqual([
      {
        document: DOCUMENT,
        path: ['body'],
        element: byId('a'),
        list: undefined,
        quote: true,
        ends: [{ document: DOCUMENT, element: byId('b'), last: true }],
      },
    ]);
    expect(found.evidence.map((one) => one.element)).toStrictEqual([byId('a')]);
    expect([...found.markdown]).toStrictEqual([DOCUMENT]);
  });

  it('takes no mark of an end from a position that shows something else now', () => {
    const found = evidence(
      '<p id="a">One</p><p id="b" class="changed">Two</p>',
      '<body><p>xcms1x One</p><p>Two xcms2x</p></body>',
      {
        xcms1x: token(['body'], 'markdown'),
        xcms2x: token(['body'], 'markdown', { end: 'more' }),
      },
    );
    expect(found.bodies).toHaveLength(1);
    expect(found.bodies[0]).not.toHaveProperty('ends');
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

  describe('a text position that is lost beside one that holds', () => {
    /** The evidence as the bridge finds it: a position holds only where the page and its marker render have the same
     *  elements on the way to it, and the element the same text. */
    const compared = (
      page: string,
      marked: string,
      tokens: Record<string, ProbeToken> = {
        xcms1x: token(['name']),
        xcms2x: token(['mooring']),
      },
      more: Partial<Positions> = {},
    ) => {
      document.body.innerHTML = page;
      const located = buildLocators(window, marked, tokens);
      const hashes = hashPositions(
        window,
        page,
        [...located.values()].flatMap(({ locators }) => locators),
        marked,
      );
      return evidenceOf(document, {
        tokens,
        located,
        trusted: (element, locator) =>
          hashes.get(elementKey(locator.tagName, locator.indexes)) ===
          elementHash(element),
        ...more,
      });
    };
    // The site's template draws the mooring only when it is not `Main`. In the marker render the value carries a
    // marker, so the comparison fails and the block of the heading has one line more than on the page.
    const CRUMB = '<nav><span id="crumb">Heron</span></nav>';
    const MARKED =
      '<body><nav><span>xcms1x Heron</span></nav><main><div><h1>xcms1x Heron</h1><p>xcms2x Main</p></div></main></body>';
    const shownOf = ({ evidence }: ReturnType<typeof evidenceOf>) =>
      evidence.map(({ element, searched }) => [element.id, !!searched]);
    const onPage = (main: string, marked = MARKED) =>
      shownOf(compared(`${CRUMB}<main>${main}</main>`, marked));

    it('is found by its own tag, landmark and text', () => {
      const found = compared(
        `${CRUMB}<main><div><h1 id="title">Heron</h1></div></main>`,
        MARKED,
      );
      expect(found.doubted.map(({ element }) => element.id)).toEqual(['title']);
      expect(found.evidence[1]).toEqual({
        document: DOCUMENT,
        path: ['name'],
        element: byId('title'),
        presence: 'text',
        source: 'marker',
        searched: true,
      });
      expect(shownOf(found)).toEqual([
        ['crumb', false],
        ['title', true],
      ]);
    });

    it('is found also when its chain of elements is gone from the page', () => {
      expect(onPage('<h1 id="title">Heron</h1>')).toEqual([
        ['crumb', false],
        ['title', true],
      ]);
    });

    it.each([
      ['two elements could be it', '<h1>Heron</h1><h1>Heron</h1>'],
      ['its text is gone', '<div><h1>Osprey</h1></div>'],
      ['the text stands in another tag', '<div><h2>Heron</h2></div>'],
    ])('is not found when %s', (_, main) => {
      expect(onPage(main)).toEqual([['crumb', false]]);
    });

    it('is not found when the text stands in another landmark', () => {
      const found = compared(
        `${CRUMB}<main></main><footer><h1>Heron</h1></footer>`,
        MARKED.replace('</body>', '<footer></footer></body>'),
      );
      expect(shownOf(found)).toEqual([['crumb', false]]);
    });

    it('takes the element in a wrapper that shows the same text, and not the wrapper', () => {
      expect(
        onPage(
          '<div><div><h1 id="title">Heron</h1></div></div>',
          MARKED.replace(
            '<h1>xcms1x Heron</h1>',
            '<div><h1>xcms1x Heron</h1></div>',
          ),
        ),
      ).toEqual([
        ['crumb', false],
        ['title', true],
      ]);
      // Two of one tag, one in the other: only the inner one shows the text on its own.
      expect(
        onPage(
          '<h1 id="outer"><h1 id="title">Heron</h1></h1>'.replace(/h1/g, 'div'),
          MARKED.replace(/h1/g, 'div'),
        ),
      ).toEqual([
        ['crumb', false],
        ['title', true],
      ]);
    });

    it('is found also when it stands before the position that holds', () => {
      const found = compared(
        '<main><div><h1 id="title">Heron</h1></div></main><footer><span id="crumb">Heron</span></footer>',
        '<body><main><div><h1>xcms1x Heron</h1><p>xcms2x Main</p></div></main><footer><span>xcms1x Heron</span></footer></body>',
      );
      expect(shownOf(found)).toEqual([
        ['crumb', false],
        ['title', true],
      ]);
    });

    it('is not looked for when only a label of the field holds', () => {
      const found = compared(
        '<nav><img id="crumb" alt="Heron"></nav><main><div><h1>Heron</h1></div></main>',
        MARKED.replace('<span>xcms1x Heron</span>', '<img alt="xcms1x Heron">'),
      );
      expect(shownOf(found)).toEqual([['crumb', false]]);
    });

    it('is left to the search of the whole page when no position holds', () => {
      const marked =
        '<body><main><div><h1>xcms1x Heron</h1><p>xcms2x Main</p></div></main></body>';
      const alone = (main: string) =>
        shownOf(compared(`<main>${main}</main>`, marked));
      // One element has the tag, and the text stands twice.
      expect(alone('<h1>Heron</h1><b>Heron</b>')).toEqual([]);
      expect(alone('<b id="other">Heron</b>')).toEqual([['other', true]]);
    });

    const TWO = {
      xcms1x: token(['boats', 0, 'name']),
      xcms2x: token(['mooring']),
      xcms3x: token(['boats', 1, 'name']),
    };

    it('takes no element where the text of another field holds', () => {
      const found = compared(
        '<nav><b id="a">Heron</b><b id="b">Heron</b></nav><main><section></section><article><h2 id="second">Heron</h2></article></main>',
        '<body><nav><b>xcms1x Heron</b><b>xcms3x Heron</b></nav><main><section><h2>xcms1x Heron</h2><p>xcms2x Main</p></section><article><h2>xcms3x Heron</h2></article></main></body>',
        TWO,
      );
      expect(shownOf(found)).toEqual([
        ['a', false],
        ['b', false],
        ['second', false],
      ]);
    });

    it('is found for each of two fields that are lost together in one element', () => {
      const found = compared(
        '<nav><b id="a">Heron</b><b id="b">Grey</b></nav><main><div><h1 id="title">Heron Grey</h1></div></main>',
        '<body><nav><b>xcms1x Heron</b><b>xcms3x Grey</b></nav><main><div><h1>xcms1x Heron xcms3x Grey</h1><p>xcms2x Main</p></div></main></body>',
        TWO,
      );
      expect(found.evidence.slice(2).map(({ path }) => path)).toEqual([
        ['boats', 0, 'name'],
        ['boats', 1, 'name'],
      ]);
      expect(shownOf(found).slice(2)).toEqual([
        ['title', true],
        ['title', true],
      ]);
    });

    it('takes an element where only an attribute of another field holds', () => {
      const found = compared(
        `${CRUMB}<main><div></div><h1 id="title" title="Grey">Heron</h1></main>`,
        '<body><nav><span>xcms1x Heron</span></nav><main><div><h1>xcms1x Heron</h1><p>xcms2x Main</p></div><h1 title="xcms3x Grey">Heron</h1></main></body>',
        TWO,
      );
      expect(shownOf(found)).toEqual([
        ['crumb', false],
        ['title', false],
        ['title', true],
      ]);
    });

    it('is found once when two positions of the field are lost and one element could be them', () => {
      const found = compared(
        `${CRUMB}<main><div><h1 id="title">Heron</h1></div></main>`,
        '<body><nav><span>xcms1x Heron</span></nav><main><div><h1>xcms1x Heron</h1><h1>xcms1x Heron</h1></div></main></body>',
      );
      expect(shownOf(found)).toEqual([
        ['crumb', false],
        ['title', true],
      ]);
    });

    describe('of a field that was edited after the probe', () => {
      /** The page after the edit, with the probe's marker render of the old value. `name` is what the field says now. */
      const afterEdit = (page: string, name: unknown, marked = MARKED) =>
        compared(page, marked, undefined, {
          edited: ({ path }) => (path[0] === 'name' ? name : undefined),
        });
      const NOW = '<nav><span id="crumb">Osprey</span></nav>';

      it('is found by the new text, and not where the old one stands', () => {
        const found = afterEdit(
          `${NOW}<main><div><h1 id="title">Osprey</h1></div><h1>Heron</h1><b>Osprey</b></main><footer><h1>Osprey</h1></footer>`,
          'Osprey',
          MARKED.replace(
            '</main>',
            '<h1>Heron</h1><b>Osprey</b></main><footer><h1>Osprey</h1></footer>',
          ),
        );
        expect(shownOf(found)).toEqual([
          ['crumb', false],
          ['title', true],
        ]);
      });

      it('takes the element in a wrapper that shows the new text, and not the wrapper', () => {
        const found = afterEdit(
          `${NOW}<main><div><div><h1 id="title">Osprey</h1></div></div></main>`.replace(
            /h1/g,
            'div',
          ),
          'Osprey',
          MARKED.replace(/h1/g, 'div'),
        );
        expect(shownOf(found)).toEqual([
          ['crumb', false],
          ['title', true],
        ]);
      });

      it.each([
        [
          'two elements show the new value',
          '<h1>Osprey</h1><h1>Osprey</h1>',
          'Osprey',
        ],
        ['it is empty now', '<h1></h1>', ''],
        ['only the old text stands there', '<h1>Heron</h1>', 'Osprey'],
      ])('is not found when %s', (_, main, name) => {
        expect(shownOf(afterEdit(`${NOW}<main>${main}</main>`, name))).toEqual([
          ['crumb', false],
        ]);
      });

      it('is not looked for by its old text when no position holds', () => {
        const marked =
          '<body><main><div><h1>xcms1x Heron</h1><p>xcms2x Main</p></div></main></body>';
        const page = '<main><b id="other">Heron</b></main>';
        expect(shownOf(afterEdit(page, 'Osprey', marked))).toEqual([]);
        expect(shownOf(afterEdit(page, undefined, marked))).toEqual([
          ['other', true],
        ]);
      });
    });

    it('takes no element that shows the field already', () => {
      const marked =
        '<body><nav><span>xcms1x Heron</span></nav><main><div><span>xcms1x Heron</span><p>xcms2x Main</p></div></main></body>';
      // Outside a landmark, the two positions differ in nothing but the place.
      expect(
        shownOf(
          compared(
            '<span id="crumb">Heron</span><div><span id="title">Heron</span></div>',
            marked.replace(/<\/?(nav|main)>/g, ''),
          ),
        ),
      ).toEqual([
        ['crumb', false],
        ['title', true],
      ]);
    });

    it.each([
      ['another document', { document: 'blog/b', path: ['name'] }, true],
      ['another field', { document: DOCUMENT, path: ['mooring'] }, true],
      ['the same field', { document: DOCUMENT, path: ['name'] }, false],
    ])(
      'takes an element that the site marked for %s: %#',
      (_, field, taken) => {
        const found = compared(
          `${CRUMB}<main><h1 id="title" data-cms="m">Heron</h1></main>`,
          MARKED,
          undefined,
          { marked: () => field },
        );
        expect(found.evidence.filter(({ searched }) => searched)).toHaveLength(
          Number(taken),
        );
      },
    );

    it('is looked for by the address as written when it is the text of a link', () => {
      const tokens = {
        xcms1x: token(['url'], 'link'),
        xcms2x: token(['tide']),
      };
      expect(
        shownOf(
          compared(
            '<nav><a id="crumb">/a-b</a></nav><main><div><b id="title">/a-b</b><b>/ab</b></div></main>',
            '<body><nav><a>/a-b#xcms1x</a></nav><main><div><b>/a-b#xcms1x</b><p>xcms2x Low</p></div></main></body>',
            tokens,
          ),
        ),
      ).toEqual([
        ['crumb', false],
        ['title', true],
      ]);
    });

    it.each([
      ['a longer text', '<h1>Heron</h1>', '<h1>xcms1x Heron</h1>', 'markdown'],
      [
        'an attribute',
        '<h1 title="x">Heron</h1>',
        '<h1 title="xcms1x Heron">Heron</h1>',
        'string',
      ],
      [
        'kept in a template of the page',
        '<template>Heron</template>',
        '<template></template><template>xcms1x Heron</template>',
        'string',
      ],
      ['no text of its own', '<h1></h1>', '<h1>xcms1x</h1>', 'string'],
    ] as const)('is not looked for when it is %s', (_, page, marked, kind) => {
      const found = compared(
        `${CRUMB}<main><div>${page}</div></main>`,
        `<body><nav><span>xcms1x Heron</span></nav><main><div>${marked}<p>xcms2x Main</p></div></main></body>`,
        { xcms1x: token(['name'], kind), xcms2x: token(['mooring']) },
      );
      expect(shownOf(found)).toEqual([['crumb', false]]);
    });

    it('reads the elements of the page once, however many positions are lost', () => {
      const read = vi.spyOn(document.body, 'getElementsByTagName');
      const found = compared(
        '<nav><b id="one">One</b><b id="two">Two</b></nav><main><h1 id="h">One</h1><h2 id="i">Two</h2></main>',
        '<body><nav><b>xcms1x One</b><b>xcms2x Two</b></nav><main><div><h1>xcms1x One</h1><h2>xcms2x Two</h2></div></main></body>',
        { xcms1x: token(['one']), xcms2x: token(['two']) },
      );
      expect(shownOf(found)).toEqual([
        ['one', false],
        ['two', false],
        ['h', true],
        ['i', true],
      ]);
      expect(read).toHaveBeenCalledTimes(1);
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

describe('evidenceOf: pictures found by their address', () => {
  const pictures = {
    fields: [{ document: DOCUMENT, path: ['emblem'], value: '/a.svg' }],
  };

  it('adds each as a picture, beside what has a position', () => {
    const found = evidence(
      '<p id="p">Hello</p><img id="i" src="/a.svg">',
      '<body><p>xcms1x Hello</p><img src="/a.svg"></body>',
      { xcms1x: token(['title']) },
      { pictures },
    );
    expect(found.evidence).toHaveLength(2);
    expect(found.evidence[1]).toEqual({
      document: DOCUMENT,
      path: ['emblem'],
      element: byId('i'),
      presence: 'picture',
      attribute: 'src',
      source: 'address',
    });
  });

  it('stands a source for its picture, and marks the file that is not in use', () => {
    const found = evidence(
      '<picture><source media="(max-width: 1px)" srcset="/a.svg"><img id="i" src="/b.svg"></picture>',
      '<body></body>',
      {},
      { pictures },
    );
    expect(found.evidence).toEqual([
      expect.objectContaining({ element: byId('i'), unused: true }),
    ]);
  });
});
