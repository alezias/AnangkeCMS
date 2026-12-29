// @vitest-environment happy-dom
// The Clear button of the image fields, through the form, the session and the draft: what it writes, and that a key it
// takes away stays away in the stored draft, after a reload, in the overlay the preview renders, and in the check for a
// document changed back.
import type { MediaBody } from 'cms-contract';
import { render } from 'preact';
import { describe, expect, it } from 'vitest';
import type { FetchLike } from '../api/api.ts';
import { createDocumentSession } from '../model/document-session.ts';
import { createDraftStore } from '../model/draft-store.ts';
import { mergeOverlay } from '../model/overlay.ts';
import {
  createDraftPersister,
  persistDraftOf,
  readStoredDrafts,
} from '../model/persist.ts';
import { en } from '../strings/en.ts';
import { DocumentForm } from './document-form.tsx';
import type { FieldServices } from './fields/field-props.ts';

// An upload is staged under its content hash, and saved under the first 16 characters of it.
const HASH = '0123456789abcdef'.repeat(4);
const STAGED = `http://cms.localhost:4400/media/staging/${HASH}.png`;
const SAVED = `../assets/${HASH.slice(0, 16)}.png`;

const image = { type: 'string', cms: 'image' };
const publicImage = { type: 'string', ui: { widget: 'public-image' } };

const SCHEMA = {
  type: 'object',
  required: ['needed', 'neededPath'],
  properties: {
    cover: image,
    picture: publicImage,
    maybe: { anyOf: [image, { type: 'null' }] },
    maybePath: { anyOf: [publicImage, { type: 'null' }] },
    needed: image,
    neededPath: publicImage,
    photos: { type: 'array', items: image },
    hero: {
      type: 'object',
      properties: { title: { type: 'string' }, art: image },
    },
  },
};

const FULL = {
  cover: '../a.png',
  picture: '/images/a.png',
  maybe: '../b.png',
  maybePath: '/images/b.png',
  needed: '../c.png',
  neededPath: '/images/c.png',
  photos: ['../d.png'],
  hero: { title: 'T', art: '../e.png' },
};

const EMPTIED = {
  cover: '',
  picture: '',
  maybe: '',
  maybePath: '',
  needed: '',
  neededPath: '',
  photos: [''],
  hero: { title: 'T', art: '' },
};

/** The server: the schema of one collection, and the one document with this value. */
function fakeFetch(value: unknown, revision: string): FetchLike {
  return async (url) =>
    url === '/api/schema'
      ? Response.json({ collections: [{ name: 'blog', schema: SCHEMA }] })
      : Response.json({
          key: 'blog/a',
          format: 'json',
          editable: true,
          revision,
          buildTime: false,
          value,
        });
}

const MEDIA: MediaBody = {
  id: 'abc',
  url: STAGED,
  width: 1,
  height: 1,
  format: 'png',
};

const SERVICES: FieldServices = {
  uploadImage: async () => ({ ok: true, body: MEDIA }),
  listPublicImages: () => Promise.reject(new Error('not used')),
  listCollection: () => Promise.reject(new Error('not used')),
};

/** The editor of one document: the draft store with its stored drafts, the session and the drawn form. */
async function editorOf(server: unknown, revision = 'r1') {
  const store = createDraftStore();
  const persister = createDraftPersister('site', { storage: localStorage });
  const session = createDocumentSession({
    fetchImpl: fakeFetch(server, revision),
    store,
    changed: () => undefined,
    persistDraft: (key) => persistDraftOf(store, persister, key),
    storedDraft: (key) =>
      readStoredDrafts('site', localStorage).find(
        (draft) => draft.documentKey === key,
      ),
  });
  await session.open('blog/a');
  const root = document.createElement('div');
  render(
    <DocumentForm
      session={session}
      errors={[]}
      previewOrigin="http://preview.localhost:4401"
      services={SERVICES}
      strings={en}
    />,
    root,
  );
  return { root, session, store, persister };
}

const settled = () => new Promise((resolve) => setTimeout(resolve, 0));

/** The Clear icon of the field with this label, or undefined when the field has none: an empty field has no row of its own.
 *  The one of a list item is found by the item's label. */
