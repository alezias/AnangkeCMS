import { fieldTree } from 'cms-contract';
import { describe, expect, it } from 'vitest';
import type { DocumentSession } from './document-session.ts';
import type { SearchableDocument } from './field-text-match.ts';
import {
  buttonsOf,
  type UsageLabels,
  type UsagePlace,
  usageButtonsOf,
} from './usage-places.ts';

const SCHEMA = {
  type: 'object',
  properties: {
    title: { type: 'string' },
    author: { type: 'string' },
    sections: {
      type: 'array',
      items: {
        type: 'object',
        properties: { cta: { type: 'string' }, backup: { type: 'string' } },
      },
    },
  },
};

const LABELS: UsageLabels = {
  item: (position) => `Item ${position}`,
  join: (labels) => labels.join(' › '),
};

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
    { cta: 'Book now', backup: 'Call us' },
    { cta: 'Later', backup: '' },
  ],
});

const SECOND = documentOf('blog/b', { title: 'Second post', author: 'x' });

function place(
  document: string,
  title: string,
  path: UsagePlace['path'],
): UsagePlace {
  return { document, title, path };
}

describe('buttonsOf', () => {
  it('names a field by its document and its field label', () => {
    const buttons = buttonsOf(
      [place('blog/b', 'Second post', ['author'])],
      new Map([['blog/b', SECOND]]),
      LABELS,
    );
    expect(buttons).toStrictEqual([
      {
        label: 'Second post › Author',
        target: { document: 'blog/b', path: ['author'] },
      },
    ]);
  });

  it('names a place in a list item by the name its row has in the form', () => {
    const buttons = buttonsOf(
      [
        place('blog/c', 'Third post', ['sections', 0, 'cta']),
        place('blog/c', 'Third post', ['sections', 1, 'cta']),
      ],
      new Map([['blog/c', POST]]),
      LABELS,
    );
    expect(buttons.map((button) => button.label)).toStrictEqual([
      'Third post › Book now',
      'Third post › Later',
    ]);
  });

  it('makes one button for the places of one item, which opens the first of them', () => {
    const buttons = buttonsOf(
      [
        place('blog/c', 'Third post', ['sections', 0, 'cta']),
        place('blog/c', 'Third post', ['sections', 0, 'backup']),
      ],
      new Map([['blog/c', POST]]),
      LABELS,
    );
    expect(buttons).toStrictEqual([
      {
        label: 'Third post › Book now',
        target: { document: 'blog/c', path: ['sections', 0, 'cta'] },
      },
    ]);
  });

  it('gives two documents with one name their keys', () => {
    const other = documentOf('blog/d', { title: 'Third post', author: 'x' });
    const buttons = buttonsOf(
      [
        place('blog/c', 'Third post', ['sections', 0, 'cta']),
        place('blog/d', 'Third post', ['author']),
      ],
      new Map([
        ['blog/c', POST],
        ['blog/d', other],
      ]),
      LABELS,
    );
    expect(buttons.map((button) => button.label)).toStrictEqual([
      'Third post (blog/c) › Book now',
      'Third post (blog/d) › Author',
    ]);
  });

  it('names an item with no text by its position, as the form does', () => {
    const blank = documentOf('blog/c', {
      title: 'Third post',
      sections: [{ cta: 'Book now' }, { cta: '', backup: '' }],
    });
    const buttons = buttonsOf(
      [place('blog/c', 'Third post', ['sections', 1, 'backup'])],
      new Map([['blog/c', blank]]),
      LABELS,
    );
    expect(buttons.map((button) => button.label)).toStrictEqual([
      'Third post › Item 2',
    ]);
  });

  it('names a place in a Markdown document from the fields under data', () => {
    const markdown = documentOf('blog/c', { sections: [{ cta: 'Hi' }] }, 'md');
    const buttons = buttonsOf(
      [place('blog/c', 'Third post', ['data', 'sections', 0, 'cta'])],
      new Map([['blog/c', markdown]]),
      LABELS,
    );
    expect(buttons).toStrictEqual([
      {
        label: 'Third post › Hi',
        target: { document: 'blog/c', path: ['data', 'sections', 0, 'cta'] },
      },
    ]);
  });

  it('names a place of a document that cannot be read by the document name alone', () => {
    const buttons = buttonsOf(
      [place('blog/b', 'Second post', ['author'])],
      new Map([['blog/b', undefined]]),
      LABELS,
    );
    expect(buttons.map((button) => button.label)).toStrictEqual([
      'Second post',
    ]);
  });

  it('gives no buttons for no places', () => {
    expect(buttonsOf([], new Map(), LABELS)).toStrictEqual([]);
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
    await expect(
      usageButtonsOf(session, 'authors/ana', LABELS),
    ).resolves.toStrictEqual([
      {
        label: 'Third post › Book now',
        target: { document: 'blog/c', path: ['sections', 0, 'cta'] },
      },
    ]);
  });

  it('answers undefined when the server cannot say who uses the document', async () => {
    const session = {
      usersOf: async () => undefined,
      searchable: async () => undefined,
    } as Pick<DocumentSession, 'usersOf' | 'searchable'>;
    await expect(
      usageButtonsOf(session, 'authors/ana', LABELS),
    ).resolves.toBeUndefined();
  });
});
