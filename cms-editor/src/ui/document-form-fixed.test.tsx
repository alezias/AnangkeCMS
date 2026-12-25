// @vitest-environment happy-dom
import { render } from 'preact';
import { describe, expect, it, vi } from 'vitest';
import type { FetchLike } from '../api/api.ts';
import { createDocumentSession } from '../model/document-session.ts';
import { createDraftStore } from '../model/draft-store.ts';
import { en } from '../strings/en.ts';
import { DocumentForm } from './document-form.tsx';
import type { FieldServices } from './fields/field-props.ts';

const failure = {
  ok: false as const,
  failure: { kind: 'network' as const, status: 0, text: 'no server' },
};
const services: FieldServices = {
  uploadImage: () => Promise.resolve(failure),
  listPublicImages: () => Promise.reject(new Error('not used')),
  listCollection: () => Promise.resolve(failure),
};

/** A fetch whose `pages` collection is fixed and whose `blog` collection is not; both hold a saved document. */
const fetchImpl: FetchLike = async (url) => {
  if (url === '/api/schema')
    return Response.json({
      collections: ['pages', 'blog'].map((name) => ({
        name,
        loader: { kind: 'glob', pattern: '**/*.json' },
        ...(name === 'pages' ? { fixed: true } : {}),
        schema: { type: 'object', properties: { title: { type: 'string' } } },
      })),
    });
  const key = decodeURIComponent(url.split('key=')[1] ?? '');
  return Response.json({
    key,
    format: 'json',
    editable: true,
    revision: 'r1',
    buildTime: false,
    value: { title: 'T' },
  });
};

async function formOf(key: string) {
  const session = createDocumentSession({
    fetchImpl,
    store: createDraftStore(),
    changed: vi.fn(),
  });
  await session.open(key);
  const root = document.createElement('div');
  render(
    <DocumentForm
      session={session}
      errors={[]}
      previewOrigin={undefined}
      services={services}
      strings={en}
      onRemove={vi.fn()}
    />,
    root,
  );
  return root;
}

describe('the form of a document in a fixed collection', () => {
  it('says why it has no Delete, keeps the field editable, and offers no Delete', async () => {
    const root = await formOf('pages/home');
    expect(
      [...root.querySelectorAll('p[role="note"]')].map((n) => n.textContent),
    ).toStrictEqual([en.fixedDocumentNote]);
    expect(root.querySelector('.form-delete')).toBeNull();
    const field = root.querySelector('input[type="text"]');
    // The note is at the end, where Delete is for the other documents.
    const note = root.querySelector('p[role="note"]');
    expect(note === null ? 0 : field?.compareDocumentPosition(note)).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );
    expect((field as HTMLInputElement).disabled).toBe(false);
  });

  it('has no such note, and has Delete, for a document of another collection', async () => {
    const root = await formOf('blog/a');
    expect(root.querySelector('p[role="note"]')).toBeNull();
    expect(root.querySelectorAll('.form-delete')).toHaveLength(1);
  });
});
