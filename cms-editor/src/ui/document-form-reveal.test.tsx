// @vitest-environment happy-dom
// The shared open state of the form's containers, and `reveal`: it opens every container above a field, scrolls to the
// field and focuses its first control; a collapse survives a re-render and ends when another document opens.
import { render } from 'preact';
import { act } from 'preact/test-utils';
import type { FieldError } from 'preview-protocol';
import {
  afterAll,
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import type { FetchLike } from '../api/api.ts';
import { createDocumentSession } from '../model/document-session.ts';
import { createDraftStore } from '../model/draft-store.ts';
import { en } from '../strings/en.ts';
import { cardOf } from './arrival-pulse.ts';
import { DocumentForm } from './document-form.tsx';
import type { FieldServices } from './fields/field-props.ts';

const SERVICES: FieldServices = {
  uploadImage: () => Promise.reject(new Error('not used')),
  listPublicImages: () => Promise.reject(new Error('not used')),
  listCollection: () => Promise.reject(new Error('not used')),
};

const SCHEMA = {
  type: 'object',
  properties: {
    blocks: {
      type: 'array',
      items: {
        oneOf: [
          {
            type: 'object',
            required: ['type'],
            properties: {
              type: { const: 'text' },
              meta: {
                type: 'object',
                properties: { title: { type: 'string' } },
              },
            },
          },
        ],
        cmsDiscriminator: 'type',
      },
    },
    'a.b': {
      type: 'object',
      properties: { 'c-d': { type: 'string' } },
    },
    a: { type: 'object', properties: { b: { type: 'string' } } },
    constructor: {
      type: 'object',
      properties: { label: { type: 'string' } },
    },
    body: { type: 'string' },
    '#body': { type: 'string' },
    '': { type: 'string' },
    hero: {
      oneOf: [
        {
          type: 'object',
          properties: { type: { const: 'plain' }, title: { type: 'string' } },
        },
      ],
      cmsDiscriminator: 'type',
    },
    outer: {
      type: 'object',
      properties: {
        inner: { type: 'object', properties: { x: { type: 'string' } } },
        later: { type: 'string' },
      },
    },
    mixed: {
      type: 'object',
      properties: { toString: { type: 'string' }, ok: { type: 'string' } },
    },
    empty: { type: 'array', items: { type: 'string' } },
    things: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          g: { type: 'object', properties: { v: { type: 'string' } } },
        },
      },
    },
  },
};

const REST = {
  '': 'empty key',
  'a.b': { 'c-d': 'x' },
  a: { b: 'y' },
  constructor: { label: 'l' },
  hero: { type: 'plain', title: 'h' },
  outer: { inner: { x: 'i' }, later: 'l' },
  mixed: { toString: 't', ok: 'o' },
  empty: [],
  things: [{ g: { v: '0' } }, { g: { v: '1' } }, { g: { v: '2' } }],
};

const DOCS_SCHEMA = {
  type: 'object',
  properties: {
    title: { type: 'string' },
    data: {
      type: 'object',
      properties: { title: { type: 'string' } },
    },
    cards: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          title: { type: 'string' },
          meta: {
            type: 'object',
            properties: { note: { type: 'string' } },
          },
        },
      },
    },
    box: {
      type: 'object',
      properties: {
        hero: {
          oneOf: [
            {
              type: 'object',
              properties: {
                type: { const: 'plain' },
                title: { type: 'string' },
              },
            },
          ],
          cmsDiscriminator: 'type',
        },
      },
    },
  },
};

const VALUES: Record<string, unknown> = {
  'pages/one': { blocks: [{ type: 'text', meta: { title: 'T' } }], ...REST },
  'pages/two': { blocks: [{ type: 'text', meta: { title: 'U' } }], ...REST },
  // A restored draft whose hero no longer names a branch: it is shown as json.
  'pages/odd': { blocks: [], ...REST, hero: { type: 'nope' } },
  'pages/md': {
    data: { body: 'front', '#body': 'hash', '': 'e' },
    body: 'Text',
  },
  'docs/md': {
    data: {
      title: 'Top title',
      data: { title: 'Front title' },
      cards: [
        { title: 'A', meta: { note: 'a' } },
        { title: 'B', meta: { note: 'b' } },
      ],
    },
    body: 'Text',
  },
  'docs/json': {
    title: 'Top title',
    data: { title: 'Front title' },
  },
  'docs/broken': {
    title: 'Top title',
    box: { hero: { type: 'nope' } },
  },
};

