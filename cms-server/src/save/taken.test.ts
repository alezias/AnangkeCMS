import { describe, expect, it } from 'vitest';
import {
  bundleOf,
  documentOf,
  saveContext,
} from '../../test/helpers/save-context.ts';
import type { Bundle } from '../bundle/read.ts';
import { takenElsewhere } from './taken.ts';

const ctx = saveContext({
  bundle: bundleOf(
    [],
    new Map([
      [
        'blog',
        {
          loader: {
            kind: 'glob',
            pattern: '**/*.md',
            base: 'src/content/blog',
          },
        },
      ],
    ]) as Bundle['collections'],
  ),
});

const taken = (document: string, file?: string, named?: string): boolean =>
  takenElsewhere(
    {
      document,
      baseRevision: null,
      data: {},
      deleted: false,
      ...(named === undefined ? {} : { file: named }),
    },
    documentOf(document, { format: 'md', file }),
    ctx,
  );

describe('takenElsewhere', () => {
  it('is true for a create that would write another file than the one that holds the id', () => {
    expect(taken('blog/a', 'src/content/blog/a/index.md')).toBe(true);
    expect(
      taken('blog/a', 'src/content/blog/a.md', 'src/content/blog/a/index.md'),
    ).toBe(true);
  });

  it('is false for a create of the file that holds it', () => {
    expect(taken('blog/a', 'src/content/blog/a.md')).toBe(false);
    expect(
      taken(
        'blog/a',
        'src/content/blog/a/index.md',
        'src/content/blog/a/index.md',
      ),
    ).toBe(false);
  });

  it('is false when the file of the document, or of the create, is not known', () => {
    expect(taken('blog/a', undefined, 'src/content/blog/a.md')).toBe(false);
    expect(taken('loose', 'src/loose.md', 'src/other.md')).toBe(false);
    expect(taken('none/a', 'src/content/none/a.md')).toBe(false);
  });
});
