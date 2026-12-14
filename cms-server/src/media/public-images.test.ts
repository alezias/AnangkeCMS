import { mkdir, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { makeTestRoot, removeTestRoot } from '../../test/helpers/git.ts';
import {
  folderSegmentsOf,
  listPublicImages,
  PUBLIC_IMAGE_CAP,
} from './public-images.ts';

// A hook that a test sets to change what lstat or readdir answers; the default is the real function.
const hooks = vi.hoisted(() => ({
  lstat: undefined as ((path: string) => unknown) | undefined,
  readdirs: [] as string[],
}));
vi.mock('node:fs/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs/promises')>();
  return {
    ...actual,
    lstat: (path: string, ...rest: unknown[]) => {
      const answer = hooks.lstat?.(path);
      if (answer !== undefined) return answer;
      return (actual.lstat as (...args: unknown[]) => unknown)(path, ...rest);
    },
    readdir: (path: string, ...rest: unknown[]) => {
      hooks.readdirs.push(String(path));
      return (actual.readdir as (...args: unknown[]) => unknown)(path, ...rest);
    },
  };
});

let site: string;
beforeEach(async () => {
  hooks.lstat = undefined;
  hooks.readdirs = [];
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
    await symlink(
      target,
      join(site, at),
      type === 'dir' && process.platform === 'win32' ? 'junction' : type,
    );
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
    ['a//b', ['a', 'b']],
  ])('allows %j as %j', (folder, expected) => {
    expect(folderSegmentsOf(folder)).toStrictEqual(expected);
  });

  it.each([
    '..',
    '../x',
    'a/../../x',
    'a/../b',
    'a/b/..',
    '..\\x',
    'a\\b',
    'images\\',
    '/images',
    '\\images',
    'C:/images',
    'c:\\images',
    'a\0b',
  ])('refuses %j', (folder) => {
    expect(folderSegmentsOf(folder)).toBeUndefined();
  });

  it('does not take a name that only holds dots for a climb', () => {
    expect(folderSegmentsOf('...')).toStrictEqual(['...']);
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
    expect(await listPublicImages(site, 'images\\')).toBeUndefined();
  });

  it('answers an empty listing for a folder that does not exist', async () => {
    await put('public/a.png');
    expect(await listPublicImages(site, 'nope')).toStrictEqual({
      files: [],
      truncated: false,
    });
  });

  it.each([
    '..',
    '../src',
    'images/../..',
    'images/../x',
    '..\\src',
    '/etc',
    'C:\\x',
  ])(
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

  it('refuses a sub-folder that is a link, even when it stays inside public', async () => {
    await put('outside/secret.png');
    await put('public/real/a.png');
    if (!(await link(join(site, 'outside'), 'public/escape', 'dir'))) return;
    expect(await link(join(site, 'public/real'), 'public/alias', 'dir')).toBe(
      true,
    );
    expect(await listPublicImages(site, 'escape')).toBeUndefined();
    // The default walk skips the alias, so the alias must not list its target either.
    expect(await listPublicImages(site, 'alias')).toBeUndefined();
    expect(await listPublicImages(site, 'real')).toStrictEqual({
      files: [{ path: '/real/a.png', size: 3 }],
      truncated: false,
    });
  });

  it('refuses a link anywhere in the requested folder, not only the last part', async () => {
    await put('public/real/deep/a.png');
    if (!(await link(join(site, 'public/real'), 'public/alias', 'dir'))) return;
    expect(await listPublicImages(site, 'alias/deep')).toBeUndefined();
  });

  it('refuses a public folder that is itself a link', async () => {
    await put('elsewhere/a.png');
    if (!(await link(join(site, 'elsewhere'), 'public', 'dir'))) return;
    expect(await listPublicImages(site)).toBeUndefined();
    expect(await listPublicImages(site, 'x')).toBeUndefined();
  });

  it('answers nothing for a public that is a file, and an empty listing for a folder that is a file', async () => {
    await put('public');
    expect(await listPublicImages(site)).toBeUndefined();
    await removeTestRoot(site);
    site = await makeTestRoot();
    await put('public/a.png');
    expect(await listPublicImages(site, 'a.png')).toStrictEqual({
      files: [],
      truncated: false,
    });
  });

  it('skips a file that disappears between the read of the folder and its lstat', async () => {
    await put('public/a.png');
    await put('public/gone.png');
    await put('public/z.png');
    hooks.lstat = (path) =>
      path.endsWith('gone.png')
        ? Promise.reject(new Error('ENOENT'))
        : undefined;
    expect(
      (await listPublicImages(site))?.files.map((f) => f.path),
    ).toStrictEqual(['/a.png', '/z.png']);
  });

  it('skips a file that has become a folder, and does not count it against the cap', async () => {
    await put('public/a.png');
    await put('public/b.png');
    await put('public/c.png');
    hooks.lstat = (path) =>
      path.endsWith('b.png')
        ? Promise.resolve({
            isFile: () => false,
            isDirectory: () => true,
            isSymbolicLink: () => false,
            size: 99,
          })
        : undefined;
    const listing = await listPublicImages(site, '', 2);
    expect(listing?.files.map((f) => f.path)).toStrictEqual([
      '/a.png',
      '/c.png',
    ]);
    expect(listing?.truncated).toBe(false);
  });

  it('looks at no more than sixteen files at once', async () => {
    for (let n = 0; n < 40; n++)
      await put(`public/${String(n).padStart(2, '0')}.png`);
    const real =
      await vi.importActual<typeof import('node:fs/promises')>(
        'node:fs/promises',
      );
    let running = 0;
    let most = 0;
    hooks.lstat = (path) => {
      if (!path.endsWith('.png') || path.endsWith('public')) return undefined;
      running += 1;
      most = Math.max(most, running);
      return real.lstat(path).finally(() => {
        running -= 1;
      });
    };
    expect((await listPublicImages(site))?.files).toHaveLength(40);
    expect(most).toBeGreaterThan(1);
    expect(most).toBeLessThanOrEqual(16);
  });

  it('stops at the first extra image, even in a later folder, and reads no folder after it', async () => {
    await put('public/a.png');
    await put('public/b/x.png');
    await put('public/c/y.png');
    await put('public/d/z.png');
    const listing = await listPublicImages(site, '', 1);
    expect(listing?.files.map((f) => f.path)).toStrictEqual(['/a.png']);
    expect(listing?.truncated).toBe(true);
    // The folder with the extra image is read in full; the folders after it are not read.
    expect(
      hooks.readdirs.map((path) =>
        path.replaceAll('\\', '/').replace(/^.*\/public/, 'public'),
      ),
    ).toStrictEqual(['public', 'public/b']);
  });

  it('reads no folder after the cap is reached', async () => {
    await put('public/a.png');
    await put('public/b.png');
    await put('public/c/x.png');
    await put('public/d/y.png');
    const listing = await listPublicImages(site, '', 1);
    expect(listing?.files.map((f) => f.path)).toStrictEqual(['/a.png']);
    expect(listing?.truncated).toBe(true);
    expect(
      hooks.readdirs.map((path) => path.replaceAll('\\', '/')),
    ).toStrictEqual([expect.stringMatching(/\/public$/)]);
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
