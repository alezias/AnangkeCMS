import { describe, expect, it, vi } from 'vitest';
import type { BundleFacts } from './bundle.ts';
import { type OwnDocumentRule, pairFixedPages } from './fixed-pages.ts';
import type { Observed } from './observe.ts';

const facts = (
  collections?: Record<string, { permalink?: string | false }>,
): BundleFacts =>
  ({
    base: '/docs',
    routes: [
      { pattern: '/a', dynamic: false },
      { pattern: '/b', dynamic: false },
      { pattern: '/[c]', dynamic: true },
    ],
    settings: collections && { settings: { collections }, warnings: [] },
  }) as unknown as BundleFacts;

const render = (documents: string[]) => ({
  documents,
  collections: [],
  marks: [],
});

const observed = (): Observed => ({
  book: {
    state: 'complete',
    addresses: [
      { path: '/docs/a', route: '/a' },
      { path: '/docs/b', route: '/b' },
    ],
    routes: [
      { route: '/a', pages: 1, samples: [{ path: '/docs/a', named: ['p/a'] }] },
      { route: '/b', pages: 1, samples: [{ path: '/docs/b', named: ['p/a'] }] },
    ],
    failed: [],
  },
  renders: new Map([
    ['/docs/a', render(['p/a', 'p/x'])],
    ['/docs/b', render(['p/b'])],
  ]),
  problems: [],
});

describe('pairFixedPages', () => {
  it('asks the rule with the address without base, what the page read and the permalinks of the file', () => {
    const rule = vi.fn<OwnDocumentRule>((path) => `p${path}`);
    expect([
      ...pairFixedPages(
        facts({ p: { permalink: '/p/{id}' }, q: { permalink: false }, r: {} }),
        observed(),
        rule,
      ),
    ]).toStrictEqual([
      ['/docs/a', { document: 'p/a', named: true }],
      ['/docs/b', { document: 'p/b', named: false }],
    ]);
    const permalinks = new Map([['p', '/p/{id}']]);
    expect(rule.mock.calls).toStrictEqual([
      ['/a', ['p/a', 'p/x'], permalinks],
      ['/b', ['p/b'], permalinks],
    ]);
  });

  it('pairs nothing where the rule finds nothing, with no settings file', () => {
    const rule = vi.fn<OwnDocumentRule>(() => undefined);
    expect(pairFixedPages(facts(), observed(), rule).size).toBe(0);
    expect(rule.mock.calls[0]?.[2]).toStrictEqual(new Map());
  });

  it('does not ask for a page with a document, a dynamic route or a page that did not render', () => {
    const rule = vi.fn<OwnDocumentRule>(() => 'p/a');
    const seen = observed();
    seen.book.addresses = [
      { path: '/docs/a', route: '/a', own: { document: 'p/a', rule: 'pages' } },
      { path: '/docs/b', route: '/[c]' },
      { path: '/docs/gone', route: '/b' },
    ];
    expect(pairFixedPages(facts(), seen, rule).size).toBe(0);
    expect(rule).not.toHaveBeenCalled();
  });
});
