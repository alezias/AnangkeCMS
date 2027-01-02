import { signal } from '@preact/signals';
import { describe, expect, it, vi } from 'vitest';
import type { FetchLike } from '../api/api.ts';
import {
  createDocumentSession,
  type OpenDocument,
  switchOf,
} from './document-session.ts';
import { createDraftStore } from './draft-store.ts';
import { createSaveWorkflow } from './save-workflow.ts';

const SCHEMA = {
  collections: [
    {
      name: 'blog',
      schema: {
        type: 'object',
        properties: { title: { type: 'string' } },
      },
    },
    { name: 'fixtures', schema: {}, readOnly: true },
  ],
};

const DOCUMENTS: Record<string, unknown> = {
  'blog/a': {
    key: 'blog/a',
    format: 'md',
    editable: true,
    revision: 'r-a',
    buildTime: false,
    value: { data: { title: 'Hello' }, body: 'Text' },
  },
  'data:src/config.json': {
    key: 'data:src/config.json',
    format: 'json',
    editable: true,
    revision: 'r-c',
    buildTime: false,
    value: { site: 'x' },
  },
  'blog/locked': {
    key: 'blog/locked',
    format: 'json',
    editable: false,
    revision: 'r-l',
    buildTime: false,
    value: { title: 'L' },
  },
  'blog/broken': {
    key: 'blog/broken',
    format: 'json',
    editable: false,
    revision: null,
    buildTime: false,
    error: { code: 'parse-error', message: 'Unexpected token' },
  },
  'blog/built': {
    key: 'blog/built',
    format: 'json',
    editable: true,
    revision: 'r-b',
    buildTime: false,
    buildTimeFields: ['title'],
    value: { title: 'B' },
  },
  'fixtures/f': {
    key: 'fixtures/f',
    format: 'json',
    revision: null,
    buildTime: false,
    editable: false,
    value: undefined,
  },
};

/** A fake fetch: the schema, and the document of each key. Each call is recorded. */
function fakeFetch(answers: Record<string, Response> = {}) {
  return vi.fn<FetchLike>(async (url) => {
    if (url === '/api/schema') return Response.json(SCHEMA);
    const key = decodeURIComponent(url.split('key=')[1] ?? '');
    const answer = answers[key];
    if (answer !== undefined) return answer;
    const doc = DOCUMENTS[key];
    if (doc === undefined)
      return Response.json(
        { error: 'unknown-document', message: 'Unknown document' },
        { status: 404 },
      );
    return Response.json(doc);
  });
}

function sessionWith(fetchImpl: ReturnType<typeof fakeFetch>) {
  const store = createDraftStore();
  const changed = vi.fn();
  const persistDraft = vi.fn();
  const session = createDocumentSession({
    fetchImpl,
    store,
    changed,
    persistDraft,
  });
  return { session, store, changed, persistDraft };
}

describe('createDocumentSession.searchable', () => {
  it('reads a document that is not open, with its field tree, without opening it', async () => {
    const fetchImpl = fakeFetch();
    const { session } = sessionWith(fetchImpl);
    const found = await session.searchable('blog/a');
    expect(found?.key).toBe('blog/a');
    expect(found?.format).toBe('md');
    expect(found?.value).toEqual({ data: { title: 'Hello' }, body: 'Text' });
    expect(found?.tree.fields.map((field) => field.kind)).toStrictEqual([
      'string',
    ]);
    expect(found?.tree.body?.kind).toBe('markdown');
    expect(session.current.value).toBeUndefined();
    expect(fetchImpl.mock.calls.map(([url]) => url)).toStrictEqual([
      '/api/schema',
      '/api/documents?key=blog%2Fa',
    ]);
  });

  it('uses the current draft value of an open document, and its saved value once discarded', async () => {
    const { session, store } = sessionWith(fakeFetch());
    await session.open('blog/a');
    session.write(['data', 'title'], 'Draft');
    expect(await session.searchable('blog/a')).toMatchObject({
      value: { data: { title: 'Draft' }, body: 'Text' },
    });
    store.discard('blog/a');
    expect(await session.searchable('blog/a')).toMatchObject({
      value: { data: { title: 'Hello' }, body: 'Text' },
    });
  });

  it('returns undefined for a missing or unreadable document, and for a failed schema read', async () => {
    const { session } = sessionWith(fakeFetch());
    expect(await session.searchable('blog/missing')).toBeUndefined();
    expect(await session.searchable('blog/broken')).toBeUndefined();
    const failing = createDocumentSession({
      fetchImpl: async (url) =>
        url === '/api/schema'
          ? Response.json({ message: 'no schema' }, { status: 500 })
          : Response.json({}),
      store: createDraftStore(),
      changed: vi.fn(),
    });
    expect(await failing.searchable('blog/a')).toBeUndefined();
  });
});

describe('createDocumentSession.write', () => {
  it('reports the key of the open document to edited, on each write', async () => {
    const store = createDraftStore();
    const edited = vi.fn();
    const session = createDocumentSession({
      fetchImpl: fakeFetch(),
      store,
      changed: vi.fn(),
      edited,
    });
    await session.open('blog/a');
    session.write([], { title: 'Edited' });
    expect(edited).toHaveBeenCalledWith('blog/a');
  });
});