function pagesFetch(): FetchLike {
  return async (url) => {
    if (url === '/api/schema')
      return Response.json({
        collections: [
          { name: 'pages', schema: SCHEMA },
          { name: 'docs', schema: DOCS_SCHEMA },
        ],
      });
    const key = decodeURIComponent(url.split('key=')[1] ?? '');
    return Response.json({
      key,
      file: `src/content/${key}.json`,
      format: key === 'pages/md' || key === 'docs/md' ? 'md' : 'json',
      editable: true,
      buildTime: false,
      revision: `r-${key}`,
      value: VALUES[key],
    });
  };
}

const roots: HTMLElement[] = [];
afterEach(() => {
  document.documentElement.scrollTop = 0;
  for (const root of roots.splice(0)) {
    render(null, root);
    root.remove();
  }
});
// Preact runs a render's effects in the next frame. This file stubs the frames, so Preact falls back to a 35 ms timer,
// and a render outside act leaves that timer pending. Nothing cancels it, and when it fires after the environment is
// torn down it throws. Wait for it here, while the environment still exists.
afterAll(() => new Promise<void>((resolve) => setTimeout(resolve, 50)));

/** What an element measures: a box at this top and height (a test page has no layout of its own). */
function measured(
  element: HTMLElement | null,
  top: number,
  height: number,
): void {
  if (element === null) throw new Error('nothing to measure');
  element.getBoundingClientRect = () =>
    ({ top, bottom: top + height, height }) as DOMRect;
}

/** Puts the card of a field far below the window, so that showing it has to scroll the page by a known amount. */
function placeBelow(field: HTMLElement | null): void {
  measured(field === null ? null : cardOf(field), 5000, 40);
}

/** Where the page is scrolled to once an element of this top and height is centered in the band, 15 % to 75 % of the window. */
function landedAt(top: number, height: number): number {
  return top - (0.15 * innerHeight + (0.6 * innerHeight - height) / 2);
}

/** Lets Preact render what the last change put on the page, and run the effects of that render. */
const settled = () =>
  act(() => new Promise<void>((resolve) => setTimeout(resolve, 0)));

/** A form of the opened document, on the page (a focus needs the element to be in it). */
async function formOf(key: string, fetchImpl: FetchLike = pagesFetch()) {
  const session = createDocumentSession({
    fetchImpl,
    store: createDraftStore(),
    changed: vi.fn(),
  });
  await session.open(key);
  const root = document.createElement('div');
  document.body.append(root);
  roots.push(root);
  const show = (errors: readonly FieldError[] = []) =>
    render(
      <DocumentForm
        session={session}
        errors={errors}
        previewOrigin={undefined}
        services={SERVICES}
        strings={en}
      />,
      root,
    );
  show();
  return { root, session, show };
}

/** The details of the group whose summary is this label. */
function groupOf(root: HTMLElement, label: string): HTMLDetailsElement {
  const group = [...root.querySelectorAll('details')].find(
    (item) => item.querySelector('summary')?.textContent === label,
  );
  if (group === undefined) throw new Error(`no group ${label}`);
  return group;
}

/** The container (group or fieldset) at a segment path. */
function containerAt(
  root: HTMLElement,
  path: readonly (string | number)[],
): HTMLElement {
  const found = [...root.querySelectorAll<HTMLElement>('[data-path]')].find(
    (item) => item.getAttribute('data-path') === JSON.stringify(path),
  );
  if (found === null || found === undefined)
    throw new Error(`no container at ${JSON.stringify(path)}`);
  return found;
}

/** Closes a group as the user does: the browser changes `open` and sends `toggle`. */
function collapse(group: HTMLDetailsElement): void {
  group.open = false;
  group.dispatchEvent(new Event('toggle'));
}

