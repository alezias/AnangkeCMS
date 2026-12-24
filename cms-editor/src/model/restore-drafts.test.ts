import { describe, expect, it, vi } from 'vitest';
import { createDraftStore } from './draft-store.ts';
import { mergeOverlay } from './overlay.ts';
import { createDraftRestoration } from './restore-drafts.ts';

describe('stored drafts on load', () => {
  it('starts ready with no stored drafts or errors', () => {
    const restoration = createDraftRestoration({
      store: createDraftStore(),
      drafts: [],
      fetchImpl: vi.fn(),
      changed: vi.fn(),
      conflict: vi.fn(),
      remove: vi.fn(),
    });
    expect(restoration.ready.value).toBe(true);
    expect(restoration.errors.value).toEqual([]);
    expect(restoration.missing.value).toEqual([]);
    expect(restoration.pending.value).toBe(false);
  });
  it('blocks actions while restoring and ignores a second restore call', async () => {
    let respond: (response: Response) => void = () => undefined;
    const fetchImpl = vi.fn(
      () =>
        new Promise<Response>((resolve) => {
          respond = resolve;
        }),
    );
    const restoration = createDraftRestoration({
      store: createDraftStore(),
      drafts: [{ documentKey: 'a', baseRevision: 'r', value: 2 }],
      fetchImpl,
      changed: vi.fn(),
      conflict: vi.fn(),
      remove: vi.fn(),
    });
    const first = restoration.restore();
    expect(restoration.pending.value).toBe(true);
    expect(restoration.ready.value).toBe(false);
    await restoration.restore();
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    respond(
      Response.json({
        key: 'a',
        revision: 'r',
        format: 'json',
        editable: true,
        buildTime: false,
        value: 1,
      }),
    );
    await first;
    expect(restoration.pending.value).toBe(false);
    expect(restoration.ready.value).toBe(true);
  });
  it('removes only the selected missing draft', async () => {
    const restoration = createDraftRestoration({
      store: createDraftStore(),
      drafts: [
        { documentKey: 'a', baseRevision: 'r', value: 1 },
        { documentKey: 'b', baseRevision: 'r', value: 2 },
      ],
      fetchImpl: async () =>
        Response.json(
          { error: 'document-missing', message: 'gone' },
          { status: 404 },
        ),
      changed: vi.fn(),
      conflict: vi.fn(),
      remove: vi.fn(),
    });
    await restoration.restore();
    expect(restoration.missing.value.map((draft) => draft.documentKey)).toEqual(
      ['a', 'b'],
    );
    expect(restoration.errors.value).toEqual([]);
    restoration.discard('a');
    expect(restoration.missing.value.map((draft) => draft.documentKey)).toEqual(
      ['b'],
    );
  });
  it('restores every existing document, flags changed revisions, and keeps missing drafts out of the preview', async () => {
    const store = createDraftStore();
    const conflict = vi.fn();
    const changed = vi.fn();
    const remove = vi.fn();
    const drafts = [
      {
        documentKey: 'page/a',
        baseRevision: 'r1',
        value: { title: 'A draft' },
      },
      {
        documentKey: 'other/b',
        baseRevision: 'old',
        value: { title: 'B draft' },
      },
      {
        documentKey: 'gone/c',
        baseRevision: 'r1',
        value: { title: 'C draft' },
      },
    ];
    const restoration = createDraftRestoration({
      store,
      drafts,
      conflict,
      changed,
      remove,
      fetchImpl: async (url) => {
        const key = decodeURIComponent(url.split('key=')[1] ?? '');
        if (key === 'gone/c')
          return Response.json(
            { error: 'unknown-document', message: 'gone' },
            { status: 404 },
          );
        return Response.json({
          key,
          revision: key === 'page/a' ? 'r1' : 'r2',
          format: 'json',
          editable: true,
          buildTime: false,
          value: { title: 'server' },
        });
      },
    });
    expect(restoration.ready.value).toBe(false);
    await restoration.restore();
    expect(restoration.ready.value).toBe(true);
    expect(store.dirtyKeys()).toEqual(['page/a', 'other/b']);
    expect(
      mergeOverlay({ documents: {}, media: {} }, store.entries(), {}).documents,
    ).toEqual({
      'page/a': { title: 'A draft' },
      'other/b': { title: 'B draft' },
    });
    expect(conflict).toHaveBeenCalledExactlyOnceWith('other/b', 'r2', {
      title: 'server',
    });
    expect(restoration.missing.value).toEqual([drafts[2]]);
    restoration.discard('gone/c');
    expect(remove).toHaveBeenCalledExactlyOnceWith('gone/c');
    expect(restoration.missing.value).toEqual([]);
    expect(changed).toHaveBeenCalledTimes(2);
  });

  it('blocks save on a failed read and allows a retry without overwriting restored edits', async () => {
    const store = createDraftStore();
    let fails = true;
    const restore = createDraftRestoration({
      store,
      drafts: [{ documentKey: 'a', baseRevision: 'r', value: 2 }],
      remove: vi.fn(),
      changed: vi.fn(),
      conflict: vi.fn(),
      fetchImpl: async () =>
        fails
          ? new Response('offline', { status: 503 })
          : Response.json({
              key: 'a',
              revision: 'r',
              format: 'json',
              editable: true,
              buildTime: false,
              value: 1,
            }),
    });
    await restore.restore();
    expect(restore.ready.value).toBe(false);
    expect(restore.errors.value).toStrictEqual([
      {
        level: 'error',
        text: 'Your unsaved changes could not be restored.',
        field: 'a',
      },
    ]);
    fails = false;
    await restore.restore();
    expect(restore.ready.value).toBe(true);
    expect(store.entry('a')?.value.value).toBe(2);
  });

  it.each<[string, () => Promise<Response>]>([
    ['a 500', async () => new Response('boom', { status: 500 })],
    ['a 503', async () => new Response('offline', { status: 503 })],
    ['no answer', () => Promise.reject(new TypeError('Failed to fetch'))],
  ])(
    'says the unsaved changes could not be restored for %s, never that a save did not happen',
    async (_, answer) => {
      const restore = createDraftRestoration({
        store: createDraftStore(),
        drafts: [{ documentKey: 'a', baseRevision: 'r', value: 2 }],
        remove: vi.fn(),
        changed: vi.fn(),
        conflict: vi.fn(),
        fetchImpl: answer,
      });
      await restore.restore();
      expect(restore.errors.value).toStrictEqual([
        {
          level: 'error',
          text: 'Your unsaved changes could not be restored.',
          field: 'a',
        },
      ]);
    },
  );
  it('does not replace a restored edit or reopen a discarded missing draft on retry', async () => {
    const store = createDraftStore();
    let bFails = true;
    const fetchImpl = vi.fn(async (url: string) => {
      const key = decodeURIComponent(url.split('key=')[1] ?? '');
      if (key === 'gone')
        return Response.json(
          { error: 'document-missing', message: 'gone' },
          { status: 404 },
        );
      if (key === 'b' && bFails)
        return new Response('offline', { status: 503 });
      return Response.json({
        key,
        revision: 'r',
        format: 'json',
        editable: true,
        buildTime: false,
        value: 1,
      });
    });
    const restoration = createDraftRestoration({
      store,
      fetchImpl,
      changed: vi.fn(),
      conflict: vi.fn(),
      remove: vi.fn(),
      drafts: [
        { documentKey: 'a', baseRevision: 'r', value: 2 },
        { documentKey: 'gone', baseRevision: 'r', value: 3 },
        { documentKey: 'b', baseRevision: 'r', value: 4 },
      ],
    });
    await restoration.restore();
    expect(restoration.ready.value).toBe(false);
    restoration.discard('gone');
    store.set('a', [], 9);
    bFails = false;
    await restoration.restore();
    expect(restoration.ready.value).toBe(true);
    expect(restoration.missing.value).toEqual([]);
    expect(store.entry('a')?.value.value).toBe(9);
    expect(store.entry('b')?.value.value).toBe(4);
    expect(fetchImpl).toHaveBeenCalledTimes(4);
  });

  it('stays blocked when a restore fails part way through', async () => {
    const restoration = createDraftRestoration({
      store: createDraftStore(),
      drafts: [{ documentKey: 'a', baseRevision: 'r', value: 1 }],
      fetchImpl: async () =>
        Response.json({
          key: 'a',
          revision: 'r',
          format: 'json',
          editable: true,
          buildTime: false,
          value: 1,
        }),
      changed: () => {
        throw new Error('boom');
      },
      conflict: vi.fn(),
      remove: vi.fn(),
    });
    await expect(restoration.restore()).rejects.toThrow('boom');
    expect(restoration.pending.value).toBe(false);
    expect(restoration.ready.value).toBe(false);
  });

  it('drops the stored key of a draft that equals the document, and keeps the key of one that differs', async () => {
    const store = createDraftStore();
    const remove = vi.fn();
    const restoration = createDraftRestoration({
      store,
      drafts: [
        { documentKey: 'same/a', baseRevision: 'r1', value: { title: 'S' } },
        { documentKey: 'diff/b', baseRevision: 'r1', value: { title: 'D' } },
      ],
      fetchImpl: async (url) =>
        Response.json({
          key: decodeURIComponent(url.split('key=')[1] ?? ''),
          revision: 'r1',
          format: 'json',
          editable: true,
          buildTime: false,
          value: { title: 'S' },
        }),
      changed: vi.fn(),
      conflict: vi.fn(),
      remove,
    });
    await restoration.restore();
    expect(remove).toHaveBeenCalledExactlyOnceWith('same/a');
    expect(store.dirtyKeys()).toEqual(['diff/b']);
  });
});
