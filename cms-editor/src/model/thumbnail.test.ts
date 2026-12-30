import type { FieldNode } from 'cms-contract';
import { describe, expect, it } from 'vitest';
import { thumbnailAddressOf } from './thumbnail.ts';

const base = { path: 'x', label: 'X', hidden: false } as const;
const PREVIEW = 'http://preview.localhost:4401';
const STAGED = 'http://cms.localhost:4400/media/staging/abc123.png';

describe('thumbnailAddressOf: the address of a thumbnail', () => {
  it('reads a public image path from the CMS, which holds it before a save too', () => {
    const node: FieldNode = { ...base, kind: 'string', publicImage: true };
    expect(thumbnailAddressOf(node, '/images/a.png', PREVIEW)).toBe(
      '/media/public/images/a.png',
    );
    expect(thumbnailAddressOf(node, '/images/a.png', undefined)).toBe(
      '/media/public/images/a.png',
    );
  });

  it('reads an image field path from the preview', () => {
    const node: FieldNode = { ...base, kind: 'image' };
    expect(thumbnailAddressOf(node, '/images/a.png', PREVIEW)).toBe(
      `${PREVIEW}/images/a.png`,
    );
  });

  it.each([
    '//evil.example/a.png',
    '/images/../a.png',
    '/images\\a.png',
    '/images/a\u0000.png',
    'https://cdn.example.com/a.png',
    'http://cms.localhost:4400/media/staging/abc123.png',
  ])('gives a public image no thumbnail for %j', (value) => {
    const node: FieldNode = { ...base, kind: 'string', publicImage: true };
    expect(thumbnailAddressOf(node, value, PREVIEW)).toBeUndefined();
  });

  it.each(['//evil.example/a.png', '/images/../a.png'])(
    'gives an image field no thumbnail for %j',
    (value) => {
      const node: FieldNode = { ...base, kind: 'image' };
      expect(thumbnailAddressOf(node, value, PREVIEW)).toBeUndefined();
    },
  );

  it('reads a staged upload as it is, with no preview', () => {
    const node: FieldNode = { ...base, kind: 'image' };
    expect(thumbnailAddressOf(node, STAGED, undefined)).toBe(STAGED);
    expect(thumbnailAddressOf(node, STAGED, PREVIEW)).toBe(STAGED);
  });

  it.each([
    ['no name after the folder', 'http://cms.localhost:4400/media/staging/'],
    [
      'a name with a folder in it',
      'http://cms.localhost:4400/media/staging/a/b.png',
    ],
    ['a query', 'http://cms.localhost:4400/media/staging/a.png?x=1'],
    ['a fragment', 'http://cms.localhost:4400/media/staging/a.png#x'],
    ['another folder', 'http://cms.localhost:4400/media/staged/a.png'],
    ['another scheme', 'ftp://cms.localhost:4400/media/staging/a.png'],
  ])('does not read %s as a staged upload', (_name, value) => {
    const node: FieldNode = { ...base, kind: 'image' };
    expect(thumbnailAddressOf(node, value, PREVIEW)).toBeUndefined();
  });

  it.each(['../../assets/a b&c#.png', 'images/a.png', './a.png'])(
    'reads the relative path %j of an image field through the CMS, from the file of the document',
    (value) => {
      const node: FieldNode = { ...base, kind: 'image' };
      const address = thumbnailAddressOf(
        node,
        value,
        undefined,
        'src/content/blog/a.md',
      );
      const url = new URL(address ?? '', 'http://cms.localhost:4400');
      expect(url.pathname).toBe('/api/media/file');
      expect(Object.fromEntries(url.searchParams)).toEqual({
        from: 'src/content/blog/a.md',
        path: value,
      });
    },
  );

  it('reads a `/src/` path of an image() field from the working copy', () => {
    const address = thumbnailAddressOf(
      { kind: 'image' } as Parameters<typeof thumbnailAddressOf>[0],
      '/src/assets/a.png',
      'http://preview.localhost:4401',
      'src/content/blog/a.md',
    );
    expect(address).toBe('/api/media/file?from=.&path=src%2Fassets%2Fa.png');
  });

  it('gives a relative path no thumbnail while no file holds the document', () => {
    const node: FieldNode = { ...base, kind: 'image' };
    expect(thumbnailAddressOf(node, './a.png', PREVIEW)).toBeUndefined();
  });

  it('gives an empty value and a relative public image no thumbnail, also with a file', () => {
    const image: FieldNode = { ...base, kind: 'image' };
    const published: FieldNode = {
      ...base,
      kind: 'string',
      publicImage: true,
    };
    expect(thumbnailAddressOf(image, '', PREVIEW, 'a.md')).toBeUndefined();
    expect(
      thumbnailAddressOf(published, './a.png', PREVIEW, 'a.md'),
    ).toBeUndefined();
  });

  it('gives an image field path no thumbnail without a preview origin', () => {
    const node: FieldNode = { ...base, kind: 'image' };
    expect(
      thumbnailAddressOf(node, '/images/a.png', undefined),
    ).toBeUndefined();
  });

  it('gives no thumbnail to a string that is not a public image, nor to a value that is not text', () => {
    const plain: FieldNode = { ...base, kind: 'string' };
    expect(thumbnailAddressOf(plain, '/images/a.png', PREVIEW)).toBeUndefined();
    const image: FieldNode = { ...base, kind: 'image' };
    expect(thumbnailAddressOf(image, null, PREVIEW)).toBeUndefined();
    expect(thumbnailAddressOf(image, 1, PREVIEW)).toBeUndefined();
  });
});