describe('reveal', () => {
  it('opens a group in a block in a list, scrolls to its field and focuses it', async () => {
    const { root, session } = await formOf('pages/one');
    const group = groupOf(root, 'Meta');
    collapse(group);
    await settled();
    expect(group.open).toBe(false);
    const field = root.querySelector<HTMLElement>('#field-blocks-0-meta-title');
    placeBelow(field);
    session.expand.reveal(['blocks', 0, 'meta', 'title'], 'form');
    await settled();
    expect(group.open).toBe(true);
    expect(document.activeElement).toBe(field);
    expect(document.documentElement.scrollTop).toBeCloseTo(
      landedAt(5000, 40),
      1,
    );
    expect(session.expand.entryOf(['blocks']).value.open).toBe(true);
    expect(session.expand.entryOf(['blocks', 0]).value.open).toBe(true);
    expect(session.expand.entryOf(['blocks', 0, 'meta']).value.open).toBe(true);
    expect(session.expand.request.value).toBeUndefined();
  });

  it('gives the focus to the field a reveal named when the form is drawn, and never to the heading', async () => {
    const session = createDocumentSession({
      fetchImpl: pagesFetch(),
      store: createDraftStore(),
      changed: vi.fn(),
    });
    await session.open('pages/one');
    session.expand.reveal(['blocks', 0, 'meta', 'title'], 'form');
    const focused: string[] = [];
    const onFocus = (event: FocusEvent): void => {
      const target = event.target as HTMLElement;
      focused.push(
        target.hasAttribute('data-document-heading') ? 'heading' : target.id,
      );
    };
    document.addEventListener('focusin', onFocus);
    const root = document.createElement('div');
    document.body.append(root);
    roots.push(root);
    await act(() => {
      render(
        <DocumentForm
          session={session}
          errors={[]}
          previewOrigin={undefined}
          services={SERVICES}
          strings={en}
        />,
        root,
      );
    });
    await settled();
    document.removeEventListener('focusin', onFocus);
    expect(focused).toStrictEqual(['field-blocks-0-meta-title']);
  });

  it('gives the focus to the heading when the field a reveal named is not in the form', async () => {
    const session = createDocumentSession({
      fetchImpl: pagesFetch(),
      store: createDraftStore(),
      changed: vi.fn(),
    });
    await session.open('pages/one');
    session.expand.reveal(['nothing', 'here'], 'form');
    const root = document.createElement('div');
    document.body.append(root);
    roots.push(root);
    await act(() => {
      render(
        <DocumentForm
          session={session}
          errors={[]}
          previewOrigin={undefined}
          services={SERVICES}
          strings={en}
        />,
        root,
      );
    });
    await settled();
    expect(document.activeElement).toBe(
      root.querySelector('[data-document-heading]'),
    );
  });

  it('gives the focus to the heading of a document opened with no field to reveal', async () => {
    const { root } = await formOf('pages/one');
    await settled();
    expect(document.activeElement).toBe(
      root.querySelector('[data-document-heading]'),
    );
  });

  it('does not owe the heading of one open to the next when something else answered that reveal', async () => {
    const session = createDocumentSession({
      fetchImpl: pagesFetch(),
      store: createDraftStore(),
      changed: vi.fn(),
    });
    await session.open('pages/one');
    session.expand.reveal(['nothing', 'here'], 'form');
    const root = document.createElement('div');
    document.body.append(root);
    roots.push(root);
    // Drawn outside act, so its effects wait: the reveal is answered by something else before they run, and the heading
    // it was owed is never given.
    render(
      <DocumentForm
        session={session}
        errors={[]}
        previewOrigin={undefined}
        services={SERVICES}
        strings={en}
      />,
      root,
    );
    const request = session.expand.request.peek();
    if (request === undefined) throw new Error('no request');
    session.expand.answered(request);
    await settled();
    await act(() => session.open('pages/two'));
    await settled();
    const field = root.querySelector<HTMLElement>('#field-blocks-0-meta-title');
    field?.focus();
    session.expand.reveal(['nothing', 'here'], 'form');
    await settled();
    expect(field).not.toBeNull();
    expect(document.activeElement).toBe(field);
  });

  it('focuses the first control inside a container it is asked to reveal', async () => {
    const { root, session } = await formOf('pages/one');
    collapse(groupOf(root, 'Meta'));
    session.expand.reveal(['blocks', 0, 'meta'], 'form');
    await settled();
    expect(groupOf(root, 'Meta').open).toBe(true);
    expect(document.activeElement?.id).toBe('field-blocks-0-meta-title');
  });

  it('works for keys with a dot and a hyphen, apart from the keys of their parts', async () => {
    const { root, session } = await formOf('pages/one');
    collapse(groupOf(root, 'A.b'));
    collapse(groupOf(root, 'A'));
    session.expand.reveal(['a.b', 'c-d'], 'form');
    await settled();
    expect(groupOf(root, 'A.b').open).toBe(true);
    expect(groupOf(root, 'A').open).toBe(false);
    expect(document.activeElement?.id).toBe('field-a.b-c%2Dd');
    session.expand.reveal(['a', 'b'], 'form');
    await settled();
    expect(groupOf(root, 'A').open).toBe(true);
    expect(document.activeElement?.id).toBe('field-a-b');
  });

  it('opens a group under a refused key, whose controls are read-only', async () => {
    const { root, session } = await formOf('pages/one');
    collapse(groupOf(root, 'Constructor'));
    session.expand.reveal(['constructor', 'label'], 'form');
    await settled();
    expect(groupOf(root, 'Constructor').open).toBe(true);
    expect(session.expand.request.value).toBeUndefined();
  });

  it('asks for nothing when the field is not on the page', async () => {
    const { session } = await formOf('pages/one');
    const before = document.activeElement;
    session.expand.reveal(['blocks', 7, 'meta', 'title'], 'form');
    await settled();
    expect(document.activeElement).toBe(before);
    expect(session.expand.request.value).toBeUndefined();
  });
});

