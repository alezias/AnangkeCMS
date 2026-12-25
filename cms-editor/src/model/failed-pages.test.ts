import { describe, expect, it } from 'vitest';
import { failedPageOf, failedReadsOf } from './failed-pages.ts';

const pages = (...entries: [string, string[]][]) => new Map(entries);

describe('failedPageOf', () => {
  it('names the first failed page that reads a changed document', () => {
    expect(failedPageOf(pages(['/a', ['x/1']], ['/b', ['x/2']]), ['x/2'])).toBe(
      '/b',
    );
    expect(failedPageOf(pages(['/a', ['x/1']], ['/b', ['x/1']]), ['x/1'])).toBe(
      '/a',
    );
  });

  it('counts a whole collection the page read, and a data document by its key', () => {
    expect(failedPageOf(pages(['/a', ['blog']]), ['blog/new'])).toBe('/a');
    expect(failedPageOf(pages(['/a', ['data:site']]), ['data:site'])).toBe(
      '/a',
    );
  });

  it('takes a page whose reads are not known to read any changed document', () => {
    expect(failedPageOf(pages(['/a', []]), ['x/1'])).toBe('/a');
  });

  it('names no page without a change, or with changes the pages do not read', () => {
    expect(failedPageOf(pages(['/a', []]), [])).toBeUndefined();
    expect(
      failedPageOf(pages(['/a', ['x/1', 'blo']]), ['x/2', 'blog/a']),
    ).toBeUndefined();
    expect(failedPageOf(pages(), ['x/1'])).toBeUndefined();
  });
});

describe('failedReadsOf', () => {
  it('gives the reads of every failed page once', () => {
    expect(
      failedReadsOf(pages(['/a', ['x/1', 'x']], ['/b', ['x/1', 'y']])),
    ).toEqual(['x/1', 'x', 'y']);
  });

  it('is empty when the reads of one page are not known', () => {
    expect(failedReadsOf(pages(['/a', ['x/1']], ['/b', []]))).toEqual([]);
  });

  it('is undefined when no page failed', () => {
    expect(failedReadsOf(pages())).toBeUndefined();
  });
});
