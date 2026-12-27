// @vitest-environment happy-dom

import type { FieldPath, ProbeToken } from 'preview-protocol';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  aimClick,
  blockOf,
  blockText,
  type ClickPage,
  firstBlock,
  resolveClick,
} from './click.ts';
import type { LocatedField, Locator } from './locate.ts';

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

describe('the field a click stands for', () => {
  const at = (id: string) => document.getElementById(id)!;
  const token = (
    path: FieldPath,
    kind: ProbeToken['kind'] = 'string',
    more: Partial<ProbeToken> = {},
  ): ProbeToken => ({ document: 'blog/a', path, kind, ...more });
  const body = () => token(['body'], 'markdown');

  /** A page where each token is located on one element, given by id. */
  const pageOf = (
    html: string,
    fields: Record<string, [ProbeToken, string, string?]>,
    over: Partial<ClickPage> = {},
  ) => {
    document.body.innerHTML = html;
    const tokens: Record<string, ProbeToken> = {};
    const located = new Map<string, LocatedField>();
    const candidates = new Map<
      Element,
      Array<{ token: string; locator: Locator }>
    >();
    for (const [key, [entry, id, attribute]] of Object.entries(fields)) {
      const element = at(id);
      const locator: Locator = {
        indexes: [],
        tagName: element.tagName,
        ...(attribute === undefined ? {} : { attribute }),
      };
      tokens[key] = entry;
      located.set(key, { locators: [locator], head: false });
      candidates.set(element, [
        ...(candidates.get(element) ?? []),
        { token: key, locator },
      ]);
    }
    const elementAt = (locator: Locator): Element | undefined =>
      [...candidates].find(([, list]) =>
        list.some((item) => item.locator === locator),
      )?.[0];
    const page: ClickPage = {
      body: document.body,
      tokens,
      located,
      invalidated: new Set<string>(),
      at: (element: Element) => candidates.get(element),
      trustedElement: (locator: Locator) => elementAt(locator),
      trusted: () => true,
      ...over,
    };
    const trusted = vi.fn(page.trusted);
    return { ...page, trusted };
  };

  it('names the field of the clicked element or of the nearest one around it', () => {
    const page = pageOf('<div id="t"><b id="in">x</b></div>', {
      one: [token(['title']), 't'],
    });
    const found = { document: 'blog/a', path: ['title'] };
    expect(resolveClick(page, at('t'), null)).toEqual(found);
    expect(resolveClick(page, at('in'), null)).toEqual(found);
    expect(page.trusted.mock.calls[1]?.[0]).toBe(at('t'));
  });

  it('tells the element that stands for the field: the one around the click that holds its position', () => {
    const page = pageOf('<div id="t"><b id="in">x</b></div>', {
      one: [token(['title']), 't'],
    });
    const hit = vi.fn();
    resolveClick(page, at('in'), null, hit);
    expect(hit.mock.calls).toEqual([[at('t')]]);
  });

  it('tells the clicked block of a body, not the block the position is on', () => {
    const page = pageOf('<div><p id="t">first</p><p id="next">more</p></div>', {
      one: [body(), 't'],
    });
    const hit = vi.fn();
    expect(resolveClick(page, at('next'), null, hit)?.path).toEqual(['body']);
    expect(hit.mock.calls).toEqual([[at('next')]]);
  });

  it('tells the container for a click between the blocks of a body', () => {
    const page = pageOf('<div id="box"><p id="t">first</p></div>', {
      one: [body(), 't'],
    });
    const hit = vi.fn();
    resolveClick(page, at('box'), null, hit);
    expect(hit.mock.calls).toEqual([[at('box')]]);
  });

  it('tells nothing when no field is found', () => {
    const page = pageOf('<p id="p">x</p><p id="t">y</p>', {
      one: [token(['title']), 't'],
    });
    const hit = vi.fn();
    resolveClick(page, at('p'), null, hit);
    expect(hit).not.toHaveBeenCalled();
  });

  it('finds nothing on the body itself, outside every position', () => {
    const page = pageOf('<p id="p">x</p><p id="t">y</p>', {
      one: [token(['title']), 't'],
    });
    expect(resolveClick(page, at('p'), null)).toBeUndefined();
    expect(resolveClick(page, document.body, null)).toBeUndefined();
  });

  it('takes the text of an element before its address', () => {
    const page = pageOf('<a id="a">x</a>', {
      address: [token(['link'], 'link'), 'a', 'href'],
      label: [token(['label']), 'a'],
    });
    expect(resolveClick(page, at('a'), null)?.path).toEqual(['label']);
  });

  it('passes over a position that does not hold and takes the next one there', () => {
    const page = pageOf('<div id="t">x</div>', {
      one: [token(['old']), 't'],
      two: [token(['new']), 't'],
    });
    page.trusted.mockReturnValueOnce(false);
    expect(resolveClick(page, at('t'), null)?.path).toEqual(['new']);
  });

  it('stops at a position of which nothing holds, so no element around it answers', () => {
    const page = pageOf('<div id="outer"><i id="t">x</i></div>', {
      one: [token(['inner']), 't'],
      two: [token(['outer']), 'outer'],
    });
    page.trusted.mockReturnValueOnce(false);
    expect(resolveClick(page, at('t'), null)).toBeUndefined();
  });

  it('takes no position whose token is not known', () => {
    const page = pageOf('<div id="t">x</div>', {
      one: [token(['title']), 't'],
    });
    delete page.tokens.one;
    expect(resolveClick(page, at('t'), null)).toBeUndefined();
  });

  const article =
    '<article id="c"><h1 id="h">T</h1><p id="first">One</p><ul><li id="li">Two</li></ul><a id="a">site</a></article>';

  it('names the body and the clicked block, from the position of its text', () => {
    const page = pageOf(article, { one: [body(), 'first'] });
    expect(
      resolveClick(page, at('first'), {
        offsetNode: at('first').firstChild!,
        offset: 2,
      }),
    ).toEqual({ document: 'blog/a', path: ['body'], text: 'One', offset: 2 });
    expect(resolveClick(page, at('li'), null)).toEqual({
      document: 'blog/a',
      path: ['body'],
      text: 'Two',
    });
    // The space between blocks belongs to their container.
    expect(resolveClick(page, at('c'), null)).toEqual({
      document: 'blog/a',
      path: ['body'],
    });
    expect(resolveClick(page, at('h'), null)).toBeUndefined();
    expect(resolveClick(page, at('a'), null)).toBeUndefined();
  });

  it('says nothing of a block for the address of an element in a body', () => {
    const page = pageOf('<div><p id="p">x</p></div>', {
      one: [body(), 'p', 'title'],
    });
    expect(resolveClick(page, at('p'), null)).toEqual({
      document: 'blog/a',
      path: ['body'],
    });
  });

  it.each([
    ['a field named body that is no Markdown', token(['body'])],
    ['Markdown in another field', token(['summary'], 'markdown')],
    ['Markdown deeper than the body', token(['body', 0], 'markdown')],
  ])('takes no blocks after %s', (_, entry) => {
    const page = pageOf('<p id="first">One</p><p id="next">Two</p>', {
      one: [entry, 'first'],
    });
    expect(resolveClick(page, at('next'), null)).toBeUndefined();
    expect(resolveClick(page, at('first'), null)).toEqual({
      document: 'blog/a',
      path: entry.path,
    });
  });

  it.each([
    ['its document is invalidated', { invalidated: new Set(['blog/a']) }],
    ['its position is not trusted', { trustedElement: () => undefined }],
    ['nothing was located', { located: undefined }],
  ])('takes no blocks of a body when %s', (_, over) => {
    const page = pageOf(
      '<p id="first">One</p><p id="next">Two</p>',
      { one: [body(), 'first'] },
      over,
    );
    expect(resolveClick(page, at('next'), null)).toBeUndefined();
  });
});