describe('the open state of the form', () => {
  it('keeps a collapse across renders of the form', async () => {
    const { root, show } = await formOf('pages/one');
    collapse(groupOf(root, 'Meta'));
    await settled();
    show();
    await settled();
    show([]);
    expect(groupOf(root, 'Meta').open).toBe(false);
    expect(groupOf(root, 'A').open).toBe(true);
  });

  it('keeps a collapse when a field is edited', async () => {
    const { root, session } = await formOf('pages/one');
    collapse(groupOf(root, 'A'));
    session.write(['a.b', 'c-d'], 'changed');
    await settled();
    expect(groupOf(root, 'A').open).toBe(false);
  });

  it('opens the group a 422 names through the shared state', async () => {
    const { root, session, show } = await formOf('pages/one');
    collapse(groupOf(root, 'Meta'));
    show([
      {
        key: 'pages/one',
        path: ['blocks', 0, 'meta', 'title'],
        message: 'Too short',
      },
    ]);
    expect(groupOf(root, 'Meta').open).toBe(true);
    await settled();
    expect(session.expand.entryOf(['blocks', 0, 'meta']).value.open).toBe(true);
    expect(session.expand.entryOf(['blocks']).value.open).toBe(true);
  });

  it('starts again when another document opens', async () => {
    const { root, session } = await formOf('pages/one');
    collapse(groupOf(root, 'Meta'));
    await settled();
    expect(session.expand.entryOf(['blocks', 0, 'meta']).value.open).toBe(
      false,
    );
    await session.open('pages/two');
    await settled();
    expect(groupOf(root, 'Meta').open).toBe(true);
    expect(session.expand.entryOf(['blocks', 0, 'meta']).value.open).toBe(true);
  });

  it('keeps the state when the same document is opened again', async () => {
    const { root, session } = await formOf('pages/one');
    collapse(groupOf(root, 'Meta'));
    await settled();
    await session.open('pages/one');
    await settled();
    expect(groupOf(root, 'Meta').open).toBe(false);
  });
});