function clearIn(
  root: HTMLElement,
  label: string,
): HTMLButtonElement | undefined {
  const field = [...root.querySelectorAll<HTMLElement>('.field')].find(
    (item) =>
      item.querySelector('.label, .row-mark')?.firstChild?.textContent ===
      label,
  );
  return [...(field?.querySelectorAll('button') ?? [])].find(
    (button) =>
      (button.getAttribute('aria-label') ?? button.textContent) === 'Clear',
  );
}

/** The Clear icon of the field with this label. */
function clearOf(root: HTMLElement, label: string): HTMLButtonElement {
  const found = clearIn(root, label);
  if (found === undefined) throw new Error(`no Clear for ${label}`);
  return found;
}

/** Puts an image into an image() field through its file input, and waits for the value to be written. */
async function upload(root: HTMLElement, label: string): Promise<void> {
  const field = [...root.querySelectorAll<HTMLElement>('.field')].find(
    (item) =>
      item.querySelector('.label, .row-mark')?.firstChild?.textContent ===
      label,
  );
  const input = field?.querySelector<HTMLInputElement>('input[type="file"]');
  if (input === null || input === undefined) throw new Error('no file input');
  Object.defineProperty(input, 'files', {
    value: [new File(['x'], 'a.png')],
    configurable: true,
  });
  input.dispatchEvent(new Event('change'));
  await settled();
}

const LABELS = [
  'Cover',
  'Picture',
  'Maybe',
  'Maybe path',
  'Needed',
  'Needed path',
  'Photos 1',
  'Art',
];

/** The fields with a Clear icon of their own: a list item has the row's Remove instead. */
const CLEARABLE = LABELS.filter((label) => label !== 'Photos 1');

async function clearAll(root: HTMLElement): Promise<void> {
  for (const label of CLEARABLE) {
    clearOf(root, label).click();
    await settled();
  }
}

describe('DocumentForm: Clear on an image field', () => {
  it('takes an optional key away, writes null for a nullable one, and the empty text for a required one; a list item has no Clear', async () => {
    localStorage.clear();
    const { root, session } = await editorOf(FULL);
    await clearAll(root);
    expect(session.value.value).toStrictEqual({
      maybe: null,
      maybePath: null,
      needed: '',
      neededPath: '',
      photos: ['../d.png'],
      hero: { title: 'T' },
    });
    // The emptied fields have no Clear icon, and a list item never has one: the row shows Upload or Choose alone.
    for (const label of LABELS)
      expect(clearIn(root, label), label).toBeUndefined();
  });

  it('repairs an empty text already in the file: the optional key is taken away', async () => {
    localStorage.clear();
    const { root, session } = await editorOf(EMPTIED);
    for (const label of ['Cover', 'Picture', 'Maybe', 'Maybe path', 'Art'])
      expect(clearOf(root, label).disabled, label).toBe(false);
    for (const label of ['Needed', 'Needed path', 'Photos 1'])
      expect(clearIn(root, label), label).toBeUndefined();
    clearOf(root, 'Cover').click();
    clearOf(root, 'Art').click();
    await settled();
    expect(session.value.value).toStrictEqual({
      picture: '',
      maybe: '',
      maybePath: '',
      needed: '',
      neededPath: '',
      photos: [''],
      hero: { title: 'T' },
    });
  });

  it('keeps the key away in the stored draft, after a reload, and in the overlay over the saved document', async () => {
    localStorage.clear();
    const first = await editorOf(FULL);
    clearOf(first.root, 'Cover').click();
    clearOf(first.root, 'Art').click();
    await settled();
    first.persister.flush();
    const { cover: _cover, ...rest } = FULL;
    const expected = { ...rest, hero: { title: 'T' } };
    expect(readStoredDrafts('site', localStorage)).toStrictEqual([
      {
        documentKey: 'blog/a',
        baseRevision: 'r1',
        value: expected,
        base: FULL,
      },
    ]);
    const reloaded = await editorOf(FULL);
    expect(reloaded.session.value.value).toStrictEqual(expected);
    expect(reloaded.session.dirty.value).toBe(true);
    const overlay = mergeOverlay(
      { documents: { 'blog/a': FULL }, media: {} },
      reloaded.store.entries(),
      {},
    );
    expect(overlay.documents['blog/a']).toStrictEqual(expected);
  });

  it('is no change for a field that was absent, was set and is cleared', async () => {
    localStorage.clear();
    const server = { hero: { title: 'T' } };
    const { root, session, persister } = await editorOf(server);
    await upload(root, 'Cover');
    await upload(root, 'Art');
    expect(session.value.value).toStrictEqual({
      cover: STAGED,
      hero: { title: 'T', art: STAGED },
    });
    clearOf(root, 'Cover').click();
    clearOf(root, 'Art').click();
    await settled();
    persister.flush();
    expect(session.value.value).toStrictEqual(server);
    expect(session.dirty.value).toBe(false);
    expect(session.changedAt('blog/a', ['cover']).value).toBe(false);
    expect(readStoredDrafts('site', localStorage)).toStrictEqual([]);
  });

  it('brings the image back with the undo of a discard, and the cleared state with the undo of a discarded clear', async () => {
    localStorage.clear();
    const { root, session, store } = await editorOf(FULL);
    clearOf(root, 'Cover').click();
    await settled();
    const cleared = store.discard('blog/a');
    expect(session.value.value).toStrictEqual(FULL);
    expect(store.reinstate(cleared)).toBe(true);
    const { cover: _cover, ...rest } = FULL;
    expect(session.value.value).toStrictEqual(rest);
  });
});

