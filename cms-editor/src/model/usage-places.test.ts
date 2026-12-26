import { fieldTree } from 'cms-contract';
import { describe, expect, it } from 'vitest';
import type { DocumentSession } from './document-session.ts';
import type { SearchableDocument } from './field-text-match.ts';
import {
  type UsageButton,
  type UsageLabels,
  type UsagePlace,
  usageButtonsOf,
} from './usage-places.ts';

const SCHEMA = {
  type: 'object',
  properties: {
    title: { type: 'string' },
    author: { type: 'string', cms: 'reference', collection: 'authors' },
    sections: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          title: { type: 'string' },
          cta: { type: 'string', cms: 'reference', collection: 'authors' },
          backup: { type: 'string', cms: 'reference', collection: 'authors' },
        },
      },
    },
  },
};

const LABELS: UsageLabels = {
  item: (position) => `Item ${position}`,
  join: (labels) => labels.join(' › '),
};

/** The key of the document that a delete asks about: its references hold the id `ana`. */
const KEY = 'authors/ana';

/** A document as the session reads it: its value and the tree the schema makes of it. A Markdown document keeps its
 *  fields under `data`, as its value does. */
function documentOf(
  key: string,
  data: unknown,
  format: 'json' | 'md' = 'json',
): SearchableDocument {
  const value = format === 'md' ? { data } : data;
  return {
    key,
    format,
    value,
    tree: fieldTree({
      document: { format: format === 'md' ? 'md' : 'json' },
      entry: { schema: SCHEMA },
      value: data,
    }),
  };
}

const POST = documentOf('blog/c', {
  title: 'Third post',
  sections: [
    { title: 'Book now', cta: 'ana', backup: 'ana' },
    { title: 'Later', cta: 'ana', backup: '' },
  ],
});

const SECOND = documentOf('blog/b', { title: 'Second post', author: 'ana' });

function place(
  document: string,
  title: string,
  path: UsagePlace['path'],
): UsagePlace {
  return { document, title, path };
}

/** The buttons that the places name, as a session that answers them with these documents gives them. */
async function buttonsOf(
  places: readonly UsagePlace[],
  documents: ReadonlyMap<string, SearchableDocument | undefined>,
): Promise<readonly UsageButton[]> {
  const session: Pick<DocumentSession, 'usersOf' | 'searchable'> = {
    usersOf: async () => places,
    searchable: async (document) => documents.get(document),
  };
  return (await usageButtonsOf(session, KEY, LABELS))?.buttons ?? [];
}