describe('where reveal puts the focus', () => {
  it('focuses the json that stands in for a group, a block or a document for its path and a nested path', async () => {
    const { root, session } = await formOf('pages/odd');
    session.expand.reveal(['hero'], 'form');
    await settled();
    expect(document.activeElement?.id).toBe('field-hero');
    expect(document.activeElement).toBe(
      root.querySelector('textarea#field-hero'),
    );
    (document.activeElement as HTMLElement | null)?.blur();
    expect(document.activeElement).not.toBe(
      root.querySelector('textarea#field-hero'),
    );
    session.expand.reveal(['hero', 'title'], 'form');
    await settled();
    expect(document.activeElement).toBe(
      root.querySelector('textarea#field-hero'),
    );
  });

  it('focuses a nested json stand-in for a deeper path', async () => {
    const { root, session } = await formOf('docs/broken');
    session.expand.reveal(['box', 'hero', 'type'], 'form');
    await settled();
    expect(document.activeElement?.id).toBe('field-box-hero');
    expect(document.activeElement).toBe(
      root.querySelector('textarea#field-box-hero'),
    );
  });

  it('gives the Markdown body a request of its own, apart from a key named body', async () => {
    const { session } = await formOf('pages/md');
    session.expand.revealBody('form');
    await settled();
    expect(document.activeElement?.id).toBe('body-field');
    session.expand.reveal(['data', 'body'], 'form');
    await settled();
    expect(document.activeElement?.id).toBe('field-body');
    session.expand.reveal(['data', '#body'], 'form');
    await settled();
    expect(document.activeElement?.id).toBe('field-%23body');
    session.expand.reveal(['body'], 'form');
    await settled();
    expect(document.activeElement?.id).toBe('body-field');
    session.expand.revealBody('form');
    await settled();
    expect(document.activeElement?.id).toBe('body-field');
  });

  it('keeps JSON reveal paths for a top-level title and a group data.title', async () => {
    const { root, session } = await formOf('docs/json');
    const top = root.querySelector<HTMLElement>('#field-title');
    const front = root.querySelector<HTMLElement>('#field-data-title');
    if (top === null || front === null) throw new Error('missing fields');
    session.expand.reveal(['title'], 'form');
    await settled();
    expect(document.activeElement).toBe(top);
    expect(document.activeElement?.id).toBe('field-title');
    session.expand.reveal(['data', 'title'], 'form');
    await settled();
    expect(document.activeElement).toBe(front);
    expect(document.activeElement?.id).toBe('field-data-title');
  });

  it('reveals a Markdown top-level title and a frontmatter group data.title by their draft paths', async () => {
    const { root, session } = await formOf('docs/md');
    const top = root.querySelector<HTMLElement>('#field-title');
    const front = root.querySelector<HTMLElement>('#field-data-title');
    if (top === null || front === null) throw new Error('missing fields');
    expect(top.getAttribute('id')).not.toBe(front.getAttribute('id'));
    session.expand.reveal(['data', 'title'], 'form');
    await settled();
    expect(document.activeElement).toBe(top);
    expect(document.activeElement?.id).toBe('field-title');

    const group = containerAt(root, ['data', 'data']) as HTMLDetailsElement;
    collapse(group);
    await settled();
    expect(group.open).toBe(false);
    session.expand.reveal(['data', 'data', 'title'], 'form');
    await settled();
    expect(group.open).toBe(true);
    expect(document.activeElement).toBe(front);
    expect(document.activeElement?.id).toBe('field-data-title');

    collapse(group);
    await settled();
    session.expand.reveal(['data', 'data'], 'form');
    await settled();
    expect(group.open).toBe(true);
    expect(document.activeElement).toBe(front);
  });

  it('keeps a Markdown frontmatter group state at its draft path across renders and re-open', async () => {
    const { root, session, show } = await formOf('docs/md');
    const group = containerAt(root, ['data', 'data']) as HTMLDetailsElement;
    collapse(group);
    await settled();
    expect(session.expand.entryOf(['data', 'data']).value.open).toBe(false);
    show();
    await settled();
    expect(containerAt(root, ['data', 'data']).hasAttribute('open')).toBe(
      false,
    );
    await session.open('docs/md');
    await settled();
    expect(containerAt(root, ['data', 'data']).hasAttribute('open')).toBe(
      false,
    );
    expect(session.expand.entryOf(['data', 'data']).value.open).toBe(false);
  });

  it('keeps a Markdown list row group state at its draft path when the list changes', async () => {
    const { root, session } = await formOf('docs/md');
    const group = containerAt(root, ['data', 'cards', 0, 'meta']);
    collapse(group as HTMLDetailsElement);
    await settled();
    expect(
      session.expand.entryOf(['data', 'cards', 0, 'meta']).value.open,
    ).toBe(false);
    session.expand.reveal(['data', 'cards', 0, 'meta', 'note'], 'form');
    await settled();
    expect(group.hasAttribute('open')).toBe(true);
    expect(document.activeElement?.id).toBe('field-cards-0-meta-note');
  });

  it('skips a control inside a group that is closed, and takes the next one', async () => {
    const { root, session } = await formOf('pages/one');
    collapse(containerAt(root, ['outer', 'inner']) as HTMLDetailsElement);
    session.expand.reveal(['outer'], 'form');
    await settled();
    expect(containerAt(root, ['outer', 'inner']).hasAttribute('open')).toBe(
      false,
    );
    expect(document.activeElement).toBe(
      containerAt(root, ['outer', 'inner']).querySelector('summary'),
    );
  });

  it('does not fall back to the field with the empty key for a path that is not on the page', async () => {
    const { session } = await formOf('pages/one');
    const before = document.activeElement;
    session.expand.reveal(['missing', 'child'], 'form');
    await settled();
    expect(document.activeElement).toBe(before);
    session.expand.reveal([], 'form');
    await settled();
    expect(document.activeElement).toBe(before);
    session.expand.reveal([''], 'form');
    await settled();
    expect(document.activeElement?.id).toBe('field-');
  });

  it('scrolls to a disabled field and focuses the first control of its group that can take it', async () => {
    const { root, session } = await formOf('pages/one');
    placeBelow(root.querySelector('#field-mixed-toString'));
    session.expand.reveal(['mixed', 'toString'], 'form');
    await settled();
    expect(document.documentElement.scrollTop).toBeCloseTo(
      landedAt(5000, 40),
      1,
    );
    expect(document.activeElement?.id).toBe('field-mixed-ok');
  });

  it('brings the add button of a long list of closed rows into view, not the top of the list', async () => {
    const { root, session } = await formOf('pages/one');
    session.expand.reveal(['things'], 'page');
    await settled();
    const button = document.activeElement as HTMLElement;
    expect(button.tagName).toBe('BUTTON');
    expect(button.closest('.list-row')).toBeNull();
    const list = cardOf(button);
    expect(list).toBe(containerAt(root, ['things']));
    document.documentElement.scrollTop = 0;
    measured(list, 2000, 3040);
    measured(button, 5000, 40);
    session.expand.reveal(['things'], 'page');
    await settled();
    expect(document.documentElement.scrollTop).toBeCloseTo(
      landedAt(5000, 40),
      1,
    );
  });

  it('skips a disabled control and takes the first one that can be used', async () => {
    const { session } = await formOf('pages/one');
    session.expand.reveal(['mixed'], 'form');
    await settled();
    expect(document.activeElement?.id).toBe('field-mixed-ok');
  });

  it('takes the summary of a group that has no control to use', async () => {
    const { root, session } = await formOf('pages/one');
    session.expand.reveal(['constructor'], 'form');
    await settled();
    expect(document.activeElement).toBe(
      containerAt(root, ['constructor']).querySelector('summary'),
    );
  });

  it('takes the Add button of a list that has no row', async () => {
    const { root, session } = await formOf('pages/one');
    session.expand.reveal(['empty'], 'form');
    await settled();
    expect(document.activeElement).toBe(
      containerAt(root, ['empty']).querySelector('button'),
    );
    expect(document.activeElement?.textContent).toBe('Add to Empty');
  });
});

