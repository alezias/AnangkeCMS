import { describe, expect, it } from 'vitest';
import { isBuildTimePath, isStaticSkip } from './probe-skips.ts';

describe('isStaticSkip', () => {
  it.each([
    '/images/logo.png',
    'images/logo.SVG',
    './my logo.webp',
    '/img/a.jpg?v=2',
    'https://cdn.example.com/a b.avif#x',
    'data:image/png;base64,AAAA',
    '200',
    ' 38 ',
    '-1.5',
    '.5',
    '1e3',
    '50%',
    '1.5rem',
    '100dvh',
    '300ms',
    '2fr',
    '#fff',
    '#FFFA',
    '#1e1e2e',
    '#1e1e2eff',
  ])('leaves %j alone', (value) => {
    expect(isStaticSkip(value)).toBe(true);
  });

  it.each([
    'Home',
    '/blog',
    '#',
    '#top',
    '#12345',
    '#1234567',
    'See the file logo.png',
    'logo.png and more',
    '/images/logo.png/about',
    '5 plans',
    '24/7',
    '3 px wide',
    '1.2.3',
    'Lato:wght@300;400;700',
    'https://example.com',
    'png',
  ])('gives %j a token', (value) => {
    expect(isStaticSkip(value)).toBe(false);
  });
});

describe('isBuildTimePath', () => {
  it.each([
    [['*'], 'any.path'],
    [['site.base'], 'site.base'],
    [['site'], 'site.base'],
    [['items'], 'items[].title'],
    [['items[].title'], 'items[].title'],
  ])('%j covers %s', (listed, path) => {
    expect(isBuildTimePath(listed, path)).toBe(true);
  });

  it.each([
    [[], 'site.base'],
    [['site.base'], 'site.base_url'],
    [['site.base'], 'site'],
    [['items[].title'], 'items[].name'],
  ])('%j does not cover %s', (listed, path) => {
    expect(isBuildTimePath(listed, path)).toBe(false);
  });
});