describe('createDocumentSession.listed', () => {
  /** A fake fetch with one schema collection, one data folder and the list of each. */
  const listing = () =>
    vi.fn<FetchLike>(async (url) => {
      if (url === '/api/schema')
        return Response.json({ ...SCHEMA, dataCollections: ['data:src/cfg'] });
      const name = decodeURIComponent(url.split('collection=')[1] ?? '');
      const key = name === 'blog' ? 'blog/a' : `${name}/menu.json`;
      return Response.json({
        documents: [
          {
            key,
            revision: 'r',
            format: 'json',
            editable: true,
            buildTime: false,
            title: 'T',
          },
        ],
      });
    });
  const asked = (fetchImpl: ReturnType<typeof listing>) =>
    fetchImpl.mock.calls.map(([url]) => url);

  it.each([
    ['blog/a', '/api/documents?collection=blog'],
    ['data:src/cfg/menu.json', '/api/documents?collection=data%3Asrc%2Fcfg'],
  ])('finds %s in the list of its collection', async (key, list) => {
    const fetchImpl = listing();
    const { session } = sessionWith(fetchImpl);
    await expect(session.listed(key)).resolves.toBe(true);
    expect(asked(fetchImpl)).toStrictEqual(['/api/schema', list]);
  });

  it.each(['../x', 'other/a', 'blog', 'data:..', '__proto__/a', ''])(
    'asks for no list and no document for %j',
    async (key) => {
      const fetchImpl = listing();
      const { session } = sessionWith(fetchImpl);
      await expect(session.listed(key)).resolves.toBe(false);
      expect(
        asked(fetchImpl).filter((url) => url !== '/api/schema'),
      ).toStrictEqual([]);
    },
  );

  it('does not ask for a key that the list of its collection lacks', async () => {
    const fetchImpl = listing();
    const { session } = sessionWith(fetchImpl);
    await expect(session.listed('blog/../x')).resolves.toBe(false);
    expect(asked(fetchImpl)).toStrictEqual([
      '/api/schema',
      '/api/documents?collection=blog',
    ]);
  });

  it('knows a document it has read, without the list', async () => {
    const fetchImpl = fakeFetch();
    const { session } = sessionWith(fetchImpl);
    await session.searchable('blog/a');
    fetchImpl.mockClear();
    await expect(session.listed('blog/a')).resolves.toBe(true);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('finds nothing when the schema or the list cannot be read', async () => {
    const failing = (path: string) =>
      createDocumentSession({
        fetchImpl: async (url) =>
          url === path
            ? Response.json(SCHEMA)
            : Response.json({ message: 'no' }, { status: 500 }),
        store: createDraftStore(),
        changed: vi.fn(),
      });
    await expect(failing('/nothing').listed('blog/a')).resolves.toBe(false);
    await expect(failing('/api/schema').listed('blog/a')).resolves.toBe(false);
  });
});

describe('createDocumentSession.open', () => {
  it('flags a restored document on open and clears only its own warning when resolved', async () => {
    const { session } = sessionWith(fakeFetch());
    session.flagRestored?.('blog/a');
    session.flagRestored?.('data:src/config.json');
    session.resolved?.('missing');
    await session.open('blog/a');
    expect(session.current.value?.restoredChanged).toBe(true);
    session.resolved?.('data:src/config.json');
    expect(session.current.value?.restoredChanged).toBe(true);
    session.resolved?.('blog/a');
    expect(session.current.value?.restoredChanged).toBeUndefined();
    await session.open('blog/a');
    expect(session.current.value?.restoredChanged).toBeUndefined();
    await session.open('data:src/config.json');
    expect(session.current.value?.restoredChanged).toBeUndefined();
  });
  it('restores and flags a draft from an older revision, including after reopening', async () => {
    const store = createDraftStore();
    const changed = vi.fn();
    const persistDraft = vi.fn();
    const session = createDocumentSession({
      fetchImpl: fakeFetch(),
      store,
      changed,
      persistDraft,
      storedDraft: () => ({
        baseRevision: 'old',
        value: { data: { title: 'Mine' }, body: 'Text' },
      }),
    });
    await session.open('blog/a');
    expect(session.current.value?.restoredChanged).toBe(true);
    expect(session.value.value).toEqual({
      data: { title: 'Mine' },
      body: 'Text',
    });
    expect(changed).toHaveBeenCalledTimes(1);
    await session.open('blog/a');
    expect(session.current.value?.restoredChanged).toBe(true);
    session.write(['data', 'title'], 'New');
    expect(persistDraft).toHaveBeenCalledWith('blog/a');
  });
  it('drops the stored draft of a document that equals the saved value when it opens, and keeps one that differs', async () => {
    const same = {
      baseRevision: 'r-a',
      value: { data: { title: 'Hello' }, body: 'Text' },
    };
    const first = sessionWith(fakeFetch());
    const persistSame = vi.fn();
    const sameSession = createDocumentSession({
      fetchImpl: fakeFetch(),
      store: first.store,
      changed: first.changed,
      persistDraft: persistSame,
      storedDraft: () => same,
    });
    await sameSession.open('blog/a');
    expect(persistSame).toHaveBeenCalledExactlyOnceWith('blog/a');
    expect(first.store.dirtyKeys()).toEqual([]);
    expect(first.changed).not.toHaveBeenCalled();
    const second = sessionWith(fakeFetch());
    const persistDiff = vi.fn();
    const diffSession = createDocumentSession({
      fetchImpl: fakeFetch(),
      store: second.store,
      changed: second.changed,
      persistDraft: persistDiff,
      storedDraft: () => ({
        baseRevision: 'r-a',
        value: { data: { title: 'Mine' }, body: 'Text' },
      }),
    });
    await diffSession.open('blog/a');
    expect(persistDiff).not.toHaveBeenCalled();
    expect(second.changed).toHaveBeenCalledTimes(1);
  });
  it('reads the document and builds its field tree from the schema of its collection', async () => {
    const fetchImpl = fakeFetch();
    const { session, store } = sessionWith(fetchImpl);
    await session.open('blog/a');
    const open = session.current.value;
    expect(store.entry('blog/a')?.peek().baseRevision).toBe('r-a');
    expect(open?.key).toBe('blog/a');
    expect(open?.format).toBe('md');
    expect(open?.tree.fields).toStrictEqual([
      {
        kind: 'string',
        path: 'title',
        key: 'title',
        label: 'Title',
        hidden: false,
      },
    ]);
    expect(open?.tree.body).toStrictEqual({
      kind: 'markdown',
      path: 'body',
      label: 'Body',
      hidden: false,
    });
    expect(session.value.value).toStrictEqual({
      data: { title: 'Hello' },
      body: 'Text',
    });
    expect(session.failure.value).toBeUndefined();
  });

  it('reads the schema once, and each document once per open', async () => {
    const fetchImpl = fakeFetch();
    const { session } = sessionWith(fetchImpl);
    await session.open('blog/a');
    await session.open('data:src/config.json');
    expect(fetchImpl.mock.calls.map(([url]) => url)).toStrictEqual([
      '/api/schema',
      '/api/documents?key=blog%2Fa',
      '/api/documents?key=data%3Asrc%2Fconfig.json',
    ]);
  });

  it('gives a data document, whose key names no collection, the fields inferred from its value', async () => {
    const { session } = sessionWith(fakeFetch());
    await session.open('data:src/config.json');
    expect(session.current.value?.tree.fields).toStrictEqual([
      {
        kind: 'string',
        path: 'site',
        label: 'Site',
        hidden: false,
        key: 'site',
        inferred: true,
      },
    ]);
    expect(session.value.value).toStrictEqual({ site: 'x' });
  });

  it('types a data document by its saved value, and shows a draft of another kind as json', async () => {
    const store = createDraftStore();
    const session = createDocumentSession({
      fetchImpl: fakeFetch(),
      store,
      changed: vi.fn(),
      storedDraft: () => ({ baseRevision: 'r-c', value: { site: 5 } }),
    });
    await session.open('data:src/config.json');
    expect(session.value.value).toStrictEqual({ site: 5 });
    // The saved value says string, the draft says number: the form shows the draft as json, as a save would send it.
    expect(session.current.value?.tree.fields[0]?.kind).toBe('json');
  });

  it('gives a document of a read-only collection the reason "collection", and no value', async () => {
    const { session, store } = sessionWith(fakeFetch());
    await session.open('fixtures/f');
    expect(session.current.value?.tree.readOnly).toBe('collection');
    expect(store.entry('fixtures/f')?.peek().value).toBeUndefined();
    expect(store.entry('fixtures/f')?.peek().baseRevision).toBe('');
  });

  it('keeps the failure of the schema read, and leaves the open document as it was', async () => {
    const documents = fakeFetch();
    const fetchImpl = vi.fn<FetchLike>(async (...args) =>
      args[0] === '/api/schema'
        ? Response.json(
            { error: 'unavailable', message: 'The server is busy' },
            { status: 503 },
          )
        : documents(...args),
    );
    const { session } = sessionWith(fetchImpl);
    await session.open('blog/a');
    expect(session.failure.value?.text).toBe('The server is busy');
    expect(session.current.value).toBeUndefined();
  });

  it('keeps the failure of a document read, and the document that was open before', async () => {
    const { session } = sessionWith(fakeFetch());
    await session.open('blog/a');
    await session.open('blog/missing');
    expect(session.failure.value?.text).toBe('Unknown document');
    expect(session.current.value?.key).toBe('blog/a');
  });

  it('shows the draft of a document that already has one, and does not replace it', async () => {
    const { session } = sessionWith(fakeFetch());
    await session.open('blog/a');
    session.write(['data', 'title'], 'Edited');
    await session.open('data:src/config.json');
    await session.open('blog/a');
    expect(session.value.value).toStrictEqual({
      data: { title: 'Edited' },
      body: 'Text',
    });
  });

  it('builds the tree from the draft, so a reopened document shows the node and the value the form holds', async () => {
    const { session } = sessionWith(fakeFetch());
    await session.open('blog/a');
    session.write(['data', 'title'], 3);
    await session.open('data:src/config.json');
    await session.open('blog/a');
    expect(session.current.value?.tree.fields).toStrictEqual([
      {
        kind: 'json',
        path: 'title',
        key: 'title',
        label: 'Title',
        hidden: false,
        note: 'value-mismatch',
      },
    ]);
    expect(session.value.value).toStrictEqual({
      data: { title: 3 },
      body: 'Text',
    });
  });

  it('drops the failure of an earlier open whose schema read answers after a later open', async () => {
    const schemaAnswers: Array<(response: Response) => void> = [];
    const documents = fakeFetch();
    const fetchImpl = vi.fn<FetchLike>(async (...args) => {
      if (args[0] === '/api/schema')
        return new Promise<Response>((resolve) => schemaAnswers.push(resolve));
      return documents(...args);
    });
    const { session } = sessionWith(fetchImpl);
    const first = session.open('blog/a');
    await vi.waitFor(() => expect(schemaAnswers).toHaveLength(1));
    const second = session.open('data:src/config.json');
    await vi.waitFor(() => expect(schemaAnswers).toHaveLength(2));
    schemaAnswers[1]?.(Response.json(SCHEMA));
    await second;
    schemaAnswers[0]?.(
      Response.json(
        { error: 'unavailable', message: 'The server is busy' },
        { status: 503 },
      ),
    );
    await first;
    expect(session.failure.value).toBeUndefined();
    expect(session.current.value?.key).toBe('data:src/config.json');
  });

  it('gives a file that does not parse its error, and no read-only reason', async () => {
    const { session } = sessionWith(fakeFetch());
    await session.open('blog/broken');
    expect(session.current.value?.unreadable).toBe('Unexpected token');
    expect(session.current.value?.tree.readOnly).toBeUndefined();
  });

  it('gives a document the format does not write the reason "format"', async () => {
    const { session } = sessionWith(fakeFetch());
    await session.open('blog/locked');
    expect(session.current.value?.tree.readOnly).toBe('format');
  });

  it('gives a document with a build-time field the note of the whole document', async () => {
    const { session } = sessionWith(fakeFetch());
    await session.open('blog/built');
    expect(session.current.value?.tree.note).toBe('some');
    expect(session.current.value?.tree.fields[0]?.note).toBeUndefined();
  });

  it('keeps the last open when an earlier open answers last', async () => {
    const pending: Array<(response: Response) => void> = [];
    const base = fakeFetch();
    const fetchImpl = vi.fn<FetchLike>(async (...args) => {
      if (args[0] === '/api/documents?key=blog%2Fa')
        return new Promise<Response>((resolve) => pending.push(resolve));
      return base(...args);
    });
    const { session } = sessionWith(fetchImpl);
    await session.open('data:src/config.json');
    const first = session.open('blog/a');
    await vi.waitFor(() => expect(pending).toHaveLength(1));
    await session.open('data:src/config.json');
    pending[0]?.(Response.json(DOCUMENTS['blog/a']));
    await first;
    expect(session.current.value?.key).toBe('data:src/config.json');
    expect(session.value.value).toStrictEqual({ site: 'x' });
  });
});

describe('createDocumentSession.write', () => {
  it('writes the value at the path of the open document, and calls changed', async () => {
    const { session, changed } = sessionWith(fakeFetch());
    await session.open('blog/a');
    session.write(['data', 'title'], 'New title');
    expect(session.value.value).toStrictEqual({
      data: { title: 'New title' },
      body: 'Text',
    });
    expect(changed).toHaveBeenCalledTimes(1);
  });

  it('does nothing when no document is open', () => {
    const { session, changed } = sessionWith(fakeFetch());
    session.write(['data', 'title'], 'x');
    expect(session.value.value).toBeUndefined();
    expect(changed).not.toHaveBeenCalled();
  });

  it('writes only while the open document is the generation the write was made for', async () => {
    const { session, store, changed } = sessionWith(fakeFetch());
    await session.open('blog/a');
    const first = session.current.peek()?.generation;
    await session.open('blog/a');
    const second = session.current.peek()?.generation;
    expect(first).toBe(1);
    expect(second).toBe(2);
    expect(session.write(['data', 'title'], 'Late', first)).toBe(false);
    expect(store.entry('blog/a')?.peek().dirty).toBe(false);
    expect(changed).not.toHaveBeenCalled();
    expect(session.write(['data', 'title'], 'Now', second)).toBe(true);
    expect(session.value.value).toStrictEqual({
      data: { title: 'Now' },
      body: 'Text',
    });
    expect(changed).toHaveBeenCalledTimes(1);
  });

  it('does not write a document that is open now for a write made for the document before it', async () => {
    const { session, store } = sessionWith(fakeFetch());
    await session.open('blog/a');
    const before = session.current.peek()?.generation;
    await session.open('data:src/config.json');
    expect(session.write(['site'], 'changed', before)).toBe(false);
    expect(store.entry('data:src/config.json')?.peek().dirty).toBe(false);
  });

  it('keeps a deferred write made before the discard from dirtying or persisting the document', async () => {
    const { session, store, changed, persistDraft } = sessionWith(fakeFetch());
    await session.open('blog/a');
    const started = session.current.peek()?.generation;
    session.discarded?.('blog/a');
    const persisted = persistDraft.mock.calls.length;
    const changes = changed.mock.calls.length;
    expect(session.write(['data', 'title'], 'Late', started)).toBe(false);
    expect(store.entry('blog/a')?.peek().dirty).toBe(false);
    expect(persistDraft.mock.calls.length).toBe(persisted);
    expect(changed.mock.calls.length).toBe(changes);
  });
});

describe('createDocumentSession.treeOf', () => {
  it('builds the tree of a document that was never opened, from its restored draft, and reads it once', async () => {
    const fetchImpl = fakeFetch();
    const { session, store } = sessionWith(fetchImpl);
    store.open(
      'blog/a',
      { revision: 'r-a', value: DOCUMENTS['blog/a'] },
      undefined,
    );
    const first = await session.treeOf('blog/a', undefined);
    const second = await session.treeOf('blog/a', undefined);
    expect(first?.tree.fields[0]?.key).toBe('title');
    expect(first?.format).toBe('md');
    expect(first?.unreadable).toBe(false);
    expect(second?.format).toBe('md');
    expect(
      fetchImpl.mock.calls.filter(([url]) => url.includes('key=blog%2Fa')),
    ).toHaveLength(1);
    expect(session.current.value).toBeUndefined();
  });
  it('marks a document whose file does not parse, and answers undefined for a document it cannot read', async () => {
    const { session } = sessionWith(fakeFetch());
    expect((await session.treeOf('blog/broken', undefined))?.unreadable).toBe(
      true,
    );
    expect(await session.treeOf('blog/zzz', undefined)).toBeUndefined();
  });
  it('answers undefined when the schema cannot be read', async () => {
    const { session } = sessionWith(
      vi.fn<FetchLike>(async () => Response.json({}, { status: 500 })),
    );
    expect(await session.treeOf('blog/a', undefined)).toBeUndefined();
  });
  it('reuses the document an open read', async () => {
    const fetchImpl = fakeFetch();
    const { session } = sessionWith(fetchImpl);
    await session.open('blog/a');
    const calls = fetchImpl.mock.calls.length;
    expect((await session.treeOf('blog/a', undefined))?.format).toBe('md');
    expect(fetchImpl.mock.calls.length).toBe(calls);
  });
});

describe('createDocumentSession.treeOf: the open document and the draft', () => {
  it('builds the tree of the open document from the draft it is given, as it does for another document', async () => {
    const { session } = sessionWith(fakeFetch());
    await session.open('blog/a');
    const shown = session.current.value?.tree;
    expect(shown?.fields[0]?.kind).toBe('string');
    const open = await session.treeOf('blog/a', {
      data: { title: 3 },
      body: '',
    });
    expect(open?.tree).not.toBe(shown);
    expect(open?.tree.fields[0]).toMatchObject({
      kind: 'json',
      note: 'value-mismatch',
    });
    const other = await session.treeOf('data:src/config.json', { site: 1 });
    expect(other?.tree).not.toBe(open?.tree);
    expect(other?.format).toBe('json');
  });
});

describe('createDocumentSession.rebuildTree', () => {
  it('rebuilds the open tree from the draft after a write, when the open generation is current', async () => {
    const { session } = sessionWith(fakeFetch());
    expect(session.rebuildTree?.()).toBe(false);
    await session.open('blog/a');
    const generation = session.current.peek()?.generation;
    session.write(['data', 'title'], 3);
    expect(session.current.value?.tree.fields[0]?.kind).toBe('string');
    expect(session.rebuildTree?.()).toBe(true);
    expect(session.current.value?.tree.fields[0]).toMatchObject({
      kind: 'json',
      note: 'value-mismatch',
    });
    expect(session.rebuildTree?.(generation)).toBe(true);
    expect(session.rebuildTree?.((generation ?? 0) + 1)).toBe(false);
    expect(session.current.value?.tree.fields[0]?.kind).toBe('json');
    session.close();
    expect(session.rebuildTree?.(generation)).toBe(false);
  });
});

describe('createDocumentSession.joined', () => {
  it('builds the open tree again from the draft, and only for the open document', async () => {
    const { session } = sessionWith(fakeFetch());
    await session.open('blog/a');
    session.write(['data', 'title'], 3);
    session.joined?.('blog/other', 'r2', {});
    expect(session.current.value?.tree.fields[0]?.kind).toBe('string');
    session.joined?.('blog/a', 'r2', { data: { title: 3 }, body: '' });
    expect(session.current.value?.tree.fields[0]?.kind).toBe('json');
  });

  it('keeps the saved copy for a tree asked for later', async () => {
    const { session } = sessionWith(fakeFetch());
    session.joined?.('blog/a', 'r2', {});
    await session.open('blog/a');
    expect(session.current.value?.key).toBe('blog/a');
  });
});

describe('createDocumentSession: the open in flight, and the generations', () => {
  /** A fetch whose answer for `blog/a` waits until `release` is called. */
  function gatedAboutA() {
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const inner = fakeFetch();
    const fetchImpl = vi.fn<FetchLike>(async (url, init) => {
      if (url.includes('blog%2Fa')) await gate;
      return inner(url, init);
    });
    return { fetchImpl: fetchImpl as ReturnType<typeof fakeFetch>, release };
  }

  it('drops an open that a close left waiting, even when a later open answers first', async () => {
    const { fetchImpl, release } = gatedAboutA();
    const { session } = sessionWith(fetchImpl);
    const waiting = session.open('blog/a');
    session.close();
    await session.open('blog/locked');
    release();
    await waiting;
    expect(session.current.value?.key).toBe('blog/locked');
  });

  it('drops an open that a page move left waiting, even when a later open answers first', async () => {
    const { fetchImpl, release } = gatedAboutA();
    const { session } = sessionWith(fetchImpl);
    const waiting = session.open('blog/a');
    session.pageMoved();
    await session.open('blog/locked');
    release();
    await waiting;
    expect(session.current.value?.key).toBe('blog/locked');
  });

  it('reports a failed schema read, and opens nothing', async () => {
    const inner = fakeFetch();
    const { session } = sessionWith(
      vi.fn<FetchLike>(async (url, init) =>
        url === '/api/schema'
          ? new Response('down', { status: 500 })
          : inner(url, init),
      ) as ReturnType<typeof fakeFetch>,
    );
    await session.open('blog/a');
    expect(session.current.value).toBeUndefined();
    expect(session.failure.value).toBeDefined();
    expect(await session.treeOf('blog/a', {})).toBeUndefined();
  });

  it('rebuilds the field tree of the open document, and not for an earlier open', async () => {
    const { session } = sessionWith(fakeFetch());
    await session.open('blog/a');
    const generation = session.current.value?.generation;
    expect(session.rebuildTree?.(generation)).toBe(true);
    await session.open('blog/locked');
    expect(session.rebuildTree?.(generation)).toBe(false);
  });

  it('writes nothing, and reports so, with no document open', () => {
    const { session } = sessionWith(fakeFetch());
    expect(session.write(['data', 'title'], 'x')).toBe(false);
  });

  it('keeps nothing open when a discard comes with no document open', () => {
    const { session } = sessionWith(fakeFetch());
    session.discarded?.('blog/a');
    expect(session.current.value).toBeUndefined();
  });

  it('refuses a write for an earlier open once its document was discarded and opened again', async () => {
    const { session } = sessionWith(fakeFetch());
    await session.open('blog/a');
    const earlier = session.current.value?.generation;
    session.discarded?.('blog/a');
    await session.open('blog/locked');
    expect(session.write(['data', 'title'], 'x', earlier)).toBe(false);
  });

  it('is not dirty with no document open', () => {
    const { session } = sessionWith(fakeFetch());
    expect(session.dirty.value).toBe(false);
  });
});

/** A fetch whose document answers wait until `release` is called. */
function held() {
  let release: () => void = () => undefined;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const inner = fakeFetch();
  const fetchImpl = vi.fn<FetchLike>(async (url, init) => {
    if (url.startsWith('/api/documents')) await gate;
    return inner(url, init);
  });
  return { fetchImpl: fetchImpl as ReturnType<typeof fakeFetch>, release };
}

describe('createDocumentSession.pageMoved', () => {
  it.each(['blog/a', 'data:src/config.json'])(
    'closes %s, also when the new page reads it too',
    async (key) => {
      const { session } = sessionWith(fakeFetch());
      await session.open(key);
      session.pageMoved();
      expect(session.current.value).toBeUndefined();
      expect(session.closedByPage.value).toBe(1);
    },
  );

  it('closes a document with unsaved changes, and keeps its draft', async () => {
    const { session, store } = sessionWith(fakeFetch());
    await session.open('blog/a');
    session.write(['data', 'title'], 'Edited');
    session.pageMoved();
    expect(session.current.value).toBeUndefined();
    expect(store.dirtyKeys()).toEqual(['blog/a']);
    expect(store.entry('blog/a')?.value.value).toMatchObject({
      data: { title: 'Edited' },
    });
  });

  it('counts nothing when no document is open', () => {
    const { session } = sessionWith(fakeFetch());
    session.pageMoved();
    expect(session.current.value).toBeUndefined();
    expect(session.closedByPage.value).toBe(0);
  });

  it('keeps the open document on a navigation the bar asked for', async () => {
    const { session } = sessionWith(fakeFetch());
    await session.open('blog/a');
    session.pageMoved(true);
    expect(session.current.value?.key).toBe('blog/a');
    expect(session.closedByPage.value).toBe(0);
  });

  it('keeps a document opened from the content tree', async () => {
    const { session } = sessionWith(fakeFetch());
    await session.open('blog/a', { pinned: true });
    session.pageMoved();
    expect(session.current.value?.pinned).toBe(true);
    expect(session.closedByPage.value).toBe(0);
  });

  it('closes a document once it is opened again from the page list', async () => {
    const { session } = sessionWith(fakeFetch());
    await session.open('blog/a', { pinned: true });
    await session.open('blog/a');
    expect(session.current.value?.pinned).toBeUndefined();
    session.pageMoved();
    expect(session.current.value).toBeUndefined();
  });
});

describe('createDocumentSession.pageMoved with an open in flight', () => {
  it('drops it', async () => {
    const { fetchImpl, release } = held();
    const { session } = sessionWith(fetchImpl);
    const opening = session.open('blog/a');
    session.pageMoved();
    release();
    await opening;
    expect(session.current.value).toBeUndefined();
  });

  it.each([
    { name: 'it is from the content tree', pinned: true, asked: false },
    { name: 'the bar asked for the navigation', pinned: false, asked: true },
  ])('keeps it when $name', async ({ pinned, asked }) => {
    const { fetchImpl, release } = held();
    const { session } = sessionWith(fetchImpl);
    const opening = session.open('blog/a', { pinned });
    session.pageMoved(asked);
    release();
    await opening;
    expect(session.current.value?.key).toBe('blog/a');
  });
});

describe('createDocumentSession.close', () => {
  it('closes the document and keeps its draft', async () => {
    const { session, store } = sessionWith(fakeFetch());
    await session.open('blog/a');
    session.write(['data', 'title'], 'Edited');
    session.close();
    expect(session.current.value).toBeUndefined();
    expect(store.dirtyKeys()).toEqual(['blog/a']);
  });

  it('drops an open that is still waiting for its answer', async () => {
    const { session } = sessionWith(fakeFetch());
    const opening = session.open('blog/a');
    session.close();
    await opening;
    expect(session.current.value).toBeUndefined();
  });

  it('keeps a draft that is reopened from its row', async () => {
    const { session } = sessionWith(fakeFetch());
    await session.open('blog/a');
    session.write(['data', 'title'], 'Edited');
    session.pageMoved();
    await session.open('blog/a');
    expect(session.current.value?.key).toBe('blog/a');
    expect(session.dirty.value).toBe(true);
  });
});

describe('createDocumentSession.dirty', () => {
  it('follows the draft: clean after a discard', async () => {
    const { session, store } = sessionWith(fakeFetch());
    await session.open('blog/a');
    session.write(['data', 'title'], 'Edited');
    expect(session.dirty.value).toBe(true);
    session.discarded?.('blog/a');
    store.discard('blog/a');
    expect(session.dirty.value).toBe(false);
  });
});

const LOADED_SCHEMA = {
  collections: [
    {
      name: 'blog',
      loader: {
        kind: 'glob',
        pattern: '**/*.{md,mdx}',
        base: 'src/content/blog',
      },
      schema: {
        type: 'object',
        properties: { title: { type: 'string' } },
      },
    },
    {
      name: 'testimonials',
      loader: { kind: 'file', pattern: 'src/content/testimonials.json' },
      schema: { type: 'object' },
    },
    {
      name: 'fixtures',
      loader: { kind: 'glob', pattern: '**/*.json' },
      readOnly: true,
      schema: { type: 'object' },
    },
    {
      name: 'pages',
      loader: { kind: 'glob', pattern: '**/*.json' },
      fixed: true,
      schema: { type: 'object' },
    },
  ],
};

/** The fake fetch of `fakeFetch`, with a schema whose collections name their loaders. */
function fakeFetchWithLoaders(answers: Record<string, Response> = {}) {
  const documents = fakeFetch(answers);
  return vi.fn<FetchLike>(async (url) =>
    url === '/api/schema' ? Response.json(LOADED_SCHEMA) : documents(url),
  );
}

describe('createDocumentSession: removable documents', () => {
  it('marks a document of a collection of files of its own as removable, and one of a file() collection as not', async () => {
    const { session } = sessionWith(
      fakeFetchWithLoaders({
        'testimonials/t1': Response.json({
          key: 'testimonials/t1',
          format: 'json',
          editable: true,
          revision: 'r-t',
          buildTime: false,
          value: { quote: 'Good' },
        }),
      }),
    );
    await session.open('blog/a');
    expect(session.current.value?.removable).toBe(true);
    await session.open('testimonials/t1');
    expect(session.current.value?.removable).toBeUndefined();
  });
});

describe('createDocumentSession: a fixed collection', () => {
  const homeBody = () =>
    Response.json({
      key: 'pages/home',
      format: 'json',
      editable: true,
      revision: 'r-home',
      buildTime: false,
      value: { title: 'Home' },
    });

  it('opens a saved document of it editable, and not removable', async () => {
    const { session } = sessionWith(
      fakeFetchWithLoaders({ 'pages/home': homeBody() }),
    );
    await session.open('pages/home');
    expect(session.current.value).toMatchObject({ key: 'pages/home' });
    expect(session.current.value?.removable).toBeUndefined();
    expect(session.current.value?.tree.readOnly).toBeUndefined();
  });

  it('marks a saved document of it fixed, and a document of another collection, and a draft, not', async () => {
    const { session, store } = sessionWith(
      fakeFetchWithLoaders({ 'pages/home': homeBody() }),
    );
    await session.open('pages/home');
    expect(session.current.value?.fixed).toBe(true);
    await session.open('blog/a');
    expect(session.current.value?.fixed).toBeUndefined();
    store.open(
      'pages/old',
      { revision: null, value: undefined },
      { baseRevision: null, value: { title: 'Old' } },
    );
    await session.open('pages/old');
    expect(session.current.value?.fixed).toBeUndefined();
  });

  it('creates no document in it', async () => {
    const { session, store, changed } = sessionWith(fakeFetchWithLoaders());
    await session.create('pages/extra', 'Extra');
    expect(session.current.value).toBeUndefined();
    expect(store.entry('pages/extra')).toBeUndefined();
    expect(changed).not.toHaveBeenCalled();
  });

  it('opens a draft of a new document of it that an earlier config allowed, which can be discarded', async () => {
    const { session, store } = sessionWith(fakeFetchWithLoaders());
    store.open(
      'pages/old',
      { revision: null, value: undefined },
      { baseRevision: null, value: { title: 'Old' } },
    );
    await session.open('pages/old');
    expect(session.current.value).toMatchObject({
      key: 'pages/old',
      removable: true,
    });
  });
});

describe('createDocumentSession.create', () => {
  it('opens a new document of a collection of files of its own, with its title, as an unsaved draft', async () => {
    const fetchImpl = fakeFetchWithLoaders();
    const { session, store, changed, persistDraft } = sessionWith(fetchImpl);
    await session.create('blog/new-post', 'New post');
    expect(session.current.value).toMatchObject({
      key: 'blog/new-post',
      format: 'md',
      pinned: true,
      removable: true,
    });
    expect(store.entry('blog/new-post')?.peek()).toEqual({
      baseRevision: null,
      value: { data: { title: 'New post' }, body: '' },
      dirty: true,
    });
    expect(session.dirty.value).toBe(true);
    expect(persistDraft).toHaveBeenCalledWith('blog/new-post');
    expect(changed).toHaveBeenCalled();
    // The new document is not on the server: no document is read for it, and its tree is built from its draft.
    expect(
      fetchImpl.mock.calls.some(([url]) => String(url).includes('key=')),
    ).toBe(false);
    expect(await session.treeOf('blog/new-post', undefined)).toMatchObject({
      format: 'md',
      unreadable: false,
    });
  });

  it('opens nothing for a collection of files it shares, or a read-only one', async () => {
    const { session, store } = sessionWith(fakeFetchWithLoaders());
    await session.create('testimonials/t9', 'Nine');
    await session.create('fixtures/f9', 'Nine');
    expect(session.current.value).toBeUndefined();
    expect(store.entries().size).toBe(0);
  });

  it('shows the draft already held for its key, and does not replace it', async () => {
    const { session, store } = sessionWith(fakeFetchWithLoaders());
    await session.create('blog/new-post', 'First');
    store.set('blog/new-post', ['data', 'title'], 'Edited');
    await session.create('blog/new-post', 'Second');
    expect(store.entry('blog/new-post')?.peek().value).toEqual({
      data: { title: 'Edited' },
      body: '',
    });
    expect(session.value.value).toEqual({
      data: { title: 'Edited' },
      body: '',
    });
  });
});

describe('createDocumentSession: a removed or discarded document', () => {
  it('closes the form when the open document is removed, and keeps it open for another', async () => {
    const { session } = sessionWith(fakeFetchWithLoaders());
    await session.open('blog/a');
    session.removed('blog/b');
    expect(session.current.value?.key).toBe('blog/a');
    session.removed('blog/a');
    expect(session.current.value).toBeUndefined();
  });

  it('closes a new document when its draft is discarded, since there is no saved value to return to', async () => {
    const { session, store } = sessionWith(fakeFetchWithLoaders());
    await session.create('blog/new-post', 'New post');
    session.discarded?.('blog/new-post');
    expect(session.current.value).toBeUndefined();
    store.discard('blog/new-post');
    expect(store.entry('blog/new-post')).toBeUndefined();
  });

  it('keeps the form of a saved document open when its draft is discarded', async () => {
    const { session, store } = sessionWith(fakeFetchWithLoaders());
    await session.open('blog/a');
    const generation = session.current.value?.generation;
    store.set('blog/a', ['data', 'title'], 'Changed');
    session.discarded?.('blog/a');
    expect(session.current.value?.key).toBe('blog/a');
    expect(session.current.value?.generation).not.toBe(generation);
  });
});

describe('createDocumentSession: a discarded draft put back', () => {
  it('stores the draft again, sends it to the preview, and draws the open form again', async () => {
    const { session, store, changed, persistDraft } = sessionWith(
      fakeFetchWithLoaders(),
    );
    await session.open('blog/a');
    store.set('blog/a', ['data', 'title'], 'Changed');
    session.discarded?.('blog/a');
    const generation = session.current.value?.generation;
    const discarded = store.discard('blog/a');
    store.reinstate(discarded);
    persistDraft.mockClear();
    changed.mockClear();
    session.reinstated?.('blog/a');
    expect(persistDraft).toHaveBeenCalledExactlyOnceWith('blog/a');
    expect(changed).toHaveBeenCalledTimes(1);
    expect(session.current.value?.key).toBe('blog/a');
    expect(session.current.value?.generation).toBe((generation ?? 0) + 1);
    expect(session.value.value).toEqual({
      data: { title: 'Changed' },
      body: 'Text',
    });
  });

  it('opens a new document again when its discard closed the form', async () => {
    const { session, store } = sessionWith(fakeFetchWithLoaders());
    await session.create('blog/new-post', 'New post');
    const draft = store.entry('blog/new-post')?.peek().value;
    session.discarded?.('blog/new-post');
    const discarded = store.discard('blog/new-post');
    expect(session.current.value).toBeUndefined();
    store.reinstate(discarded);
    session.reinstated?.('blog/new-post');
    await vi.waitFor(() =>
      expect(session.current.value?.key).toBe('blog/new-post'),
    );
    expect(session.current.value?.pinned).toBe(true);
    expect(session.value.value).toBe(draft);
  });

  it('leaves another open document alone', async () => {
    const { session, store } = sessionWith(fakeFetchWithLoaders());
    await session.open('blog/a');
    store.open('blog/b', { revision: 'r', value: { title: 'B' } });
    store.set('blog/b', ['title'], 'B!');
    const generation = session.current.value?.generation;
    session.reinstated?.('blog/b');
    expect(session.current.value?.key).toBe('blog/a');
    expect(session.current.value?.generation).toBe(generation);
  });

  it('does nothing for a document the store does not hold', async () => {
    const { session, persistDraft } = sessionWith(fakeFetchWithLoaders());
    await session.open('blog/a');
    const generation = session.current.value?.generation;
    session.reinstated?.('blog/gone');
    expect(session.current.value?.generation).toBe(generation);
    expect(persistDraft).toHaveBeenCalledWith('blog/gone');
  });
});

describe('createDocumentSession.changedAt', () => {
  it('is true for a changed path of an open document, and false after it is typed back', async () => {
    const { session, store } = sessionWith(fakeFetchWithLoaders());
    await session.open('blog/a');
    const title = session.changedAt('blog/a', ['data', 'title']);
    expect(title.value).toBe(false);
    store.set('blog/a', ['data', 'title'], 'Changed');
    expect(title.value).toBe(true);
    store.set('blog/a', ['data', 'title'], 'Hello');
    expect(title.value).toBe(false);
  });

  it('is never changed for a document that is not open', () => {
    const { session } = sessionWith(fakeFetchWithLoaders());
    expect(session.changedAt('blog/a', ['data', 'title']).value).toBe(false);
  });
});

describe('createDocumentSession.savedAt', () => {
  it('reads the saved value of the open document at a path, not its draft', async () => {
    const { session, store } = sessionWith(fakeFetchWithLoaders());
    await session.open('blog/a');
    store.set('blog/a', ['data', 'title'], 'Changed');
    expect(session.savedAt('blog/a', ['data', 'title'])).toBe('Hello');
  });

  it('is undefined for a document that is not open', () => {
    const { session } = sessionWith(fakeFetchWithLoaders());
    expect(session.savedAt('blog/a', ['data', 'title'])).toBeUndefined();
  });
});

/** A response the test answers when it chooses: `answer` waits for `resolve`. */
function heldAnswer(): {
  readonly answer: Promise<Response>;
  readonly resolve: (response: Response) => void;
} {
  let resolve: (response: Response) => void = () => undefined;
  const answer = new Promise<Response>((done) => {
    resolve = done;
  });
  return { answer, resolve: (response) => resolve(response) };
}

describe('createDocumentSession: a delete in flight', () => {
  it('refuses an edit to the document being deleted while its answer is pending, and the answer drops only the confirmed draft', async () => {
    const store = createDraftStore();
    const reads = fakeFetchWithLoaders();
    const held = heldAnswer();
    const fetchImpl = vi.fn<FetchLike>(async (_url, init) =>
      init === undefined
        ? Response.json({ documents: [], createdRecords: [], fileErrors: [] })
        : held.answer,
    );
    const workflow = createSaveWorkflow({
      store,
      ready: signal(true),
      fetchImpl,
      persist: vi.fn(),
      refresh: vi.fn(async () => undefined),
      removed: (key) => session.removed(key),
    });
    const session = createDocumentSession({
      fetchImpl: vi.fn<FetchLike>(async (url) => reads(url)),
      store,
      changed: vi.fn(),
      removing: workflow.removing,
    });
    await session.open('blog/a');
    const deleting = workflow.remove('blog/a');
    expect(session.removing.value).toBe(true);
    // The edit is refused: the draft keeps the value the delete was confirmed with.
    expect(session.write(['data', 'title'], 'Edited')).toBe(false);
    expect(store.entry('blog/a')?.peek().value).toStrictEqual({
      data: { title: 'Hello' },
      body: 'Text',
    });
    held.resolve(
      Response.json({ revisions: {}, warnings: [], rebuild: false }),
    );
    await deleting;
    expect(store.entry('blog/a')).toBeUndefined();
    expect(session.current.value).toBeUndefined();
    expect(session.removing.value).toBe(false);
  });
});

describe('createDocumentSession: opens racing a create', () => {
  it('keeps the newer open when a create answers after it, though the create read the schema first', async () => {
    const store = createDraftStore();
    const base = fakeFetchWithLoaders();
    const gate = heldAnswer();
    let schemaReads = 0;
    const fetchImpl = vi.fn<FetchLike>(async (url, init) => {
      if (url !== '/api/schema') return base(url, init);
      schemaReads += 1;
      return schemaReads === 1 ? gate.answer : base(url, init);
    });
    const { session } = sessionWith(fetchImpl);
    const creating = session.create('blog/new-post', 'New post');
    await session.open('blog/a');
    gate.resolve(Response.json(LOADED_SCHEMA));
    await creating;
    expect(session.current.value?.key).toBe('blog/a');
    expect(store.entry('blog/new-post')).toBeUndefined();
  });
});

describe('createDocumentSession: a new document after another', () => {
  it('reopens a new document from its unsaved draft, with no read of the server', async () => {
    const fetchImpl = fakeFetchWithLoaders();
    const { session } = sessionWith(fetchImpl);
    await session.create('blog/new-post', 'New post');
    await session.open('blog/a');
    await session.open('blog/new-post');
    expect(session.current.value).toMatchObject({
      key: 'blog/new-post',
      removable: true,
    });
    expect(session.value.value).toStrictEqual({
      data: { title: 'New post' },
      body: '',
    });
    expect(
      fetchImpl.mock.calls.some(([url]) =>
        String(url).includes('blog%2Fnew-post'),
      ),
    ).toBe(false);
  });
});

describe('createDocumentSession.create: the configured format', () => {
  it('creates a document in the format the site config names for its collection', async () => {
    const fetchImpl = vi.fn<FetchLike>(async (url) =>
      url === '/api/schema'
        ? Response.json({
            collections: [
              {
                name: 'blog',
                loader: {
                  kind: 'glob',
                  pattern: '**/*.{md,json}',
                  base: 'src/content/blog',
                },
                newEntryFormat: 'json',
                schema: {
                  type: 'object',
                  properties: { title: { type: 'string' } },
                },
              },
            ],
          })
        : Response.json({}, { status: 404 }),
    );
    const { session, store } = sessionWith(fetchImpl);
    await session.create('blog/new-post', 'New post');
    expect(session.current.value).toMatchObject({
      key: 'blog/new-post',
      format: 'json',
    });
    expect(store.entry('blog/new-post')?.peek().value).toStrictEqual({
      title: 'New post',
    });
  });
});

/** A fake fetch with the schema `schema`, and the documents of `fakeFetch`. */
function fetchWithSchema(schema: unknown) {
  const base = fakeFetch();
  return vi.fn<FetchLike>(async (url, init) =>
    url === '/api/schema' ? Response.json(schema) : base(url, init),
  );
}

/** A fake fetch of the loaders' schema, in which the documents of `holds` answer when the test says so. */
function fetchHolding(holds: Record<string, Promise<Response>>) {
  const base = fakeFetchWithLoaders();
  return vi.fn<FetchLike>(async (url, init) => {
    const key = decodeURIComponent(url.split('key=')[1] ?? '');
    const held = Object.hasOwn(holds, key) ? holds[key] : undefined;
    return held ?? base(url, init);
  });
}

describe('createDocumentSession: the open counter and the generation', () => {
  it('counts each open and each create once, and a close does not count', async () => {
    const { session } = sessionWith(fakeFetchWithLoaders());
    expect(session.openCount()).toBe(0);
    await session.open('blog/a');
    expect(session.openCount()).toBe(1);
    await session.create('blog/new-post', 'New post');
    expect(session.openCount()).toBe(2);
    session.close();
    expect(session.openCount()).toBe(2);
  });

  it('numbers the generation of each open, a create included', async () => {
    const { session } = sessionWith(fakeFetchWithLoaders());
    await session.open('blog/a');
    expect(session.current.value?.generation).toBe(1);
    await session.create('blog/new-post', 'New post');
    expect(session.current.value?.generation).toBe(2);
  });

  it('leaves the open document alone when the discard is of another document', async () => {
    const { session } = sessionWith(fakeFetchWithLoaders());
    await session.open('blog/a');
    const generation = session.current.value?.generation;
    session.discarded?.('blog/built');
    expect(session.current.value?.key).toBe('blog/a');
    expect(session.current.value?.generation).toBe(generation);
  });
});

describe('createDocumentSession: opens racing a create or a removal', () => {
  it('keeps the newest open when an older open answers last, and a create made after an open is the newer one', async () => {
    const holdA = heldAnswer();
    const holdB = heldAnswer();
    const fetchImpl = fetchHolding({
      'blog/built': holdA.answer,
      'blog/a': holdB.answer,
    });
    const { session } = sessionWith(fetchImpl);
    await session.create('blog/warm', 'Warm');
    const openingA = session.open('blog/built');
    // The older open reaches its held read before the create starts.
    await new Promise((done) => setTimeout(done, 0));
    await session.create('blog/new-post', 'New post');
    const openingB = session.open('blog/a');
    holdB.resolve(Response.json(DOCUMENTS['blog/a']));
    await openingB;
    expect(session.current.value?.key).toBe('blog/a');
    holdA.resolve(Response.json(DOCUMENTS['blog/built']));
    await openingA;
    expect(session.current.value?.key).toBe('blog/a');
  });

  it('does not let an older open answer after a removal that superseded it', async () => {
    const holdB = heldAnswer();
    const holdC = heldAnswer();
    const fetchImpl = fetchHolding({
      'blog/built': holdB.answer,
      'data:src/config.json': holdC.answer,
    });
    const { session } = sessionWith(fetchImpl);
    await session.open('blog/a');
    const openingB = session.open('blog/built');
    session.removed('blog/a');
    const openingC = session.open('data:src/config.json');
    holdC.resolve(Response.json(DOCUMENTS['data:src/config.json']));
    await openingC;
    holdB.resolve(Response.json(DOCUMENTS['blog/built']));
    await openingB;
    expect(session.current.value?.key).toBe('data:src/config.json');
  });

  it('does not drop a create when the page moves while its schema is read, since a create is pinned', async () => {
    const hold = heldAnswer();
    const base = fakeFetchWithLoaders();
    let firstSchemaRead = true;
    const fetchImpl = vi.fn<FetchLike>(async (url, init) => {
      if (url === '/api/schema' && firstSchemaRead) {
        firstSchemaRead = false;
        return hold.answer;
      }
      return base(url, init);
    });
    const { session } = sessionWith(fetchImpl);
    const creating = session.create('blog/new-post', 'New post');
    session.pageMoved();
    hold.resolve(Response.json(LOADED_SCHEMA));
    await creating;
    expect(session.current.value?.key).toBe('blog/new-post');
  });
});

describe('createDocumentSession: a removal', () => {
  it('is nothing to close when no document is open', () => {
    const { session } = sessionWith(fakeFetchWithLoaders());
    expect(() => session.removed('blog/a')).not.toThrow();
  });

  it('makes the document read from the server again', async () => {
    const fetchImpl = fakeFetchWithLoaders();
    const { session } = sessionWith(fetchImpl);
    await session.open('blog/a');
    session.removed('blog/a');
    await session.treeOf('blog/a', undefined);
    const reads = fetchImpl.mock.calls.filter(([url]) =>
      String(url).includes('key=blog%2Fa'),
    );
    expect(reads).toHaveLength(2);
  });
});

describe('createDocumentSession.create: its guards', () => {
  it('shows the failure of a schema read, and opens nothing', async () => {
    const base = fakeFetchWithLoaders();
    const fetchImpl = vi.fn<FetchLike>(async (url, init) =>
      url === '/api/schema'
        ? Response.json(
            { error: 'changes-unavailable', message: 'The schema is broken' },
            { status: 500 },
          )
        : base(url, init),
    );
    const { session, store } = sessionWith(fetchImpl);
    await session.create('blog/new-post', 'New post');
    expect(session.failure.value?.text).toBe('The schema is broken');
    expect(session.current.value).toBeUndefined();
    expect(store.entries().size).toBe(0);
  });

  it('opens nothing in a collection the schema does not name', async () => {
    const { session, store } = sessionWith(fakeFetchWithLoaders());
    await session.create('nope/x', 'X');
    expect(session.current.value).toBeUndefined();
    expect(store.entries().size).toBe(0);
  });

  it('opens nothing in a collection of files of its own whose pattern names no format', async () => {
    const schema = {
      collections: [
        {
          name: 'pages',
          loader: { kind: 'glob', pattern: '**/*.html', base: 'src/pages' },
          schema: { type: 'object' },
        },
      ],
    };
    const { session, store } = sessionWith(fetchWithSchema(schema));
    await session.create('pages/about', 'About');
    expect(session.current.value).toBeUndefined();
    expect(store.entries().size).toBe(0);
  });

  it('creates a document without a persistence hook', async () => {
    const store = createDraftStore();
    const session = createDocumentSession({
      fetchImpl: fakeFetchWithLoaders(),
      store,
      changed: vi.fn(),
    });
    await session.create('blog/new-post', 'New post');
    expect(session.current.value?.key).toBe('blog/new-post');
  });

  it('rebuilds the tree of a document created in this session', async () => {
    const { session } = sessionWith(fakeFetchWithLoaders());
    await session.create('blog/new-post', 'New post');
    expect(session.rebuildTree?.(session.current.value?.generation)).toBe(true);
  });

  it('resets the expanded rows when another document is created', async () => {
    const { session } = sessionWith(fakeFetchWithLoaders());
    await session.open('blog/a');
    session.expand.set(['group'], false);
    await session.create('blog/new-post', 'New post');
    expect(session.expand.entryOf(['group']).value.open).toBe(true);
  });

  it('keeps the expanded rows when the create is for the document already open', async () => {
    const { session } = sessionWith(fakeFetchWithLoaders());
    await session.create('blog/new-post', 'New post');
    session.expand.set(['group'], false);
    await session.create('blog/new-post', 'Again');
    expect(session.expand.entryOf(['group']).value.open).toBe(false);
  });

  it('shows an unsaved draft whose collection the schema does not name as the server answers it', async () => {
    const { session, store } = sessionWith(fakeFetchWithLoaders());
    store.open(
      'nope/x',
      { revision: null, value: undefined },
      { baseRevision: null, value: { title: 'X' } },
    );
    await session.open('nope/x');
    expect(session.failure.value?.text).toBe('Unknown document');
    expect(session.current.value).toBeUndefined();
  });
});

describe('createDocumentSession: an open document whose draft the store no longer holds', () => {
  it('reads it as clean and without a value, and still rebuilds its tree', async () => {
    const { session, store } = sessionWith(fakeFetchWithLoaders());
    await session.open('blog/a');
    const generation = session.current.value?.generation;
    store.forget('blog/a');
    expect(session.dirty.value).toBe(false);
    expect(session.value.value).toBeUndefined();
    expect(session.rebuildTree?.(generation)).toBe(true);
  });
});

describe('createDocumentSession: the formats the server cannot write', () => {
  it('opens no draft in a collection whose new files the server cannot write', async () => {
    const schema = {
      collections: [
        {
          name: 'config',
          loader: { kind: 'glob', pattern: '**/*.toml', base: 'src/config' },
          schema: { type: 'object' },
        },
      ],
    };
    const { session, store } = sessionWith(fetchWithSchema(schema));
    await session.create('config/site', 'Site');
    expect(session.current.value).toBeUndefined();
    expect(store.entries().size).toBe(0);
  });
});

describe('createDocumentSession: a delete while another document is opening', () => {
  it('shows a document opened while a delete of another document completes, without a later open', async () => {
    const deleteAnswer = heldAnswer();
    const readB = heldAnswer();
    const store = createDraftStore();
    const session = createDocumentSession({
      fetchImpl: fetchHolding({ 'blog/built': readB.answer }),
      store,
      changed: vi.fn(),
    });
    const workflow = createSaveWorkflow({
      store,
      ready: signal(true),
      fetchImpl: vi.fn<FetchLike>(async (_url, init) =>
        init === undefined
          ? Response.json({ documents: [], createdRecords: [], fileErrors: [] })
          : deleteAnswer.answer,
      ),
      persist: vi.fn(),
      refresh: vi.fn(async () => undefined),
      removed: (key) => session.removed(key),
    });
    await session.open('blog/a');
    const deleting = workflow.remove('blog/a');
    const opening = session.open('blog/built');
    deleteAnswer.resolve(
      Response.json({ revisions: {}, warnings: [], rebuild: false }),
    );
    await deleting;
    readB.resolve(Response.json(DOCUMENTS['blog/built']));
    await opening;
    expect(session.current.value?.key).toBe('blog/built');
  });
});

describe('createDocumentSession: a delete of a document that is still opening', () => {
  it('does not show the document once its delete completes, and a later open is not superseded by it', async () => {
    const readA = heldAnswer();
    const readC = heldAnswer();
    const session = createDocumentSession({
      fetchImpl: fetchHolding({
        'blog/built': readA.answer,
        'data:src/config.json': readC.answer,
      }),
      store: createDraftStore(),
      changed: vi.fn(),
    });
    await session.open('blog/a');
    const openingA = session.open('blog/built');
    await new Promise((done) => setTimeout(done, 0));
    session.removed('blog/built');
    const openingC = session.open('data:src/config.json');
    readC.resolve(Response.json(DOCUMENTS['data:src/config.json']));
    await openingC;
    readA.resolve(Response.json(DOCUMENTS['blog/built']));
    await openingA;
    expect(session.current.value?.key).toBe('data:src/config.json');
  });
});

describe('createDocumentSession.create: a collection whose root is a union', () => {
  const UNION_LOADERS = {
    collections: [
      {
        name: 'pages',
        loader: { kind: 'glob', pattern: '**/*.yaml' },
        schema: {
          oneOf: [
            {
              type: 'object',
              properties: {
                kind: { type: 'string', const: 'count' },
                total: { type: 'number' },
              },
              required: ['kind', 'total'],
            },
          ],
          cmsDiscriminator: 'kind',
        },
      },
    ],
  };

  it('opens a new document of the chosen type, with its discriminator and required fields as the draft', async () => {
    const fetchImpl = vi.fn<FetchLike>(async () =>
      Response.json(UNION_LOADERS),
    );
    const { session, store } = sessionWith(fetchImpl);
    await session.create('pages/tally', 'Tally', 'count');
    expect(session.current.value).toMatchObject({
      key: 'pages/tally',
      format: 'yaml',
    });
    expect(store.entry('pages/tally')?.peek().value).toStrictEqual({
      kind: 'count',
      total: '',
    });
  });

  it('names the key of the type on the tree of a document whose root is a union', async () => {
    const { session } = sessionWith(
      vi.fn<FetchLike>(async () => Response.json(UNION_LOADERS)),
    );
    await session.create('pages/tally', 'Tally', 'count');
    expect(
      (await session.treeOf('pages/tally', { kind: 'count', total: 0 }))
        ?.rootDiscriminator,
    ).toBe('kind');
  });

  it('opens nothing for a type the root union does not have', async () => {
    const fetchImpl = vi.fn<FetchLike>(async () =>
      Response.json(UNION_LOADERS),
    );
    const { session, store } = sessionWith(fetchImpl);
    await session.create('pages/tally', 'Tally', 'other');
    expect(session.current.value).toBeUndefined();
    expect(store.entries().size).toBe(0);
  });
});

describe('createDocumentSession: showing a document on the site', () => {
  const schema = {
    collections: [
      {
        name: 'blog',
        loader: { kind: 'glob', pattern: '**/*.md' },
        schema: {
          type: 'object',
          required: ['draft'],
          properties: {
            title: { type: 'string' },
            draft: { type: 'boolean' },
          },
        },
      },
      {
        name: 'pages',
        fixed: true,
        schema: {
          type: 'object',
          properties: { draft: { type: 'boolean' } },
        },
      },
    ],
  };
  const saved = (key: string, data: Record<string, unknown>) => ({
    key,
    format: 'md',
    editable: true,
    revision: 'r',
    buildTime: false,
    value: { data, body: '' },
  });

  function shownSession(documents: Record<string, unknown>) {
    return sessionWith(
      vi.fn<FetchLike>(async (url) =>
        Response.json(
          url === '/api/schema'
            ? schema
            : documents[decodeURIComponent(url.split('key=')[1] ?? '')],
        ),
      ),
    );
  }

  it('reads a missing value as shown, and opening writes nothing', async () => {
    const { session, changed } = shownSession({
      'blog/a': saved('blog/a', { title: 'A' }),
    });
    await session.open('blog/a');
    expect(session.current.value?.visibility?.field).toBe('draft');
    expect(session.hidden.value).toBe(false);
    expect(session.dirty.value).toBe(false);
    expect(changed).not.toHaveBeenCalled();
  });

  it('writes the field when the document is hidden and shown again', async () => {
    const { session, store } = shownSession({
      'blog/a': saved('blog/a', { draft: false }),
    });
    await session.open('blog/a');
    session.setShown(false);
    expect(session.hidden.value).toBe(true);
    expect(store.entry('blog/a')?.peek().value).toEqual({
      data: { draft: true },
      body: '',
    });
    expect(session.dirty.value).toBe(true);
    session.setShown(true);
    expect(session.hidden.value).toBe(false);
    expect(session.dirty.value).toBe(false);
  });

  it.each(['rebuildTree', 'reinstated'] as const)(
    'reads the switch of the type a root union holds now, after %s',
    async (step) => {
      const branch = (kind: string, rest: Record<string, unknown>) => ({
        type: 'object',
        properties: { kind: { type: 'string', const: kind }, ...rest },
        required: ['kind'],
      });
      const union = {
        collections: [
          {
            name: 'notes',
            schema: {
              oneOf: [
                branch('post', { draft: { type: 'boolean' } }),
                branch('link', { url: { type: 'string' } }),
              ],
              cmsDiscriminator: 'kind',
            },
          },
        ],
      };
      const { session } = sessionWith(
        vi.fn<FetchLike>(async (url) =>
          Response.json(
            url === '/api/schema'
              ? union
              : {
                  key: 'notes/a',
                  format: 'json',
                  editable: true,
                  revision: 'r',
                  buildTime: false,
                  value: { kind: 'broken', draft: true },
                },
          ),
        ),
      );
      const redraw = () => {
        if (step === 'rebuildTree') session.rebuildTree?.();
        else session.reinstated?.('notes/a');
      };
      await session.open('notes/a');
      expect(session.current.value?.visibility).toBeUndefined();
      session.write(['kind'], 'post');
      redraw();
      expect(session.current.value?.visibility?.field).toBe('draft');
      expect(session.hidden.value).toBe(true);
      session.write(['kind'], 'link');
      redraw();
      expect(session.current.value?.visibility).toBeUndefined();
      expect(session.hidden.value).toBe(false);
    },
  );

  it('ignores a switch from an earlier opening', async () => {
    const { session } = shownSession({
      'blog/a': saved('blog/a', { draft: false }),
    });
    await session.open('blog/a');
    session.setShown(false, (session.current.value?.generation ?? 0) - 1);
    expect(session.hidden.value).toBe(false);
  });

  it('never writes a document that is always shown', async () => {
    const { session } = shownSession({
      'pages/home': saved('pages/home', { draft: true }),
    });
    await session.open('pages/home');
    expect(session.current.value?.visibility?.always).toBe(true);
    session.setShown(false);
    expect(session.hidden.value).toBe(false);
    expect(session.dirty.value).toBe(false);
  });

  it('gives a read-only document no switch', async () => {
    const { session } = shownSession({
      'blog/a': { ...saved('blog/a', { draft: true }), editable: false },
    });
    await session.open('blog/a');
    expect(session.current.value?.visibility).toBeUndefined();
    session.setShown(true);
    expect(session.hidden.value).toBe(false);
  });

  it('creates a shown document with the field its schema requires', async () => {
    const { session, store } = shownSession({});
    await session.create('blog/new', 'New');
    expect(store.entry('blog/new')?.peek().value).toEqual({
      data: { title: 'New', draft: false },
      body: '',
    });
    expect(session.current.value?.visibility?.field).toBe('draft');
    expect(session.hidden.value).toBe(false);
  });
});

describe('switchOf', () => {
  const rule = {
    field: 'draft',
    hiddenWhen: true,
    always: false,
    hiddenIfMissing: false,
    writeOnCreate: false,
  };
  const openWith = (
    kind: 'boolean' | 'json',
    visibility: OpenDocument['visibility'],
  ): OpenDocument => ({
    key: 'blog/a',
    generation: 1,
    format: 'json',
    tree: {
      fields: [{ kind, path: 'draft', key: 'draft', label: 'Draft' } as never],
    },
    ...(visibility === undefined ? {} : { visibility }),
  });

  it('takes the boolean field out of the body', () => {
    const open = openWith('boolean', rule);
    expect(switchOf(open)).toEqual({ rule, lifted: open.tree.fields[0] });
  });

  it('is not drawn for a value that is no boolean, or without a rule', () => {
    expect(switchOf(openWith('json', rule))).toBeUndefined();
    expect(switchOf(openWith('boolean', undefined))).toBeUndefined();
  });

  it('is drawn for a document that is always shown, and leaves the json in the body', () => {
    const always = { ...rule, always: true };
    expect(switchOf(openWith('json', always))).toEqual({
      rule: always,
      lifted: undefined,
    });
  });
});

describe('createDocumentSession.usersOf', () => {
  const places = [
    {
      document: 'blog/b',
      title: 'Second post',
      path: ['author'],
    },
  ];

  it('gives the places the server names, asked for by the key of the document', async () => {
    const fetchImpl = vi.fn<FetchLike>(async () => Response.json({ places }));
    const session = createDocumentSession({
      fetchImpl,
      store: createDraftStore(),
      changed: vi.fn(),
    });
    await expect(session.usersOf('blog/a')).resolves.toStrictEqual(places);
    expect(fetchImpl.mock.calls.map(([url]) => url)).toStrictEqual([
      '/api/documents/usage?key=blog%2Fa',
    ]);
  });

  it.each([
    ['a server error', 500, { error: 'changes-unavailable', message: 'no' }],
    ['a missing answer', 404, { error: 'unknown-document', message: 'no' }],
  ])('gives nothing when the server gives %s', async (_name, status, body) => {
    const session = createDocumentSession({
      fetchImpl: async () => Response.json(body, { status }),
      store: createDraftStore(),
      changed: vi.fn(),
    });
    await expect(session.usersOf('blog/a')).resolves.toBeUndefined();
  });
});

describe('createDocumentSession: the label of the body', () => {
  it('builds every tree with the label read then, and a rebuild reads it again', async () => {
    let label = 'Content';
    const session = createDocumentSession({
      fetchImpl: fakeFetch(),
      store: createDraftStore(),
      changed: vi.fn(),
      bodyLabel: () => label,
    });
    await session.open('blog/a');
    expect(session.current.value?.tree.body?.label).toBe('Content');
    label = 'Contenido';
    expect((await session.treeOf('blog/a', {}))?.tree.body?.label).toBe(
      'Contenido',
    );
    expect((await session.searchable('blog/a'))?.tree.body?.label).toBe(
      'Contenido',
    );
    expect(session.rebuildTree?.()).toBe(true);
    expect(session.current.value?.tree.body?.label).toBe('Contenido');
  });
});

describe('createDocumentSession.typedName', () => {
  it('is the typed name of a document that was never saved, kept when emptied, and forgotten with the document', async () => {
    const store = createDraftStore();
    const session = createDocumentSession({
      fetchImpl: fakeFetch(),
      store,
      changed: () => undefined,
    });
    const draft = (title: string) =>
      store.open(
        'blog/new',
        { revision: null, value: undefined },
        { baseRevision: null, value: { title } },
      );
    draft('Spring');
    const name = session.typedName('blog/new');
    expect(name.value).toBe('Spring');
    store.set('blog/new', ['title'], 'Summer');
    expect(name.value).toBe('Summer');
    store.set('blog/new', ['title'], '');
    expect(name.value).toBe('Summer');
    store.saved('blog/new', 'r1', { title: '' });
    expect(name.value).toBeUndefined();
    session.removed('blog/new');
    store.forget('blog/new');
    draft('');
    expect(session.typedName('blog/new').value).toBe('New');
  });

  it('is undefined for a document that is not open', () => {
    const session = createDocumentSession({
      fetchImpl: fakeFetch(),
      store: createDraftStore(),
      changed: () => undefined,
    });
    expect(session.typedName('blog/none').value).toBeUndefined();
  });
});

describe('createDocumentSession.open while signed out', () => {
  it.each(['/api/schema', '/api/documents?key=blog%2Fa'])(
    'shows no failure of its own when %s is refused',
    async (refusedUrl) => {
      const documents = fakeFetch();
      const { session } = sessionWith(
        vi.fn<FetchLike>(async (...args) =>
          args[0] === refusedUrl
            ? Response.json(
                { error: 'signed-out', message: 'You are signed out.' },
                { status: 401 },
              )
            : documents(...args),
        ),
      );
      await session.open('blog/a');
      expect(session.current.value).toBeUndefined();
      expect(session.failure.value).toBeUndefined();
    },
  );

  it.each(['/api/schema', '/api/documents?key=blog%2Fa'])(
    'shows no failure of its own when a copy is refused %s',
    async (refusedUrl) => {
      const documents = fakeFetchWithLoaders();
      const { session, store } = sessionWith(
        vi.fn<FetchLike>(async (...args) =>
          args[0] === refusedUrl
            ? Response.json(
                { error: 'signed-out', message: 'You are signed out.' },
                { status: 401 },
              )
            : documents(...args),
        ),
      );
      await session.create('blog/b', 'Copy', undefined, 'blog/a');
      expect(store.entry('blog/b')).toBeUndefined();
      expect(session.failure.value).toBeUndefined();
    },
  );
});

describe('createDocumentSession.create: a copy', () => {
  const STAGED = `http://cms.test/media/staging/${'ab'.repeat(32)}.png`;

  it('holds what the source holds now, unsaved changes included, and leaves the source as it was', async () => {
    const { session, store, changed, persistDraft } = sessionWith(
      fakeFetchWithLoaders(),
    );
    await session.open('blog/a');
    session.write(['body'], 'Typed, not saved');
    session.write(['data', 'cover'], STAGED);
    changed.mockClear();
    await session.create('blog/b', 'Copy', undefined, 'blog/a');
    const copy = {
      data: { title: 'Copy', cover: STAGED },
      body: 'Typed, not saved',
    };
    expect(session.current.value?.key).toBe('blog/b');
    expect(session.value.value).toStrictEqual(copy);
    expect(store.entry('blog/a')?.value.value).toStrictEqual({
      data: { title: 'Hello', cover: STAGED },
      body: 'Typed, not saved',
    });
    expect(persistDraft).toHaveBeenLastCalledWith('blog/b');
    expect(changed).toHaveBeenCalledTimes(1);

    // Neither takes the picture from the other: not by a discard, nor by a save.
    store.discard('blog/a');
    expect(session.value.value).toStrictEqual(copy);
    store.saved('blog/b', 'r-b', {
      data: { title: 'Copy', cover: '../media/abababababababab.png' },
      body: 'Typed, not saved',
    });
    expect(store.entry('blog/a')?.value.value).toStrictEqual({
      data: { title: 'Hello' },
      body: 'Text',
    });
  });

  it('keeps the picture in the other when either of the two is saved', async () => {
    const { session, store } = sessionWith(fakeFetchWithLoaders());
    await session.open('blog/a');
    session.write(['data', 'cover'], STAGED);
    await session.create('blog/b', 'Copy', undefined, 'blog/a');
    const saved = (title: string, body: string) => ({
      data: { title, cover: '../media/abababababababab.png' },
      body,
    });
    store.saved('blog/a', 'r-a2', saved('Hello', 'Text'));
    expect(store.entry('blog/b')?.value.value).toStrictEqual({
      data: { title: 'Copy', cover: STAGED },
      body: 'Text',
    });
    expect(store.entry('blog/b')?.value.dirty).toBe(true);
  });

  it('names the file its first save will write, also when it is opened again', async () => {
    const { session } = sessionWith(fakeFetchWithLoaders());
    await session.create('blog/es/b', 'Copy', undefined, 'blog/a');
    expect(session.current.value?.file).toBe('src/content/blog/es/b.md');
    await session.open('blog/a');
    await session.open('blog/es/b');
    expect(session.current.value?.file).toBe('src/content/blog/es/b.md');
  });

  it('names that file for a draft restored with no record of it', async () => {
    const { session, store } = sessionWith(fakeFetchWithLoaders());
    store.open(
      'blog/b',
      { revision: null, value: undefined },
      { baseRevision: null, value: { data: { title: 'B' }, body: '' } },
    );
    await session.open('blog/b');
    expect(session.current.value?.file).toBe('src/content/blog/b.md');
  });

  it('reads the saved value of a source with no draft', async () => {
    const { session } = sessionWith(fakeFetchWithLoaders());
    await session.create('blog/b', 'Copy', undefined, 'blog/a');
    expect(session.value.value).toStrictEqual({
      data: { title: 'Copy' },
      body: 'Text',
    });
  });

  it('copies a source that was never saved, with no read of it', async () => {
    const fetchImpl = fakeFetchWithLoaders();
    const { session } = sessionWith(fetchImpl);
    await session.create('blog/new-post', 'New post');
    session.write(['body'], 'Draft only');
    await session.create('blog/b', 'Copy', undefined, 'blog/new-post');
    expect(session.value.value).toStrictEqual({
      data: { title: 'Copy' },
      body: 'Draft only',
    });
    expect(
      fetchImpl.mock.calls.some(([url]) =>
        String(url).includes('blog%2Fnew-post'),
      ),
    ).toBe(false);
  });

  it('creates nothing when the source cannot be read, and says so', async () => {
    const { session, store } = sessionWith(fakeFetchWithLoaders());
    await session.open('blog/a');
    await session.create('blog/b', 'Copy', undefined, 'blog/gone');
    expect(session.current.value?.key).toBe('blog/a');
    expect(store.entry('blog/b')).toBeUndefined();
    expect(session.failure.value).toBeDefined();
  });

  it('opens the source in place of a copy when its file does not parse', async () => {
    const { session, store } = sessionWith(fakeFetchWithLoaders());
    await session.open('blog/a');
    await session.create('blog/b', 'Copy', undefined, 'blog/broken');
    expect(session.current.value).toMatchObject({
      key: 'blog/broken',
      unreadable: 'Unexpected token',
    });
    expect(store.entry('blog/b')).toBeUndefined();
  });

  it('creates nothing when another document is opened while the source is read', async () => {
    const gate = heldAnswer();
    const base = fakeFetchWithLoaders();
    const reading = heldAnswer();
    const fetchImpl = vi.fn<FetchLike>(async (url, init) => {
      if (!url.includes('blog%2Fslow')) return base(url, init);
      reading.resolve(new Response());
      return gate.answer;
    });
    const { session, store } = sessionWith(fetchImpl);
    const creating = session.create('blog/b', 'Copy', undefined, 'blog/slow');
    await reading.answer;
    await session.open('blog/a');
    gate.resolve(Response.json(DOCUMENTS['blog/a']));
    await creating;
    expect(session.current.value?.key).toBe('blog/a');
    expect(store.entry('blog/b')).toBeUndefined();
  });
});

describe('createDocumentSession.create: a copy of another format', () => {
  it('is open in the format of its file, so a write goes where the draft is read', async () => {
    const schema = {
      collections: [
        {
          name: 'notes',
          loader: {
            kind: 'glob',
            pattern: '**/*.{json,md}',
            base: 'src/content/notes',
          },
          schema: SCHEMA.collections[0]?.schema,
        },
      ],
    };
    const store = createDraftStore();
    const session = createDocumentSession({
      fetchImpl: async (url) =>
        url === '/api/schema'
          ? Response.json(schema)
          : Response.json({
              key: 'notes/a',
              file: 'src/content/notes/a.md',
              format: 'md',
              editable: true,
              buildTime: false,
              revision: 'r',
              value: { data: { title: 'A' }, body: 'Text' },
            }),
      store,
      changed: () => {},
    });
    await session.create('notes/b', 'B', undefined, 'notes/a');
    expect(session.current.value?.format).toBe('md');
    session.write(['data', 'title'], 'C');
    expect(store.entry('notes/b')?.peek().value).toStrictEqual({
      data: { title: 'C' },
      body: 'Text',
    });
  });
});

describe('createDocumentSession.copiable: a page in a folder of its own', () => {
  const entry = {
    name: 'notes',
    loader: { kind: 'glob' as const, pattern: '**/*.md', base: 'src/notes' },
  };
  const FILE = 'src/notes/a/index.md';
  const source = () =>
    Response.json({
      key: 'notes/a',
      file: FILE,
      format: 'md',
      editable: true,
      buildTime: false,
      revision: 'r',
      value: { data: {}, body: 'Text' },
    });

  it('reads its source once, and again after a read that failed', async () => {
    let fails = true;
    const reads: string[] = [];
    const session = createDocumentSession({
      fetchImpl: async (url) => {
        if (url === '/api/schema')
          return Response.json({ collections: [entry] });
        reads.push(url);
        return fails ? new Response('', { status: 500 }) : source();
      },
      store: createDraftStore(),
      changed: () => {},
    });
    const ask = () => session.copiable('notes/a', entry, FILE);
    expect(ask()).toBe(false);
    expect(ask()).toBe(false);
    await vi.waitFor(() => expect(reads).toHaveLength(1));
    fails = false;
    await vi.waitFor(() => expect(ask()).toBe(true));
    expect(ask()).toBe(true);
    expect(reads).toHaveLength(2);
  });
});
