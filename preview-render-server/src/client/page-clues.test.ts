// @vitest-environment happy-dom
import type { FieldPath } from 'preview-protocol';
import { describe, expect, it, vi } from 'vitest';
import { cluesOf } from './page-clues.ts';
import { buildPageMap } from './page-map.ts';
import type { Evidence, Field, PageContent } from './page-nodes.ts';

describe('what stands around a click', () => {
  const at = (id: string) => document.getElementById(id)!;
  const HOME = 'pages/home';
  const TEA = 'products/tea';
  const of = (doc: string, ...path: FieldPath): Field => ({
    document: doc,
    path,
  });

  /** A page where each field stands at one element, given by id; an attribute can be what shows it. */
  const pageOf = (
    html: string,
    fields: [Field, string, Partial<Evidence>?][],
  ): PageContent => {
    document.body.innerHTML = html;
    return {
      body: document.body,
      evidence: fields.map(([field, id, more]) => ({
        ...field,
        element: at(id),
        presence: 'text',
        source: 'marker',
        ...more,
      })),
    };
  };
  const clues = (
    page: PageContent,
    id: string,
    item = TEA,
    own: string = HOME,
  ) => {
    const map = buildPageMap({
      ...page,
      own,
      doubted: [],
      hidden: () => false,
    });
    const { near, others } = cluesOf({ ...page, own }, map, at(id), item);
    return { near, others };
  };
  const near = (path: FieldPath, doc = HOME) => ({ document: doc, path });

  const HERO_AND_LIST =
    '<main><section><h2 id="h">a</h2><h3 id="one">t</h3></section><section><h2 id="l">b</h2><h3 id="two">t</h3></section></main>';
  const heroAndList = (): [Field, string][] => [
    [of(HOME, 'hero', 'heading'), 'h'],
    [of(TEA, 'name'), 'one'],
    [of(HOME, 'list', 'title'), 'l'],
    [of(TEA, 'name'), 'two'],
  ];

  it('gives the clues of the clicked copy and of the other copies of its document', () => {
    const page = pageOf(HERO_AND_LIST, heroAndList());
    expect(clues(page, 'two')).toEqual({
      near: [near(['list', 'title'])],
      others: [[near(['hero', 'heading'])], [near(['list', 'title'])]],
    });
  });

  it('takes the start that the fields of one element have in common, for each document', () => {
    const page = pageOf(
      '<div><p id="a">a</p><p id="b">b</p><p id="c">c</p><p id="t">t</p></div>',
      [
        [of(HOME, 'sections', 1, 'title'), 'a'],
        [of(HOME, 'sections', 1, 'lead'), 'b'],
        [of('data:menu', 'title'), 'c'],
        [of(TEA, 'name'), 't'],
      ],
    );
    expect(clues(page, 't').near).toEqual([
      near(['sections', 1]),
      near(['title'], 'data:menu'),
    ]);
  });

  it('orders the documents from the closest, and keeps the first it finds of each', () => {
    const page = pageOf(
      '<div><p id="far">a</p><section><p id="menu">m</p><div><p id="close">b</p><p id="t">t</p></div></section></div>',
      [
        [of(HOME, 'title'), 'far'],
        [of('data:menu', 'title'), 'menu'],
        [of(HOME, 'hero', 'title'), 'close'],
        [of(TEA, 'name'), 't'],
      ],
    );
    expect(clues(page, 't').near).toEqual([
      near(['hero', 'title']),
      near(['title'], 'data:menu'),
    ]);
  });

  it('takes a mark of a field or section before the located fields of its element', () => {
    const page = pageOf(
      '<div data-cms="pages/home#featured"><p id="h">a</p><p id="t">t</p></div>',
      [
        [of(HOME, 'title'), 'h'],
        [of(TEA, 'name'), 't'],
      ],
    );
    expect(clues(page, 't').near).toEqual([{ mark: 'pages/home#featured' }]);
  });

  it.each(['pages/home', 'none', '#a', 'products/tea#name'])(
    'takes nothing from the mark %s',
    (mark) => {
      const page = pageOf(
        `<div data-cms="${mark}"><p id="h">a</p><p id="t">t</p></div>`,
        [
          [of(HOME, 'title'), 'h'],
          [of(TEA, 'name'), 't'],
        ],
      );
      expect(clues(page, 't').near).toEqual([near(['title'])]);
    },
  );

  it('reads nothing of the clicked copy from an element that holds its field twice on', () => {
    const page = pageOf(
      '<main><h2 id="h">a</h2><div data-cms="pages/home#list"><p id="t">t</p><p id="u">t</p></div></main>',
      [
        [of(HOME, 'title'), 'h'],
        [of(TEA, 'name'), 't'],
        [of(TEA, 'name'), 'u'],
      ],
    );
    expect(clues(page, 't')).toEqual({ near: undefined, others: undefined });
  });

  it('walks on for the other copies, past an element that holds one twice', () => {
    const page = pageOf(
      '<main><section><h2 id="h">a</h2><p id="t">t</p></section><section><h2 id="l">b</h2><div><p id="u">t</p><p id="v">t</p></div></section></main>',
      [
        [of(HOME, 'hero', 'title'), 'h'],
        [of(TEA, 'name'), 't'],
        [of(HOME, 'list', 'title'), 'l'],
        [of(TEA, 'name'), 'u'],
        [of(TEA, 'name'), 'v'],
      ],
    );
    expect(clues(page, 't')).toEqual({
      near: [near(['hero', 'title'])],
      others: [[near(['hero', 'title'])], [near(['list', 'title'])]],
    });
  });

  it('counts a field shown as a text and as an image’s text once', () => {
    const page = pageOf(
      '<div><h2 id="h">a</h2><a><img id="i" alt="t"><b id="t">t</b></a></div>',
      [
        [of(HOME, 'hero', 'title'), 'h'],
        [of(TEA, 'name'), 'i', { presence: 'label', attribute: 'alt' }],
        [of(TEA, 'name'), 't'],
      ],
    );
    expect(clues(page, 't').near).toEqual([near(['hero', 'title'])]);
  });

  it('takes no clue from what only carries a value, was found by its text, or is a mark for a whole document', () => {
    const page = pageOf(
      '<div><p id="d">a</p><p id="u">c</p><p id="m" data-cms="data:other">c</p><p id="t">t</p></div>',
      [
        [of(HOME, 'title'), 'd', { presence: 'carrier' }],
        [of('data:moved', 'title'), 'u', { searched: true }],
        [of('data:other'), 'm', { source: 'mark' }],
        [of(TEA, 'name'), 't'],
      ],
    );
    expect(clues(page, 't')).toEqual({ near: undefined, others: undefined });
  });

  it('names fifty documents and fifty differing clues at most', () => {
    const many = Array.from({ length: 51 }, (_, index) => index);
    const page = pageOf(
      `${many.map((i) => `<p id="d${i}">d</p>`).join('')}<p id="t">t</p>`,
      [
        ...many.map((i): [Field, string] => [
          of(`data:${i}`, 'title'),
          `d${i}`,
        ]),
        [of(TEA, 'name'), 't'],
      ],
    );
    expect(clues(page, 't').near).toHaveLength(50);
    const copies = pageOf(
      many
        .map((i) => `<div><p id="h${i}">h</p><p id="c${i}">t</p></div>`)
        .join(''),
      many.flatMap((i): [Field, string][] => [
        [of(HOME, 'rows', i, 'title'), `h${i}`],
        [of(TEA, 'name'), `c${i}`],
      ]),
    );
    const { others } = clues(copies, 'c0');
    expect(others).toHaveLength(50);
    expect(others?.[49]).toEqual([near(['rows', 49, 'title'])]);
  });

  it('takes the closest level of a nested page that shows the other document', () => {
    const page = pageOf(
      '<div id="page"><section><article><div><p id="a">a</p><p id="t">t</p></div></article></section><div><span id="b">b</span></div></div>',
      [
        [of(HOME, 'sections', 0, 'title'), 'a'],
        [of(TEA, 'name'), 't'],
        [of(HOME, 'sections', 1, 'lead'), 'b'],
      ],
    );
    expect(clues(page, 't')).toEqual({
      near: [near(['sections', 0, 'title'])],
      others: [[near(['sections', 0, 'title'])]],
    });
  });

  it('gives a sibling its own copy of the document, and the common start of the siblings above them', () => {
    const page = pageOf(
      '<main><div id="left"><p id="l">l</p><p id="t1">t</p></div><div id="right"><p id="r">r</p><p id="t2">t</p></div></main>',
      [
        [of(HOME, 'left', 'title'), 'l'],
        [of(TEA, 'name'), 't1'],
        [of(HOME, 'right', 'title'), 'r'],
        [of(TEA, 'tagline'), 't2'],
      ],
    );
    expect(clues(page, 't1')).toEqual({
      near: [near(['left', 'title'])],
      others: [[near(['left', 'title'])], [near(['right', 'title'])]],
    });
    expect(clues(page, 't2').near).toEqual([near(['right', 'title'])]);
  });

  it('takes the common start of sibling items, not the field of one of them', () => {
    const page = pageOf(
      '<ul id="list"><li id="x"><p id="a">a</p></li><li id="t"><p id="tp">t</p></li><li id="y"><p id="b">b</p></li></ul>',
      [
        [of(HOME, 'items', 0, 'name'), 'a'],
        [of(TEA, 'name'), 'tp'],
        [of(HOME, 'items', 2, 'name'), 'b'],
      ],
    );
    expect(clues(page, 'tp').near).toEqual([near(['items'])]);
  });

  it('walks the fields once per click, not once per element and field', () => {
    const rows = Array.from({ length: 40 }, (_, index) => index);
    const page = pageOf(
      `<main>${rows.map((i) => `<section><div><p id="h${i}">h</p><p id="c${i}">t</p></div></section>`).join('')}</main>`,
      rows.flatMap((i): [Field, string][] => [
        [of(HOME, 'rows', i, 'title'), `h${i}`],
        [of(TEA, 'name'), `c${i}`],
      ]),
    );
    const contains = vi.spyOn(Node.prototype, 'contains');
    let comparisons = 0;
    try {
      expect(clues(page, 'c20').others).toHaveLength(40);
      comparisons = contains.mock.calls.length;
    } finally {
      contains.mockRestore();
    }
    // A walk that rescans every field at each element makes about 16,000 comparisons here.
    expect(comparisons).toBeLessThanOrEqual(80);
  });

  describe('a responsive picture', () => {
    const NOTE = 'notes/harbour';
    /** A picture with two srcset candidates and a src: three evidence entries at one image, as the page evidence gives them. */
    const responsive = (id: string): [Field, string, Partial<Evidence>][] => [
      [of(NOTE, 'cover'), id, { presence: 'picture', attribute: 'srcset' }],
      [of(NOTE, 'cover'), id, { presence: 'picture', attribute: 'srcset' }],
      [of(NOTE, 'cover'), id, { presence: 'picture', attribute: 'src' }],
    ];

    it('offers the clicked place first for a card that two lists hold, clicked on its title or its image', () => {
      const page = pageOf(
        '<main><section><h2 id="h1">Picks</h2><ul><li><article><h3 id="t1">River</h3><img id="i1"></article></li></ul></section><section><h2 id="h2">Latest</h2><ul><li><article><h3 id="t2">River</h3><img id="i2"></article></li></ul></section></main>',
        [
          [of(HOME, 'picks', 'title'), 'h1'],
          [of(NOTE, 'title'), 't1'],
          ...responsive('i1'),
          [of(HOME, 'latest', 'title'), 'h2'],
          [of(NOTE, 'title'), 't2'],
          ...responsive('i2'),
        ],
      );
      const first = {
        near: [near(['picks', 'title'])],
        others: [[near(['picks', 'title'])], [near(['latest', 'title'])]],
      };
      expect(clues(page, 't1', NOTE)).toEqual(first);
      expect(clues(page, 'i1', NOTE)).toEqual(first);
    });

    it('counts a picture and its sources as one showing', () => {
      // The sources of a picture stand at its image, as the page evidence places them (page-evidence.ts).
      const page = pageOf(
        '<main><h2 id="h">Picks</h2><ul><li><picture><source media="(min-width: 40em)" srcset="/river-large.jpg"><source srcset="/river-small.jpg"><img id="p" src="/river.jpg"></picture></li></ul></main>',
        [
          [of(HOME, 'picks', 'title'), 'h'],
          [
            of(NOTE, 'cover'),
            'p',
            { presence: 'picture', attribute: 'srcset' },
          ],
          [
            of(NOTE, 'cover'),
            'p',
            { presence: 'picture', attribute: 'srcset' },
          ],
          [of(NOTE, 'cover'), 'p', { presence: 'picture', attribute: 'src' }],
        ],
      );
      expect(clues(page, 'p', NOTE).near).toEqual([near(['picks', 'title'])]);
    });

    it('still stops at an element that holds two copies of the item, one of them responsive', () => {
      const page = pageOf(
        '<main><h2 id="h">Picks</h2><div data-cms="pages/home#pair"><img id="x" src="/river.jpg" srcset="/river-small.jpg 1x, /river-large.jpg 2x"><img id="y" src="/river.jpg"></div></main>',
        [
          [of(HOME, 'picks', 'title'), 'h'],
          ...responsive('x'),
          [of(NOTE, 'cover'), 'y', { presence: 'picture', attribute: 'src' }],
        ],
      );
      expect(clues(page, 'x', NOTE)).toEqual({
        near: undefined,
        others: undefined,
      });
    });
  });

  describe('labels that name the item', () => {
    const NOTE = 'notes/harbour';

    it('offers the clicked list first for a card whose link, button and image are named in labels only', () => {
      const page = pageOf(
        '<main><section><h2 id="h1">Picks</h2><ul><li><article><a id="a1" href="/river">Read</a><button id="b1">Save</button><img id="i1"></article></li></ul></section><section><h2 id="h2">Latest</h2><ul><li><article><a id="a2" href="/river">Read</a><button id="b2">Save</button><img id="i2"></article></li></ul></section></main>',
        [
          [of(HOME, 'picks', 'title'), 'h1'],
          [of(NOTE, 'title'), 'a1', { presence: 'label', attribute: 'title' }],
          [
            of(NOTE, 'title'),
            'b1',
            { presence: 'label', attribute: 'aria-label' },
          ],
          [of(NOTE, 'cover'), 'i1', { presence: 'label', attribute: 'alt' }],
          [of(HOME, 'latest', 'title'), 'h2'],
          [of(NOTE, 'title'), 'a2', { presence: 'label', attribute: 'title' }],
          [
            of(NOTE, 'title'),
            'b2',
            { presence: 'label', attribute: 'aria-label' },
          ],
          [of(NOTE, 'cover'), 'i2', { presence: 'label', attribute: 'alt' }],
        ],
      );
      const first = {
        near: [near(['picks', 'title'])],
        others: [[near(['picks', 'title'])], [near(['latest', 'title'])]],
      };
      expect(clues(page, 'a1', NOTE)).toEqual(first);
      expect(clues(page, 'b1', NOTE)).toEqual(first);
      expect(clues(page, 'i1', NOTE)).toEqual(first);
    });

    it('walks past an element that holds two buttons, each named in a label', () => {
      const page = pageOf(
        '<main><h2 id="h">Picks</h2><div id="pair"><button id="x">Save</button><button id="y">Save</button></div></main>',
        [
          [of(HOME, 'picks', 'title'), 'h'],
          [
            of(NOTE, 'title'),
            'x',
            { presence: 'label', attribute: 'aria-label' },
          ],
          [
            of(NOTE, 'title'),
            'y',
            { presence: 'label', attribute: 'aria-label' },
          ],
        ],
      );
      expect(clues(page, 'x', NOTE).near).toEqual([near(['picks', 'title'])]);
    });
  });

  describe('documents the page draws as cards', () => {
    const TOPIC = 'topics/tides';
    const OWN = 'notes/harbour';
    const REEF = 'notes/reef';
    const DELTA = 'notes/delta';
    const CRUMB = '<nav><a id="crumb">Tides</a><b id="own">Harbour</b></nav>';
    const own: [Field, string][] = [
      [of(TOPIC, 'name'), 'crumb'],
      [of(OWN, 'title'), 'own'],
    ];
    const card = (id: string, note: string): [Field, string][] => [
      [of(note, 'title'), `${id}-title`],
      [of(note, 'summary'), `${id}-summary`],
    ];
    const cardHtml = (id: string, topic: boolean) =>
      `<li><h3 id="${id}-title">t</h3><p id="${id}-summary">s</p>${topic ? `<a id="${id}-topic">Tides</a>` : ''}</li>`;
    const pageWith = (topic: boolean, ids = ['reef', 'delta']) =>
      pageOf(
        `<main>${CRUMB}<ul>${ids.map((id) => cardHtml(id, topic)).join('')}</ul></main>`,
        [
          ...own,
          ...ids.flatMap((id): [Field, string][] => [
            ...card(id, `notes/${id}`),
            ...(topic
              ? [[of(TOPIC, 'name'), `${id}-topic`] as [Field, string]]
              : []),
          ]),
        ],
      );
    const documents = (places: ReturnType<typeof clues>['near']) =>
      places?.map((place) => ('document' in place ? place.document : ''));

    it('names no card for a click outside all of them', () => {
      const page = pageWith(false);
      expect(clues(page, 'crumb', TOPIC, OWN).near).toEqual([
        near(['title'], OWN),
      ]);
    });

    it('names the card a click is inside, and each copy its own card', () => {
      const page = pageWith(true);
      const { near: clicked, others } = clues(page, 'delta-topic', TOPIC, OWN);
      // The list holds the item twice, so nothing from there out speaks of the clicked copy.
      expect(documents(clicked)).toEqual([DELTA]);
      expect(others?.map(documents)).toEqual([
        [OWN],
        [REEF, OWN],
        [DELTA, OWN],
      ]);
    });

    it('names a document that stands alone of its collection from anywhere', () => {
      const page = pageOf(`<main>${CRUMB}${cardHtml('reef', false)}</main>`, [
        ...own.slice(0, 1),
        [of(HOME, 'title'), 'own'],
        ...card('reef', REEF),
      ]);
      expect(documents(clues(page, 'crumb', TOPIC, HOME).near)).toEqual([
        HOME,
        REEF,
      ]);
    });

    it('takes a mark that names a card only from inside it', () => {
      const page = pageWith(false);
      at('crumb').setAttribute('data-cms', `${REEF}#topics`);
      expect(documents(clues(page, 'crumb', TOPIC, OWN).near)).toEqual([OWN]);
    });
  });

  describe('which of the documents met at one element comes first', () => {
    const ADA = 'people/ada';
    const TIDE = 'quotes/tide';
    const REEF = 'quotes/reef';
    const HERO =
      '<section><h1 id="heading">Harbour</h1><p id="name">Ada</p></section>';
    const hero: [Field, string][] = [
      [of(HOME, 'hero', 'title'), 'heading'],
      [of(ADA, 'name'), 'name'],
    ];
    // The featured quote is drawn alone, without its person's name; the other one is drawn elsewhere, with another shape.
    const featured: [Field, string][] = [
      [of(TIDE, 'quote'), 'quote'],
      [of(ADA, 'role'), 'role'],
    ];
    const FEATURED =
      '<section><blockquote id="quote">q</blockquote><p id="role">Pilot</p></section>';
    const FULL = `<main>${HERO}${FEATURED}</main>`;
    const documents = (places: ReturnType<typeof clues>['near']) =>
      places?.map((place) => ('document' in place ? place.document : ''));

    it('names the closer document first, for two entries of one collection that are not alike', () => {
      const page = pageOf(`${FULL}<footer><b id="other">o</b></footer>`, [
        [of(REEF, 'credit'), 'other'],
        ...featured,
        ...hero,
      ]);
      expect(documents(clues(page, 'name', ADA).near)).toEqual([
        HOME,
        TIDE,
        REEF,
      ]);
      expect(documents(clues(page, 'role', ADA).near)).toEqual([
        TIDE,
        HOME,
        REEF,
      ]);
    });

    it('puts the page’s own document before another one met at the same element', () => {
      const page = pageOf(
        `<main><section><p id="name">Ada</p></section>${FEATURED}<h2 id="more">More</h2></main>`,
        [...featured, [of(ADA, 'name'), 'name'], [of(HOME, 'more'), 'more']],
      );
      expect(documents(clues(page, 'name', ADA).near)).toEqual([HOME, TIDE]);
    });

    it('puts a card that holds the click before the page’s own document met at the same element', () => {
      const card = (id: string, role = '') =>
        `<li><blockquote id="${id}">q</blockquote>${role}<a id="${id}-more">Read more</a></li>`;
      const page = pageOf(
        `<main>${HERO}<ul>${card('tide', '<p id="role">Pilot</p>')}${card('reef')}</ul></main>`,
        [
          ...hero,
          [of(HOME, 'more'), 'tide-more'],
          [of(HOME, 'more'), 'reef-more'],
          [of(TIDE, 'quote'), 'tide'],
          [of(REEF, 'quote'), 'reef'],
          [of(ADA, 'role'), 'role'],
        ],
      );
      expect(documents(clues(page, 'role', ADA).near)).toEqual([TIDE, HOME]);
      expect(documents(clues(page, 'name', ADA).near)).toEqual([HOME]);
    });
  });

  describe('a card that the page’s own document names and writes in', () => {
    const ADA = 'people/ada';
    const TIDE = 'quotes/tide';
    const REEF = 'quotes/reef';
    const card = (id: string, role = '') =>
      `<li><blockquote id="${id}">q</blockquote>${role}<a id="${id}-more">Read more</a></li>`;
    const list = `<ul>${card('tide', '<p id="role">Pilot</p>')}${card('reef')}</ul>`;
    const fields: [Field, string][] = [
      [of(HOME, 'more'), 'tide-more'],
      [of(HOME, 'more'), 'reef-more'],
      [of(TIDE, 'quote'), 'tide'],
      [of(REEF, 'quote'), 'reef'],
      [of(ADA, 'role'), 'role'],
    ];
    const references = [TIDE, REEF].map((target, index) => ({
      document: HOME,
      path: ['featured', index],
      target,
    }));
    const documents = (places: ReturnType<typeof clues>['near']) =>
      places?.map((place) => ('document' in place ? place.document : ''));

    it('names it for a click on what it shows of another document', () => {
      const page = pageOf(`<main>${list}</main>`, fields);
      expect(
        documents(clues({ ...page, references }, 'role', ADA).near),
      ).toEqual([TIDE, HOME]);
    });

    it('names it beside a hero that shows the same person, and not for a click in the hero', () => {
      const page = pageOf(
        `<main><section><h1 id="heading">Harbour</h1><p id="name">Ada</p></section>${list}</main>`,
        [
          ...fields,
          [of(HOME, 'hero', 'title'), 'heading'],
          [of(ADA, 'name'), 'name'],
        ],
      );
      const named = { ...page, references };
      expect(documents(clues(named, 'role', ADA).near)).toEqual([TIDE, HOME]);
      expect(documents(clues(named, 'name', ADA).near)).toEqual([HOME]);
    });
  });
});
