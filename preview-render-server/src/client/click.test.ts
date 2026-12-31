// @vitest-environment happy-dom

import type { FieldPath } from 'preview-protocol';
import { afterEach, describe, expect, it } from 'vitest';
import {
  aimClick,
  blockOf,
  blockText,
  bodyBlocks,
  type ClickPage,
  firstBlock,
  resolveClick,
} from './click.ts';
import type { MapNode } from './page-nodes.ts';

const rangeRects = Object.getOwnPropertyDescriptor(
  Range.prototype,
  'getClientRects',
);

afterEach(() => {
  document.body.innerHTML = '';
  if (rangeRects)
    Object.defineProperty(Range.prototype, 'getClientRects', rangeRects);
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

  it.each([
    ['<blockquote id="want"><p id="from">x</p></blockquote>'],
    [
      '<blockquote id="want"><blockquote><p id="from">x</p></blockquote></blockquote>',
    ],
    ['<blockquote id="want"><ul><li id="from">x</li></ul></blockquote>'],
    ['<p id="want">x</p>'],
  ])('starts at the quote for a body that starts with one: %s', (html) => {
    document.body.innerHTML = html;
    const from = document.getElementById('from') ?? at('want');
    expect(firstBlock(from, undefined, true)).toBe(at('want'));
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

describe('what a click is for', () => {
  const at = (id: string) => document.getElementById(id)!;
  const DOC = 'blog/a';

  /** A page with a body at each of some elements, and one answer of the page map: for `on` and what is in it. */
  const pageOf = (
    html: string,
    bodies: { id: string; list?: true; document?: string }[] = [],
    hit?: { id: string; path: FieldPath; part?: true; on?: string },
  ): ClickPage => {
    document.body.innerHTML = html;
    return {
      body: document.body,
      bodies: bodies.map(({ id, list, document: key = DOC }) => ({
        document: key,
        path: ['body'],
        element: at(id),
        list,
      })),
      at: (element) =>
        hit && at(hit.on ?? hit.id).contains(element)
          ? {
              element: at(hit.id),
              node: {
                document: DOC,
                path: hit.path,
                parent: undefined,
                evidence: [],
                children: new Map(hit.part ? [['x', {} as MapNode]] : []),
              },
            }
          : undefined,
    };
  };
  const found = (page: ClickPage, id: string) => {
    const { at: place, ...rest } = resolveClick(page, at(id), null) ?? {};
    return { ...rest, id: place?.id };
  };
  const NOTHING = { id: undefined };

  it('is what the page map says, with the element that stands for it', () => {
    const page = pageOf(
      '<div id="t"><b id="in">x</b></div><p id="o">y</p>',
      [],
      {
        id: 't',
        path: ['title'],
      },
    );
    expect(found(page, 'in')).toEqual({
      document: DOC,
      path: ['title'],
      id: 't',
    });
    expect(resolveClick(page, at('o'), null)).toBeUndefined();
  });

  const ARTICLE =
    '<article id="c"><h1 id="h">T</h1><p id="first">One</p><ul id="ul"><li id="li">Two</li></ul><a id="a">site</a></article>';
  const inBody = (id: string, text?: string) => ({
    document: DOC,
    path: ['body'],
    id,
    ...(text !== undefined && { text }),
  });

  it('is the body and the clicked block, with the place in its text', () => {
    const page = pageOf(ARTICLE, [{ id: 'first' }]);
    expect(
      resolveClick(page, at('first'), {
        offsetNode: at('first').firstChild!,
        offset: 2,
      }),
    ).toEqual({
      document: DOC,
      path: ['body'],
      text: 'One',
      offset: 2,
      at: at('first'),
    });
    expect(found(page, 'li')).toEqual(inBody('li', 'Two'));
    // The space between blocks belongs to their container, and names no block.
    expect(found(page, 'c')).toEqual(inBody('c'));
    // What comes before the body, and what Markdown never draws as a block, is the site's.
    expect(found(page, 'h')).toEqual(NOTHING);
    expect(found(page, 'a')).toEqual(NOTHING);
  });

  it('is the block of the body also where the map finds the body itself, or the part around it', () => {
    const own = { id: 'first', path: ['body'] };
    expect(found(pageOf(ARTICLE, [{ id: 'first' }], own), 'first')).toEqual(
      inBody('first', 'One'),
    );
    const part = { id: 'c', path: [], part: true as const };
    const page = pageOf(ARTICLE, [{ id: 'first' }], part);
    expect(found(page, 'li')).toEqual(inBody('li', 'Two'));
    // In the card of another document the space is for the card, and on the page of the document it is the body's.
    expect(found(page, 'c')).toEqual({ document: DOC, path: [], id: 'c' });
    expect(found({ ...page, own: DOC }, 'c')).toEqual(inBody('c'));
    expect(found(page, 'h')).toEqual({ document: DOC, path: [], id: 'c' });
    // A document of which the page shows its body alone has the same element.
    const alone = { id: 'first', path: [], part: true as const };
    expect(found(pageOf(ARTICLE, [{ id: 'first' }], alone), 'first')).toEqual(
      inBody('first', 'One'),
    );
  });

  it('is the field or part that stands in the body, or after it', () => {
    const field = (id: string) =>
      found(pageOf(ARTICLE, [{ id: 'first' }], { id, path: ['x'] }), id);
    for (const id of ['li', 'ul', 'first', 'c'])
      expect(field(id)).toEqual({ document: DOC, path: ['x'], id });
    const part = { id: 'ul', path: ['related'], part: true as const };
    expect(found(pageOf(ARTICLE, [{ id: 'first' }], part), 'ul')).toEqual({
      document: DOC,
      path: ['related'],
      id: 'ul',
    });
  });

  it('is the one text in the clicked element before a body around it', () => {
    const page = pageOf(
      '<div><p id="first">One</p><section><div id="w"><b id="t">x</b></div></section></div>',
      [{ id: 'first' }],
      { id: 't', path: ['title'], on: 'w' },
    );
    expect(found(page, 'w')).toEqual({
      document: DOC,
      path: ['title'],
      id: 't',
    });
  });

  it('is nothing in what the site marks as its own work', () => {
    const page = pageOf(
      '<div><p id="first">One</p><section data-cms="none"><b id="in">x</b></section><p id="own" data-cms="none">y</p><p id="next">Two</p></div>',
      [{ id: 'first' }],
    );
    expect(found(page, 'in')).toEqual(NOTHING);
    expect(found(page, 'own')).toEqual(NOTHING);
    expect(found(page, 'next')).toEqual(inBody('next', 'Two'));
  });

  it('is the nearest body that starts before the block, from the list that holds its first item', () => {
    const page = pageOf(
      '<div><p id="site">s</p><ul id="u"><li><p id="one">A</p></li></ul><p id="a">A two</p><p id="two">B</p><p id="b">B two</p></div>',
      [
        { id: 'one', list: true },
        { id: 'two', document: 'blog/b' },
      ],
    );
    expect(found(page, 'a')).toEqual(inBody('a', 'A two'));
    expect(found(page, 'b')).toEqual({
      ...inBody('b', 'B two'),
      document: 'blog/b',
    });
    expect(found(page, 'site')).toEqual(NOTHING);
  });
});

describe('whether a click is on a text', () => {
  const at = (id: string) => document.getElementById(id)!;
  const boxes = (left: number) => {
    Range.prototype.getClientRects = () =>
      [
        { left, right: left + 10, top: 0, bottom: 10 },
      ] as unknown as DOMRectList;
  };

  it('says so for the words that the element holds itself, and for all of an element with no other in it', () => {
    document.body.innerHTML =
      '<p id="p">word <b id="b">x</b></p><div id="d"><i>y</i></div>';
    boxes(0);
    expect(aimClick(at('p'), 5, 5).onText).toBe(true);
    boxes(50);
    expect(aimClick(at('p'), 5, 5).onText).toBe(false);
    expect(aimClick(at('b'), 5, 5).onText).toBe(true);
    boxes(0);
    expect(aimClick(at('d'), 5, 5).onText).toBe(false);
  });
});

describe('the element a click is aimed at', () => {
  const at = (id: string) => document.getElementById(id)!;
  const box = (left: number, top: number, right: number, bottom: number) =>
    ({ left, top, right, bottom }) as DOMRect;

  /** A card whose link covers it: the link's own box is at 0 to 10, and the hit test finds `stack` at the point. */
  const card = (stack: string[], rects = [box(0, 0, 10, 10)]) => {
    document.body.innerHTML =
      '<div id="card"><img id="img"><a id="a" href="/post"><span id="cover"></span><b id="word">Read</b><img id="badge"></a></div>';
    at('a').getClientRects = () => rects as unknown as DOMRectList;
    at('a').getBoundingClientRect = () => box(0, 0, 10, 10);
    at('cover').getBoundingClientRect = () => box(0, 0, 10, 10);
    // The card's picture is larger than the link's own box.
    at('img').getBoundingClientRect = () => box(0, 0, 100, 100);
    // The word of the link is shown at the point the tests aim at.
    Range.prototype.getClientRects = () =>
      [box(40, 40, 60, 60)] as unknown as DOMRectList;
    document.elementsFromPoint = () => stack.map(at);
  };
  const aim = (id: string, x = 50, y = 50) => {
    const { element, href } = aimClick(at(id), x, y);
    return [element.id, href];
  };

  it.each(['a', 'cover'])(
    'is what lies under a stretched link, hit on its %s',
    (id) => {
      card([id, 'a', 'img', 'card']);
      expect(aim(id)).toEqual(['img', '/post']);
    },
  );

  it.each([
    ['left edge', 0, 5],
    ['right edge', 10, 5],
    ['top edge', 5, 0],
    ['bottom edge', 5, 10],
  ])("is the link on its own box's %s", (_, x, y) => {
    card(['a', 'img']);
    expect(aim('a', x, y)).toEqual(['a', '/post']);
  });

  it.each([
    ['left', -1, 5],
    ['right', 11, 5],
    ['above', 5, -1],
    ['below', 5, 11],
  ])('looks beneath just %s of the box', (_, x, y) => {
    card(['a', 'img']);
    expect(aim('a', x, y)).toEqual(['img', '/post']);
  });

  it.each(['word', 'badge'])(
    'keeps what the link shows outside its box: %s',
    (id) => {
      card([id, 'a', 'img']);
      expect(aim(id)).toEqual([id, '/post']);
    },
  );

  it('keeps the link when the point is not on it, as for a keyboard', () => {
    card(['img', 'card']);
    expect(aim('a', 0, 50)).toEqual(['a', '/post']);
  });

  it('keeps the link that has no box of its own, or nothing beneath', () => {
    card(['a', 'img'], []);
    expect(aim('a')).toEqual(['a', '/post']);
    card(['a']);
    expect(aim('a')).toEqual(['a', '/post']);
  });

  it('keeps an element outside any link, without an address', () => {
    card(['img']);
    expect(aimClick(at('card'), 1, 1)).toEqual({
      element: at('card'),
      onText: false,
    });
  });

  describe('under a link laid over its card', () => {
    const rect = box(0, 0, 100, 100);

    /** A card with a link laid over all of it; every element has the card's box unless a test says so. */
    const laid = (cover: string, stack: string[], text = box(1, 1, 2, 2)) => {
      document.body.innerHTML = `<div id="card"><h2 id="title">Name</h2><img id="img"><a id="a" href="/post">${cover}</a></div>`;
      for (const element of document.querySelectorAll('[id]'))
        element.getBoundingClientRect = () => rect;
      at('a').getClientRects = () => [rect] as unknown as DOMRectList;
      Range.prototype.getClientRects = () => [text] as unknown as DOMRectList;
      document.elementsFromPoint = () => stack.map(at);
    };

    it.each([
      ['the link itself', '', 'a', ['a', 'title']],
      [
        'a stretched child with words for a screen reader',
        '<span id="cover"><span>Read more</span></span>',
        'cover',
        ['cover', 'a', 'title'],
      ],
      ['a link that holds spaces', ' <i></i> ', 'a', ['a', 'title']],
    ])('is what %s covers', (_, cover, hit, stack) => {
      laid(cover, stack);
      expect(aim(hit)).toEqual(['title', '/post']);
    });

    it('is the link on the words the hit element shows', () => {
      laid('Buy', ['a', 'img'], box(40, 40, 60, 60));
      expect(aim('a')).toEqual(['a', '/post']);
    });

    it('is the link off those words too, over a larger picture', () => {
      laid('Buy', ['a', 'img']);
      at('img').getBoundingClientRect = () => box(0, 0, 101, 100);
      expect(aim('a')).toEqual(['a', '/post']);
    });

    it.each([
      ['left', box(-1, 0, 100, 100)],
      ['top', box(0, -1, 100, 100)],
      ['right', box(0, 0, 101, 100)],
      ['bottom', box(0, 0, 100, 101)],
    ])('is the link when what is beneath passes its %s edge', (_, beneath) => {
      laid('', ['a', 'img']);
      at('img').getBoundingClientRect = () => beneath;
      expect(aim('a')).toEqual(['a', '/post']);
    });

    it('is the link when only what holds it is beneath', () => {
      laid('', ['a', 'card', 'img']);
      expect(aim('a')).toEqual(['a', '/post']);
    });

    it('is the picture of the link that was hit', () => {
      laid('<img id="own">', ['own', 'a', 'title']);
      expect(aim('own')).toEqual(['own', '/post']);
    });
  });
});

describe('the mark at a click', () => {
  const at = (id: string) => document.getElementById(id)!;

  it('is that of the clicked element or of the nearest one around it', () => {
    document.body.innerHTML =
      '<div data-cms="a/b"><p id="p" data-cms="a/b#price"><b id="b">1</b></p><i id="i">x</i></div><u id="u">y</u>';
    expect(aimClick(at('b'), 0, 0)).toEqual({
      element: at('b'),
      onText: true,
      mark: 'a/b#price',
    });
    expect(aimClick(at('i'), 0, 0).mark).toBe('a/b');
    expect(aimClick(at('u'), 0, 0)).toEqual({
      element: at('u'),
      onText: true,
    });
  });

  it.each([
    ['<object id="w">No plugin here</object>'],
    ['<object><b id="w">No plugin here</b></object>'],
    ['<iframe id="w">No frames here</iframe>'],
    ['<embed id="w">'],
  ])(
    'keeps a click on a frame in a link at the frame, with no words of its own: %s',
    (frame) => {
      document.body.innerHTML = `<a href="/x">${frame}</a><p id="under">Below</p>`;
      const link = document.querySelector('a') as HTMLElement;
      link.getClientRects = () =>
        [new DOMRect(0, 0, 100, 100)] as unknown as DOMRectList;
      document.elementsFromPoint = () => [at('w'), link, at('under')];
      expect(aimClick(at('w'), 5, 5)).toEqual({
        element: at('w'),
        href: '/x',
        onText: expect.any(Boolean),
      });
      delete (document as { elementsFromPoint?: unknown }).elementsFromPoint;
    },
  );

  it.each([
    [
      'a link whose text is all its text',
      '<a id="a" href="/x"><span id="w">Read more</span></a>',
      'w',
      { href: '/x' },
    ],
    [
      'a button with an icon beside its words',
      '<button id="a"><svg id="s"></svg><span id="w">Add</span></button>',
      'w',
      {},
    ],
    [
      'a button whose own text is its words',
      '<button id="a">Save</button>',
      'a',
      {},
    ],
  ])('marks a click on the whole text of %s', (_, html, id, address) => {
    document.body.innerHTML = html;
    expect(aimClick(at(id), 0, 0)).toEqual({
      element: at(id),
      onText: true,
      ...address,
      whole: true,
    });
  });

  it.each([
    [
      'a card whose link has more text than the clicked title',
      '<a id="a" href="/post"><h3 id="w">Title</h3><p>Summary</p></a>',
      'w',
    ],
    [
      'a link round a picture, for a click on the picture',
      '<a id="a" href="/x"><img id="w"><span>Read more</span></a>',
      'w',
    ],
    ['text outside any link or button', '<p id="w">Read more</p>', 'w'],
    [
      'a link with no text, for a click on its own padding',
      '<a id="a" href="/x"><span id="w"></span>Read more</a>',
      'w',
    ],
  ])('does not mark a click on %s', (_, html, id) => {
    document.body.innerHTML = html;
    expect(aimClick(at(id), 0, 0)).not.toHaveProperty('whole');
  });

  it('is read at each click, and kept when it is empty', () => {
    document.body.innerHTML = '<p id="p" data-cms="none">x</p>';
    expect(aimClick(at('p'), 0, 0).mark).toBe('none');
    at('p').setAttribute('data-cms', '');
    expect(aimClick(at('p'), 0, 0).mark).toBe('');
  });

  it('is that of the element under a cover, with the address of the link', () => {
    document.body.innerHTML =
      '<div><b id="word" data-cms="a/b#price">1</b><a id="a" href="/post" data-cms="a/b"></a></div>';
    at('a').getClientRects = () => [] as unknown as DOMRectList;
    document.elementsFromPoint = () => [at('a'), at('word')];
    expect(aimClick(at('a'), 0, 0)).toEqual({
      element: at('word'),
      onText: true,
      href: '/post',
      mark: 'a/b#price',
    });
  });
});

describe('the blocks of a body, for its outline', () => {
  const at = (id: string) => document.getElementById(id)!;
  const DOC = 'notes/tide';
  const FIELD = { document: DOC, path: ['body'] };

  /** A page with a body at each element, and the elements that stand for a field of their own. */
  const pageOf = (
    html: string,
    bodies: {
      id: string;
      list?: true;
      quote?: true;
      document?: string;
      /** The element that shows the mark of the end. */
      end?: string;
      /** The body shows something after the block of the mark. */
      more?: true;
    }[],
    fields: string[] = [],
  ): ClickPage => {
    document.body.innerHTML = html;
    return {
      body: document.body,
      bodies: bodies.map(
        ({ id, list, quote, document: key = DOC, end, more }) => ({
          document: key,
          path: ['body'],
          element: at(id),
          list,
          quote,
          ...(end && { ends: [{ element: at(end), last: !more }] }),
        }),
      ),
      at: (element) =>
        fields.includes(element.id)
          ? {
              element,
              node: {
                document: DOC,
                path: ['other'],
                parent: undefined,
                evidence: [],
                children: new Map(),
              },
            }
          : undefined,
    };
  };
  const ids = (page: ClickPage, box: string, field = FIELD) =>
    bodyBlocks(page, field, at(box))?.blocks.map((one) => one.id);

  it.each([
    ['a heading', '<h2 id="a">Low water</h2>', 'a', undefined],
    ['a list', '<ul id="a"><li id="x">Rope</li></ul>', 'x', true as const],
    [
      'a code block',
      '<pre id="a"><code id="x">tide</code></pre>',
      'x',
      undefined,
    ],
  ])(
    'takes every block of a body that starts with %s',
    (_name, first, inner, list) => {
      const page = pageOf(
        `<article><h1 id="t">Title</h1>${first}<p id="b">Two</p><h3 id="c">Three</h3></article>`,
        [{ id: inner, ...(list && { list }) }],
      );
      expect(ids(page, inner)).toEqual(['a', 'b', 'c']);
    },
  );

  it('takes a quote that a body starts with as its first block, and the blocks after it', () => {
    const page = pageOf(
      '<article><blockquote id="q"><p id="a">Wait</p><p id="b">Still</p></blockquote><p id="c">Two</p></article>',
      [{ id: 'a', quote: true }],
    );
    expect(ids(page, 'q')).toEqual(['q', 'c']);
    expect(resolveClick(page, at('b'), null)).toMatchObject({ path: ['body'] });
    expect(resolveClick(page, at('c'), null)).toMatchObject({ path: ['body'] });
  });

  const AFTER =
    '<article><h1 id="t">Title</h1><p id="a">One</p><nav id="n">In</nav><h2 id="b">Two <i id="end">.</i></h2><p id="c">By Ana</p><pre id="d">x</pre></article>';

  it('ends at the block with the mark of its end, and takes every element up to it', () => {
    const page = pageOf(AFTER, [{ id: 'a', end: 'end' }]);
    expect(ids(page, 'a')).toEqual(['a', 'n', 'b']);
    expect(resolveClick(page, at('b'), null)).toMatchObject({ path: ['body'] });
    expect(resolveClick(page, at('c'), null)).toBeUndefined();
    expect(resolveClick(page, at('d'), null)).toBeUndefined();
  });

  it('is one block with the mark in it, without what the site shows after it', () => {
    const page = pageOf('<p id="a">One</p><p id="s">By Ana</p>', [
      { id: 'a', end: 'a' },
    ]);
    expect(ids(page, 'a')).toEqual(['a']);
    expect(resolveClick(page, at('s'), null)).toBeUndefined();
  });

  it('goes on after the mark as without one, when the body shows more', () => {
    const page = pageOf(AFTER, [{ id: 'a', end: 'end', more: true }]);
    expect(ids(page, 'a')).toEqual(['a', 'n', 'b', 'c', 'd']);
  });

  it('does not take the mark of a body from past the start of the next one', () => {
    const page = pageOf(
      '<p id="a">One</p><p id="c">Two</p><p id="d">Three <i id="end">.</i></p>',
      [
        { id: 'a', end: 'end' },
        { id: 'c', document: 'notes/wind' },
      ],
    );
    expect(ids(page, 'a')).toEqual(['a']);
  });

  it('has no end where the site wraps the parts of a body', () => {
    const page = pageOf(
      '<div><section><h2 id="a">One</h2><p id="b">More</p></section><section><h2 id="c">Two <i id="end">.</i></h2></section></div>',
      [{ id: 'a', end: 'end' }],
    );
    expect(ids(page, 'a')).toEqual(['a', 'b']);
    expect(resolveClick(page, at('c'), null)).toBeUndefined();
  });

  it('keeps to the end there was while a change of the page has no positions', () => {
    const page = pageOf(AFTER, [{ id: 'a', end: 'end' }]);
    const held = bodyBlocks(page, FIELD, at('a'))!;
    expect(held.stop).toBe(at('c'));
    at('end').remove();
    at('a').insertAdjacentHTML('afterend', '<p id="new">New</p>');
    const lost = { ...page, bodies: [] };
    const after = bodyBlocks(lost, FIELD, at('a'), held)!;
    expect(after.blocks.map((one) => one.id)).toEqual(['a', 'new', 'b']);
    expect(bodyBlocks(lost, FIELD, at('a'), after)?.stop).toBe(at('c'));
  });

  it('is the one block of a body of one paragraph, without the title beside it', () => {
    const page = pageOf('<h1 id="t">Title</h1><p id="a">One</p>', [
      { id: 'a' },
    ]);
    expect(ids(page, 'a')).toEqual(['a']);
  });

  it.each(['a', 'button', 'form', 'header', 'nav', 'main', 'footer'])(
    'leaves out a %s after the body and takes the block after it',
    (tag) => {
      const page = pageOf(
        `<div><p id="a">One</p><${tag} id="s">site</${tag}><p id="b">Two</p></div>`,
        [{ id: 'a' }],
      );
      expect(ids(page, 'a')).toEqual(['a', 'b']);
    },
  );

  it('leaves out what the site marks as nothing, and what stands for another field', () => {
    const page = pageOf(
      '<div><p id="a">One</p><p data-cms="none">x</p><p id="date">May</p><p data-cms="blog/a:title" id="b">Two</p></div>',
      [{ id: 'a' }],
      ['date'],
    );
    expect(ids(page, 'a')).toEqual(['a', 'b']);
  });

  it('keeps the first block when the page map says it stands for the body itself', () => {
    const page = pageOf(
      '<p id="a">One</p><p id="b">Two</p>',
      [{ id: 'a' }],
      ['a'],
    );
    expect(ids(page, 'a')).toEqual(['a', 'b']);
  });

  it('ends each of two bodies where the next one starts', () => {
    const page = pageOf(
      '<p id="a">One</p><p id="b">Two</p><p id="c">Three</p><p id="d">Four</p>',
      [{ id: 'a' }, { id: 'c', document: 'notes/wind' }],
    );
    expect(ids(page, 'a')).toEqual(['a', 'b']);
    expect(ids(page, 'c', { document: 'notes/wind', path: ['body'] })).toEqual([
      'c',
      'd',
    ]);
  });

  it('takes the blocks of the body of another document inside its own card', () => {
    const page = pageOf(
      '<div><p id="a">One</p><aside id="card"><p id="c">Card</p><p id="d">More</p></aside></div>',
      [{ id: 'a' }, { id: 'c', document: 'notes/wind' }],
    );
    expect(ids(page, 'c', { document: 'notes/wind', path: ['body'] })).toEqual([
      'c',
      'd',
    ]);
    expect(ids(page, 'a')).toEqual(['a', 'card']);
  });

  it('takes the one of two places of a body that the box is at, also from around it', () => {
    const page = pageOf(
      '<div id="one"><p id="a">One</p></div><div id="two"><p id="b">One</p><p id="c">Two</p></div>',
      [{ id: 'a' }, { id: 'b' }],
    );
    expect(ids(page, 'b')).toEqual(['b', 'c']);
    expect(ids(page, 'two')).toEqual(['b', 'c']);
  });

  it.each([
    ['another document', { document: 'notes/wind', path: ['body'] }, 'a'],
    ['another path', { document: DOC, path: ['title'] }, 'a'],
    ['a box elsewhere', FIELD, 't'],
  ])('is nothing for %s', (_name, field, box) => {
    const page = pageOf('<h1 id="t">Title</h1><p id="a">One</p>', [
      { id: 'a' },
    ]);
    expect(bodyBlocks(page, field, at(box))).toBeUndefined();
  });

  it('keeps to where the body was while a change of the page has no positions, and stops at the other bodies there were', () => {
    const page = pageOf('<p id="a">One</p><p id="c">Three</p>', [
      { id: 'a' },
      { id: 'c', document: 'notes/wind' },
    ]);
    const held = bodyBlocks(page, FIELD, at('a'))!;
    at('a').insertAdjacentHTML('afterend', '<p id="b">Two</p>');
    const after = bodyBlocks({ ...page, bodies: [] }, FIELD, at('a'), held);
    expect(after?.blocks.map((one) => one.id)).toEqual(['a', 'b']);
    expect(after?.first).toBe(held.first);
    expect(bodyBlocks({ ...page, bodies: [] }, FIELD, at('a'))).toBeUndefined();
  });
});
