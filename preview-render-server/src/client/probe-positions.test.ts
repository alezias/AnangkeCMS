// @vitest-environment happy-dom

// What the probe says of a field that has no position of its own, and of a click inside a Markdown body.
import type { FieldPath, PageMessage, ProbeToken } from 'preview-protocol';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type ProbeBridge, startProbe } from './probe.ts';

const revealed = vi.hoisted((): Element[] => []);
vi.mock('./landing.ts', () => ({
  boxOf: (element: Element) => element,
  revealElement: (element: Element) => {
    revealed.push(element);
  },
}));

const SOCIAL = 'data:src/config/social.json';
const POST = 'blog/a';

type Token = [
  document: string,
  path: FieldPath,
  kind?: ProbeToken['kind'],
  list?: true,
];

interface PageSpec {
  /** The token of each key (`xcms1x` is the first). */
  tokens: Token[];
  /** The page's body in the probe, with the tokens. */
  probe: string;
  /** The page's body as the visitor sees it. */
  page: string;
  documents: Record<string, unknown>;
  head?: string;
  skipped?: Record<string, FieldPath[]>;
  /** The document whose answers the editor asks for. */
  asked?: string;
}

let probe: ProbeBridge | undefined;
let sent: PageMessage[] = [];
const originalRects = Element.prototype.getClientRects;
const originalBox = Element.prototype.getBoundingClientRect;

// happy-dom has no layout: every element gets a box, so none counts as hidden.
beforeEach(() => {
  Element.prototype.getClientRects = () =>
    [{ width: 10, height: 10 }] as unknown as DOMRectList;
  Element.prototype.getBoundingClientRect = () =>
    ({ width: 10, height: 10 }) as DOMRect;
});
afterEach(() => {
  probe?.reset();
  probe = undefined;
  revealed.length = 0;
  document.body.innerHTML = '';
  Element.prototype.getClientRects = originalRects;
  Element.prototype.getBoundingClientRect = originalBox;
  Reflect.deleteProperty(document, 'caretPositionFromPoint');
});

const at = (id: string): Element => document.getElementById(id)!;

/** Shows a page with Edit on, and runs its probe. */
async function open(spec: PageSpec): Promise<ProbeBridge> {
  sent = [];
  const idle: (() => void)[] = [];
  const win = window as Window & typeof globalThis;
  Object.assign(win, {
    requestIdleCallback: (callback: () => void) => idle.push(callback),
    fetch: async () =>
      Response.json({
        html: `<html><head>${spec.head ?? ''}</head><body>${spec.probe}</body></html>`,
        probe: {
          tokens: Object.fromEntries(
            spec.tokens.map(
              ([document, path, kind = 'string', list], index) => [
                `xcms${index + 1}x`,
                { document, path, kind, ...(list && { list }) },
              ],
            ),
          ),
          capped: false,
          ...(spec.skipped && { skipped: spec.skipped }),
        },
      }),
  });
  const bridge = startProbe({
    win,
    send: (message) => sent.push(message),
    currentPath: () => '/',
    frame: 'frame',
    loadOutline: () => import('./outline.ts'),
    loadClick: () => import('./click.ts'),
  });
  probe = bridge;
  bridge.handle({ type: 'preview:edit-clicks', on: true });
  if (spec.asked)
    bridge.handle({ type: 'preview:fields', document: spec.asked });
  document.body.innerHTML = spec.page;
  bridge.rendered(
    '/',
    Object.keys(spec.documents),
    { documents: spec.documents, media: {} },
    `<html><body>${spec.page}</body></html>`,
  );
  idle.shift()?.();
  await vi.waitFor(() =>
    expect(sent.some(({ type }) => type === 'preview:shown')).toBe(true),
  );
  return bridge;
}

const shownOf = (document: string) =>
  sent.flatMap((message) =>
    message.type === 'preview:shown' ? [message.documents[document]] : [],
  )[0];

const scrollTo = (document: string, path: FieldPath) => {
  revealed.length = 0;
  probe?.handle({
    type: 'preview:scroll-to',
    requestId: 1,
    document,
    path,
  });
  return sent.at(-1);
};
const answered = (found: string, size?: true) => ({
  type: 'preview:scroll-result',
  requestId: 1,
  found,
  ...(size && { size }),
});

const click = (element: Element) => {
  element.dispatchEvent(
    new MouseEvent('click', {
      bubbles: true,
      cancelable: true,
      clientX: 3,
      clientY: 4,
    }),
  );
  const message = sent.at(-1);
  if (message?.type !== 'preview:click') throw new Error('no click was sent');
  return message;
};

