import type { DocumentListItem, SchemaBody } from 'cms-contract';
import { describe, expect, it } from 'vitest';
import {
  type ContentNode,
  collectionIdOf,
  collectionNamesOf,
  contentTreeOf,
  documentIdOf,
  type ListState,
  matchesDocument,
} from './content-tree.ts';

const TEXTS = { loading: 'Loading…', empty: 'Nothing yet.' };

function item(
  key: string,
  title: string,
  extra: Partial<DocumentListItem> = {},
): DocumentListItem {
  return {
    key,
    revision: 'r1',
    format: 'md',
    editable: true,
    buildTime: false,
    title,
    ...extra,
  };
}

function ready(...documents: DocumentListItem[]): ListState {
  return { kind: 'ready', documents };
}

/** The labels of a row list, in order. */
function labelsOf(nodes: readonly ContentNode[]): string[] {
  return nodes.map((node) => node.label);
}

describe('collectionNamesOf', () => {
  it('lists the schema collections, then the data folders', () => {
    const schema: SchemaBody = {
      collections: [{ name: 'blog' }, { name: 'faq' }],
      dataCollections: ['data:src/config'],
    };
    expect(collectionNamesOf(schema)).toStrictEqual([
      'blog',
      'faq',
      'data:src/config',
    ]);
  });

  it('lists only the schema collections of an answer without data folders', () => {
    expect(
      collectionNamesOf({ collections: [{ name: 'blog' }] }),
    ).toStrictEqual(['blog']);
  });
});

describe('matchesDocument', () => {
  it('matches the title and the key, without case or accents', () => {
    const post = item('blog/2025/abaco', 'Ábaco');
    expect(matchesDocument(post, 'abaco')).toBe(true);
    expect(matchesDocument(post, '2025/aba')).toBe(true);
    expect(matchesDocument(post, 'abacus')).toBe(false);
  });

  it('finds a data document by its readable name and by its key, and not by a word in neither', () => {
    const menu = item('data:src/config/menu.json', 'Menu');
    expect(matchesDocument(menu, 'menu')).toBe(true);
    expect(matchesDocument(menu, 'config/menu.json')).toBe(true);
    expect(matchesDocument(menu, 'social')).toBe(false);
  });
});

describe('contentTreeOf: labels and order', () => {
  it('labels a document by its name when its title is blank, in a collection and in the data root', () => {
    const lists = new Map<string, ListState>([
      ['blog', ready(item('blog/2025/x', '   '))],
      ['data:', ready(item('data:site.json', ''))],
    ]);
    const roots = contentTreeOf(['blog', 'data:'], lists, '', TEXTS).roots;
    expect(roots[0]?.children?.[0]?.children?.[0]?.label).toBe('x');
    expect(roots[1]?.children?.[0]?.label).toBe('site.json');
  });

  it('lists the documents of a group in key order, whatever order the answer gives them', () => {
    const lists = new Map<string, ListState>([
      [
        'blog',
        ready(item('blog/c', 'C'), item('blog/a', 'A'), item('blog/b', 'B')),
      ],
    ]);
    const [blog] = contentTreeOf(['blog'], lists, '', TEXTS).roots;
    expect(labelsOf(blog?.children ?? [])).toStrictEqual(['A', 'B', 'C']);
  });
});

