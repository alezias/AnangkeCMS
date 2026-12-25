import { fieldTree } from 'cms-contract';
import { describe, expect, it, vi } from 'vitest';
import {
  CLICK_TO_EDIT_KEY,
  type ClickContext,
  type PageClick,
  readClickToEdit,
  type SettingStorage,
  targetOfMark,
  targetsOfClick,
  writeClickToEdit,
} from './click-to-edit.ts';
import type { SearchableDocument } from './field-text-match.ts';

function memoryStorage(initial: Record<string, string> = {}) {
  const items = new Map(Object.entries(initial));
  const storage: SettingStorage = {
    getItem: (key) => items.get(key) ?? null,
    setItem: (key, value) => {
      items.set(key, value);
    },
  };
  return { items, storage };
}

describe('the Edit or Browse setting', () => {
  it('is Edit when no value is stored, and reads a stored choice back', () => {
    const { items, storage } = memoryStorage();
    expect(readClickToEdit(storage)).toBe(true);
    expect(readClickToEdit(null)).toBe(true);
    writeClickToEdit(storage, false);
    expect(items.get(CLICK_TO_EDIT_KEY)).toBe('false');
    expect(readClickToEdit(storage)).toBe(false);
    writeClickToEdit(storage, true);
    expect(items.get(CLICK_TO_EDIT_KEY)).toBe('true');
    expect(readClickToEdit(storage)).toBe(true);
  });

  it.each([
    ['true', true],
    ['false', false],
  ])('reads the stored %j as Edit %s', (stored, edit) => {
    const { storage } = memoryStorage({ [CLICK_TO_EDIT_KEY]: stored });
    expect(readClickToEdit(storage)).toBe(edit);
  });

  it.each(['1', 'on', 'yes', 'TRUE', 'FALSE', '', 'other'])(
    'reads the malformed value %j as Edit',
    (stored) => {
      const { storage } = memoryStorage({ [CLICK_TO_EDIT_KEY]: stored });
      expect(readClickToEdit(storage)).toBe(true);
    },
  );

  it('keeps working in memory when reading or writing storage throws', () => {
    const failing: SettingStorage = {
      getItem: () => {
        throw new Error('storage blocked');
      },
      setItem: () => {
        throw new Error('quota');
      },
    };
    expect(readClickToEdit(failing)).toBe(true);
    expect(() => writeClickToEdit(failing, true)).not.toThrow();
    expect(() => writeClickToEdit(null, true)).not.toThrow();
  });
});

const SCHEMA = {
  type: 'object',
  properties: { address: { type: 'string' }, name: { type: 'string' } },
};

function json(key: string, value: unknown): SearchableDocument {
  return {
    key,
    format: 'json',
    value,
    tree: fieldTree({
      document: { format: 'json' },
      entry: { schema: SCHEMA },
      value,
    }),
  };
}

function markdown(
  key: string,
  body: string,
  data: unknown = {},
): SearchableDocument {
  return {
    key,
    format: 'md',
    value: { data, body },
    tree: fieldTree({
      document: { format: 'md' },
      entry: { schema: SCHEMA },
      value: data,
    }),
  };
}

function contextOf(
  documents: readonly SearchableDocument[],
  extra: Partial<ClickContext> = {},
): ClickContext {
  return {
    documents: documents.map((doc) => doc.key),
    read: async (key) => documents.find((doc) => doc.key === key),
    openKey: undefined,
    ownKey: undefined,
    ...extra,
  };
}

const textClick = (text: string): PageClick => ({ text, target: 'text' });

describe('the order of the fields of a click', () => {
  const menu = () =>
    json('data:menu', { address: '/pricing', name: 'Pricing' });
  const page = () => json('pages/a', { name: 'Pricing' });
  const own = () => json('pages/own', { name: 'Pricing' });
  const open = () => json('pages/open', { name: 'Pricing' });

  it('puts the open document first, then the page, its other content, and shared data, and drops none', async () => {
    const targets = await targetsOfClick(
      textClick('pricing'),
      contextOf([menu(), page(), own(), open()], {
        openKey: 'pages/open',
        ownKey: 'pages/own',
      }),
    );
    expect(targets.map((target) => [target.document, target.path])).toEqual([
      ['pages/open', ['name']],
      ['pages/own', ['name']],
      ['pages/a', ['name']],
      ['data:menu', ['name']],
      ['data:menu', ['address']],
    ]);
  });

  it.each([
    ['text', ['name', 'address']],
    ['image', ['address', 'name']],
    ['other', ['address', 'name']],
  ] as const)('orders the fields of a click on %s', async (target, order) => {
    const targets = await targetsOfClick(
      { text: 'pricing', target },
      contextOf([menu()]),
    );
    expect(targets.map((item) => item.path[0])).toEqual(order);
  });

  it('puts the text of a shared document before the address in the open one', async () => {
    const targets = await targetsOfClick(
      textClick('pricing'),
      contextOf(
        [
          json('pages/a', { address: '/pricing' }),
          json('data:menu', { name: 'Pricing' }),
        ],
        { openKey: 'pages/a' },
      ),
    );
    expect(targets.map((item) => item.document)).toEqual([
      'data:menu',
      'pages/a',
    ]);
  });

  it('looks only in the documents of the page, the open one included', async () => {
    const read = vi.fn(async (_key: string) => undefined);
    await expect(
      targetsOfClick(textClick('pricing'), {
        documents: ['pages/a'],
        read,
        openKey: 'pages/elsewhere',
        ownKey: undefined,
      }),
    ).resolves.toEqual([]);
    expect(read.mock.calls.map(([key]) => key)).toEqual(['pages/a']);
  });
});

