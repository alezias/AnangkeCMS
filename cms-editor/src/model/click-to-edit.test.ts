import { fieldTree } from 'cms-contract';
import { describe, expect, it, vi } from 'vitest';
import type { ClickTarget } from './click-also.ts';
import {
  CLICK_TO_EDIT_KEY,
  type ClickContext,
  nearTargetsOf,
  type PageClick,
  readClickToEdit,
  type SettingStorage,
  targetOfMark,
  targetsOfClick,
  writeClickToEdit,
} from './click-to-edit.ts';
import { shownFieldsOf } from './field-map.ts';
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
    likely: new Set(documents.map((doc) => doc.key)),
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
      // Both hold the text as a word, so neither is closer than the other.
      contextOf([
        json('data:menu', { address: '/pricing', name: 'Our pricing' }),
      ]),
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
        likely: new Set(),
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

  it('is that field, also when the document cannot be read', async () => {
    const click = { ...named(), path: ['data', 'name'] };
    for (const documents of [[], [post()]])
      await expect(
        targetsOfClick(click, contextOf(documents)),
      ).resolves.toEqual([{ document: 'blog/a', path: ['data', 'name'] }]);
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

describe('a click in a part', () => {
  const text = { type: 'string' };
  const row = {
    type: 'object',
    properties: { title: text, price: { type: 'number' }, size: text },
  };
  const page = (value: unknown, key = 'pages/one'): SearchableDocument => ({
    key,
    format: 'json',
    value,
    tree: fieldTree({
      document: { format: 'json' },
      entry: {
        schema: {
          type: 'object',
          properties: {
            title: text,
            rows: { type: 'array', items: row },
            tags: { type: 'array', items: text },
          },
        },
      },
      value,
    }),
  });
  const one = () =>
    page({
      title: 'Small boats',
      rows: [
        { title: 'Red boat', price: 12, size: 'Large' },
        { title: 'Blue boat', price: 12, size: 'Small' },
      ],
      tags: ['Harbor'],
    });
  const other = () =>
    page({ title: 'Opening hours', rows: [], tags: [] }, 'pages/two');
  const part = {
    document: 'pages/one',
    path: ['rows', 1],
    part: true as const,
  };
  const clicked = (
    words: string,
    extra: Partial<PageClick> = {},
    context: Partial<ClickContext> = {},
  ) =>
    targetsOfClick(
      {
        document: 'pages/one',
        path: ['rows', 1],
        text: words,
        target: 'text',
        ...extra,
      },
      contextOf([one(), other()], context),
    );

  it('says of its empty space that nothing was aimed at', async () => {
    await expect(
      clicked('Blue boat 12', { target: 'other' }),
    ).resolves.toStrictEqual([{ ...part, shut: true }]);
  });

  it.each([
    ['a price with no field', '14 EUR', {}],
    ['a picture', 'Blue boat', { target: 'image' as const }],
    ['a picture or a frame with no text', '', { target: 'image' as const }],
    ['a sign', '→', {}],
    ['a text that no field holds', 'Read more', {}],
    ['a part of a word', 'mall', {}],
    ['words of a field elsewhere', 'Opening', {}],
  ])('opens the part on %s', async (_, words, extra) => {
    await expect(clicked(words, extra)).resolves.toStrictEqual([part]);
  });

  it.each([
    ['a whole text', 'Blue boat', 'title'],
    ['words of a text', 'Blue', 'title'],
    ['a number that other rows have too', '12', 'price'],
  ])('opens the field of the part with %s', async (_, words, key) => {
    await expect(clicked(words)).resolves.toStrictEqual([
      { document: 'pages/one', path: ['rows', 1, key] },
    ]);
  });

  it('opens a field elsewhere that is the whole text, unless the page shows it in its place', async () => {
    await expect(clicked('Opening hours')).resolves.toStrictEqual([
      { document: 'pages/two', path: ['title'] },
    ]);
    const shown = probe({ 'pages/two': { body: ['title'] } }, false);
    await expect(
      clicked('Opening hours', {}, { shown }),
    ).resolves.toStrictEqual([part]);
  });

  it('opens the part when two documents hold the text, and tells of no tie', async () => {
    const tied = vi.fn();
    const documents = [
      one(),
      other(),
      page({ title: 'Opening hours', rows: [], tags: [] }, 'pages/three'),
    ];
    await expect(
      targetsOfClick(
        { ...part, text: 'Opening hours', target: 'text' },
        contextOf(documents, { tied }),
      ),
    ).resolves.toStrictEqual([part]);
    expect(tied).not.toHaveBeenCalled();
  });

  describe('the words of a link or a button', () => {
    it.each([
      ['a text that no field holds', 'Read more'],
      ['a text that only part of another field holds', 'Opening'],
      ['a text that is in no document', 'Leave a comment'],
    ])('says nothing for %s', async (_, words) => {
      const tied = vi.fn();
      await expect(
        clicked(words, { whole: true }, { tied }),
      ).resolves.toStrictEqual([]);
      expect(tied).not.toHaveBeenCalled();
    });

    it.each([
      ['a number in them', 'Read 5 more'],
      ['a date', 'Opened 12 March'],
    ])('keeps the part for %s', async (_, words) => {
      await expect(clicked(words, { whole: true })).resolves.toStrictEqual([
        part,
      ]);
    });

    it('keeps the part for a click with no words, as a mark names a part', async () => {
      await expect(clicked('', { whole: true })).resolves.toStrictEqual([part]);
    });

    it('opens the field of the part that holds the words', async () => {
      await expect(
        clicked('Blue boat', { whole: true }),
      ).resolves.toStrictEqual([
        { document: 'pages/one', path: ['rows', 1, 'title'] },
      ]);
    });

    it('opens a field elsewhere that is the whole text', async () => {
      await expect(
        clicked('Opening hours', { whole: true }),
      ).resolves.toStrictEqual([{ document: 'pages/two', path: ['title'] }]);
    });

    it('says nothing, rather than the part, for a field elsewhere that the page shows in its place', async () => {
      const shown = probe({ 'pages/two': { body: ['title'] } }, false);
      await expect(
        clicked('Opening hours', { whole: true }, { shown }),
      ).resolves.toStrictEqual([]);
    });

    it.each([
      ['an ellipsis mark', 'Blue boa…'],
      ['three dots', 'Blue boa...'],
      ['a cut in the middle of a word', 'Blue bo…'],
    ])(
      'opens the field of the part that starts with the words a site cut short, with %s',
      async (_, words) => {
        await expect(clicked(words, { whole: true })).resolves.toStrictEqual([
          { document: 'pages/one', path: ['rows', 1, 'title'] },
        ]);
      },
    );

    it.each([
      ['the ending alone', 'Read more…'],
      ['a start in the middle of a field', 'boat…'],
      ['a start that a field of another document holds', 'Opening…'],
    ])(
      'says nothing for %s, which no field of the part starts with',
      async (_, words) => {
        const tied = vi.fn();
        await expect(
          targetsOfClick(
            { ...part, text: words, target: 'text', whole: true },
            contextOf([one(), other()], { tied }),
          ),
        ).resolves.toStrictEqual([]);
        expect(tied).not.toHaveBeenCalled();
      },
    );

    it('tells of a tie among the documents, and opens nothing', async () => {
      const tied = vi.fn();
      const documents = [
        one(),
        other(),
        page({ title: 'Opening hours', rows: [], tags: [] }, 'pages/three'),
      ];
      await expect(
        targetsOfClick(
          { ...part, text: 'Opening hours', target: 'text', whole: true },
          contextOf(documents, { tied }),
        ),
      ).resolves.toStrictEqual([]);
      expect(tied).toHaveBeenCalledOnce();
    });

    it('says nothing, and tells of no tie, when two other fields only contain the words', async () => {
      const tied = vi.fn();
      const documents = [
        one(),
        page(
          { title: 'Read more about boats', rows: [], tags: [] },
          'pages/two',
        ),
        page(
          { title: 'Read more about tides', rows: [], tags: [] },
          'pages/three',
        ),
      ];
      await expect(
        targetsOfClick(
          { ...part, text: 'Read more', target: 'text', whole: true },
          contextOf(documents, { tied }),
        ),
      ).resolves.toStrictEqual([]);
      expect(tied).not.toHaveBeenCalled();
    });
  });

  it.each([
    ['a document', []],
    ['a list', ['rows']],
    ['a list of texts', ['tags']],
  ])('takes %s for a part', async (_, path) => {
    await expect(clicked('Read more', { path })).resolves.toStrictEqual([
      { ...part, path },
    ]);
  });

  it('looks for the text where a mark made the page name what is in no document', async () => {
    const found = [{ document: 'pages/one', path: ['tags', 0] }];
    for (const place of [
      { document: 'pages/nope', path: [] },
      { document: 'pages/one', path: ['nope'] },
    ])
      await expect(
        clicked('Harbor', { ...place, mark: 'x' }),
      ).resolves.toStrictEqual(found);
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

  it('reads a list position of a mark as the draft’s, but not an id', async () => {
    const rows = {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          cells: { type: 'array', items: { type: 'string' } },
        },
      },
    };
    const schema = { type: 'object', properties: { rows } };
    const data = {
      rows: [
        { id: 'new', cells: [] },
        { id: 'old', cells: ['a', 'b'] },
      ],
    };
    const document: SearchableDocument = {
      key: 'blog/b',
      format: 'md',
      value: { data, body: '' },
      tree: fieldTree({
        document: { format: 'md' },
        entry: { schema },
        value: data,
      }),
    };
    const read = async () => document;
    // The page lacks the first row of each list.
    const draftRow = vi.fn(
      (_: string, __: readonly unknown[], row: number) => row + 1,
    );
    const pathOf = async (mark: string) =>
      (await targetOfMark(mark, read, draftRow))?.path;
    await expect(pathOf('blog/b#rows[0].cells[0]')).resolves.toStrictEqual([
      'data',
      'rows',
      1,
      'cells',
      1,
    ]);
    expect(draftRow.mock.calls).toStrictEqual([
      ['blog/b', ['data', 'rows'], 0],
      ['blog/b', ['data', 'rows', 1, 'cells'], 0],
    ]);
    draftRow.mockClear();
    await expect(pathOf('blog/b#rows[id=old].id')).resolves.toStrictEqual([
      'data',
      'rows',
      1,
      'id',
    ]);
    expect(draftRow).not.toHaveBeenCalled();
    // A position in a list that is not there is not asked about.
    await expect(pathOf('blog/b#price[0]')).resolves.toBeUndefined();
    expect(draftRow).not.toHaveBeenCalled();
  });

  it('reads what stands around a click: marks as fields, and one that names nothing is left out', async () => {
    const path = { document: 'pages/one', path: ['name'] };
    await expect(
      nearTargetsOf(
        [path, { mark: 'blog/a#name' }, { mark: 'pages/two#name' }],
        contextOf(documents()).read,
      ),
    ).resolves.toStrictEqual([
      path,
      { document: 'blog/a', path: ['data', 'name'], marked: true },
    ]);
  });

  it.each(['', 'none', 'pages/two', 'pages/one#price', 'blog/a#data.name'])(
    'names nothing with %j',
    async (mark) => {
      await expect(targetOf(mark)).resolves.toBeUndefined();
    },
  );
});

const SEARCH_SCHEMA = {
  type: 'object',
  properties: {
    title: { type: 'string' },
    label: { type: 'string' },
    price: { type: 'number' },
  },
};

function entry(
  key: string,
  value: Record<string, unknown>,
): SearchableDocument {
  return {
    key,
    format: 'json',
    value,
    tree: fieldTree({
      document: { format: 'json' },
      entry: { schema: SEARCH_SCHEMA },
      value,
    }),
  };
}

const places = (targets: readonly ClickTarget[]) =>
  targets.map(({ document, path }) => `${document} ${path.join('.')}`);

/** A probe answer: each document's located fields; one with none has its title allocated and not found. */
function probe(
  documents: Record<string, { body?: string[]; head?: string[] }>,
  complete: boolean,
) {
  return shownFieldsOf(
    '/',
    Object.fromEntries(
      Object.entries(documents).map(([key, found]) => [
        key,
        {
          body: (found.body ?? []).map((field) => [field]),
          head: (found.head ?? []).map((field) => [field]),
          allocated: [['title']],
        },
      ]),
    ),
    complete,
  );
}

function reading(documents: readonly SearchableDocument[]) {
  return vi.fn(async (key: string) => documents.find((doc) => doc.key === key));
}

describe('how closely a field holds the clicked text', () => {
  it('puts an exact value first, then whole words, then parts of words', async () => {
    const targets = await targetsOfClick(
      textClick('Art'),
      contextOf([
        entry('blog/part', { title: 'Artisan bread' }),
        entry('blog/words', { title: 'Modern art, explained' }),
        entry('blog/exact', { title: '  ART ' }),
      ]),
    );
    expect(places(targets)).toEqual([
      'blog/exact title',
      'blog/words title',
      'blog/part title',
    ]);
  });

  it('finds a title whose formatting marks hide the clicked text, as an exact value', async () => {
    const targets = await targetsOfClick(
      textClick('The most wanted of the week'),
      contextOf([
        entry('blog/words', { title: 'The most wanted of the week, again' }),
        entry('blog/marked', { title: 'The most wanted of the *week*' }),
      ]),
    );
    expect(places(targets)).toEqual(['blog/marked title', 'blog/words title']);
  });

  it.each([
    ['at the start', 'art of war'],
    ['at the end', 'the art'],
    ['between punctuation', '(art)'],
    ['after a part of a word', 'cart art'],
  ])('counts a word %s as whole', async (_, title) => {
    const targets = await targetsOfClick(
      textClick('art'),
      contextOf([
        entry('blog/part', { title: 'arts' }),
        entry('blog/words', { title }),
      ]),
    );
    expect(places(targets)).toEqual(['blog/words title', 'blog/part title']);
  });

  it('counts a body that holds the text only through its formatting as whole words', async () => {
    const targets = await targetsOfClick(
      textClick('bold claim'),
      contextOf([
        entry('blog/part', { title: 'a bold claimant' }),
        markdown('blog/body', 'A **bold** claim.'),
      ]),
    );
    expect(places(targets)).toEqual(['blog/body body', 'blog/part title']);
  });

  it('puts a field the page shows before one it does not, after the closeness', async () => {
    const targets = await targetsOfClick(
      textClick('sale'),
      contextOf(
        [
          entry('blog/open', { title: 'Sale' }),
          entry('blog/seen', { title: 'Sale', label: 'Summer sale' }),
          entry('blog/words', { title: 'Big sale' }),
        ],
        {
          openKey: 'blog/open',
          shown: probe(
            {
              'blog/seen': { body: ['title'] },
              'blog/words': { body: ['title'] },
            },
            false,
          ),
        },
      ),
    );
    expect(places(targets)).toEqual([
      'blog/seen title',
      'blog/open title',
      'blog/words title',
      'blog/seen label',
    ]);
  });
});

describe('the documents a text is looked for in', () => {
  const site = () => [
    entry('blog/hidden', { title: 'Needle' }),
    entry('blog/head', { title: 'Needle' }),
    entry('blog/seen', { title: 'Needle' }),
    entry('blog/own', { title: 'Needle' }),
    entry('blog/unprobed', { title: 'Needle' }),
  ];

  it('after a finished check, never reads a document the page does not show, but for its own', async () => {
    const documents = site();
    const read = reading(documents);
    const targets = await targetsOfClick(
      textClick('needle'),
      contextOf(documents, {
        read,
        ownKey: 'blog/own',
        openKey: 'blog/hidden',
        likely: new Set(['blog/hidden']),
        shown: probe(
          {
            'blog/hidden': {},
            'blog/head': { head: ['title'] },
            'blog/seen': { body: ['title'] },
            'blog/own': {},
          },
          true,
        ),
      }),
    );
    expect(read.mock.calls.map(([key]) => key)).toEqual([
      'blog/seen',
      'blog/own',
      'blog/unprobed',
    ]);
    expect(places(targets)).toEqual([
      'blog/seen title',
      'blog/own title',
      'blog/unprobed title',
    ]);
  });

  it('without a finished check, stops at the listed, own, open and changed documents when one matches', async () => {
    const documents = site();
    const read = reading(documents);
    const targets = await targetsOfClick(
      textClick('needle'),
      contextOf(documents, {
        read,
        ownKey: 'blog/own',
        openKey: 'blog/head',
        likely: new Set(['blog/seen', 'blog/elsewhere']),
        shown: probe({ 'blog/hidden': {} }, false),
      }),
    );
    expect(read.mock.calls.map(([key]) => key)).toEqual([
      'blog/head',
      'blog/seen',
      'blog/own',
    ]);
    expect(places(targets)).toEqual([
      'blog/head title',
      'blog/own title',
      'blog/seen title',
    ]);
  });

  it.each([
    [99, 'blog/other-99', 101],
    [100, undefined, 101],
  ])(
    'then reads at most 100 of the others, so a match after %i is found: %s',
    async (before, found, reads) => {
      const documents = [
        entry('blog/own', { title: 'Home' }),
        ...Array.from({ length: before }, (_, index) =>
          entry(`blog/other-${index}`, { title: 'Other' }),
        ),
        entry(`blog/other-${before}`, { title: 'Needle' }),
        entry('blog/last', { title: 'Other' }),
      ];
      const read = reading(documents);
      const targets = await targetsOfClick(
        textClick('needle'),
        contextOf(documents, {
          read,
          ownKey: 'blog/own',
          likely: new Set(),
        }),
      );
      expect(targets.map((target) => target.document)).toEqual(
        found === undefined ? [] : [found],
      );
      expect(read).toHaveBeenCalledTimes(reads);
    },
  );

  it('reads nothing for a click with no text', async () => {
    const documents = site();
    const read = reading(documents);
    await expect(
      targetsOfClick(textClick('  '), contextOf(documents, { read })),
    ).resolves.toEqual([]);
    expect(read).not.toHaveBeenCalled();
  });
});

describe('a filled template', () => {
  it.each([
    ['Read {count} more', 'Read 5 more'],
    ['Read {{ count }} more', 'read 12 more'],
    ['Read %{count} more', 'Read 5 more'],
    ['Read %d more', 'Read 5 more'],
    ['Hi %s', 'Hi Ana'],
    ['{n} items left', '3 items left'],
    ['From {a} to {b} only', 'From May to June only'],
    ['By {first}{last} today', 'By ab today'],
  ])('%j is found by its fixed words in %j', async (template, text) => {
    const targets = await targetsOfClick(
      textClick(text),
      contextOf([entry('blog/a', { label: template })]),
    );
    expect(places(targets)).toEqual(['blog/a label']);
  });

  it.each([
    ['a placeholder left empty', 'Read {count} more', 'Read more'],
    ['other first words', 'Read {count} more', 'Load 5 more'],
    ['other last words', 'Read {count} more', 'Read 5 less'],
    ['a missing middle word', 'From {a} to {b}', 'From May until June'],
    ['fixed words that overlap', 'ab {n} ba', 'ab ba'],
    ['nothing after the last word', '{n}: total %s', '1: total'],
    ['no fixed word', '{a} - {b}', '1 - 2'],
    ['no placeholder', 'Read more', 'Read 5 more'],
    ['an address', '/blog/{id}', '/blog/5'],
  ])('is not found with %s', async (_, template, text) => {
    await expect(
      targetsOfClick(
        textClick(text),
        contextOf([entry('blog/a', { label: template })]),
      ),
    ).resolves.toEqual([]);
  });

  it('is not found when two templates fit', async () => {
    await expect(
      targetsOfClick(
        textClick('Read 5 more'),
        contextOf([
          entry('blog/a', { label: 'Read {n} more' }),
          entry('blog/b', { label: 'Read %d more' }),
        ]),
      ),
    ).resolves.toEqual([]);
  });

  it('comes after whole words and before parts of words', async () => {
    const targets = await targetsOfClick(
      textClick('Read 5 more'),
      contextOf([
        entry('blog/part', { label: 'Read 5 moreover' }),
        entry('blog/template', { label: 'Read {n} more' }),
      ]),
    );
    expect(places(targets)).toEqual(['blog/template label', 'blog/part label']);
    const literal = await targetsOfClick(
      textClick('Read 5 more'),
      contextOf([
        entry('blog/template', { label: 'Read {n} more' }),
        entry('blog/words', { label: 'Read 5 more today' }),
      ]),
    );
    expect(places(literal)).toEqual(['blog/words label']);
  });
});

describe('a formatted number', () => {
  const priced = (price: unknown, label?: string) =>
    entry('shop/own', { price, ...(label !== undefined && { label }) });
  const click = (text: string, document: SearchableDocument) =>
    targetsOfClick(
      textClick(text),
      contextOf([document], { ownKey: 'shop/own' }),
    );

  it.each([
    ['$1,299.00', 1299],
    ['1.299,50 €', 1299.5],
    ['US$ 12.50', 12.5],
    ['EUR 12,50', 12.5],
    ['1 299 SEK', 1299],
    ["CHF 1'299", 1299],
    ['£1,234,567', 1234567],
    ['1.299', 1299],
    ['1.299', 1.299],
    ['-$5', -5],
    ['−5 %', -5],
    ['1,299.5', 1299.5],
    ['40', 40],
  ])('%j is found by the value %d', async (text, price) => {
    expect(places(await click(text, priced(price)))).toEqual([
      'shop/own price',
    ]);
  });

  it('is found in a field that holds the number as text', async () => {
    const found = await click('$1,299', priced(undefined, '1299.00'));
    expect(places(found)).toEqual(['shop/own label']);
  });

  it.each([
    ['another value', '$1,300', 1299],
    ['a sentence with a number', 'Only 5 left', 5],
    ['no digit', '$', 0],
    ['a separator at the end', '5.', 5],
  ])('is not found for %s', async (_, text, price) => {
    await expect(click(text, priced(price))).resolves.toEqual([]);
  });

  it('is not found in another document, nor when two fields hold it', async () => {
    await expect(
      targetsOfClick(
        textClick('$40'),
        contextOf([entry('shop/other', { price: 40 })], {
          ownKey: 'shop/own',
        }),
      ),
    ).resolves.toEqual([]);
    await expect(click('$40', priced(40, '40.0'))).resolves.toEqual([]);
  });

  it('comes before parts of words', async () => {
    expect(places(await click('$49', priced(49, '$490')))).toEqual([
      'shop/own price',
      'shop/own label',
    ]);
  });
});

describe('a likely document that only holds part of the text', () => {
  const documents = () => [
    entry('blog/menu', { title: 'Pricing plans' }),
    entry('blog/post', { title: 'Pricing' }),
  ];

  it('does not stop the search: the others are read and ranked with it', async () => {
    const targets = await targetsOfClick(
      textClick('Pricing'),
      contextOf(documents(), { likely: new Set(['blog/menu']) }),
    );
    expect(places(targets)).toEqual(['blog/post title', 'blog/menu title']);
  });
});

describe('a text with capitals beside a number', () => {
  const click = (text: string, price: number) =>
    targetsOfClick(
      textClick(text),
      contextOf([entry('shop/own', { price })], { ownKey: 'shop/own' }),
    );

  it.each([
    ['TOP 10', 10],
    ['NEW 2024', 2024],
    ['2024 NEW', 2024],
    ['XUSD 5', 5],
    ['USDX 5', 5],
  ])('%j is not a number', async (text, price) => {
    await expect(click(text, price)).resolves.toEqual([]);
  });

  it.each([
    ['USD 12.50', 12.5],
    ['12.50 USD', 12.5],
    ['EUR12,50', 12.5],
    ['99SEK', 99],
    ['$12.00 USD', 12],
    ['USD $12', 12],
    ['GBP -5', -5],
  ])('%j is one, with its currency code', async (text, price) => {
    expect(places(await click(text, price))).toEqual(['shop/own price']);
  });
});

describe('documents that are equally good', () => {
  const titled = (key: string, title = 'Sale') => entry(key, { title });

  async function clicked(
    documents: readonly SearchableDocument[],
    extra: Partial<ClickContext> = {},
    click: PageClick = textClick('Sale'),
  ) {
    const tied = vi.fn();
    const targets = await targetsOfClick(
      click,
      contextOf(documents, { tied, ...extra }),
    );
    return { found: places(targets), tied: tied.mock.calls.length };
  }

  it.each([
    ['entries', 'blog/a', 'blog/b'],
    ['shared data files', 'data:footer', 'data:header'],
  ])('gives no field for two %s, and says so once', async (_, one, two) => {
    await expect(clicked([titled(one), titled(two)])).resolves.toEqual({
      found: [],
      tied: 1,
    });
  });

  it('is not told anything for a text no document holds', async () => {
    await expect(clicked([titled('blog/a', 'x')])).resolves.toEqual({
      found: [],
      tied: 0,
    });
  });

  it.each([
    ['the open document', { openKey: 'blog/b' }],
    ['the page', { ownKey: 'blog/b' }],
    ['the one the link points to', { linked: 'blog/b' }],
  ])('opens %s of two', async (_, extra) => {
    await expect(
      clicked([titled('blog/a'), titled('blog/b')], extra),
    ).resolves.toEqual({ found: ['blog/b title', 'blog/a title'], tied: 0 });
  });

  it('puts the linked document before the open one and the page', async () => {
    await expect(
      clicked([titled('blog/a'), titled('blog/b'), titled('blog/c')], {
        openKey: 'blog/a',
        ownKey: 'blog/b',
        linked: 'blog/c',
      }),
    ).resolves.toEqual({
      found: ['blog/c title', 'blog/a title', 'blog/b title'],
      tied: 0,
    });
  });

  it('keeps the tie when the link points to a document without the text', async () => {
    await expect(
      clicked([titled('blog/a'), titled('blog/b'), titled('blog/c', 'x')], {
        linked: 'blog/c',
      }),
    ).resolves.toEqual({ found: [], tied: 1 });
  });

  it('puts a closer match and a shown one before the linked document', async () => {
    await expect(
      clicked([titled('blog/exact'), titled('blog/linked', 'Big sale')], {
        linked: 'blog/linked',
      }),
    ).resolves.toMatchObject({
      found: ['blog/exact title', expect.anything()],
    });
    await expect(
      clicked([titled('blog/seen'), titled('blog/linked')], {
        linked: 'blog/linked',
        shown: probe({ 'blog/seen': { body: ['title'] } }, false),
      }),
    ).resolves.toMatchObject({ found: ['blog/seen title', expect.anything()] });
  });

  it('puts the field kind before the linked document, and the content before shared data', async () => {
    const menu = json('data:menu', { address: '/sale' });
    const page = json('pages/a', { name: 'Big sale' });
    await expect(
      clicked([menu, page], { linked: 'data:menu' }),
    ).resolves.toEqual({
      found: ['pages/a name', 'data:menu address'],
      tied: 0,
    });
    await expect(
      clicked([titled('data:x'), titled('blog/a')]),
    ).resolves.toEqual({ found: ['blog/a title', 'data:x title'], tied: 0 });
  });

  it('opens the best of several fields of one document', async () => {
    await expect(
      clicked([entry('blog/a', { title: 'Sale', label: 'Sale' })]),
    ).resolves.toEqual({ found: ['blog/a title', 'blog/a label'], tied: 0 });
  });

  it('ties two documents for a clicked image too', async () => {
    const picture = { text: '/a.png', target: 'image' } as const;
    const documents = [
      entry('blog/a', { label: '/a.png' }),
      entry('blog/b', { label: '/a.png' }),
    ];
    await expect(clicked(documents, {}, picture)).resolves.toEqual({
      found: [],
      tied: 1,
    });
    await expect(
      clicked(documents, { linked: 'blog/b' }, picture),
    ).resolves.toMatchObject({ tied: 0 });
  });

  it('gives no field, and not the body, when a text the named body does not hold is tied', async () => {
    await expect(
      clicked(
        [markdown('blog/post', 'Text.'), titled('blog/a'), titled('blog/b')],
        {},
        {
          document: 'blog/post',
          path: ['body'],
          text: 'Sale',
          target: 'text',
          offset: 0,
        },
      ),
    ).resolves.toEqual({ found: [], tied: 1 });
  });

  it('reads the linked document with the likely ones, so it is opened', async () => {
    const documents = [titled('blog/likely'), titled('blog/linked')];
    const read = reading(documents);
    await expect(
      clicked(documents, {
        read,
        likely: new Set(['blog/likely']),
        linked: 'blog/linked',
      }),
    ).resolves.toEqual({
      found: ['blog/linked title', 'blog/likely title'],
      tied: 0,
    });
    expect(read.mock.calls.map(([key]) => key)).toEqual([
      'blog/likely',
      'blog/linked',
    ]);
  });

  it('reads the linked document once, past the limit of the others', async () => {
    const documents = [
      ...Array.from({ length: 100 }, (_, index) =>
        titled(`blog/other-${index}`, 'x'),
      ),
      titled('blog/linked'),
    ];
    const read = reading(documents);
    await expect(
      clicked(documents, { read, likely: new Set(), linked: 'blog/linked' }),
    ).resolves.toEqual({ found: ['blog/linked title'], tied: 0 });
    expect(read).toHaveBeenCalledTimes(101);
  });

  it('does not read a linked document the page does not read', async () => {
    const read = reading([titled('blog/a')]);
    await clicked([titled('blog/a')], { read, linked: 'blog/elsewhere' });
    expect(read.mock.calls.map(([key]) => key)).toEqual(['blog/a']);
  });
});
