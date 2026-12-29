import { describe, expect, it } from 'vitest';
import {
  backPageOf,
  knownPagesOf,
  NO_HISTORY,
  type PageHistory,
  pageGoneFrom,
  pageShownIn,
  trailOf,
  wentBackTo,
} from './page-trail.ts';

const shown = (...paths: string[]): PageHistory =>
  paths.reduce(pageShownIn, NO_HISTORY);

describe('pageShownIn', () => {
  it('adds each page, in order', () => {
    expect(shown('/', '/faq', '/')).toStrictEqual({
      trail: ['/', '/faq', '/'],
      seen: ['/faq', '/'],
    });
  });

  it.each(['/faq', '/faq/', '/faq?page=2', '/faq#top'])(
    'adds no step for the same page shown again as %s, and keeps its newest path',
    (again) => {
      expect(shown('/', '/faq', again)).toStrictEqual({
        trail: ['/', again],
        seen: ['/', again],
      });
    },
  );

  it('takes an encoded and a written accent as one page', () => {
    expect(shown('/caf%C3%A9', '/café').trail).toStrictEqual(['/café']);
  });
});

describe('pageGoneFrom', () => {
  it('drops an address with no page, and the step it leaves twice in a row', () => {
    expect(
      pageGoneFrom(shown('/', '/a', '/gone', '/a', '/b'), '/gone/'),
    ).toStrictEqual({ trail: ['/', '/a', '/b'], seen: ['/', '/a', '/b'] });
  });

  it('changes nothing for an address that was never a page', () => {
    const history = shown('/', '/a');
    expect(pageGoneFrom(history, '/nothing')).toStrictEqual(history);
  });
});

describe('backPageOf', () => {
  it('is nothing before a page, or on the only page', () => {
    expect(backPageOf(NO_HISTORY, '/')).toBeUndefined();
    expect(backPageOf(shown('/'), '/')).toBeUndefined();
  });

  it('is the page before the one the preview is on', () => {
    expect(backPageOf(shown('/', '/a', '/b'), '/b/')).toBe('/a');
  });

  it('is the last page from an address that is not it, as one with no page', () => {
    expect(backPageOf(shown('/', '/a'), '/nothing')).toBe('/a');
  });
});

describe('wentBackTo', () => {
  it('drops the steps after the page, and keeps what was seen', () => {
    expect(wentBackTo(shown('/', '/a', '/b'), '/a')).toStrictEqual({
      trail: ['/', '/a'],
      seen: ['/', '/a', '/b'],
    });
  });

  it('goes to the latest step of a page that is in the list twice', () => {
    expect(
      wentBackTo(shown('/', '/a', '/b', '/a', '/c'), '/a').trail,
    ).toStrictEqual(['/', '/a', '/b', '/a']);
  });
});

describe('knownPagesOf', () => {
  it('lists the fixed pages and the pages shown, without the base and the query, by normalized address', () => {
    expect([
      ...knownPagesOf(
        ['/', '/blog'],
        ['/docs/blog/', '/docs/caf%C3%A9?x=1'],
        '/docs',
      ),
    ]).toStrictEqual([
      ['/blog', '/blog'],
      ['/café', '/caf%C3%A9'],
      ['/', '/'],
    ]);
  });
});

describe('trailOf', () => {
  const known = () => knownPagesOf(['/', '/blog'], [], undefined);

  it('is the home name alone on the home page, current and no link', () => {
    expect(trailOf('/', known(), 'Home')).toStrictEqual([
      { name: 'Home', current: true, page: undefined },
    ]);
  });

  it('links only the parts whose address is a known page', () => {
    expect(trailOf('/blog/page/2/', known(), 'Home')).toStrictEqual([
      { name: 'Home', current: false, page: '/' },
      { name: 'blog', current: false, page: '/blog' },
      { name: 'page', current: false, page: undefined },
      { name: '2', current: true, page: undefined },
    ]);
  });

  it('decodes the parts, and leaves out the query and the fragment', () => {
    expect(
      trailOf('/caf%C3%A9/a%2Fb?x=/y#z', new Map(), 'Inicio').map(
        (part) => part.name,
      ),
    ).toStrictEqual(['Inicio', 'café', 'a/b']);
  });

  it('keeps a part that cannot be decoded as it is, and never links the page on screen', () => {
    expect(trailOf('/blog/%', known(), 'Home').at(-1)).toStrictEqual({
      name: '%',
      current: true,
      page: undefined,
    });
    expect(trailOf('/blog', known(), 'Home').at(-1)?.page).toBeUndefined();
  });
});
