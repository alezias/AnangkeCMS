import { describe, expect, it } from 'vitest';
import type { AddressBook, RouteSample } from '../book/types.ts';
import type { RouteRecord } from '../manifest/types.ts';
import type { BundleFacts } from './bundle.ts';
import {
  entriesOf,
  isComplete,
  onDemandRoutes,
  siteAddress,
  sitewideDocuments,
} from './facts.ts';
import type { Observed } from './observe.ts';

const observed = (
  book: Partial<AddressBook> = {},
  problems: Observed['problems'] = [],
): Observed => ({
  book: {
    state: 'complete',
    addresses: [],
    routes: [],
    failed: [],
    ...book,
  },
  renders: new Map(),
  problems,
});

const route = (
  pattern: string,
  dynamic: boolean,
  hasStaticPaths: boolean,
): RouteRecord => ({
  pattern,
  component: pattern,
  type: 'page',
  dynamic,
  params: [],
  restParams: [],
  hasStaticPaths,
});

describe('siteAddress', () => {
  it.each([
    ['/', '/a/', '/a/'],
    ['/docs', '/docs/a', '/a'],
    ['/', '/caf%C3%A9', '/café'],
    ['/', '/100%', '/100%'],
  ])('writes the address under %s of %s as %s', (base, path, address) => {
    expect(siteAddress(base, path)).toBe(address);
  });
});

describe('entriesOf', () => {
  it('gives the entries of exactly that collection', () => {
    const facts = {
      documents: ['blog/a', 'blogs/b', 'data:src/blog/c.json', 'blog/d/e'].map(
        (key) => ({ key }),
      ),
    } as unknown as BundleFacts;
    expect(entriesOf(facts, 'blog')).toStrictEqual(['blog/a', 'blog/d/e']);
  });
});

describe('onDemandRoutes', () => {
  it('names the dynamic page routes with no getStaticPaths', () => {
    expect(
      onDemandRoutes([
        route('/a', false, false),
        route('/[b]', true, true),
        route('/[c]', true, false),
        route('/__x/[d]', true, false),
        { ...route('/e/[f]', true, false), type: 'endpoint' },
      ]),
    ).toStrictEqual(['/[c]']);
  });
});

describe('isComplete', () => {
  it('is true only with a complete book, no failed route and no problem', () => {
    expect(isComplete(observed())).toBe(true);
    expect(isComplete(observed({ state: 'building' }))).toBe(false);
    expect(isComplete(observed({ state: 'unavailable' }))).toBe(false);
    expect(isComplete(observed({ failed: ['/a'] }))).toBe(false);
    expect(isComplete(observed({}, [{ target: '/a', reason: 'r' }]))).toBe(
      false,
    );
  });
});

describe('sitewideDocuments', () => {
  const sampled = (route: string, ...named: string[][]): RouteSample => ({
    route,
    pages: named.length,
    samples: named.map((list, index) => ({
      path: `${route}${index}`,
      named: list,
    })),
  });

  it('gives what every sampled page of every route reads, once', () => {
    expect(
      sitewideDocuments(
        observed({
          routes: [
            sampled('/a', ['s/x', 's/x', 's/y'], ['s/x']),
            sampled('/b', ['s/x', 's/y']),
          ],
        }),
      ),
    ).toStrictEqual(['s/x']);
  });

  it('gives nothing when only one route was sampled', () => {
    expect(
      sitewideDocuments(
        observed({
          routes: [sampled('/a', ['s/x'], ['s/x']), sampled('/b')],
        }),
      ),
    ).toStrictEqual([]);
    expect(sitewideDocuments(observed())).toStrictEqual([]);
  });
});