describe('the request of a reveal', () => {
  it('acts on the newest of two requests made together', async () => {
    const { session } = await formOf('pages/one');
    session.expand.reveal(['a', 'b'], 'form');
    session.expand.reveal(['a.b', 'c-d'], 'form');
    await settled();
    expect(document.activeElement?.id).toBe('field-a.b-c%2Dd');
  });

  it('does nothing for a request that another document has reset', async () => {
    const { session } = await formOf('pages/one');
    const before = document.activeElement;
    session.expand.reveal(['a', 'b'], 'form');
    await session.open('pages/two');
    await settled();
    expect(document.activeElement).toBe(before);
    expect(session.expand.request.value).toBeUndefined();
  });

  it('looks in its own form when two are on the page', async () => {
    const first = await formOf('pages/one');
    const second = await formOf('pages/one');
    second.session.expand.reveal(['a', 'b'], 'form');
    await settled();
    expect(second.root.contains(document.activeElement)).toBe(true);
    first.session.expand.reveal(['a', 'b'], 'form');
    await settled();
    expect(first.root.contains(document.activeElement)).toBe(true);
  });

  it('moves the focus without a second scroll', async () => {
    const { session } = await formOf('pages/one');
    const focus = vi.spyOn(HTMLElement.prototype, 'focus');
    session.expand.reveal(['a', 'b'], 'form');
    await settled();
    expect(focus).toHaveBeenCalledWith({ preventScroll: true });
    focus.mockRestore();
  });
});