describe('a list whose items show only their link', () => {
  const social: PageSpec = {
    tokens: [
      [SOCIAL, ['main', 0, 'icon']],
      [SOCIAL, ['main', 0, 'link'], 'link'],
      [SOCIAL, ['main', 1, 'icon']],
      [SOCIAL, ['main', 1, 'link'], 'link'],
      [SOCIAL, ['main', 2, 'icon']],
      [SOCIAL, ['title']],
    ],
    probe:
      '<footer><a href="https://a.example/#xcms2x"><svg></svg></a><a href="https://b.example/#xcms4x"><svg></svg></a></footer>',
    page: '<footer><a id="first" href="https://a.example/"><svg id="icon"></svg></a><a id="second" href="https://b.example/"><svg></svg></a></footer>',
    documents: {
      [SOCIAL]: {
        title: 'Social',
        main: [
          { icon: 'a', link: 'https://a.example/' },
          { icon: 'b', link: 'https://b.example/' },
          { icon: 'c', link: '' },
        ],
      },
    },
  };

  it('lists the items as what stands for their other fields, and the located ones by landmark', async () => {
    await open({ ...social, asked: SOCIAL });
    expect(shownOf(SOCIAL)).toEqual({
      body: [
        ['main', 0, 'link'],
        ['main', 1, 'link'],
      ],
      head: [],
      allocated: [
        ['main', 0, 'icon'],
        ['main', 0, 'link'],
        ['main', 1, 'icon'],
        ['main', 1, 'link'],
        ['main', 2, 'icon'],
        ['title'],
      ],
      own: [
        [],
        ['main'],
        ['main', 0],
        ['main', 0, 'link'],
        ['main', 1],
        ['main', 1, 'link'],
      ],
      parts: expect.arrayContaining([['main'], ['main', 0], ['main', 1]]),
      unsure: [],
      landmarks: {
        footer: [
          ['main', 0, 'link'],
          ['main', 1, 'link'],
        ],
      },
    });
  });

  it('scrolls to the item that holds the field, by its link', async () => {
    await open(social);
    expect(scrollTo(SOCIAL, ['main', 1, 'icon'])).toEqual(answered('yes'));
    expect(revealed).toEqual([at('second')]);
    expect(scrollTo(SOCIAL, ['main', 0, 'icon'])).toEqual(answered('yes'));
    expect(revealed).toEqual([at('first')]);
    expect(scrollTo(SOCIAL, ['main', 0, 'link'])).toEqual(answered('yes'));
    expect(revealed).toEqual([at('first')]);
  });

  it('goes to the list for an item that is not shown, never to another item', async () => {
    await open(social);
    expect(scrollTo(SOCIAL, ['main', 2, 'icon'])).toEqual(answered('yes'));
    expect(revealed).toEqual([document.querySelector('footer')]);
  });

  it('goes nowhere for a field that shares only the document', async () => {
    await open(social);
    expect(scrollTo(SOCIAL, ['title'])).toEqual(answered('no'));
    expect(revealed).toEqual([]);
  });

  it('answers with no part around the field after a list change: the request waits for the next probe', async () => {
    const bridge = await open(social);
    bridge.rendered(
      '/',
      [SOCIAL],
      {
        documents: {
          [SOCIAL]: { title: 'Social', main: [{ icon: 'b', link: 'x' }] },
        },
        media: {},
      },
      `<html><body>${social.page}</body></html>`,
    );
    expect(scrollTo(SOCIAL, ['main', 0, 'icon'])).not.toMatchObject({
      type: 'preview:scroll-result',
    });
    expect(revealed).toEqual([]);
  });

  it('opens the item when its icon is clicked', async () => {
    await open(social);
    expect(click(at('icon'))).toMatchObject({
      document: SOCIAL,
      path: ['main', 0, 'link'],
    });
    expect(click(at('second'))).toMatchObject({
      document: SOCIAL,
      path: ['main', 1, 'link'],
    });
  });
});

