import { mkdir, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { makeTestRoot, removeTestRoot } from '../../test/helpers/git.ts';
import {
  folderSegmentsOf,
  listPublicImages,
  PUBLIC_IMAGE_CAP,
} from './public-images.ts';

let site: string;
beforeEach(async () => {
  site = await makeTestRoot();
});
afterEach(async () => {
  await removeTestRoot(site);
});

/** Writes a file of `size` bytes under the site, making its folders. */
async function put(relative: string, size = 3): Promise<void> {
  const path = join(site, relative);
  await mkdir(join(path, '..'), { recursive: true });
  await writeFile(path, Buffer.alloc(size, 1));
}

/** A symlink, or false when the machine does not allow one (a Windows account without the right). */
async function link(
  target: string,
  at: string,
  type: 'dir' | 'file',
): Promise<boolean> {
  try {
    await symlink(target, join(site, at), type);
    return true;
  } catch {
    return false;
  }
}

describe('folderSegmentsOf', () => {
  it.each([
    ['', []],
    ['.', []],
    ['images', ['images']],
    ['images/', ['images']],
    ['images/./photos', ['images', 'photos']],
    ['a/../b', ['b']],
    ['images\\photos', ['images', 'photos']],
    ['a//b', ['a', 'b']],
  ])('allows %j as %j', (folder, expected) => {
    expect(folderSegmentsOf(folder)).toStrictEqual(expected);
  });

  it.each([
    '..',
    '../x',
    'a/../../x',
    '..\\x',
    '/images',
    '\\images',
    'C:/images',
    'c:\\images',
    'a\0b',
  ])('refuses %j', (folder) => {
    expect(folderSegmentsOf(folder)).toBeUndefined();
  });

  it('does not take a name that only holds two dots for a climb', () => {
    expect(folderSegmentsOf('..a')).toStrictEqual(['..a']);
    expect(folderSegmentsOf('a..')).toStrictEqual(['a..']);
  });
});

describe('listPublicImages', () => {
  it('lists the image files in path order, with their size and percent-encoded paths', async () => {
    await put('public/logo.png', 5);
    await put('public/images/b c.jpg', 7);
    await put('public/images/a.webp', 2);
    await put('public/images/deep/é.svg', 4);
    expect(await listPublicImages(site)).toStrictEqual({
      files: [
        { path: '/images/a.webp', size: 2 },
        { path: '/images/b%20c.jpg', size: 7 },
        { path: '/images/deep/%C3%A9.svg', size: 4 },
        { path: '/logo.png', size: 5 },
      ],
      truncated: false,
    });
  });

  it.each([
    'a.png',
    'a.JPG',
    'a.jpeg',
    'a.gif',
    'a.webp',
    'a.avif',
    'a.svg',
    'a.ico',
  ])('lists %s', async (name) => {
    await put(`public/${name}`);
    expect(
      (await listPublicImages(site))?.files.map((f) => f.path),
    ).toStrictEqual([`/${name}`]);
  });

  it.each([
    'robots.txt',
    'a.png.txt',
    'png',
    'a.pngx',
    'a.tiff',
    'a.pdf',
    '.png.bak',
  ])('does not list %s', async (name) => {
    await put(`public/${name}`);
    expect(await listPublicImages(site)).toStrictEqual({
      files: [],
      truncated: false,
    });
  });

  it('answers an empty listing when there is no public folder', async () => {
    await put('src/a.png');
    expect(await listPublicImages(site)).toStrictEqual({
      files: [],
      truncated: false,
    });
  });

  it('lists only the files below public, never the site around it', async () => {
    await put('public/in.png');
    await put('src/out.png');
    await put('out.png');
    expect(
      (await listPublicImages(site))?.files.map((f) => f.path),
    ).toStrictEqual(['/in.png']);
  });

  it('cuts the list at the cap and sets truncated', async () => {
    for (const name of ['a', 'b', 'c', 'd']) await put(`public/${name}.png`);
    const listing = await listPublicImages(site, '', 3);
    expect(listing?.files.map((f) => f.path)).toStrictEqual([
      '/a.png',
      '/b.png',
      '/c.png',
    ]);
    expect(listing?.truncated).toBe(true);
  });

  it.each([0, 1, 2, 3])(
    'does not set truncated for %i files with a cap of 3',
    async (count) => {
      for (let n = 0; n < count; n++) await put(`public/${n}.png`);
      const listing = await listPublicImages(site, '', 3);
      expect(listing?.files).toHaveLength(count);
      expect(listing?.truncated).toBe(false);
    },
  );

  it('has a cap of 5000 by default', () => {
    expect(PUBLIC_IMAGE_CAP).toBe(5000);
  });

  it('stops the walk at the cap inside a nested folder too', async () => {
    await put('public/a/1.png');
    await put('public/a/2.png');
    await put('public/b/3.png');
    const listing = await listPublicImages(site, '', 2);
    expect(listing?.files.map((f) => f.path)).toStrictEqual([
      '/a/1.png',
      '/a/2.png',
    ]);
    expect(listing?.truncated).toBe(true);
  });

  it('lists a sub-folder, with the paths still from the site root', async () => {
    await put('public/images/a.png');
    await put('public/other/b.png');
    expect(
      (await listPublicImages(site, 'images'))?.files.map((f) => f.path),
    ).toStrictEqual(['/images/a.png']);
    expect(
      (await listPublicImages(site, 'images\\'))?.files.map((f) => f.path),
    ).toStrictEqual(['/images/a.png']);
  });

  it('answers an empty listing for a folder that does not exist', async () => {
    await put('public/a.png');
    expect(await listPublicImages(site, 'nope')).toStrictEqual({
      files: [],
      truncated: false,
    });
  });

  it.each(['..', '../src', 'images/../..', '..\\src', '/etc', 'C:\\x'])(
    'refuses the folder %j and reads nothing outside public',
    async (folder) => {
      await put('public/images/a.png');
      await put('src/secret.png');
      await put('secret.png');
      expect(await listPublicImages(site, folder)).toBeUndefined();
    },
  );

  it('does not follow a symlink to a folder or a file', async () => {
    await put('public/real.png');
    await put('outside/secret.png');
    const folderLinked = await link(
      join(site, 'outside'),
      'public/linked',
      'dir',
    );
    const fileLinked = await link(
      join(site, 'outside/secret.png'),
      'public/link.png',
      'file',
    );
    const listing = await listPublicImages(site);
    expect(listing?.files.map((f) => f.path)).toStrictEqual(['/real.png']);
    expect(folderLinked || fileLinked || process.platform === 'win32').toBe(
      true,
    );
  });

  it('refuses a sub-folder that is a symlink out of public', async () => {
    await put('outside/secret.png');
    if (!(await link(join(site, 'outside'), 'public-link', 'dir'))) return;
    await mkdir(join(site, 'public'), { recursive: true });
    expect(await link(join(site, 'outside'), 'public/escape', 'dir')).toBe(
      true,
    );
    expect(await listPublicImages(site, 'escape')).toBeUndefined();
  });

  it.skipIf(process.platform === 'win32')(
    'does not list a file whose name holds a backslash',
    async () => {
      await put('public/a\\b.png');
      await put('public/c.png');
      expect(
        (await listPublicImages(site))?.files.map((f) => f.path),
      ).toStrictEqual(['/c.png']);
    },
  );
});
