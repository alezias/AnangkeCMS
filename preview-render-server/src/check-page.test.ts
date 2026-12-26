import { describe, expect, it } from 'vitest';
import { checkJobOf } from './check-page.ts';
import type { RouteRecord } from './manifest/types.ts';
import { CHECK_JOB } from './pool/pool.ts';
import type { UrlRules } from './render/match-route.ts';

/** A page route with a fixed address, built per test. */
function pageOf(pattern: string): RouteRecord {
  return {
    pattern,
    component: `src/pages${pattern === '/' ? '/index' : pattern}.astro`,
    type: 'page',
    dynamic: pattern.includes('['),
    params: [],
    restParams: [],
    hasStaticPaths: false,
  };
}

/** A catch-all page (`[...slug]`), which also serves the home address, built per test. */
function catchAllOf(pattern: string): RouteRecord {
  return { ...pageOf(pattern), params: ['slug'], restParams: ['slug'] };
}

function rulesOf(
  base: string,
  trailingSlash: UrlRules['trailingSlash'] = 'ignore',
): UrlRules {
  return { base, trailingSlash };
}

describe('checkJobOf', () => {
  it('checks the home page at the root, which is the check job of before', () => {
    const routes = [pageOf('/'), pageOf('/about')];
    expect(checkJobOf(routes, rulesOf('/'))).toEqual(CHECK_JOB);
  });

  it('checks the home page under a base, with the slash the site uses', () => {
    const job = checkJobOf([pageOf('/')], rulesOf('/docs', 'always'));
    expect(job).toEqual({
      ...CHECK_JOB,
      page: '/docs/',
      url: '/__preview/render?path=%2Fdocs%2F',
    });
  });

  it('checks the home page under a base written without a slash rule', () => {
    const job = checkJobOf([pageOf('/')], rulesOf('/docs'));
    expect(job).toEqual({
      ...CHECK_JOB,
      page: '/docs',
      url: '/__preview/render?path=%2Fdocs',
    });
  });

  it('encodes the home page of a base with an accent and a space', () => {
    const job = checkJobOf([pageOf('/')], rulesOf('/café docs', 'always'));
    expect(job).toEqual({
      ...CHECK_JOB,
      page: '/caf%C3%A9%20docs/',
      url: '/__preview/render?path=%2Fcaf%25C3%25A9%2520docs%2F',
    });
  });

  it('checks the first page with a fixed address when there is no home page', () => {
    const routes = [pageOf('/blog/[slug]'), pageOf('/en'), pageOf('/fr')];
    expect(checkJobOf(routes, rulesOf('/'))).toEqual({
      ...CHECK_JOB,
      page: '/en',
      url: '/__preview/render?path=%2Fen',
    });
  });

  it('checks the first page with a fixed address under a base', () => {
    const routes = [pageOf('/en')];
    expect(checkJobOf(routes, rulesOf('/docs', 'always'))).toEqual({
      ...CHECK_JOB,
      page: '/docs/en/',
      url: '/__preview/render?path=%2Fdocs%2Fen%2F',
    });
  });

  it('prefers the home page to a page listed before it', () => {
    const routes = [pageOf('/en'), pageOf('/')];
    expect(checkJobOf(routes, rulesOf('/'))).toEqual(CHECK_JOB);
  });

  it('takes no redirect, endpoint, dynamic page or error page for the check', () => {
    const routes: RouteRecord[] = [
      { ...pageOf('/'), type: 'redirect' },
      { ...pageOf('/api/data'), type: 'endpoint' },
      pageOf('/404'),
      pageOf('/[lang]'),
      pageOf('/about'),
    ];
    expect(checkJobOf(routes, rulesOf('/'))).toEqual({
      ...CHECK_JOB,
      page: '/about',
      url: '/__preview/render?path=%2Fabout',
    });
  });

  it('checks the home address under a base when the routes give no page', () => {
    expect(checkJobOf([], rulesOf('/'))).toEqual(CHECK_JOB);
    expect(checkJobOf([], rulesOf('/docs', 'always'))).toEqual({
      ...CHECK_JOB,
      page: '/docs/',
      url: '/__preview/render?path=%2Fdocs%2F',
    });
  });

  it('checks the home address when the only page takes a parameter, which does not match the home', () => {
    const routes: RouteRecord[] = [
      pageOf('/[lang]'),
      { ...pageOf('/x'), type: 'fallback' },
    ];
    expect(checkJobOf(routes, rulesOf('/docs'))).toEqual({
      ...CHECK_JOB,
      page: '/docs',
      url: '/__preview/render?path=%2Fdocs',
    });
  });

  it('checks a catch-all home page at the root, not the fixed page beside it', () => {
    const routes = [pageOf('/en'), catchAllOf('/[...slug]')];
    expect(checkJobOf(routes, rulesOf('/'))).toEqual(CHECK_JOB);
  });

  it('checks a catch-all home page under a base with no fixed page', () => {
    const routes = [catchAllOf('/[...slug]')];
    expect(checkJobOf(routes, rulesOf('/docs', 'always'))).toEqual({
      ...CHECK_JOB,
      page: '/docs/',
      url: '/__preview/render?path=%2Fdocs%2F',
    });
  });
});