describe('contentTreeOf', () => {
  it('shows each collection as a parent that says it is loading, until its list is read', () => {
    const model = contentTreeOf(['blog'], new Map(), '', TEXTS);
    expect(model.roots).toHaveLength(1);
    const [blog] = model.roots;
    expect(blog).toMatchObject({
      id: collectionIdOf('blog'),
      kind: 'collection',
      label: 'Blog',
      expandable: true,
    });
    expect(blog?.children).toStrictEqual([
      { id: 'status:blog', kind: 'status', label: 'Loading…' },
    ]);
    expect(model.documents).toBe(0);
    expect([...model.parents]).toStrictEqual([collectionIdOf('blog')]);
  });

  it('lists the folders of a collection before its documents, each group in order', () => {
    const lists = new Map<string, ListState>([
      [
        'blog',
        ready(
          item('blog/b', 'Bravo'),
          item('blog/2025/post', 'Post'),
          item('blog/2025/old/x', 'Old'),
          item('blog/a', 'Alpha'),
          item('blog/2024/z', 'Zulu'),
        ),
      ],
    ]);
    const [blog] = contentTreeOf(['blog'], lists, '', TEXTS).roots;
    expect(labelsOf(blog?.children ?? [])).toStrictEqual([
      '2024',
      '2025',
      'Alpha',
      'Bravo',
    ]);
    const [, twentyFive] = blog?.children ?? [];
    expect(twentyFive).toMatchObject({
      id: 'folder:blog/2025',
      kind: 'folder',
      label: '2025',
    });
    expect(labelsOf(twentyFive?.children ?? [])).toStrictEqual(['old', 'Post']);
    expect(twentyFive?.children?.[0]).toMatchObject({
      id: 'folder:blog/2025/old',
      kind: 'folder',
    });
    expect(twentyFive?.children?.[0]?.children).toStrictEqual([
      {
        id: documentIdOf('blog/2025/old/x'),
        kind: 'document',
        label: 'Old',
        key: 'blog/2025/old/x',
        item: item('blog/2025/old/x', 'Old'),
      },
    ]);
  });

  it('shows the file name of a document with no title', () => {
    const lists = new Map<string, ListState>([
      ['blog', ready(item('blog/2025/untitled', ''))],
    ]);
    const [blog] = contentTreeOf(['blog'], lists, '', TEXTS).roots;
    const [folder] = blog?.children ?? [];
    expect(folder?.children?.[0]?.label).toBe('untitled');
  });

  it('reads a data folder document by the part of its key after the folder', () => {
    const lists = new Map<string, ListState>([
      [
        'data:src/config',
        ready(item('data:src/config/menu.json', 'menu.json')),
      ],
      ['data:', ready(item('data:site.json', 'site.json'))],
    ]);
    const roots = contentTreeOf(
      ['data:src/config', 'data:'],
      lists,
      '',
      TEXTS,
    ).roots;
    expect(roots.map((root) => root.children)).toStrictEqual([
      [
        {
          id: documentIdOf('data:src/config/menu.json'),
          kind: 'document',
          label: 'menu.json',
          key: 'data:src/config/menu.json',
          item: item('data:src/config/menu.json', 'menu.json'),
        },
      ],
      [
        {
          id: documentIdOf('data:site.json'),
          kind: 'document',
          label: 'site.json',
          key: 'data:site.json',
          item: item('data:site.json', 'site.json'),
        },
      ],
    ]);
  });

  it('says a collection with no documents is empty', () => {
    const lists = new Map<string, ListState>([['faq', ready()]]);
    const [faq] = contentTreeOf(['faq'], lists, '', TEXTS).roots;
    expect(faq?.children).toStrictEqual([
      { id: 'status:faq', kind: 'status', label: 'Nothing yet.' },
    ]);
    expect(contentTreeOf(['faq'], lists, '', TEXTS).documents).toBe(0);
  });

  it('shows a collection by its label, else by its slug made readable, a data folder by its folder', () => {
    const labels = new Map([['blog', 'Articles']]);
    const model = contentTreeOf(
      ['blog', 'team-members', 'data:src/config'],
      new Map(),
      '',
      TEXTS,
      labels,
    );
    expect(labelsOf(model.roots)).toStrictEqual([
      'Articles',
      'Team members',
      'Config',
    ]);
  });

  it('shows a collection by its slug made readable when no labels are given, and for a collection with none', () => {
    expect(
      labelsOf(contentTreeOf(['blog'], new Map(), '', TEXTS).roots),
    ).toStrictEqual(['Blog']);
    expect(
      labelsOf(
        contentTreeOf(['blog'], new Map(), '', TEXTS, new Map([['faq', 'X']]))
          .roots,
      ),
    ).toStrictEqual(['Blog']);
  });

  it('keeps a collection whose list failed as a parent with no rows', () => {
    const lists = new Map<string, ListState>([['blog', { kind: 'failed' }]]);
    const model = contentTreeOf(['blog'], lists, '', TEXTS);
    expect(model.roots[0]).toStrictEqual({
      id: collectionIdOf('blog'),
      kind: 'collection',
      label: 'Blog',
      expandable: true,
      children: [],
    });
    expect(model.parents.has(collectionIdOf('blog'))).toBe(false);
  });

  it('finds a nested document by its title, with its folders open and the other collections left out', () => {
    const lists = new Map<string, ListState>([
      [
        'blog',
        ready(item('blog/2025/old/abaco', 'Ábaco'), item('blog/a', 'Alpha')),
      ],
      ['faq', ready(item('faq/q', 'Question'))],
    ]);
    const model = contentTreeOf(['blog', 'faq'], lists, ' abaco ', TEXTS);
    expect(model.documents).toBe(1);
    expect(labelsOf(model.roots)).toStrictEqual(['Blog']);
    expect([...model.parents].sort()).toStrictEqual([
      collectionIdOf('blog'),
      'folder:blog/2025',
      'folder:blog/2025/old',
    ]);
    expect(model.nodes.get(documentIdOf('blog/2025/old/abaco'))?.label).toBe(
      'Ábaco',
    );
  });

  it('finds a document by its key', () => {
    const lists = new Map<string, ListState>([
      ['blog', ready(item('blog/2025/old/x', 'Plain'), item('blog/b', 'B'))],
    ]);
    expect(contentTreeOf(['blog'], lists, 'old/x', TEXTS).documents).toBe(1);
  });

  it('counts every document when no query runs, and shows them all', () => {
    const lists = new Map<string, ListState>([
      ['blog', ready(item('blog/a', 'A'), item('blog/b', 'B'))],
      ['faq', ready(item('faq/q', 'Q'))],
    ]);
    const model = contentTreeOf(['blog', 'faq'], lists, '  ', TEXTS);
    expect(model.documents).toBe(3);
    expect(model.roots).toHaveLength(2);
  });

  it('keeps a collection that is still loading while a query runs, and drops one whose list failed', () => {
    const lists = new Map<string, ListState>([
      ['blog', { kind: 'loading' }],
      ['faq', { kind: 'failed' }],
    ]);
    const model = contentTreeOf(['blog', 'faq'], lists, 'x', TEXTS);
    expect(model.roots.map((root) => root.id)).toStrictEqual([
      collectionIdOf('blog'),
    ]);
    expect(model.roots[0]?.children).toStrictEqual([
      { id: 'status:blog', kind: 'status', label: 'Loading…' },
    ]);
  });

  it('indexes every row by its id', () => {
    const lists = new Map<string, ListState>([
      ['blog', ready(item('blog/2025/a', 'A'))],
    ]);
    const model = contentTreeOf(['blog'], lists, '', TEXTS);
    expect([...model.nodes.keys()]).toStrictEqual([
      collectionIdOf('blog'),
      'folder:blog/2025',
      documentIdOf('blog/2025/a'),
    ]);
  });
});

