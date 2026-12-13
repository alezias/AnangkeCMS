// @vitest-environment happy-dom
// The shared open state of the form's containers, and `reveal` (3.11a): it opens every container above a field, scrolls to the
// field and focuses its first control; a collapse survives a re-render and ends when another document opens.
import { render } from 'preact';
import { act } from 'preact/test-utils';
import type { FieldError } from 'preview-protocol';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { FetchLike } from '../api/api.ts';
import { createDocumentSession } from '../model/document-session.ts';
import { createDraftStore } from '../model/draft-store.ts';
import { en } from '../strings/en.ts';
import { DocumentForm } from './document-form.tsx';
import type { FieldServices } from './fields/field-props.ts';

const SERVICES: FieldServices = {
  uploadImage: () => Promise.reject(new Error('not used')),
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
  },
};

const VALUES: Record<string, unknown> = {
  'pages/one': {
    blocks: [{ type: 'text', meta: { title: 'T' } }],
    'a.b': { 'c-d': 'x' },
    a: { b: 'y' },
    constructor: { label: 'l' },
  },
  'pages/two': {
    blocks: [{ type: 'text', meta: { title: 'U' } }],
    'a.b': { 'c-d': 'x' },
    a: { b: 'y' },
    constructor: { label: 'l' },
  },
};

function pagesFetch(): FetchLike {
  return async (url) => {
    if (url === '/api/schema')
      return Response.json({
        collections: [{ name: 'pages', schema: SCHEMA }],
      });
    const key = decodeURIComponent(url.split('key=')[1] ?? '');
    return Response.json({
      key,
      file: `src/content/${key}.json`,
      format: 'json',
      editable: true,
      buildTime: false,
      revision: `r-${key}`,
      value: VALUES[key],
    });
  };
}

const roots: HTMLElement[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) {
    render(null, root);
    root.remove();
  }
});

/** Lets Preact render what the last change put on the page, and run the effects of that render. */
const settled = () =>
  act(() => new Promise<void>((resolve) => setTimeout(resolve, 0)));

/** A form of the opened document, on the page (a focus needs the element to be in it). */
async function formOf(key: string) {
  const session = createDocumentSession({
    fetchImpl: pagesFetch(),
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

/** Closes a group as the user does: the browser changes `open` and sends `toggle`. */
function collapse(group: HTMLDetailsElement): void {
  group.open = false;
  group.dispatchEvent(new Event('toggle'));
}

describe('reveal (3.11a)', () => {
  it('opens a group in a block in a list, scrolls to its field and focuses it', async () => {
    const { root, session } = await formOf('pages/one');
    const group = groupOf(root, 'Meta');
    collapse(group);
    await settled();
    expect(group.open).toBe(false);
    const field = root.querySelector<HTMLElement>('#field-blocks-0-meta-title');
    const scroll = vi.fn();
    if (field !== null) field.scrollIntoView = scroll;
    session.expand.reveal(['blocks', 0, 'meta', 'title']);
    await settled();
    expect(group.open).toBe(true);
    expect(document.activeElement).toBe(field);
    expect(scroll).toHaveBeenCalledOnce();
    expect(session.expand.entryOf(['blocks']).value.open).toBe(true);
    expect(session.expand.entryOf(['blocks', 0]).value.open).toBe(true);
    expect(session.expand.entryOf(['blocks', 0, 'meta']).value.open).toBe(true);
    expect(session.expand.request.value).toBeUndefined();
  });

  it('focuses the first control inside a container it is asked to reveal', async () => {
    const { root, session } = await formOf('pages/one');
    collapse(groupOf(root, 'Meta'));
    session.expand.reveal(['blocks', 0, 'meta']);
    await settled();
    expect(groupOf(root, 'Meta').open).toBe(true);
    expect(document.activeElement?.id).toBe('field-blocks-0-meta-title');
  });

  it('works for keys with a dot and a hyphen, apart from the keys of their parts', async () => {
    const { root, session } = await formOf('pages/one');
    collapse(groupOf(root, 'A.b'));
    collapse(groupOf(root, 'A'));
    session.expand.reveal(['a.b', 'c-d']);
    await settled();
    expect(groupOf(root, 'A.b').open).toBe(true);
    expect(groupOf(root, 'A').open).toBe(false);
    expect(document.activeElement?.id).toBe('field-a.b-c%2Dd');
    session.expand.reveal(['a', 'b']);
    await settled();
    expect(groupOf(root, 'A').open).toBe(true);
    expect(document.activeElement?.id).toBe('field-a-b');
  });

  it('opens a group under a refused key, whose controls are read-only', async () => {
    const { root, session } = await formOf('pages/one');
    collapse(groupOf(root, 'Constructor'));
    session.expand.reveal(['constructor', 'label']);
    await settled();
    expect(groupOf(root, 'Constructor').open).toBe(true);
    expect(session.expand.request.value).toBeUndefined();
  });

  it('asks for nothing when the field is not on the page', async () => {
    const { root, session } = await formOf('pages/one');
    const before = document.activeElement;
    session.expand.reveal(['blocks', 7, 'meta', 'title']);
    await settled();
    expect(document.activeElement).toBe(before);
    expect(session.expand.request.value).toBeUndefined();
    expect(root.querySelectorAll('details')).toHaveLength(4);
  });
});

describe('the open state of the form (3.11a)', () => {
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
