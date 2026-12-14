import { describe, expect, it } from 'vitest';
import {
  fileNameOf,
  hostOf,
  kindOf,
  matchingFiles,
  PAGE_SIZE,
  pageCountOf,
  pageOf,
  pageOfIndex,
  webAddressOf,
} from './public-images.ts';

describe('kindOf', () => {
  it.each([
    ['', 'empty'],
    ['/images/a.png', 'local'],
    ['/', 'local'],
    ['https://cdn.example.com/a.png', 'external'],
    ['HTTPS://cdn.example.com/a.png', 'external'],
    ['//cdn.example.com/a.png', 'other'],
    ['http://cdn.example.com/a.png', 'other'],
    ['images/a.png', 'other'],
    ['javascript:alert(1)', 'other'],
    ['data:image/png;base64,AAAA', 'other'],
    ['https://', 'other'],
    ['https:/cdn.example.com/a.png', 'other'],
    [' /images/a.png', 'other'],
    ['/images/../a.png', 'other'],
    ['/../a.png', 'other'],
    ['/images/%2e%2e/a.png', 'other'],
    ['/images/%2E%2e/a.png', 'other'],
    ['/images/..%2fa.png', 'other'],
    ['/images/a..b/c.png', 'local'],
    ['/images/a.png?x=../y', 'local'],
    ['/images\\a.png', 'other'],
    ['/images/a\u0000.png', 'other'],
    ['/images/a\u001f.png', 'other'],
    ['/images/a\u007f.png', 'other'],
    ['https://user:pw@cdn.example.com/a.png', 'other'],
    ['https://cdn.example.com/a b.png', 'other'],
  ])('reads %j as %s', (value, kind) => {
    expect(kindOf(value)).toBe(kind);
  });
});

describe('hostOf', () => {
  it('names the host, with its port', () => {
    expect(hostOf('https://cdn.example.com/a/b.png?x=1#y')).toBe(
      'cdn.example.com',
    );
    expect(hostOf('https://cdn.example.com:8443/a.png')).toBe(
      'cdn.example.com:8443',
    );
  });

  it.each([
    'http://cdn.example.com/a.png',
    'ftp://cdn.example.com/a.png',
    'cdn.example.com/a.png',
    'https://',
    'https:///a.png',
    'https://?a.png',
    'https://#a',
    'https://\\a.png',
    'xhttps://cdn.example.com/a.png',
    '',
  ])('has no host for %j', (value) => {
    expect(hostOf(value)).toBeUndefined();
  });
});

describe('webAddressOf', () => {
  it('accepts an https address in its normalized form, trimmed', () => {
    expect(webAddressOf('  https://cdn.example.com/a%20b  ')).toStrictEqual({
      ok: true,
      value: 'https://cdn.example.com/a%20b',
    });
    expect(webAddressOf('https://example.com')).toStrictEqual({
      ok: true,
      value: 'https://example.com/',
    });
    expect(
      webAddressOf('HTTPS://CDN.Example.COM:443/A/b.png?Q=1#F'),
    ).toStrictEqual({
      ok: true,
      value: 'https://cdn.example.com/A/b.png?Q=1#F',
    });
  });

  it.each([
    '',
    '   ',
    'http://example.com/a.png',
    'javascript:alert(1)',
    'JavaScript:alert(1)',
    'data:image/png;base64,AAAA',
    'example.com/a.png',
    '/images/a.png',
    '//example.com/a.png',
    'ftp://example.com/a.png',
    'https://',
    'https://exa mple.com/a.png',
    'https://example.com/a b.png',
    'https:example.com',
    'https://user@example.com/a.png',
    'https://user:secret@example.com/a.png',
    'https://:secret@example.com/a.png',
    'https://example.com/a\u0000.png',
    'https://example.com/a\u001f.png',
    'https://example.com/a\u007f.png',
    'https://exa\tmple.com/a.png',
    'https://example.com/a\n.png',
    'https://example.com/a\u00a0b.png',
  ])('refuses %j', (text) => {
    expect(webAddressOf(text)).toStrictEqual({ ok: false });
  });
});

describe('fileNameOf', () => {
  it('is the last segment, decoded', () => {
    expect(fileNameOf('/images/deep/b%20c.png')).toBe('b c.png');
    expect(fileNameOf('/a.png')).toBe('a.png');
    expect(fileNameOf('/images/%E0%A4%A.png')).toBe('%E0%A4%A.png');
  });
});

describe('matchingFiles', () => {
  const files = [
    { path: '/images/Blog%201.JPG', size: 1 },
    { path: '/images/logo.png', size: 2 },
    { path: '/icons/logo.svg', size: 3 },
  ];

  it('keeps every file for an empty or blank query', () => {
    expect(matchingFiles(files, '')).toBe(files);
    expect(matchingFiles(files, '   ')).toBe(files);
  });

  it('matches in any case, on the decoded path', () => {
    expect(matchingFiles(files, 'BLOG 1')).toStrictEqual([files[0]]);
    expect(matchingFiles(files, 'blog 1')).toStrictEqual([files[0]]);
    expect(matchingFiles(files, 'logo')).toStrictEqual([files[1], files[2]]);
  });

  it('needs every word, in any order', () => {
    expect(matchingFiles(files, 'png logo')).toStrictEqual([files[1]]);
    expect(matchingFiles(files, 'icons png')).toStrictEqual([]);
  });

  it('matches a folder name, and a path that is not valid percent-encoding', () => {
    expect(matchingFiles(files, 'icons')).toStrictEqual([files[2]]);
    expect(
      matchingFiles([{ path: '/a%E0%A4%A.png', size: 1 }], '%a'),
    ).toHaveLength(1);
  });
});

describe('pages', () => {
  const items = Array.from({ length: PAGE_SIZE * 2 + 1 }, (_, n) => n);

  it('has a page size of 24', () => {
    expect(PAGE_SIZE).toBe(24);
  });

  it.each([
    [0, 1],
    [1, 1],
    [PAGE_SIZE, 1],
    [PAGE_SIZE + 1, 2],
    [PAGE_SIZE * 2, 2],
    [PAGE_SIZE * 2 + 1, 3],
  ])('%i items fill %i page(s)', (total, pages) => {
    expect(pageCountOf(total)).toBe(pages);
  });

  it('names the page of an index', () => {
    expect(pageOfIndex(0)).toBe(0);
    expect(pageOfIndex(PAGE_SIZE - 1)).toBe(0);
    expect(pageOfIndex(PAGE_SIZE)).toBe(1);
  });

  it('slices one page, and clamps a page past either end', () => {
    expect(pageOf(items, 0)).toStrictEqual(items.slice(0, PAGE_SIZE));
    expect(pageOf(items, 1)).toStrictEqual(
      items.slice(PAGE_SIZE, PAGE_SIZE * 2),
    );
    expect(pageOf(items, 2)).toStrictEqual([PAGE_SIZE * 2]);
    expect(pageOf(items, 9)).toStrictEqual([PAGE_SIZE * 2]);
    expect(pageOf(items, -3)).toStrictEqual(items.slice(0, PAGE_SIZE));
    expect(pageOf([], 4)).toStrictEqual([]);
  });
});
