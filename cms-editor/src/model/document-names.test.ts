import { type DocumentListBody, documentName } from 'cms-contract';
import { describe, expect, it, vi } from 'vitest';
import type { ApiResult } from '../api/api.ts';
import { createDocumentNames } from './document-names.ts';

function listOf(...titles: [string, string][]): ApiResult<DocumentListBody> {
  return {
    ok: true,
    body: {
      documents: titles.map(([key, title]) => ({
        key,
        revision: 'r',
        format: 'json' as const,
        editable: true,
        buildTime: false,
        title,
      })),
    },
  };
}

const FAILED: ApiResult<DocumentListBody> = {
  ok: false,
  failure: { kind: 'network', status: 0, text: 'offline' },
};

/** A reader whose answers are held until `release` is called with the collection's answer. */
function heldReader() {
  const held = new Map<string, (answer: ApiResult<DocumentListBody>) => void>();
  const read = vi.fn(
    (collection: string) =>
      new Promise<ApiResult<DocumentListBody>>((resolve) => {
        held.set(collection, resolve);
      }),
  );
  return {
    read,
    release: (collection: string, answer: ApiResult<DocumentListBody>) =>
      held.get(collection)?.(answer),
  };
}

describe('createDocumentNames', () => {
  it('knows no name before a list arrives, and the key is then what a view shows', () => {
    const names = createDocumentNames(async () => listOf());
    expect(names.nameOf('blog/a')).toBeUndefined();
  });

  it('names a data document by its file name at once, with the same function the server uses', () => {
    const names = createDocumentNames(async () => listOf());
    for (const key of ['data:src/config/menu.json', 'data:site-info.yaml'])
      expect(names.nameOf(key)).toBe(documentName(key, undefined));
    expect(names.nameOf('data:src/config/menu.json')).toBe('Menu');
  });

  it('names a document with the title of its collection list', async () => {
    const read = vi.fn(async () => listOf(['blog/a', 'First post']));
    const names = createDocumentNames(read);
    names.ensure(['blog/a']);
    await vi.waitFor(() => expect(names.nameOf('blog/a')).toBe('First post'));
    expect(read).toHaveBeenCalledWith('blog');
  });

  it('prefers the list title to the name a data document would get from its file', async () => {
    const names = createDocumentNames(async () =>
      listOf(['data:src/config/menu.json', 'From the list']),
    );
    names.ensure(['data:src/config/menu.json']);
    await vi.waitFor(() =>
      expect(names.nameOf('data:src/config/menu.json')).toBe('From the list'),
    );
  });

  it('keeps the title of a document by its collection, so two collections with one id do not mix', async () => {
    const names = createDocumentNames(async (collection) =>
      listOf([`${collection}/a`, `Name in ${collection}`]),
    );
    names.ensure(['blog/a', 'faq/a']);
    await vi.waitFor(() => expect(names.nameOf('faq/a')).toBe('Name in faq'));
    expect(names.nameOf('blog/a')).toBe('Name in blog');
  });

  it('reads a collection once, however many of its documents or calls ask', async () => {
    const read = vi.fn(async () => listOf(['blog/a', 'A'], ['blog/b', 'B']));
    const names = createDocumentNames(read);
    names.ensure(['blog/a', 'blog/b']);
    names.ensure(['blog/a']);
    await vi.waitFor(() => expect(names.nameOf('blog/b')).toBe('B'));
    names.ensure(['blog/b']);
    expect(read).toHaveBeenCalledTimes(1);
  });

  it('asks for the collection of a data document by its folder, and skips a key with no collection', async () => {
    const read = vi.fn(async () => listOf());
    const names = createDocumentNames(read);
    names.ensure(['data:src/config/menu.json', 'homepage']);
    expect(read.mock.calls).toStrictEqual([['data:src/config']]);
  });

  it('does not ask again for a collection whose read failed, until a refresh', async () => {
    const answers = [FAILED, listOf(['blog/a', 'First post'])];
    const read = vi.fn(async () => answers.shift() ?? FAILED);
    const names = createDocumentNames(read);
    names.ensure(['blog/a']);
    await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(1));
    await Promise.resolve();
    names.ensure(['blog/a']);
    expect(read).toHaveBeenCalledTimes(1);
    expect(names.nameOf('blog/a')).toBeUndefined();
    names.refresh();
    await vi.waitFor(() => expect(names.nameOf('blog/a')).toBe('First post'));
  });

  it('reads every collection asked so far again on refresh, and replaces a title that changed or a document that went', async () => {
    const answers = [
      listOf(['blog/a', 'Old'], ['blog/gone', 'Gone']),
      listOf(['faq/q', 'Q']),
      listOf(['blog/a', 'New']),
      listOf(['faq/q', 'Q']),
    ];
    const read = vi.fn(
      async (_collection: string) => answers.shift() ?? FAILED,
    );
    const names = createDocumentNames(read);
    names.ensure(['blog/a', 'faq/q']);
    await vi.waitFor(() => expect(names.nameOf('faq/q')).toBe('Q'));
    expect(names.nameOf('blog/gone')).toBe('Gone');
    names.refresh();
    await vi.waitFor(() => expect(names.nameOf('blog/a')).toBe('New'));
    expect(names.nameOf('blog/gone')).toBeUndefined();
    expect(read.mock.calls.map(([collection]) => collection)).toStrictEqual([
      'blog',
      'faq',
      'blog',
      'faq',
    ]);
  });

  it('refreshes nothing when nothing was asked', () => {
    const read = vi.fn(async () => listOf());
    createDocumentNames(read).refresh();
    expect(read).not.toHaveBeenCalled();
  });

  it('shares one request among calls made while it is on its way, and asks again after it ends', async () => {
    const reader = heldReader();
    const names = createDocumentNames(reader.read);
    const first = names.list('blog');
    const second = names.list('blog');
    names.refresh();
    expect(reader.read).toHaveBeenCalledTimes(1);
    reader.release('blog', listOf(['blog/a', 'A']));
    expect(await first).toBe(await second);
    const third = names.list('blog');
    expect(reader.read).toHaveBeenCalledTimes(2);
    reader.release('blog', listOf(['blog/a', 'B']));
    await third;
    expect(names.nameOf('blog/a')).toBe('B');
  });

  it('answers a list call with the server answer, and keeps no name from a failed one', async () => {
    const names = createDocumentNames(async () => FAILED);
    expect(await names.list('blog')).toBe(FAILED);
    expect(names.nameOf('blog/a')).toBeUndefined();
  });

  it('keeps the old names while a refresh is on its way', async () => {
    const reader = heldReader();
    const names = createDocumentNames(reader.read);
    names.ensure(['blog/a']);
    reader.release('blog', listOf(['blog/a', 'First post']));
    await vi.waitFor(() => expect(names.nameOf('blog/a')).toBe('First post'));
    names.refresh();
    expect(names.nameOf('blog/a')).toBe('First post');
  });

  it('reads a hostile collection or key name as a name, never as a member of an object', async () => {
    const read = vi.fn(async (collection: string) =>
      listOf([`${collection}/x`, 'Hostile']),
    );
    const names = createDocumentNames(read);
    expect(names.nameOf('constructor/x')).toBeUndefined();
    expect(names.nameOf('__proto__/x')).toBeUndefined();
    names.ensure(['__proto__/x']);
    await vi.waitFor(() => expect(names.nameOf('__proto__/x')).toBe('Hostile'));
    expect(names.nameOf('constructor/x')).toBeUndefined();
  });
});
