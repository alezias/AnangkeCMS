import { createHash } from 'node:crypto';
import { symlink } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  removeWorkingCopies,
  tempWorkingCopy,
} from '../../test/helpers/working-copy.ts';
import {
  type PublicUpload,
  publicFileOf,
  publicUploadPath,
  publicValueOf,
  slugOf,
  stagedFileOf,
} from './public-uploads.ts';

afterEach(removeWorkingCopies);

const sha256 = (text: string) =>
  createHash('sha256').update(text).digest('hex');

describe('slugOf', () => {
  it.each([
    ['Team Photo.JPG', 'team-photo'],
    ['Crème brûlée.png', 'creme-brulee'],
    ['  (final) v2.1 .webp', 'final-v2-1'],
    ['a/b\\c.png', 'a-b-c'],
    ['no-extension', 'no-extension'],
    ['.png', 'image'],
    ['写真.png', 'image'],
    ['', 'image'],
  ])('reads %j as %s', (name, slug) => {
    expect(slugOf(name)).toBe(slug);
  });

  it('cuts a long name, without a hyphen at the end', () => {
    expect(slugOf(`${'a'.repeat(70)}.png`)).toBe('a'.repeat(60));
    expect(slugOf(`${'a'.repeat(59)} b.png`)).toBe('a'.repeat(59));
  });
});

describe('publicFileOf', () => {
  it.each([
    ['/images/a.png', ['images', 'a.png']],
    ['/a.SVG', ['a.SVG']],
    ['/images//./a.ico?v=2#top', ['images', 'a.ico']],
    ['/my%20pics/a%20b.jpeg', ['my pics', 'a b.jpeg']],
    ['/__proto__/constructor.gif', ['__proto__', 'constructor.gif']],
  ])('reads %s', (value, segments) => {
    expect(publicFileOf(value, undefined)).toEqual(segments);
  });

  it.each([
    [''],
    ['images/a.png'],
    ['//host/a.png'],
    ['https://example.test/a.png'],
    ['/images/a.txt'],
    ['/images/a.pngx'],
    ['/images/png'],
    ['/'],
    ['/../a.png'],
    ['/images/../a.png'],
    ['/images/%2e%2e/a.png'],
    ['/images%2f..%2fa.png'],
    ['/%2Fetc/a.png'],
    ['/images%5Ca.png'],
    ['/c:/a.png'],
    ['/images/a.txt:b.png'],
    ['/images/a%00.png'],
  ])('refuses %j', (value) => {
    expect(publicFileOf(value, undefined)).toBeUndefined();
  });

  it.each([
    ['/docs/images/a.png', ['images', 'a.png']],
    ['/images/a.png', ['images', 'a.png']],
    ['/docsx/a.png', ['docsx', 'a.png']],
  ])('removes the base of the site from %s', (value, segments) => {
    expect(publicFileOf(value, '/docs')).toEqual(segments);
  });
});

describe('publicValueOf', () => {
  it.each([
    [undefined, undefined, '/images/a%20b.png'],
    ['/docs/images/x.png', undefined, '/images/a%20b.png'],
    [undefined, '/docs', '/images/a%20b.png'],
    ['/images/x.png', '/docs', '/images/a%20b.png'],
    ['/docs/images/x.png', '/docs', '/docs/images/a%20b.png'],
    ['/docs/images/x.png', 'docs/', '/docs/images/a%20b.png'],
    ['https://example.test/docs/x.png', '/docs', '/images/a%20b.png'],
    ['docs/x.png', '/docs', '/images/a%20b.png'],
  ])(
    'writes the form of the current value %s with base %s',
    (current, base, expected) => {
      expect(publicValueOf(['images', 'a b.png'], current, base)).toBe(
        expected,
      );
    },
  );

  it('adds the base to a path that starts with its name, so that removing it gives the file', () => {
    const value = publicValueOf(['docs', 'a.png'], undefined, '/docs');
    expect(value).toBe('/docs/docs/a.png');
    expect(publicFileOf(value, '/docs')).toEqual(['docs', 'a.png']);
  });
});