describe('the part that stands for a field', () => {
  it('is the nearest one, whatever the order of the tokens', async () => {
    await open({
      tokens: [
        [SOCIAL, ['hero', 'title']],
        [SOCIAL, ['hero', 'cta', 'label']],
        [SOCIAL, ['hero', 'cta', 'icon']],
      ],
      probe: '<h1>xcms1x</h1><p>xcms2x</p>',
      page: '<h1 id="title">Title</h1><p id="label">Label</p>',
      documents: {
        [SOCIAL]: {
          hero: { title: 'Title', cta: { label: 'Label', icon: 'x' } },
        },
      },
    });
    scrollTo(SOCIAL, ['hero', 'cta', 'icon']);
    expect(revealed).toEqual([at('label')]);
    // The label is no longer what the page shows, so the group around it stands in.
    at('label').textContent = 'Other';
    expect(scrollTo(SOCIAL, ['hero', 'cta', 'icon'])).toEqual(answered('yes'));
    expect(revealed).toEqual([at('title')]);
  });

  it('belongs to the same document', async () => {
    await open({
      tokens: [
        ['data:other.json', ['hero', 'title']],
        [SOCIAL, ['hero', 'icon']],
      ],
      probe: '<h1>xcms1x</h1>',
      page: '<h1>Title</h1>',
      documents: {
        'data:other.json': { hero: { title: 'Title' } },
        [SOCIAL]: { hero: { icon: 'x' } },
      },
    });
    expect(scrollTo(SOCIAL, ['hero', 'icon'])).toEqual(answered('no'));
    expect(shownOf(SOCIAL)).toEqual({
      body: [],
      head: [],
      allocated: [['hero', 'icon']],
    });
  });

  it('answers hidden, and moves to what is visible, when it is hidden', async () => {
    await open({
      tokens: [
        [SOCIAL, ['hero', 'title']],
        [SOCIAL, ['hero', 'icon']],
      ],
      probe: '<div><h1>xcms1x</h1></div>',
      page: '<div id="around"><h1 style="display:none">Title</h1></div>',
      documents: { [SOCIAL]: { hero: { title: 'Title', icon: 'x' } } },
    });
    expect(scrollTo(SOCIAL, ['hero', 'icon'])).toEqual(
      answered('hidden', true),
    );
    expect(revealed).toEqual([at('around')]);
  });
});

describe('a field that is only in the head', () => {
  const seo: PageSpec = {
    tokens: [
      [SOCIAL, ['seo', 'title']],
      [SOCIAL, ['seo', 'image']],
      [SOCIAL, ['intro']],
    ],
    head: '<title>xcms1x</title>',
    probe: '<p>xcms3x</p>',
    page: '<p>Intro</p>',
    documents: {
      [SOCIAL]: { seo: { title: 'Title', image: 'x' }, intro: 'Intro' },
    },
  };

  it('has no place on the page, and moves nothing', async () => {
    await open(seo);
    expect(scrollTo(SOCIAL, ['seo', 'title'])).toEqual(answered('no'));
    expect(revealed).toEqual([]);
  });

  it('is listed as such, and what the page shows of neither is allocated', async () => {
    await open(seo);
    expect(shownOf(SOCIAL)).toEqual({
      body: [['intro']],
      head: [['seo', 'title']],
      allocated: [['seo', 'title'], ['seo', 'image'], ['intro']],
    });
    expect(scrollTo(SOCIAL, ['seo', 'image'])).toEqual(answered('no'));
  });

  it('is found on the page when another token of it is there', async () => {
    await open({
      ...seo,
      tokens: [
        [SOCIAL, ['intro']],
        [SOCIAL, ['intro']],
      ],
      probe: '<p>xcms2x</p>',
      page: '<p id="intro">Intro</p>',
    });
    expect(scrollTo(SOCIAL, ['intro'])).toEqual(answered('yes'));
    expect(shownOf(SOCIAL)).toEqual({
      body: [['intro']],
      head: [],
      allocated: [['intro']],
    });
  });
});