describe('contentTreeOf over 1,000 documents', () => {
  const documents = (): DocumentListItem[] =>
    Array.from({ length: 1000 }, (_, index) => {
      const n = String(index + 1).padStart(3, '0');
      return item(`blog/generated/post-${n}`, `Generated post ${n}`);
    });

  it('shows every document with no query: one folder, then 1,000 rows under it', () => {
    const lists = new Map<string, ListState>([['blog', ready(...documents())]]);
    const model = contentTreeOf(['blog'], lists, '', TEXTS);
    expect(model.documents).toBe(1000);
    // The collection, its one folder, and the 1,000 documents.
    expect(model.nodes.size).toBe(1002);
    expect(model.nodes.has(documentIdOf('blog/generated/post-500'))).toBe(true);
  });

  it('finds the documents whose title holds the query, with their folder open', () => {
    const lists = new Map<string, ListState>([['blog', ready(...documents())]]);
    // "post 1": the titles 100 to 199 and 1000 (the numbers are padded to three digits).
    const found = contentTreeOf(['blog'], lists, 'post 1', TEXTS);
    expect(found.documents).toBe(101);
    expect(found.nodes.has(documentIdOf('blog/generated/post-1000'))).toBe(
      true,
    );
    expect(found.nodes.has(documentIdOf('blog/generated/post-200'))).toBe(
      false,
    );
  });
});