describe('usageButtonsOf: the names of the buttons', () => {
  it('names a field by its document and its field label', async () => {
    const buttons = await buttonsOf(
      [place('blog/b', 'Second post', ['author'])],
      new Map([['blog/b', SECOND]]),
    );
    expect(buttons).toStrictEqual([
      {
        label: 'Second post › Author',
        target: { document: 'blog/b', path: ['author'] },
      },
    ]);
  });

  it('names a place in a list item by the name its row has in the form', async () => {
    const buttons = await buttonsOf(
      [
        place('blog/c', 'Third post', ['sections', 0, 'cta']),
        place('blog/c', 'Third post', ['sections', 1, 'cta']),
      ],
      new Map([['blog/c', POST]]),
    );
    expect(buttons.map((button) => button.label)).toStrictEqual([
      'Third post › Book now',
      'Third post › Later',
    ]);
  });

  it('makes one button for the places of one item, which opens the first of them', async () => {
    const buttons = await buttonsOf(
      [
        place('blog/c', 'Third post', ['sections', 0, 'cta']),
        place('blog/c', 'Third post', ['sections', 0, 'backup']),
      ],
      new Map([['blog/c', POST]]),
    );
    expect(buttons).toStrictEqual([
      {
        label: 'Third post › Book now',
        target: { document: 'blog/c', path: ['sections', 0, 'cta'] },
      },
    ]);
  });

  it('gives two documents with one name their keys', async () => {
    const other = documentOf('blog/d', { title: 'Third post', author: 'ana' });
    const buttons = await buttonsOf(
      [
        place('blog/c', 'Third post', ['sections', 0, 'cta']),
        place('blog/d', 'Third post', ['author']),
      ],
      new Map([
        ['blog/c', POST],
        ['blog/d', other],
      ]),
    );
    expect(buttons.map((button) => button.label)).toStrictEqual([
      'Third post (blog/c) › Book now',
      'Third post (blog/d) › Author',
    ]);
  });

  it('names an item with no text by its position, as the form does', async () => {
    const blank = documentOf('blog/c', {
      title: 'Third post',
      sections: [
        { title: 'Book now', cta: 'ana' },
        { title: '', cta: '', backup: 'ana' },
      ],
    });
    const buttons = await buttonsOf(
      [place('blog/c', 'Third post', ['sections', 1, 'backup'])],
      new Map([['blog/c', blank]]),
    );
    expect(buttons.map((button) => button.label)).toStrictEqual([
      'Third post › Item 2',
    ]);
  });

  it('names a place in a Markdown document from the fields under data', async () => {
    const markdown = documentOf(
      'blog/c',
      { sections: [{ title: 'Hi', cta: 'ana' }] },
      'md',
    );
    const buttons = await buttonsOf(
      [place('blog/c', 'Third post', ['data', 'sections', 0, 'cta'])],
      new Map([['blog/c', markdown]]),
    );
    expect(buttons).toStrictEqual([
      {
        label: 'Third post › Hi',
        target: { document: 'blog/c', path: ['data', 'sections', 0, 'cta'] },
      },
    ]);
  });

  it('names a place of a document that cannot be read by the document name alone', async () => {
    const buttons = await buttonsOf(
      [place('blog/b', 'Second post', ['author'])],
      new Map([['blog/b', undefined]]),
    );
    expect(buttons.map((button) => button.label)).toStrictEqual([
      'Second post',
    ]);
  });

  it('names the document alone, once, for the places whose reference the draft no longer holds', async () => {
    const edited = documentOf('blog/c', {
      title: 'Third post',
      sections: [
        { title: 'Book now', cta: 'ana', backup: 'ana' },
        { title: 'Later', cta: '', backup: '' },
      ],
    });
    const buttons = await buttonsOf(
      [
        place('blog/c', 'Third post', ['sections', 0, 'cta']),
        place('blog/c', 'Third post', ['sections', 1, 'cta']),
        place('blog/c', 'Third post', ['sections', 1, 'backup']),
      ],
      new Map([['blog/c', edited]]),
    );
    expect(buttons).toStrictEqual([
      {
        label: 'Third post › Book now',
        target: { document: 'blog/c', path: ['sections', 0, 'cta'] },
      },
      { label: 'Third post', target: { document: 'blog/c', path: [] } },
    ]);
  });

  it('gives no buttons for no places', async () => {
    await expect(buttonsOf([], new Map())).resolves.toStrictEqual([]);
  });
});

describe('usageButtonsOf', () => {
  it('reads the places the server names, and the documents they are in, through the session', async () => {
    const session = {
      usersOf: async () => [
        place('blog/c', 'Third post', ['sections', 0, 'cta']),
      ],
      searchable: async (key: string) => (key === 'blog/c' ? POST : undefined),
    } as Pick<DocumentSession, 'usersOf' | 'searchable'>;
    await expect(usageButtonsOf(session, KEY, LABELS)).resolves.toStrictEqual({
      buttons: [
        {
          label: 'Third post › Book now',
          target: { document: 'blog/c', path: ['sections', 0, 'cta'] },
        },
      ],
      more: 0,
    });
  });

  it('answers undefined when the server cannot say who uses the document', async () => {
    const session = {
      usersOf: async () => undefined,
      searchable: async () => undefined,
    } as Pick<DocumentSession, 'usersOf' | 'searchable'>;
    await expect(usageButtonsOf(session, KEY, LABELS)).resolves.toBeUndefined();
  });

  it('reads the documents of the shown places at the same time, and no other', async () => {
    const documents = new Map<string, SearchableDocument>();
    const places: UsagePlace[] = [];
    for (let at = 1; at <= 12; at += 1) {
      const key = `blog/p${at}`;
      documents.set(
        key,
        documentOf(key, { title: `Post ${at}`, author: 'ana' }),
      );
      places.push(place(key, `Post ${at}`, ['author']));
    }
    const reads: string[] = [];
    const answers: Array<() => void> = [];
    const session: Pick<DocumentSession, 'usersOf' | 'searchable'> = {
      usersOf: async () => places,
      searchable: (key) =>
        new Promise((resolve) => {
          reads.push(key);
          answers.push(() => resolve(documents.get(key)));
        }),
    };
    const answer = usageButtonsOf(session, KEY, LABELS);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(reads).toHaveLength(10);
    for (const release of answers) release();
    const found = await answer;
    expect(found?.buttons).toHaveLength(10);
    expect(found?.more).toBe(2);
  });
});
