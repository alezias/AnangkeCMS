import type { CollectionSchemaJson } from 'preview-contract';
import { describe, expect, it } from 'vitest';
import { unusualFiles } from './unusual-files.ts';

const ctx = {
  collections: new Map<string, CollectionSchemaJson>([
    [
      'blog',
      {
        loader: { kind: 'glob', pattern: '**/*.md', base: 'src/content/blog' },
      },
    ],
  ]),
  config: { collections: {} },
};

describe('unusualFiles', () => {
  it('names each document whose file is not the one its id gives', () => {
    expect(
      unusualFiles(
        [
          { key: 'blog/a', file: 'src/content/blog/a/index.md' },
          { key: 'blog/b', file: 'src/content/blog/b.md' },
        ],
        ctx,
      ),
    ).toStrictEqual({ 'blog/a': 'src/content/blog/a/index.md' });
  });

  it('leaves out a document with no file, and a key with no collection', () => {
    expect(
      unusualFiles(
        [{ key: 'blog/a' }, { key: 'loose', file: 'src/loose.md' }],
        ctx,
      ),
    ).toBeUndefined();
  });
});
