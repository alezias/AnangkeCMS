import type { DocumentListBody } from 'cms-contract';
import { describe, expect, it, vi } from 'vitest';
import type { ApiResult } from '../api/api.ts';
import { wholeCollectionsOf } from './whole-collections.ts';

function listing(...keys: string[]): ApiResult<DocumentListBody> {
  return {
    ok: true,
    body: {
      documents: keys.map((key) => ({
        key,
        revision: 'r',
        format: 'json' as const,
        editable: true,
        buildTime: false,
        title: key,
      })),
    },
  };
}

const LISTS: Record<string, ApiResult<DocumentListBody>> = {
  post: listing('post/a', 'post/b'),
  author: listing('author/ana', 'author/bo'),
  solo: listing('solo/only'),
  none: listing(),
};
const list = vi.fn(async (collection: string) => {
  const found = Object.hasOwn(LISTS, collection)
    ? LISTS[collection]
    : undefined;
  if (found === undefined) throw new Error('not listed');
  return found;
});

describe('wholeCollectionsOf', () => {
  it('reports a collection whose every document the page read', async () => {
    expect(await wholeCollectionsOf(['post/b', 'post/a'], list)).toStrictEqual([
      'post',
    ]);
  });

  it('does not report a collection the page read in part', async () => {
    expect(
      await wholeCollectionsOf(['post/a', 'author/ana', 'author/bo'], list),
    ).toStrictEqual(['author']);
  });

  it('does not report a collection of one document: reading it is reading one document', async () => {
    expect(await wholeCollectionsOf(['solo/only'], list)).toStrictEqual([]);
  });

  it('keeps the order of the first read, and asks for each collection once', async () => {
    list.mockClear();
    expect(
      await wholeCollectionsOf(
        ['author/ana', 'post/a', 'author/bo', 'post/b'],
        list,
      ),
    ).toStrictEqual(['author', 'post']);
    expect(list.mock.calls).toStrictEqual([['author'], ['post']]);
  });

  it('skips keys with no collection, and a collection that cannot be read or whose list failed', async () => {
    const failing = vi.fn(
      async (collection: string): Promise<ApiResult<DocumentListBody>> =>
        collection === 'post'
          ? { ok: false, failure: { kind: 'network', status: 0, text: 'down' } }
          : Promise.reject(new Error('gone')),
    );
    expect(
      await wholeCollectionsOf(['top', '/lead', 'post/a', 'other/x'], failing),
    ).toStrictEqual([]);
    expect(failing.mock.calls).toStrictEqual([['post'], ['other']]);
  });

  it('gives an empty collection no note', async () => {
    expect(await wholeCollectionsOf(['none/ghost'], list)).toStrictEqual([]);
  });

  it('never asks for a collection of a data: document', async () => {
    list.mockClear();
    expect(
      await wholeCollectionsOf(
        ['data:src/config/menu.json', 'data:x/y/z'],
        list,
      ),
    ).toStrictEqual([]);
    expect(list).not.toHaveBeenCalled();
  });

  it('reports a collection the page fetched document by document, the same as one read at once', async () => {
    expect(
      await wholeCollectionsOf(['post/a', 'author/ana', 'post/b'], list),
    ).toStrictEqual(['post']);
  });

  it('asks for nothing when the page read nothing', async () => {
    list.mockClear();
    expect(await wholeCollectionsOf([], list)).toStrictEqual([]);
    expect(list).not.toHaveBeenCalled();
  });
});