describe('the state of list rows', () => {
  /** The three rows' groups, by the row's index now. */
  const groupOfRow = (root: HTMLElement, row: number) =>
    containerAt(root, ['things', row, 'g']) as HTMLDetailsElement;
  const buttonOf = (root: HTMLElement, label: string) => {
    const button = containerAt(root, [
      'things',
    ]).querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`);
    if (button === null) throw new Error(`no button ${label}`);
    return button;
  };

  it('keeps a collapse with its row when the row moves', async () => {
    const { root } = await formOf('pages/one');
    collapse(groupOfRow(root, 1));
    buttonOf(root, 'Move item 2 up').click();
    await settled();
    expect(groupOfRow(root, 0).open).toBe(false);
    expect(groupOfRow(root, 1).open).toBe(true);
    expect(groupOfRow(root, 2).open).toBe(true);
  });

  it("does not give a removed row's collapse to the row after it, or to a row added later", async () => {
    const { root } = await formOf('pages/one');
    collapse(groupOfRow(root, 0));
    buttonOf(root, 'Remove item 1').click();
    await settled();
    expect(groupOfRow(root, 0).open).toBe(true);
    expect(groupOfRow(root, 1).open).toBe(true);
    const add = [
      ...containerAt(root, ['things']).querySelectorAll('button'),
    ].filter((item) => item.textContent === 'Add to Things');
    add[add.length - 1]?.click();
    await settled();
    expect(groupOfRow(root, 2).open).toBe(true);
    expect(groupOfRow(root, 0).open).toBe(true);
  });
});

const NOTES_SCHEMA = {
  type: 'object',
  properties: {
    items: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          body: { type: 'string' },
          title: { type: 'string' },
        },
      },
    },
  },
};

/** A document whose one row holds a text of two lines, which the form shows as a growing text area. */
function notesFetch(): FetchLike {
  return async (url) => {
    if (url === '/api/schema')
      return Response.json({
        collections: [{ name: 'notes', schema: NOTES_SCHEMA }],
      });
    const key = decodeURIComponent(url.split('key=')[1] ?? '');
    return Response.json({
      key,
      file: `src/content/${key}.json`,
      format: 'json',
      editable: true,
      buildTime: false,
      revision: `r-${key}`,
      value: { items: [{ body: 'First line\nSecond line', title: 'T' }] },
    });
  };
}

describe('the height of a text area that a reveal opens', () => {
  beforeEach(() => {
    // A text area in a closed row has no width and keeps the height it was drawn with. Once its row is open it has a width,
    // and its text takes 200 px.
    Object.defineProperty(HTMLTextAreaElement.prototype, 'clientWidth', {
      configurable: true,
      get(this: HTMLTextAreaElement) {
        return this.closest('[hidden]') === null ? 300 : 0;
      },
    });
    Object.defineProperty(HTMLTextAreaElement.prototype, 'scrollHeight', {
      configurable: true,
      get(this: HTMLTextAreaElement) {
        return this.closest('[hidden]') === null ? 200 : 36;
      },
    });
    // No frame is ever run in this test: a height that the reveal sets must be set before any frame would run.
    vi.stubGlobal('requestAnimationFrame', () => 0);
    vi.stubGlobal('cancelAnimationFrame', () => undefined);
  });
  afterEach(() => {
    Reflect.deleteProperty(HTMLTextAreaElement.prototype, 'clientWidth');
    Reflect.deleteProperty(HTMLTextAreaElement.prototype, 'scrollHeight');
    vi.unstubAllGlobals();
  });

  it('is fitted to its text by the reveal that opens its row', async () => {
    const { root, session } = await formOf('notes/one', notesFetch());
    const area = root.querySelector<HTMLTextAreaElement>('#field-items-0-body');
    if (area === null) throw new Error('no text area');
    expect(area.closest('[hidden]')).not.toBeNull();
    expect(area.style.height).toBe('36px');
    session.expand.reveal(['items', 0, 'title'], 'form');
    await settled();
    expect(area.closest('[hidden]')).toBeNull();
    expect(area.style.height).toBe('200px');
  });
});