describe('contentTreeOf: collections of the same name', () => {
  const notesOf = (
    names: readonly string[],
    labels: ReadonlyMap<string, string> = new Map(),
  ) =>
    contentTreeOf(names, new Map(), '', TEXTS, labels).roots.map((node) =>
      node.kind === 'document' ? undefined : node.note,
    );

  it('says nothing when the names differ', () => {
    expect(notesOf(['blog', 'settings', 'data:src/config'])).toStrictEqual([
      undefined,
      undefined,
      undefined,
    ]);
  });

  it('says the folder of a data folder that reads as a collection, case and accents aside', () => {
    expect(
      notesOf(
        ['prefs', 'data:src/data/settings'],
        new Map([['prefs', 'SÉTTINGS']]),
      ),
    ).toStrictEqual([undefined, 'src/data/settings']);
  });

  it('says the code names of two collections', () => {
    expect(
      notesOf(['blog', 'news', 'faq'], new Map([['news', 'blog']])),
    ).toStrictEqual(['blog', 'news', undefined]);
  });

  it('says both when two collections and a data folder read alike', () => {
    expect(
      notesOf(
        ['settings', 'prefs', 'data:src/settings'],
        new Map([['prefs', 'Settings']]),
      ),
    ).toStrictEqual(['settings', 'prefs', 'src/settings']);
  });

  it('says the folders of two data folders, and a dot for the folder of the site', () => {
    expect(notesOf(['data:src/a/data', 'data:'], new Map())).toStrictEqual([
      'src/a/data',
      '.',
    ]);
  });

  it('keeps the note while a search shows one of the two', () => {
    const lists = new Map<string, ListState>([
      ['settings', ready(item('settings/a', 'Alpha'))],
      ['data:src/settings', ready(item('data:src/settings/b.json', 'Beta'))],
    ]);
    const { roots } = contentTreeOf(
      ['settings', 'data:src/settings'],
      lists,
      'beta',
      TEXTS,
    );
    expect(roots).toHaveLength(1);
    expect(roots[0]).toMatchObject({ note: 'src/settings' });
  });
});

describe('the order of a fixed set, and the search of a name with marks', () => {
  const item = (key: string, title: string, writtenTitle?: string) => ({
    key,
    title,
    ...(writtenTitle === undefined ? {} : { writtenTitle }),
    revision: 'r',
    format: 'json' as const,
    editable: true,
    buildTime: false,
  });
  const lists = () =>
    new Map([
      [
        'parts',
        {
          kind: 'ready' as const,
          documents: [
            item('parts/a', 'Ant'),
            item('parts/b', 'Big news', '**Big** news'),
            item('parts/c', 'Cat'),
            item('parts/more/d', 'Dot'),
            item('parts/more/e', 'Elk'),
          ],
        },
      ],
    ]);
  const texts = { loading: 'Loading', empty: 'Empty' };
  const keysOf = (query: string, order?: ReadonlyMap<string, number>) =>
    [
      ...contentTreeOf(
        ['parts'],
        lists(),
        query,
        texts,
        undefined,
        order,
      ).nodes.values(),
    ].flatMap((node) => (node.kind === 'document' ? [node.key] : []));

  it('puts the placed documents first within their folder, then the rest by key', () => {
    const order = new Map([
      ['parts/c', 0],
      ['parts/more/e', 1],
      ['parts/b', 2],
    ]);
    expect(keysOf('', order)).toStrictEqual([
      'parts/more/e',
      'parts/more/d',
      'parts/c',
      'parts/b',
      'parts/a',
    ]);
    expect(keysOf('')).toStrictEqual([
      'parts/more/d',
      'parts/more/e',
      'parts/a',
      'parts/b',
      'parts/c',
    ]);
  });

  it.each(['big news', '**big** news'])('finds a name by %j', (query) => {
    expect(keysOf(query)).toStrictEqual(['parts/b']);
  });

  it.each(['about us', 'our company', 'our **company**'])(
    'finds a labelled document by %j, its label or its own title',
    (query) => {
      const labelled = new Map([
        [
          'parts',
          {
            kind: 'ready' as const,
            documents: [item('parts/q7', 'About us', 'Our **company**')],
          },
        ],
      ]);
      const { nodes } = contentTreeOf(['parts'], labelled, query, texts);
      expect(
        [...nodes.values()].flatMap((node) =>
          node.kind === 'document' ? [node.key] : [],
        ),
      ).toStrictEqual(['parts/q7']);
    },
  );
});
