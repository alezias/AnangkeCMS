// @vitest-environment happy-dom
// The notice on the form of a document that another tab writes while this tab holds it dirty: shown for the open
// document when it is flagged, and not for another document.
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { describe, expect, it } from 'vitest';
import type { FetchLike } from '../api/api.ts';
import { createDocumentSession } from '../model/document-session.ts';
import { createDraftStore, type DraftStore } from '../model/draft-store.ts';
import { createOtherTabEdits } from '../model/other-tab-edits.ts';
import { en } from '../strings/en.ts';
import { DocumentForm } from './document-form.tsx';
import type { FieldServices } from './fields/field-props.ts';

const SCHEMA = {
  type: 'object',
  properties: { title: { type: 'string' } },
};

/** A fake fetch: one collection, and any document of it, with the title 'Title'. */
const fakeFetch: FetchLike = async (url) => {
  if (url === '/api/schema')
    return Response.json({ collections: [{ name: 'blog', schema: SCHEMA }] });
  const key = decodeURIComponent(url.split('key=')[1] ?? '');
  return Response.json({
    key,
    format: 'json',
    editable: true,
    revision: 'r1',
    buildTime: false,
    value: { title: 'Title' },
  });
};

const SERVICES: FieldServices = {
  uploadImage: () =>
    Promise.resolve({
      ok: false,
      failure: { kind: 'network', status: 0, text: 'no server' },
    }),
  listPublicImages: () => Promise.reject(new Error('not used')),
  listCollection: () =>
    Promise.resolve({
      ok: false,
      failure: { kind: 'network', status: 0, text: 'no server' },
    }),
};

/** A storage event as another tab's write makes it. Node has no StorageEvent, so the key is set on a plain Event. */
function storageEvent(key: string): Event {
  return Object.assign(new Event('storage'), { key });
}

/** A form of 'blog/a', open and clean, with the other-tab flags of this tab on the same target. Built per test. */
async function formOf() {
  const store: DraftStore = createDraftStore();
  const session = createDocumentSession({
    fetchImpl: fakeFetch,
    store,
    changed: () => {},
  });
  await session.open('blog/a');
  const target = new EventTarget();
  const otherTab = createOtherTabEdits({
    site: 'acme',
    target,
    dirtyKeys: store.dirtyKeysChanged(),
  });
  const root = document.createElement('div');
  render(
    <DocumentForm
      session={session}
      errors={[]}
      previewOrigin={undefined}
      services={SERVICES}
      strings={en}
      otherTab={otherTab}
    />,
    root,
  );
  return { root, store, target };
}

/** The notice of the form, when it is shown: the one status line. */
function noticeOf(root: HTMLElement): string | null | undefined {
  return root.querySelector('[role="status"]')?.textContent;
}

describe('DocumentForm: the other-tab notice', () => {
  it('shows the notice when another tab writes the open document that this tab holds dirty', async () => {
    const { root, store, target } = await formOf();
    await act(() => {
      store.set('blog/a', ['title'], 'Edited here');
    });
    await act(() => {
      target.dispatchEvent(storageEvent('avc:v1:acme:blog/a'));
    });
    expect(noticeOf(root)).toBe(en.editedInAnotherTab);
  });

  it('shows no notice when another tab writes the open document that this tab holds clean', async () => {
    const { root, target } = await formOf();
    await act(() => {
      target.dispatchEvent(storageEvent('avc:v1:acme:blog/a'));
    });
    expect(noticeOf(root)).toBeUndefined();
  });

  it('shows no notice for another open document that another tab writes', async () => {
    const { root, store, target } = await formOf();
    await act(() => {
      store.open('blog/b', { revision: 'r2', value: { title: 'Other' } });
      store.set('blog/b', ['title'], 'Edited elsewhere');
    });
    await act(() => {
      target.dispatchEvent(storageEvent('avc:v1:acme:blog/b'));
    });
    expect(noticeOf(root)).toBeUndefined();
  });

  it('drops the notice when this tab saves its copy of the document', async () => {
    const { root, store, target } = await formOf();
    await act(() => {
      store.set('blog/a', ['title'], 'Edited here');
    });
    await act(() => {
      target.dispatchEvent(storageEvent('avc:v1:acme:blog/a'));
    });
    expect(noticeOf(root)).toBe(en.editedInAnotherTab);
    await act(() => {
      store.saved('blog/a', 'r2', { title: 'Edited here' });
    });
    expect(noticeOf(root)).toBeUndefined();
  });
});