describe('the fields around a clicked element', () => {
  const at = (id: string) => document.getElementById(id)!;
  const token = (
    name: string,
    kind: ProbeToken['kind'] = 'string',
  ): ProbeToken => ({
    document: 'blog/a',
    path: [name],
    kind,
  });

  /** A page where each token is located on one element. */
  const pageOf = (
    html: string,
    fields: Array<[ProbeToken, string, (string | undefined)?]>,
  ): ClickPage => {
    document.body.innerHTML = html;
    const tokens: Record<string, ProbeToken> = {};
    const located = new Map<string, LocatedField>();
    const elements = new Map<Locator, Element>();
    fields.forEach(([entry, id, attribute], index) => {
      const locator: Locator = {
        indexes: [],
        tagName: at(id).tagName,
        ...(attribute === undefined ? {} : { attribute }),
      };
      tokens[`t${index}`] = entry;
      located.set(`t${index}`, { locators: [locator], head: false });
      elements.set(locator, at(id));
    });
    return {
      body: document.body,
      tokens,
      located,
      invalidated: new Set<string>(),
      at: (element) => {
        const found = [...located].flatMap(([key, field]) =>
          field.locators
            .filter((locator) => elements.get(locator) === element)
            .map((locator) => ({ token: key, locator })),
        );
        return found.length ? found : undefined;
      },
      trusted: () => true,
      trustedElement: (locator) => elements.get(locator),
    };
  };
  const path = (page: ClickPage, id: string) =>
    resolveClick(page, at(id), null)?.path;

  it('gives way to a mark of a whole document, except for a field below the marked element', () => {
    const page = pageOf(
      '<div id="outer"><div id="card" data-cms="products/a"><h2 id="h">Big <em id="em">title</em></h2><div id="pad"><p id="p">Text</p></div><span id="price">18.00</span></div></div>',
      [
        [token('above'), 'outer'],
        [token('itself', 'link'), 'card', 'href'],
        [token('title'), 'h'],
        [token('text'), 'p'],
      ],
    );
    expect(path(page, 'h')).toEqual(['title']);
    expect(path(page, 'em')).toEqual(['title']);
    // The padding, and a text the site formats: no field above the card is taken for them.
    expect(path(page, 'card')).toBeUndefined();
    expect(path(page, 'price')).toBeUndefined();
    // The one text inside the clicked element is no field on it or around it.
    expect(path(page, 'pad')).toBeUndefined();
  });

  it.each(['products/a#price', 'none'])(
    'looks past a mark of %s as past no mark',
    (mark) => {
      const page = pageOf(
        `<div id="outer"><div data-cms="${mark}"><span id="s">18</span></div></div>`,
        [[token('above'), 'outer']],
      );
      expect(path(page, 's')).toEqual(['above']);
    },
  );

  it('takes the text inside the clicked element before a field around it', () => {
    const page = pageOf(
      '<div id="outer"><div id="card"><h2 id="h">Title</h2></div></div>',
      [
        [token('link', 'link'), 'outer', 'href'],
        [token('title'), 'h'],
      ],
    );
    expect(path(page, 'card')).toEqual(['title']);
  });

  it('keeps a field of the clicked element itself before a text inside it', () => {
    const page = pageOf('<a id="a"><span id="s">Go</span></a>', [
      [token('link', 'link'), 'a', 'href'],
      [token('label'), 's'],
    ]);
    expect(path(page, 'a')).toEqual(['link']);
  });

  it('counts one field once, however often the element shows it', () => {
    const page = pageOf(
      '<div id="card"><b id="one">x</b><b id="two">x</b></div>',
      [
        [token('title'), 'one'],
        [token('title'), 'two'],
      ],
    );
    expect(path(page, 'card')).toEqual(['title']);
  });

  it('says nothing for an element that holds several texts', () => {
    const page = pageOf(
      '<div id="outer"><div id="card"><b id="one">x</b><i id="two">y</i></div></div>',
      [
        [token('link', 'link'), 'outer', 'href'],
        [token('title'), 'one'],
        [token('summary'), 'two'],
      ],
    );
    expect(path(page, 'card')).toBeUndefined();
  });

  it.each([
    ['a picture', token('photo', 'image'), undefined],
    ['an attribute', token('title'), 'alt'],
  ])('counts no text for %s inside it', (_, entry, attribute) => {
    const page = pageOf(
      '<div id="outer"><div id="card"><img id="img"></div></div>',
      [
        [token('link', 'link'), 'outer', 'href'],
        [entry, 'img', attribute],
      ],
    );
    expect(path(page, 'card')).toEqual(['link']);
  });

  it('opens no body from around it, and counts it beside another text', () => {
    const body = token('body', 'markdown');
    const html =
      '<div id="outer"><div id="wrap"><div><p id="first">x</p></div><b id="title">y</b></div></div>';
    const only = pageOf(html, [
      [token('link', 'link'), 'outer', 'href'],
      [body, 'first'],
    ]);
    expect(path(only, 'wrap')).toEqual(['link']);
    const both = pageOf(html, [
      [token('link', 'link'), 'outer', 'href'],
      [body, 'first'],
      [token('title'), 'title'],
    ]);
    expect(path(both, 'wrap')).toBeUndefined();
  });

  it('counts no text of a document that changed its structure', () => {
    const page = pageOf('<div id="card"><b id="one">x</b></div>', [
      [token('title'), 'one'],
    ]);
    expect(
      resolveClick(
        { ...page, invalidated: new Set(['blog/a']) },
        at('card'),
        null,
      ),
    ).toBeUndefined();
  });

  it("takes no parent's data attribute, and the element's own", () => {
    const page = pageOf('<div id="d"><b id="b">x</b></div>', [
      [token('data'), 'd', 'data-label'],
    ]);
    expect(path(page, 'b')).toBeUndefined();
    expect(path(page, 'd')).toEqual(['data']);
  });

  it.each(['aria-label', 'title'])(
    "takes a parent's %s only for a picture or icon in the nearest button or link",
    (attribute) => {
      const page = pageOf(
        '<div id="far"><a id="a"><img id="img"><svg><path id="path"></path></svg><i id="icon"></i><b id="word">Go</b></a></div><div id="div"><img id="loose"></div>',
        [
          [token('near'), 'a', attribute],
          [token('far'), 'far', attribute],
          [token('loose'), 'div', attribute],
        ],
      );
      for (const id of ['img', 'path', 'icon'])
        expect(path(page, id)).toEqual(['near']);
      expect(path(page, 'word')).toBeUndefined();
      expect(path(page, 'loose')).toBeUndefined();
      expect(path(page, 'a')).toEqual(['near']);
      expect(path(page, 'div')).toEqual(['loose']);
    },
  );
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
    expect(aimClick(at('card'), 1, 1)).toEqual({ element: at('card') });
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
      mark: 'a/b#price',
    });
    expect(aimClick(at('i'), 0, 0).mark).toBe('a/b');
    expect(aimClick(at('u'), 0, 0)).toEqual({ element: at('u') });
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
      href: '/post',
      mark: 'a/b#price',
    });
  });
});