describe('publicUploadPath', () => {
  const BYTES = 'the picture';
  const HASH = sha256(BYTES).slice(0, 8);

  async function pathIn(
    files: Record<string, string>,
    fields: Partial<PublicUpload> = {},
  ): Promise<string> {
    return publicUploadPath({
      siteFolder: await tempWorkingCopy(files),
      publicFolder: 'images',
      base: undefined,
      name: 'Team Photo.png',
      current: undefined,
      bytes: Buffer.from(BYTES),
      id: sha256(BYTES),
      format: 'png',
      ...fields,
    });
  }

  it('names the file after the upload and the hash of its bytes, in the public folder', async () => {
    expect(await pathIn({})).toBe(`/images/team-photo-${HASH}.png`);
  });

  it('gives the same picture under two names two paths', async () => {
    expect(await pathIn({}, { name: 'other.png' })).toBe(
      `/images/other-${HASH}.png`,
    );
  });

  it('takes a public folder of several names, and public/ itself', async () => {
    expect(await pathIn({}, { publicFolder: 'a/b' })).toBe(
      `/a/b/team-photo-${HASH}.png`,
    );
    expect(await pathIn({}, { publicFolder: '' })).toBe(
      `/team-photo-${HASH}.png`,
    );
  });

  it('answers the file of the plain name that holds the same bytes', async () => {
    expect(await pathIn({ 'public/images/team-photo.png': BYTES })).toBe(
      '/images/team-photo.png',
    );
  });

  it.each([
    [{ 'public/images/team-photo.png': 'another picture' }],
    // Another letter case is another file on the server that publishes the site.
    [{ 'public/images/Team-Photo.png': BYTES }],
    [{ 'public/images/team-photo.png/x.png': BYTES }],
  ])('names a new file beside %j', async (files) => {
    expect(await pathIn(files)).toBe(`/images/team-photo-${HASH}.png`);
  });

  it('takes the folder of the current value when it exists', async () => {
    const files = { 'public/brand/old.png': 'old' };
    expect(await pathIn(files, { current: '/brand/old.png' })).toBe(
      `/brand/team-photo-${HASH}.png`,
    );
    expect(await pathIn(files, { current: '/brand/gone.png' })).toBe(
      `/brand/team-photo-${HASH}.png`,
    );
  });

  it('takes public/ itself for a current value at the root', async () => {
    expect(
      await pathIn({ 'public/x.png': 'x' }, { current: '/favicon.png' }),
    ).toBe(`/team-photo-${HASH}.png`);
  });

  it.each([
    ['/missing/old.png'],
    ['https://example.test/brand/old.png'],
    ['/brand/../x/old.png'],
    ['/brand/old.txt'],
    ['/brand/file.png/old.png'],
    [''],
  ])('takes the public folder for the current value %j', async (current) => {
    const files = { 'public/brand/file.png': 'f', 'public/x/y.png': 'y' };
    expect(await pathIn(files, { current })).toBe(
      `/images/team-photo-${HASH}.png`,
    );
  });

  it('takes the public folder when a link leads to the folder of the current value', async () => {
    const siteFolder = await tempWorkingCopy({
      'public/x.png': 'x',
      'out/o.png': 'o',
    });
    await symlink(
      join(siteFolder, 'out'),
      join(siteFolder, 'public/linked'),
      'junction',
    );
    expect(await pathIn({}, { siteFolder, current: '/linked/o.png' })).toBe(
      `/images/team-photo-${HASH}.png`,
    );
  });

  it('writes the base when the current value has it, and finds its folder without it', async () => {
    const files = { 'public/brand/old.png': 'old' };
    expect(
      await pathIn(files, { base: '/docs', current: '/docs/brand/old.png' }),
    ).toBe(`/docs/brand/team-photo-${HASH}.png`);
    expect(
      await pathIn(files, { base: '/docs', current: '/brand/old.png' }),
    ).toBe(`/brand/team-photo-${HASH}.png`);
  });
});

describe('stagedFileOf', () => {
  const ONE = `0a1b2c3d${'1'.repeat(56)}`;
  const TWO = `0a1b2c3d${'2'.repeat(56)}`;

  it('finds the staged file whose hash starts with the hash of the name, in the same format', async () => {
    const list = vi.fn(async () => [
      `${'f'.repeat(64)}.png`,
      `${TWO}.jpg`,
      `${ONE}.png`,
    ]);
    expect(await stagedFileOf('staging', 'a-0a1b2c3d.png', list)).toBe(
      `${ONE}.png`,
    );
    expect(list).toHaveBeenCalledWith('staging');
  });

  it('finds none when two staged files start with the same characters', async () => {
    const list = async () => [`${ONE}.png`, `${TWO}.png`];
    expect(await stagedFileOf('staging', 'a-0a1b2c3d.png', list)).toBe(
      undefined,
    );
  });

  it('skips a name that is not a staged file', async () => {
    const list = async () => [`${ONE}.png.tmp`, '0a1b2c3d.png'];
    expect(await stagedFileOf('staging', 'a-0a1b2c3d.png', list)).toBe(
      undefined,
    );
  });

  it.each([
    ['a.png'],
    ['a-0a1b2c3.png'],
    ['a-0a1b2c3g.png'],
    ['a0a1b2c3d.png'],
    ['a-0a1b2c3d.pngx'],
    ['a-0a1b2c3d.svg'],
    ['a-0a1b2c3d.png.bak'],
  ])('does not list the folder for %s', async (name) => {
    const list = vi.fn(async () => []);
    expect(await stagedFileOf('staging', name, list)).toBeUndefined();
    expect(list).not.toHaveBeenCalled();
  });

  it('reads the real folder, and finds none without one', async () => {
    const root = await tempWorkingCopy({ [`staging/${ONE}.png`]: 'x' });
    expect(await stagedFileOf(join(root, 'staging'), 'a-0a1b2c3d.png')).toBe(
      `${ONE}.png`,
    );
    expect(await stagedFileOf(join(root, 'none'), 'a-0a1b2c3d.png')).toBe(
      undefined,
    );
  });

  it('rethrows a folder that cannot be listed', async () => {
    const root = await tempWorkingCopy({ staging: 'a file' });
    await expect(
      stagedFileOf(join(root, 'staging'), 'a-0a1b2c3d.png'),
    ).rejects.toThrow('ENOTDIR');
  });
});
