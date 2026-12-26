import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { documentName } from 'cms-contract';
import type { CollectionSchemaJson } from 'preview-contract';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { makeTestRoot, removeTestRoot } from '../../test/helpers/git.ts';
import type { DocumentEntry } from '../bundle/read.ts';
import { placesNaming } from './document-usage.ts';

let site: string;
beforeEach(async () => {
  site = await makeTestRoot();
});
afterEach(async () => {
  await removeTestRoot(site);
});

async function put(file: string, text: string): Promise<void> {
  const path = join(site, file);
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, text);
}

/** A document of the site folder: its key, its file, and its format. */
function documentOf(
  key: string,
  file: string,
  format: DocumentEntry['format'],
): DocumentEntry {
  return {
    key,
    file,
    format,
    buildTime: false,
    revision: 'r',
  };
}

/** The collections of the test site: blog posts that name an author, and authors that name a mentor. */
function collectionsOf(): ReadonlyMap<string, CollectionSchemaJson> {
  return new Map<string, CollectionSchemaJson>([
    [
      'blog',
      {
        schema: {
          type: 'object',
          properties: {
            title: { type: 'string' },
            author: {
              type: 'string',
              title: 'Written by',
              cms: 'reference',
              collection: 'authors',
            },
            sections: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  cta: {
                    type: 'string',
                    cms: 'reference',
                    collection: 'authors',
                  },
                },
              },
            },
          },
        },
      },
    ],
    [
      'authors',
      {
        schema: {
          type: 'object',
          properties: {
            name: { type: 'string' },
            mentor: {
              type: 'string',
              cms: 'reference',
              collection: 'authors',
            },
          },
        },
      },
    ],
    // A collection with an entry and no schema: its documents are not read.
    ['notes', {}],
  ]);
}

/** The places that name `key`, of the test site's documents. */
function placesOf(key: string, documents: readonly DocumentEntry[]) {
  return placesNaming({
    siteFolder: site,
    key,
    documents,
    collections: collectionsOf(),
    nameOf: (documentKey, _collection, data) => documentName(documentKey, data),
  });
}

describe('placesNaming', () => {
  it('names each field of another document that points at the document, with the document name', async () => {
    await put(
      'src/content/blog/first.json',
      JSON.stringify({ title: 'First post', author: 'ana' }),
    );
    await put(
      'src/content/blog/second.json',
      JSON.stringify({
        title: 'Second post',
        author: 'marco',
        sections: [{ cta: 'ana' }, { cta: 'ana' }],
      }),
    );
    const documents = [
      documentOf('blog/first', 'src/content/blog/first.json', 'json'),
      documentOf('blog/second', 'src/content/blog/second.json', 'json'),
    ];
    expect(await placesOf('authors/ana', documents)).toStrictEqual([
      {
        document: 'blog/first',
        title: 'First post',
        path: ['author'],
      },
      {
        document: 'blog/second',
        title: 'Second post',
        path: ['sections', 0, 'cta'],
      },
      {
        document: 'blog/second',
        title: 'Second post',
        path: ['sections', 1, 'cta'],
      },
    ]);
  });

  it('gives the paths of a Markdown document under data, as the editor opens them', async () => {
    await put(
      'src/content/blog/third.md',
      '---\ntitle: Third\nauthor: ana\n---\nBody that names ana.\n',
    );
    const documents = [
      documentOf('blog/third', 'src/content/blog/third.md', 'md'),
    ];
    expect(await placesOf('authors/ana', documents)).toStrictEqual([
      {
        document: 'blog/third',
        title: 'Third',
        path: ['data', 'author'],
      },
    ]);
  });

  it('leaves out the document itself, data documents, documents that do not parse, and files that are gone', async () => {
    await put(
      'src/content/authors/ana.json',
      JSON.stringify({ name: 'Ana', mentor: 'ana' }),
    );
    await put('src/content/blog/broken.json', '{ "author": ');
    await put('src/config/menu.json', JSON.stringify({ author: 'ana' }));
    await put('src/content/notes/ana.json', JSON.stringify({ author: 'ana' }));
    const documents = [
      documentOf('authors/ana', 'src/content/authors/ana.json', 'json'),
      documentOf('blog/broken', 'src/content/blog/broken.json', 'json'),
      documentOf('blog/gone', 'src/content/blog/gone.json', 'json'),
      documentOf('data:src/config/menu.json', 'src/config/menu.json', 'json'),
      documentOf('data:menu.json', 'src/config/menu.json', 'json'),
      documentOf('notes/ana', 'src/content/notes/ana.json', 'json'),
    ];
    expect(await placesOf('authors/ana', documents)).toStrictEqual([]);
  });

  it('gives the paths of an MDX document under data, as of a Markdown one', async () => {
    await put(
      'src/content/blog/fourth.mdx',
      '---\ntitle: Fourth\nauthor: ana\n---\nBody.\n',
    );
    const documents = [
      documentOf('blog/fourth', 'src/content/blog/fourth.mdx', 'mdx'),
    ];
    expect(await placesOf('authors/ana', documents)).toStrictEqual([
      {
        document: 'blog/fourth',
        title: 'Fourth',
        path: ['data', 'author'],
      },
    ]);
  });

  it('lists the places in the order of the documents keys, whatever order they are given in', async () => {
    await put(
      'src/content/blog/first.json',
      JSON.stringify({ title: 'First post', author: 'ana' }),
    );
    await put(
      'src/content/blog/second.json',
      JSON.stringify({ title: 'Second post', author: 'ana' }),
    );
    const documents = [
      documentOf('blog/second', 'src/content/blog/second.json', 'json'),
      documentOf('blog/first', 'src/content/blog/first.json', 'json'),
    ];
    expect(await placesOf('authors/ana', documents)).toStrictEqual([
      { document: 'blog/first', title: 'First post', path: ['author'] },
      { document: 'blog/second', title: 'Second post', path: ['author'] },
    ]);
  });

  it('does not name the document as a place of itself, but still names the others that point at it', async () => {
    await put(
      'src/content/authors/ana.json',
      JSON.stringify({ name: 'Ana', mentor: 'ana' }),
    );
    await put(
      'src/content/blog/first.json',
      JSON.stringify({ title: 'First post', author: 'ana' }),
    );
    const documents = [
      documentOf('authors/ana', 'src/content/authors/ana.json', 'json'),
      documentOf('blog/first', 'src/content/blog/first.json', 'json'),
    ];
    expect(await placesOf('authors/ana', documents)).toStrictEqual([
      { document: 'blog/first', title: 'First post', path: ['author'] },
    ]);
  });

  it('names nothing for a document nobody points at', async () => {
    await put(
      'src/content/blog/first.json',
      JSON.stringify({ title: 'First post', author: 'marco' }),
    );
    const documents = [
      documentOf('blog/first', 'src/content/blog/first.json', 'json'),
    ];
    expect(await placesOf('authors/ana', documents)).toStrictEqual([]);
  });
});
