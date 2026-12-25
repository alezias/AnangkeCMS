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
    ['/café', '/caf%C3%A9/a', '/a'],
    ['/my site', '/my%20site/a%20b', '/a b'],
    ['/docs', '/docs/%E0%A4%A', '/%E0%A4%A'],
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
        route('/_server-islands/[name]', true, false),
        { ...route('/e/[f]', true, false), type: 'endpoint' },
      ]),
    ).toStrictEqual(['/[c]']);
  });
});

describe('isComplete', () => {
  const of = (...routes: RouteRecord[]) =>
    ({ routes }) as unknown as BundleFacts;
  const listed = of(route('/[a]', true, true));

  it('is true only with a complete book, no failed route, no problem and a run that did not stop', () => {
    expect(isComplete(listed, observed())).toBe(true);
    expect(isComplete(listed, observed({ state: 'building' }))).toBe(false);
    expect(isComplete(listed, observed({ state: 'unavailable' }))).toBe(false);
    expect(isComplete(listed, observed({ failed: ['/a'] }))).toBe(false);
    expect(
      isComplete(listed, observed({}, [{ target: '/a', reason: 'r' }])),
    ).toBe(false);
    expect(isComplete(listed, { ...observed(), stopped: { pages: 0 } })).toBe(
      false,
    );
  });

  it('is false for a site with pages rendered on demand, whose addresses no list has', () => {
    expect(isComplete(of(route('/[a]', true, false)), observed())).toBe(false);
    expect(
      isComplete(of(route('/_server-islands/[name]', true, false)), observed()),
    ).toBe(true);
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
