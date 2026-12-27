import type { ListItemId, ProbeToken } from 'preview-protocol';
import { describe, expect, it } from 'vitest';
import { fieldOfMark } from './page-marks.ts';

const TOKENS: Record<string, ProbeToken> = {
  a: { document: 'notes/a', path: ['title'], kind: 'string' },
  b: {
    document: 'notes/b',
    path: ['data', 'title'],
    kind: 'string',
    frontmatter: true,
  },
};

const ITEMS: ListItemId[] = [
  { document: 'notes/x', path: ['rows', 0], id: 'one' },
  { document: 'notes/a', path: ['other', 1], id: 'one' },
  { document: 'notes/a', path: ['rows', 2], id: 'two' },
  { document: 'notes/a', path: ['rows', 3], id: 'one' },
  { document: 'notes/b', path: ['data', 'rows', 4], id: 'one' },
];

describe('fieldOfMark', () => {
  it.each([
    ['notes/a', 'notes/a', []],
    ['notes/a#title', 'notes/a', ['title']],
    ['notes/a#rows[1].text', 'notes/a', ['rows', 1, 'text']],
    ['notes/a#rows[id=one].text', 'notes/a', ['rows', 3, 'text']],
    // The fields of a Markdown document are its frontmatter, but for its body.
    ['notes/b', 'notes/b', []],
    ['notes/b#title', 'notes/b', ['data', 'title']],
    ['notes/b#body', 'notes/b', ['body']],
    ['notes/b#rows[id=one]', 'notes/b', ['data', 'rows', 4]],
  ])('%s', (mark, document, path) => {
    expect(fieldOfMark(mark, TOKENS, ITEMS)).toStrictEqual({ document, path });
  });

  it('names nothing for an id that no item has, or a text that is no mark', () => {
    expect(fieldOfMark('notes/a#rows[id=six]', TOKENS, ITEMS)).toBeUndefined();
    expect(fieldOfMark('none', TOKENS, ITEMS)).toBeUndefined();
  });

  it('takes the path as written before a probe has answered', () => {
    expect(fieldOfMark('notes/b#title', undefined, [])).toStrictEqual({
      document: 'notes/b',
      path: ['title'],
    });
  });
});
