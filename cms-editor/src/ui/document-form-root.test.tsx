// @vitest-environment happy-dom
// The form of a document whose collection's root is a union: each document shows the fields of the branch its value names,
// the discriminator is not shown, a save keeps it, and a value that names no branch is one JSON field with the note that says so.
import { render } from 'preact';
import { describe, expect, it, vi } from 'vitest';
import type { FetchLike } from '../api/api.ts';
import { createDocumentSession } from '../model/document-session.ts';
import { createDraftStore } from '../model/draft-store.ts';
import { en } from '../strings/en.ts';
import { DocumentForm } from './document-form.tsx';
import type { FieldServices } from './fields/field-props.ts';

const SCHEMA = {
  oneOf: [
    {
      type: 'object',
      properties: {
        template: { type: 'string', const: 'home' },
        title: { type: 'string' },
        hero: {
          type: 'object',
          properties: { heading: { type: 'string' } },
        },
      },
      required: ['template', 'title'],
    },
    {
      type: 'object',
      properties: {
        template: { type: 'string', const: 'about' },
        count: { type: 'number' },
      },
      required: ['template', 'count'],
    },
  ],
  cmsDiscriminator: 'template',
};

const DOCUMENTS: Record<string, unknown> = {
  'pages/home': {
    key: 'pages/home',
    format: 'yaml',
    editable: true,
    revision: 'r1',
    buildTime: false,
    value: { template: 'home', title: 'Hi', hero: { heading: 'Big' } },
  },
  'pages/about': {
    key: 'pages/about',
    format: 'yaml',
    editable: true,
    revision: 'r2',
    buildTime: false,
    value: { template: 'about', count: 2 },
  },
  'pages/unnamed': {
    key: 'pages/unnamed',
    format: 'yaml',
    editable: true,
    revision: 'r3',
    buildTime: false,
    value: { template: 'nope', title: 'Hi' },
  },
};

function fakeFetch(): FetchLike {
  return async (url) => {
    if (url === '/api/schema')
      return Response.json({
        collections: [{ name: 'pages', schema: SCHEMA }],
      });
    const doc = DOCUMENTS[decodeURIComponent(url.split('key=')[1] ?? '')];
    return doc === undefined
      ? Response.json(
          { error: 'unknown-document', message: 'No' },
          { status: 404 },
        )
      : Response.json(doc);
  };
}

function servicesStub(): FieldServices {
  const failure = {
    ok: false as const,
    failure: { kind: 'network' as const, status: 0, text: 'no server' },
  };
  return {
    uploadImage: () => Promise.resolve(failure),
    listPublicImages: () => Promise.reject(new Error('not used')),
    listCollection: () => Promise.resolve(failure),
  };
}

/** A form of an opened document, rendered into a detached element. */
async function formOf(key: string) {
  const store = createDraftStore();
  const session = createDocumentSession({
    fetchImpl: fakeFetch(),
    store,
    changed: vi.fn(),
  });
  await session.open(key);
  const root = document.createElement('div');
  render(
    <DocumentForm
      session={session}
      errors={[]}
      previewOrigin={undefined}
      services={servicesStub()}
      strings={en}
    />,
    root,
  );
  return { root, session };
}

/** The labels of the fields the form shows, in order. */
function labelsOf(root: HTMLElement): string[] {
  return [...root.querySelectorAll<HTMLElement>('.label')].map(
    (label) => label.firstChild?.textContent ?? '',
  );
}

/** Lets Preact render what the last change put on the page. */
const settled = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('DocumentForm: a document whose collection has a root union', () => {
  it('shows the fields of the branch its value names, and not the discriminator', async () => {
    const { root } = await formOf('pages/home');
    expect(labelsOf(root)).toStrictEqual(['Title', 'Heading']);
    expect(root.querySelector('.note')).toBeNull();
    expect(root.querySelector('[role="note"]')).toBeNull();
  });

  it('shows a different form for a document of another type', async () => {
    const { root } = await formOf('pages/about');
    expect(labelsOf(root)).toStrictEqual(['Count']);
  });

  it('keeps the discriminator when a field is changed', async () => {
    const { root, session } = await formOf('pages/home');
    const title = root.querySelector<HTMLInputElement>('input[id$="-title"]');
    if (title === null) throw new Error('no title input');
    title.value = 'Edited';
    title.dispatchEvent(new Event('input'));
    await settled();
    expect(session.value.value).toStrictEqual({
      template: 'home',
      title: 'Edited',
      hero: { heading: 'Big' },
    });
  });

  it('shows the one JSON field and the note when its value names no type', async () => {
    const { root } = await formOf('pages/unnamed');
    expect(root.querySelector('[role="note"]')?.textContent).toBe(
      en.rootFallbackNote('template'),
    );
    expect(labelsOf(root)).toStrictEqual(['Document']);
    expect(root.querySelectorAll('textarea').length).toBe(1);
  });
});
