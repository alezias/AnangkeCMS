// @vitest-environment happy-dom

import type { FieldPath, ProbeToken } from 'preview-protocol';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  blockOf,
  blockText,
  type ClickPage,
  firstBlock,
  resolveClick,
} from './click.ts';
import type { LocatedField, Locator } from './locate.ts';

afterEach(() => {
  document.body.innerHTML = '';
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
      drop: () => {},
      ...over,
    };
    const trusted = vi.fn(page.trusted);
    const drop = vi.fn(page.drop);
    return { ...page, trusted, drop };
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

  it('drops a position that no longer holds and takes the next one there', () => {
    const page = pageOf('<div id="t">x</div>', {
      one: [token(['old']), 't'],
      two: [token(['new']), 't'],
    });
    page.trusted.mockReturnValueOnce(false);
    expect(resolveClick(page, at('t'), null)?.path).toEqual(['new']);
    expect(page.drop.mock.calls.map(([key]) => key)).toEqual(['one']);
  });

  it('stops at a position of which nothing holds, so no element around it answers', () => {
    const page = pageOf('<div id="outer"><i id="t">x</i></div>', {
      one: [token(['inner']), 't'],
      two: [token(['outer']), 'outer'],
    });
    page.trusted.mockReturnValueOnce(false);
    expect(resolveClick(page, at('t'), null)).toBeUndefined();
    expect(page.drop.mock.calls.map(([key]) => key)).toEqual(['one']);
  });

  it('drops a position whose token is not known', () => {
    const page = pageOf('<div id="t">x</div>', {
      one: [token(['title']), 't'],
    });
    delete page.tokens.one;
    expect(resolveClick(page, at('t'), null)).toBeUndefined();
    expect(page.drop.mock.calls.map(([key]) => key)).toEqual(['one']);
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