describe('what stands around a click', () => {
  const at = (id: string) => document.getElementById(id)!;
  const HOME = 'pages/home';
  const TEA = 'products/tea';
  const of = (
    doc: string,
    ...path: FieldPath extends readonly (infer S)[] ? S[] : never
  ): ProbeToken => ({ document: doc, path, kind: 'string' });

  /** A page where each token is located on one element, given by id. */
  const pageOf = (
    html: string,
    fields: [ProbeToken, string, string?][],
    over: Partial<ClickPage> = {},
  ): ClickPage => {
    document.body.innerHTML = html;
    const tokens: Record<string, ProbeToken> = {};
    const located = new Map<string, LocatedField>();
    const places = new Map<Locator, Element>();
    fields.forEach(([entry, id, attribute], index) => {
      const locator: Locator = {
        indexes: [],
        tagName: at(id).tagName,
        ...(attribute === undefined ? {} : { attribute }),
      };
      tokens[index] = entry;
      located.set(String(index), { locators: [locator], head: false });
      places.set(locator, at(id));
    });
    return {
      body: document.body,
      tokens,
      located,
      invalidated: new Set<string>(),
      at: (element) =>
        [...places]
          .filter(([, found]) => found === element)
          .map(([locator]) => ({
            token: String([...places.keys()].indexOf(locator)),
            locator,
          })),
      trustedElement: (locator) => places.get(locator),
      trusted: () => true,
      ...over,
    };
  };
  const clues = (page: ClickPage, id: string) => {
    const found = resolveClick(page, at(id), null);
    return { near: found?.near, others: found?.others };
  };
  const near = (path: FieldPath, doc = HOME) => ({ document: doc, path });

  const HERO_AND_LIST =
    '<main><section><h2 id="h">a</h2><h3 id="one">t</h3></section><section><h2 id="l">b</h2><h3 id="two">t</h3></section></main>';
  const heroAndList = (): [ProbeToken, string][] => [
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
        [of(TEA, 'name'), 'i', 'alt'],
        [of(TEA, 'name'), 't'],
      ],
    );
    expect(clues(page, 't').near).toEqual([near(['hero', 'title'])]);
  });

  it('takes no clue from a data attribute, a stale document or an element that does not show its field', () => {
    const html =
      '<div><p id="d">a</p><p id="s">b</p><p id="u">c</p><p id="t">t</p></div>';
    const fields: [ProbeToken, string, string?][] = [
      [of(HOME, 'title'), 'd', 'data-json'],
      [of('data:stale', 'title'), 's'],
      [of('data:moved', 'title'), 'u'],
      [of(TEA, 'name'), 't'],
    ];
    const page = pageOf(html, fields, {
      invalidated: new Set(['data:stale']),
    });
    const trustedElement = page.trustedElement;
    page.trustedElement = (locator, token) =>
      token.document === 'data:moved'
        ? undefined
        : trustedElement(locator, token);
    expect(clues(page, 't')).toEqual({ near: undefined, others: undefined });
  });

  it('says nothing of what stands around to a resting pointer', () => {
    const page = pageOf(HERO_AND_LIST, heroAndList());
    expect(resolveClick(page, at('two'), null, () => {})).toEqual({
      document: TEA,
      path: ['name'],
    });
  });

  it('names fifty documents and fifty differing clues at most', () => {
    const many = Array.from({ length: 51 }, (_, index) => index);
    const page = pageOf(
      `${many.map((i) => `<p id="d${i}">d</p>`).join('')}<p id="t">t</p>`,
      [
        ...many.map((i): [ProbeToken, string] => [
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
      many.flatMap((i): [ProbeToken, string][] => [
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

  it('reads the page afresh at each click, keeping nothing from the one before', () => {
    const page = pageOf(
      '<main><div id="one"><p id="h">h</p></div><div id="two"><p id="t">t</p></div></main>',
      [
        [of(HOME, 'hero'), 'h'],
        [of(TEA, 'name'), 't'],
      ],
    );
    expect(clues(page, 't').near).toEqual([near(['hero'])]);
    at('h').remove();
    expect(clues(page, 't')).toEqual({ near: undefined, others: undefined });
  });

  it('walks the fields once per click, not once per element and field', () => {
    const rows = Array.from({ length: 40 }, (_, index) => index);
    const page = pageOf(
      `<main>${rows.map((i) => `<section><div><p id="h${i}">h</p><p id="c${i}">t</p></div></section>`).join('')}</main>`,
      rows.flatMap((i): [ProbeToken, string][] => [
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
});