describe('DocumentForm: the address of an upload', () => {
  /** Every value the form shows as text, in the order of the form: the text before any button in the value. */
  const allShown = (root: HTMLElement): (string | null | undefined)[] =>
    [...root.querySelectorAll('.image-line > p')].map(
      (item) => item.firstChild?.textContent,
    );

  /** What the field with this label shows as its value. */
  const shownOf = (root: HTMLElement, label: string): (string | null)[] => {
    const field = [...root.querySelectorAll<HTMLElement>('.field')].find(
      (item) =>
        item.querySelector('.label, .row-mark')?.firstChild?.textContent ===
        label,
    );
    return [...(field?.querySelectorAll('.image-line > p') ?? [])].map(
      (item) => item.textContent,
    );
  };

  it('reads "not saved yet" before a save, and nothing after it, while the draft keeps the staging address', async () => {
    localStorage.clear();
    const { root, session, store } = await editorOf(FULL);
    expect(shownOf(root, 'Cover')).toStrictEqual(['a.png']);
    await upload(root, 'Cover');
    expect(shownOf(root, 'Cover')).toStrictEqual(['New image, not saved yet']);
    store.saved('blog/a', 'r2', session.value.value);
    await settled();
    expect(session.value.value).toStrictEqual({ ...FULL, cover: STAGED });
    expect(shownOf(root, 'Cover')).toStrictEqual([]);
  });

  it('reads nothing after a reload for an upload the saved file holds, and is clean once the title is typed back', async () => {
    localStorage.clear();
    const first = await editorOf(FULL);
    await upload(first.root, 'Cover');
    first.store.saved('blog/a', 'r2', first.session.value.value);
    first.session.write(['hero', 'title'], 'U');
    first.persister.flush();
    const reloaded = await editorOf({ ...FULL, cover: SAVED }, 'r2');
    expect(shownOf(reloaded.root, 'Cover')).toStrictEqual([]);
    expect(reloaded.session.dirty.value).toBe(true);
    reloaded.session.write(['hero', 'title'], 'T');
    expect(reloaded.session.dirty.value).toBe(false);
    expect(reloaded.session.value.value).toStrictEqual({
      ...FULL,
      cover: STAGED,
    });
  });

  it('reads nothing for an upload that the saved file holds in another place, after the list is reordered', async () => {
    localStorage.clear();
    const saved = { ...FULL, photos: [SAVED, '../d.png'] };
    const first = await editorOf(saved, 'r2');
    first.session.write(['photos'], ['../d.png', STAGED]);
    first.persister.flush();
    const reloaded = await editorOf(saved, 'r2');
    expect(reloaded.session.dirty.value).toBe(true);
    // Every value the form shows, in order (an image() field shows the file's name). The staged item of the list shows
    // neither its address nor the text.
    expect(allShown(reloaded.root)).toStrictEqual([
      'a.png',
      '/images/a.png',
      'b.png',
      '/images/b.png',
      'c.png',
      '/images/c.png',
      'd.png',
      'e.png',
    ]);
  });
});
