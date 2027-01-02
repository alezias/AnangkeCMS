import { type DocumentListBody, documentName } from 'cms-contract';
import { describe, expect, it, vi } from 'vitest';
import type { ApiResult } from '../api/api.ts';
import {
  createDocumentNames,
  shownName,
  type TypedName,
  typedName,
} from './document-names.ts';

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

/** A reader whose answers are held until `release` is called: it answers the oldest read of the collection still waiting. */
function heldReader() {
  const held = new Map<
    string,
    ((answer: ApiResult<DocumentListBody>) => void)[]
  >();
  const read = vi.fn(
    (collection: string) =>
      new Promise<ApiResult<DocumentListBody>>((resolve) => {
        held.set(collection, [...(held.get(collection) ?? []), resolve]);
      }),
  );
  return {
    read,
    release: (collection: string, answer: ApiResult<DocumentListBody>) =>
      held.get(collection)?.shift()?.(answer),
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

  it('shares one request among calls made while it is on its way, and asks again for a later call', async () => {
    const reader = heldReader();
    const names = createDocumentNames(reader.read);
    const first = names.list('blog');
    const second = names.list('blog');
    expect(reader.read).toHaveBeenCalledTimes(1);
    reader.release('blog', listOf(['blog/a', 'A']));
    expect(await first).toBe(await second);
    const third = names.list('blog');
    expect(reader.read).toHaveBeenCalledTimes(2);
    reader.release('blog', listOf(['blog/a', 'B']));
    await third;
    expect(names.nameOf('blog/a')).toBe('B');
  });

  it('reads once more after a read that was on its way when a refresh came, and keeps the newer answer', async () => {
    const reader = heldReader();
    const names = createDocumentNames(reader.read);
    names.ensure(['blog/a']);
    names.refresh();
    expect(reader.read).toHaveBeenCalledTimes(1);
    reader.release('blog', listOf(['blog/a', 'Old title']));
    await vi.waitFor(() => expect(reader.read).toHaveBeenCalledTimes(2));
    // The old answer is kept while the newer read is on its way.
    expect(names.nameOf('blog/a')).toBe('Old title');
    reader.release('blog', listOf(['blog/a', 'New title']));
    await vi.waitFor(() => expect(names.nameOf('blog/a')).toBe('New title'));
    expect(reader.read).toHaveBeenCalledTimes(2);
  });

  it('answers a call made during the follow-up read with that read, and reads nothing more after it', async () => {
    const reader = heldReader();
    const names = createDocumentNames(reader.read);
    names.ensure(['blog/a']);
    names.refresh();
    reader.release('blog', listOf(['blog/a', 'Old']));
    await vi.waitFor(() => expect(reader.read).toHaveBeenCalledTimes(2));
    const shared = names.list('blog');
    expect(reader.read).toHaveBeenCalledTimes(2);
    reader.release('blog', listOf(['blog/a', 'New']));
    await shared;
    await Promise.resolve();
    expect(reader.read).toHaveBeenCalledTimes(2);
    expect(names.nameOf('blog/a')).toBe('New');
  });

  it('turns several refreshes during one read into one follow-up read', async () => {
    const reader = heldReader();
    const names = createDocumentNames(reader.read);
    names.ensure(['blog/a', 'faq/q']);
    names.refresh();
    names.refresh();
    names.refresh();
    reader.release('blog', listOf(['blog/a', 'One']));
    reader.release('faq', listOf(['faq/q', 'Q1']));
    await vi.waitFor(() => expect(reader.read).toHaveBeenCalledTimes(4));
    reader.release('blog', listOf(['blog/a', 'Two']));
    reader.release('faq', listOf(['faq/q', 'Q2']));
    await vi.waitFor(() => expect(names.nameOf('blog/a')).toBe('Two'));
    await vi.waitFor(() => expect(names.nameOf('faq/q')).toBe('Q2'));
    await Promise.resolve();
    expect(reader.read).toHaveBeenCalledTimes(4);
  });

  it('keeps the last good names when the follow-up read fails, and starts a new one for the next refresh', async () => {
    const reader = heldReader();
    const names = createDocumentNames(reader.read);
    names.ensure(['blog/a']);
    names.refresh();
    reader.release('blog', listOf(['blog/a', 'Good']));
    await vi.waitFor(() => expect(reader.read).toHaveBeenCalledTimes(2));
    reader.release('blog', FAILED);
    await vi.waitFor(() => expect(names.nameOf('blog/a')).toBe('Good'));
    await Promise.resolve();
    names.refresh();
    expect(reader.read).toHaveBeenCalledTimes(3);
    reader.release('blog', listOf(['blog/a', 'Better']));
    await vi.waitFor(() => expect(names.nameOf('blog/a')).toBe('Better'));
  });

  it('reports no unhandled rejection when a read that nobody waits for throws, and keeps the names', async () => {
    const unhandled = vi.fn();
    process.on('unhandledRejection', unhandled);
    try {
      let calls = 0;
      const names = createDocumentNames(async () => {
        calls += 1;
        if (calls === 1) return listOf(['blog/a', 'Kept']);
        throw new Error('network down');
      });
      names.ensure(['blog/a']);
      await vi.waitFor(() => expect(names.nameOf('blog/a')).toBe('Kept'));
      names.refresh();
      await vi.waitFor(() => expect(calls).toBe(2));
      await new Promise<void>((resolve) => setTimeout(resolve, 20));
      expect(names.nameOf('blog/a')).toBe('Kept');
      expect(unhandled).not.toHaveBeenCalled();
    } finally {
      process.off('unhandledRejection', unhandled);
    }
  });

  it('answers a reload with a read that began after it: now when none is on its way, else the one queued for when it ends', async () => {
    const reader = heldReader();
    const names = createDocumentNames(reader.read);
    const idle = names.reload('blog');
    expect(reader.read).toHaveBeenCalledTimes(1);
    reader.release('blog', listOf(['blog/a', 'First']));
    await idle;
    const early = names.list('blog');
    const reloaded = names.reload('blog');
    const again = names.reload('blog');
    expect(reader.read).toHaveBeenCalledTimes(2);
    expect(again).toBe(reloaded);
    expect(reloaded).not.toBe(early);
    reader.release('blog', listOf(['blog/a', 'Stale']));
    expect(await early).toMatchObject({ ok: true });
    await vi.waitFor(() => expect(reader.read).toHaveBeenCalledTimes(3));
    reader.release('blog', listOf(['blog/a', 'Fresh']));
    const answer = await reloaded;
    expect(answer.ok && answer.body.documents[0]?.title).toBe('Fresh');
    expect(names.nameOf('blog/a')).toBe('Fresh');
  });

  it('gives a reload that waited for a follow-up the failure of that read, and the next read starts again', async () => {
    const reader = heldReader();
    const names = createDocumentNames(reader.read);
    const early = names.list('blog');
    const reloaded = names.reload('blog');
    reader.release('blog', listOf(['blog/a', 'Kept']));
    await early;
    await vi.waitFor(() => expect(reader.read).toHaveBeenCalledTimes(2));
    reader.release('blog', FAILED);
    expect(await reloaded).toBe(FAILED);
    expect(names.nameOf('blog/a')).toBe('Kept');
    const next = names.reload('blog');
    expect(reader.read).toHaveBeenCalledTimes(3);
    reader.release('blog', listOf(['blog/a', 'Next']));
    await next;
    expect(names.nameOf('blog/a')).toBe('Next');
  });

  it('gives a reload that waited for a follow-up the error of that read when it throws', async () => {
    let calls = 0;
    const gates: (() => void)[] = [];
    const names = createDocumentNames(
      () =>
        new Promise<ApiResult<DocumentListBody>>((resolve, reject) => {
          calls += 1;
          const call = calls;
          gates.push(() =>
            call === 1
              ? resolve(listOf(['blog/a', 'Kept']))
              : reject(new Error('network down')),
          );
        }),
    );
    const early = names.list('blog');
    const reloaded = names.reload('blog');
    gates[0]?.();
    await early;
    await vi.waitFor(() => expect(calls).toBe(2));
    gates[1]?.();
    await expect(reloaded).rejects.toThrow('network down');
    expect(names.nameOf('blog/a')).toBe('Kept');
  });

  it('reports no unhandled rejection when the first read of an ensure throws', async () => {
    const unhandled = vi.fn();
    process.on('unhandledRejection', unhandled);
    try {
      let calls = 0;
      const names = createDocumentNames(async () => {
        calls += 1;
        throw new Error('network down');
      });
      names.ensure(['blog/a']);
      await vi.waitFor(() => expect(calls).toBe(1));
      await new Promise<void>((resolve) => setTimeout(resolve, 20));
      expect(names.nameOf('blog/a')).toBeUndefined();
      expect(unhandled).not.toHaveBeenCalled();
    } finally {
      process.off('unhandledRejection', unhandled);
    }
  });

  it('answers a list call with the server answer, and keeps no name from a failed one', async () => {
    const names = createDocumentNames(async () => FAILED);
    expect(await names.list('blog')).toBe(FAILED);
    expect(names.nameOf('blog/a')).toBeUndefined();
  });

  it('knows the documents of a collection from its last list, and asks again only when a refresh does', async () => {
    const read = vi.fn(async () => listOf(['blog/a', 'A']));
    read.mockResolvedValueOnce(listOf());
    const names = createDocumentNames(read);
    const keysOf = async () => (await names.known('blog')).map((d) => d.key);
    expect(await Promise.all([keysOf(), keysOf()])).toStrictEqual([[], []]);
    expect(await keysOf()).toStrictEqual([]);
    expect(read).toHaveBeenCalledTimes(1);
    names.refresh();
    await vi.waitFor(async () =>
      expect(await keysOf()).toStrictEqual(['blog/a']),
    );
    expect(read).toHaveBeenCalledTimes(2);
  });

  it('knows no documents of a collection whose read failed, and does not ask again', async () => {
    const read = vi.fn(async () => FAILED);
    const names = createDocumentNames(read);
    expect(await names.known('blog')).toStrictEqual([]);
    expect(await names.known('blog')).toStrictEqual([]);
    expect(read).toHaveBeenCalledTimes(1);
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

describe('shownName', () => {
  it('is the name the list gives, whatever the draft holds', () => {
    expect(shownName('notes/a-b', 'Listed', { title: 'Draft' })).toBe('Listed');
  });

  it.each([
    ['the draft’s title', { title: 'Draft' }, 'Draft'],
    [
      'a Markdown draft’s title',
      { data: { title: 'Draft' }, body: 'Text' },
      'Draft',
    ],
    ['not a Markdown draft’s body', { data: {}, body: 'Text' }, 'A b'],
    [
      'a field named body in a data draft',
      { body: 'Text', data: 1, x: 2 },
      'Text',
    ],
    ['its id, with no draft', undefined, 'A b'],
    ['its id, with a draft that is not an object', null, 'A b'],
  ])('is %s', (_what, draft, name) => {
    expect(shownName('notes/a-b', undefined, draft)).toBe(name);
  });
});

describe('typedName', () => {
  /** The names a draft takes, one after the other. */
  const namesOf = (...drafts: unknown[]): string[] => {
    let last: TypedName | undefined;
    return drafts.map((draft) => {
      last = typedName('notes/a-b', draft, last);
      return last.name;
    });
  };

  it.each<[string, unknown[], string[]]>([
    ['follows the title', [{ title: 'A' }, { title: 'B' }], ['A', 'B']],
    [
      'keeps the last title when it is emptied, over a name and another text',
      [
        { title: 'A', name: 'N', note: 'T' },
        { title: '', name: 'N', note: 'T' },
        { title: '  ', name: 'N', note: 'T' },
      ],
      ['A', 'A', 'A'],
    ],
    [
      'keeps the last title when the field is taken away',
      [{ title: 'A', note: 'T' }, { note: 'T' }],
      ['A', 'A'],
    ],
    [
      'keeps the last name of a document named by `name`',
      [
        { name: 'N', note: 'T' },
        { name: '', note: 'T' },
      ],
      ['N', 'N'],
    ],
    [
      'gives way to a title typed after its name was emptied',
      [
        { name: 'N', title: undefined },
        { name: '', title: 'A' },
      ],
      ['N', 'A'],
    ],
    [
      'keeps the last text of a document named by another field',
      [
        { note: 'T', more: 'M' },
        { note: '', more: 'M' },
      ],
      ['T', 'T'],
    ],
    [
      'takes a title over the text that named it before',
      [{ note: 'T' }, { note: '', title: 'A' }],
      ['T', 'A'],
    ],
    [
      'takes the id for a title that was empty before any name, and the title once typed',
      [
        { title: '', note: 'T' },
        { title: '', note: 'U' },
        { title: 'A', note: 'U' },
      ],
      ['A b', 'A b', 'A'],
    ],
    [
      'reads the fields of a Markdown draft in `data`',
      [
        { data: { title: 'A' }, body: '' },
        { data: { title: '' }, body: 'Text' },
      ],
      ['A', 'A'],
    ],
    [
      'takes the id for a draft with no fields',
      [undefined, null],
      ['A b', 'A b'],
    ],
  ])('%s', (_name, drafts, expected) => {
    expect(namesOf(...drafts)).toEqual(expected);
  });

  it('reads only the own fields of a draft', () => {
    const inherited = Object.create({ title: 'Inherited' }) as object;
    expect(typedName('notes/a-b', inherited).name).toBe('A b');
  });
});

describe('names with what the schema and the settings file say', () => {
  const read = () =>
    Promise.resolve({ ok: true as const, body: { documents: [] } });
  const contextOf = (key: string) =>
    key === 'a/labelled' || key === 'data:src/menu.json'
      ? { label: 'Given' }
      : {
          entry: {
            schema: {
              type: 'object',
              properties: { kind: { type: 'string', enum: ['wide'] } },
            },
          },
        };

  it('names a data document and a document no list has', () => {
    const names = createDocumentNames(read, contextOf);
    expect(names.nameOf('data:src/menu.json')).toBe('Given');
    expect(names.nameFrom?.('a/labelled', { title: 'Own' })).toBe('Given');
    expect(names.nameFrom?.('a/b', { kind: 'wide' })).toBe('B');
    expect(createDocumentNames(read).nameFrom?.('a/b', { kind: 'wide' })).toBe(
      'wide',
    );
  });

  it('names a message by the label', () => {
    expect(
      shownName('a/labelled', undefined, {}, contextOf('a/labelled')),
    ).toBe('Given');
  });

  it('keeps the label while a new document is typed, whatever its fields hold', () => {
    const first = typedName('a/labelled', { title: 'Given' }, undefined, {
      label: 'Given',
    });
    expect(first).toStrictEqual({ name: 'Given', field: undefined });
    expect(
      typedName('a/labelled', { title: '' }, first, { label: 'Given' }).name,
    ).toBe('Given');
  });

  it('keeps the last name when the field with marks that gave it is emptied', () => {
    const first = typedName('a/b', { title: '**Big**', body: 'x' });
    expect(first).toStrictEqual({ name: 'Big', field: 'title' });
    expect(typedName('a/b', { title: '', body: 'x' }, first)).toBe(first);
  });
});

describe('a collection whose read gave no names', () => {
  it('is read again when asked to, and the others are not', async () => {
    let refused = true;
    const read = vi.fn(async (collection: string) =>
      collection === 'blog' && refused
        ? FAILED
        : listOf([`${collection}/a`, 'Alpha']),
    );
    const names = createDocumentNames(read);
    names.ensure(['blog/a', 'faq/a']);
    await vi.waitFor(() => expect(names.nameOf('faq/a')).toBe('Alpha'));
    refused = false;
    names.ensure(['blog/a']);
    expect(read).toHaveBeenCalledTimes(2);
    names.readFailed?.();
    await vi.waitFor(() => expect(names.nameOf('blog/a')).toBe('Alpha'));
    expect(read.mock.calls).toEqual([['blog'], ['faq'], ['blog']]);
  });
});