describe('a field the probe left alone', () => {
  it('is listed as skipped, never as allocated, with the item that stands for it', async () => {
    await open({
      asked: SOCIAL,
      tokens: [
        [SOCIAL, ['main', 0, 'link'], 'link'],
        [SOCIAL, ['logo', 'alt']],
      ],
      probe: '<main><a href="/a#xcms1x">A</a></main>',
      page: '<main><a id="first" href="/a">A</a></main>',
      documents: {
        [SOCIAL]: {
          main: [{ link: '/a', icon: 'a.svg' }],
          logo: { src: 'b', alt: '' },
        },
      },
      skipped: {
        [SOCIAL]: [
          ['main', 0, 'icon'],
          ['logo', 'src'],
          ['logo', 'alt'],
        ],
        'data:code.json': [['title']],
      },
    });
    expect(shownOf(SOCIAL)).toEqual({
      body: [['main', 0, 'link']],
      head: [],
      allocated: [['main', 0, 'link']],
      skipped: [
        ['logo', 'alt'],
        ['main', 0, 'icon'],
        ['logo', 'src'],
      ],
      own: [[], ['main'], ['main', 0], ['main', 0, 'link']],
      parts: expect.arrayContaining([['main', 0]]),
      unsure: [],
      landmarks: { main: [['main', 0, 'link']] },
    });
    expect(shownOf('data:code.json')).toEqual({
      body: [],
      head: [],
      allocated: [],
      skipped: [['title']],
    });
  });

  it('keeps its place when it is located all the same', async () => {
    await open({
      tokens: [[SOCIAL, ['title']]],
      probe: '<p>xcms1x</p>',
      page: '<p>Title</p>',
      documents: { [SOCIAL]: { title: 'Title' } },
      skipped: { [SOCIAL]: [['title']] },
    });
    expect(shownOf(SOCIAL)).toEqual({
      body: [['title']],
      head: [],
      allocated: [['title']],
    });
  });
});

describe('the landmarks of a field', () => {
  it('lists a field once in each landmark that shows it', async () => {
    await open({
      tokens: [
        [SOCIAL, ['name']],
        [SOCIAL, ['intro']],
      ],
      probe:
        '<header>xcms1x</header><p>xcms1x</p><p>xcms2x</p><footer><b>xcms1x</b><i>xcms1x</i></footer>',
      page: '<header>N</header><p>N</p><p>I</p><footer><b>N</b><i>N</i></footer>',
      documents: { [SOCIAL]: { name: 'N', intro: 'I' } },
    });
    expect(shownOf(SOCIAL)).toEqual({
      body: [['name'], ['intro']],
      head: [],
      allocated: [['name'], ['intro']],
      landmarks: { header: [['name']], footer: [['name']] },
    });
  });
});