describe('a click on a field the page names', () => {
  const BODY = 'Intro.\n\nSee the **[guide](/g)** here.';
  const post = () => markdown('blog/a', BODY, { name: 'Share this' });
  const named = (extra: Partial<PageClick> = {}): PageClick => ({
    document: 'blog/a',
    path: ['body'],
    text: 'See the guide here.',
    target: 'text',
    ...extra,
  });

  it('is that field, with no read for a field that is not a body', async () => {
    const read = vi.fn(async () => undefined);
    await expect(
      targetsOfClick(
        { ...named(), path: ['data', 'name'] },
        { ...contextOf([]), read },
      ),
    ).resolves.toEqual([{ document: 'blog/a', path: ['data', 'name'] }]);
    expect(read).not.toHaveBeenCalled();
  });

  it('opens a body that holds the clicked text through its formatting', async () => {
    await expect(
      targetsOfClick(
        named({ offset: 8 }),
        contextOf([post(), json('data:menu', { name: 'See the guide here.' })]),
      ),
    ).resolves.toEqual([{ document: 'blog/a', path: ['body'] }]);
  });

  it('answers a line the site puts after the body by its text', async () => {
    await expect(
      targetsOfClick(
        named({ text: 'Share this', offset: 2 }),
        contextOf([post()]),
      ),
    ).resolves.toEqual([{ document: 'blog/a', path: ['data', 'name'] }]);
    await expect(
      targetsOfClick(
        named({ text: 'Read next', offset: 0 }),
        contextOf([post()]),
      ),
    ).resolves.toEqual([{ document: 'blog/a', path: ['body'] }]);
  });

  // The page shows these as text the source does not hold letter for letter.
  it.each([
    ['a footnote', 'Note[^a] here', 'Note1 here'],
    ['a named entity in a word', 'Caf&eacute; here', 'Café here'],
    ['an emoji shortcode', 'Ship :rocket: here', 'Ship 🚀 here now'],
  ])(
    'opens the named body when the text of %s is nowhere',
    async (_, source, text) => {
      await expect(
        targetsOfClick(
          named({ text, offset: 0 }),
          contextOf([markdown('blog/a', source)]),
        ),
      ).resolves.toEqual([{ document: 'blog/a', path: ['body'] }]);
    },
  );

  it.each([
    ['no place in the text', { text: 'Read next' }],
    ['no letter to look for', { text: '→', offset: 0 }],
    ['no text', { text: '' }],
  ])('opens the named body with %s', async (_, extra) => {
    await expect(
      targetsOfClick(named(extra), contextOf([post()])),
    ).resolves.toEqual([{ document: 'blog/a', path: ['body'] }]);
  });

  it('leaves a field named body of a data file, and a document that cannot be read, as named', async () => {
    const data = json('blog/a', { name: 'x' });
    for (const documents of [[data], []])
      await expect(
        targetsOfClick(named({ offset: 0 }), contextOf(documents)),
      ).resolves.toEqual([{ document: 'blog/a', path: ['body'] }]);
  });
});

describe('what a mark names', () => {
  const documents = () => [
    json('pages/one', { name: 'One', address: '/a' }),
    markdown('blog/a', 'Text', { name: 'A' }),
  ];
  const targetOf = (mark: string) =>
    targetOfMark(mark, contextOf(documents()).read);

  it.each([
    ['pages/one', { document: 'pages/one', path: [] }],
    ['pages/one#name', { document: 'pages/one', path: ['name'] }],
    ['blog/a#name', { document: 'blog/a', path: ['data', 'name'] }],
    ['blog/a#body', { document: 'blog/a', path: ['body'] }],
  ])('opens %s', async (mark, target) => {
    await expect(targetOf(mark)).resolves.toStrictEqual(target);
  });

  it.each(['', 'none', 'pages/two', 'pages/one#price', 'blog/a#data.name'])(
    'names nothing with %j',
    async (mark) => {
      await expect(targetOf(mark)).resolves.toBeUndefined();
    },
  );
});