describe('a click inside a body', () => {
  const body = (first: string) => `
    <h1 id="site-title">Title</h1>
    ${first}
    <h2 id="heading">Heading</h2>
    <p id="third">The  third <b id="bold">bold</b> paragraph</p>
    <ul id="list"><li id="item">One item</li></ul>
    <a id="link" href="/x">Site link</a>
    <button id="button">Copy</button>
    <form id="form">Form</form>
    <footer id="footer">Site footer</footer>`;
  const long = 'word '.repeat(80).trim();
  const post: PageSpec = {
    tokens: [[POST, ['body'], 'markdown']],
    probe: `<main><article>${body('<p>First xcms1x</p>')}<p>${long}</p></article></main><p>After</p>`,
    page: `<main><article id="container">${body('<p id="first">First</p>')}<p id="long">${long}</p></article></main><p id="after">After</p>`,
    documents: { [POST]: { data: {}, body: 'First' } },
  };
  const inBody = { document: POST, path: ['body'] };

  it('names the body and carries the text of the clicked block', async () => {
    await open(post);
    expect(click(at('first'))).toMatchObject({ ...inBody, text: 'First' });
    expect(click(at('heading'))).toMatchObject({ ...inBody, text: 'Heading' });
    expect(click(at('bold'))).toMatchObject({
      ...inBody,
      text: 'The third bold paragraph',
      tag: 'B',
    });
    expect(click(at('item'))).toMatchObject({ ...inBody, text: 'One item' });
    expect(click(at('long')).text).toBe(long);
  });

  it('carries the position of the click in that text', async () => {
    await open(post);
    const asked: number[][] = [];
    Object.assign(document, {
      caretPositionFromPoint: (x: number, y: number) => {
        asked.push([x, y]);
        return { offsetNode: at('bold').firstChild, offset: 2 };
      },
    });
    expect(click(at('bold')).offset).toBe('The third bo'.length);
    expect(asked).toEqual([[3, 4]]);
    // The caret is in another block.
    expect(click(at('heading'))).not.toHaveProperty('offset');
  });

  it('leaves what comes before the body, and elements of the site, to their text', async () => {
    await open(post);
    for (const id of [
      'site-title',
      'link',
      'button',
      'form',
      'footer',
      'after',
    ])
      expect(click(at(id)), id).not.toHaveProperty('document');
  });

  it('opens the body on a click between its blocks, without a position', async () => {
    await open(post);
    Object.assign(document, {
      caretPositionFromPoint: () => ({
        offsetNode: at('first').firstChild,
        offset: 1,
      }),
    });
    const message = click(at('container'));
    expect(message).toMatchObject(inBody);
    expect(message.text).toHaveLength(200);
    expect(message).not.toHaveProperty('offset');
    // A click on what holds the container is not in the body.
    expect(click(document.querySelector('main')!)).not.toHaveProperty(
      'document',
    );
  });

  it('gives each block to the nearest body that starts before it', async () => {
    await open({
      tokens: [
        [POST, ['body'], 'markdown'],
        ['blog/b', ['body'], 'markdown'],
      ],
      probe:
        '<div><p>A xcms1x</p><p>A two</p><p>B xcms2x</p><p>B two</p></div>',
      page: '<div><p>A</p><p id="a">A two</p><p>B</p><p id="b">B two</p></div>',
      documents: {
        [POST]: { data: {}, body: 'A' },
        'blog/b': { data: {}, body: 'B' },
      },
    });
    expect(click(at('a')).document).toBe(POST);
    expect(click(at('b')).document).toBe('blog/b');
  });

  it('starts at the list that holds the first item', async () => {
    await open({
      ...post,
      probe: '<div><p>Site</p><ul><li>One xcms1x</li></ul><p>Two</p></div>',
      page: '<div><p id="site">Site</p><ul><li id="one">One</li></ul><p id="two">Two</p></div>',
    });
    expect(click(at('one'))).toMatchObject({ ...inBody, text: 'One' });
    expect(click(at('two'))).toMatchObject({ ...inBody, text: 'Two' });
    expect(click(at('site'))).not.toHaveProperty('document');
  });

  it.each([
    ['on its own', '', ''],
    ["inside the site's own list item", '<ul><li><h3>Site</h3>', '</li></ul>'],
  ])(
    'takes every item of a list with paragraphs, %s',
    async (_, open_, close) => {
      await open({
        tokens: [[POST, ['body'], 'markdown', true]],
        probe: `${open_}<div><ul><li><p>One xcms1x</p></li><li><p>Two</p></li></ul><p>End</p></div>${close}`,
        page: `${open_}<div><ul><li><p id="one">One</p></li><li><p id="two">Two</p></li></ul><p id="end">End</p></div>${close}`,
        documents: { [POST]: { data: {}, body: '- One\n\n- Two\n\nEnd' } },
      });
      for (const [id, text] of [
        ['one', 'One'],
        ['two', 'Two'],
        ['end', 'End'],
      ] as const)
        expect(click(at(id))).toMatchObject({ ...inBody, text });
    },
  );

  it.each([
    ['bold text', 'strong'],
    ['a link', 'a'],
  ])('carries the whole first block when it starts with %s', async (_, tag) => {
    await open({
      ...post,
      probe: `<div><p><${tag}>Note xcms1x</${tag}> rest</p></div>`,
      page: `<div><p><${tag} id="note">Note</${tag}> rest</p></div>`,
    });
    Object.assign(document, {
      caretPositionFromPoint: () => ({
        offsetNode: at('note').firstChild,
        offset: 2,
      }),
    });
    expect(click(at('note'))).toMatchObject({
      ...inBody,
      text: 'Note rest',
      offset: 2,
    });
  });

  it('is not made by another Markdown field, or by a body in an attribute', async () => {
    await open({
      tokens: [
        [POST, ['data', 'intro'], 'markdown'],
        ['blog/b', ['body'], 'markdown'],
      ],
      probe:
        '<div><p>I xcms1x</p><p>N</p><p title="xcms2x">T</p><p>M</p></div>',
      page: '<div><p id="intro">I</p><p id="next">N</p><p title="t">T</p><p id="last">M</p></div>',
      documents: {
        [POST]: { data: { intro: 'I' }, body: '' },
        'blog/b': { data: {}, body: 't' },
      },
    });
    expect(click(at('intro'))).toMatchObject({
      document: POST,
      path: ['data', 'intro'],
    });
    expect(click(at('next'))).not.toHaveProperty('document');
    expect(click(at('last'))).not.toHaveProperty('document');
  });

  it('waits for the next probe after a change of the blocks', async () => {
    const bridge = await open(post);
    bridge.rendered(
      '/',
      [POST],
      {
        documents: { [POST]: { data: {}, body: '# First\n\nMore' } },
        media: {},
      },
      `<html><body>${post.page}</body></html>`,
    );
    expect(() => click(at('bold'))).toThrow('no click was sent');
  });
});
