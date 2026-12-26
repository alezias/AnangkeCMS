import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { readSiteImage } from './site-image.ts';

const FROM = 'src/content/blog/a.md';

describe('readSiteImage: the picture a relative path names', () => {
  let base: string;
  let site: string;
  /** A folder beside the site folder: nothing in it may be read. */
  let outside: string;

  beforeEach(async () => {
    base = await mkdtemp(join(tmpdir(), 'site-image-'));
    site = join(base, 'site');
    outside = join(base, 'outside');
    await mkdir(join(site, 'src/content/blog'), { recursive: true });
    await mkdir(join(site, 'src/assets'), { recursive: true });
    await mkdir(outside, { recursive: true });
    await writeFile(join(site, 'src/assets/a.png'), 'png');
    await writeFile(join(site, 'src/content/blog/own.png'), 'own');
    await writeFile(join(site, 'src/assets/notes.txt'), 'notes');
    await writeFile(join(base, 'secret.png'), 'secret');
    await writeFile(join(outside, 'secret.png'), 'secret');
  });

  afterEach(async () => {
    await rm(base, { recursive: true, force: true });
  });

  const read = async (path: string, from = FROM) => {
    const image = await readSiteImage(site, from, path);
    return image && [Buffer.from(image.bytes).toString(), image.contentType];
  };

  /** A link, or false when the machine does not allow one (a Windows account without the right). */
  const link = async (
    target: string,
    path: string,
    type: 'file' | 'junction',
  ): Promise<boolean> => {
    try {
      await symlink(target, path, type);
      return true;
    } catch (error) {
      if (error instanceof Error && 'code' in error && error.code === 'EPERM')
        return false;
      throw error;
    }
  };

  it.each([
    ['../../assets/a.png', 'png'],
    ['./own.png', 'own'],
    ['own.png', 'own'],
    ['../../assets/a.png?w=1#x', 'png'],
  ])('reads %j from the folder of the document', async (path, text) => {
    expect(await read(path)).toEqual([text, 'image/png']);
  });

  it.each([
    ['png', 'image/png'],
    ['jpg', 'image/jpeg'],
    ['jpeg', 'image/jpeg'],
    ['gif', 'image/gif'],
    ['webp', 'image/webp'],
    ['avif', 'image/avif'],
    ['svg', 'image/svg+xml'],
    ['ico', 'image/x-icon'],
    ['tiff', 'image/tiff'],
    ['PNG', 'image/png'],
  ])('serves a .%s file as %s', async (extension, type) => {
    await writeFile(join(site, `src/assets/t.${extension}`), extension);
    expect(await read(`../../assets/t.${extension}`)).toEqual([
      extension,
      type,
    ]);
  });

  it.each([
    '../../assets/notes.txt',
    '../../assets/a.pngx',
    '../../assets',
    '../../assets/none.png',
    '../../assets/a.png/b.png',
    '',
    'a\0.png',
  ])('reads nothing for %j', async (path) => {
    expect(await read(path)).toBeUndefined();
  });

  it.each([
    '../../../../secret.png',
    '../../../../outside/secret.png',
    '../../../..',
    '..\\..\\..\\..\\secret.png',
    '..%2F..%2F..%2F..%2Fsecret.png',
    '%2e%2e/%2e%2e/%2e%2e/%2e%2e/secret.png',
    '../../assets/a.png:stream',
    '../../assets/notes.txt:x.png',
    '../../assets/a.png::$DATA',
    'file:///secret.png',
    'https://example.com/a.png',
    '//server/share/a.png',
    '\\\\server\\share\\a.png',
    'C:\\secret.png',
    'C:secret.png',
  ])('refuses %j', async (path) => {
    expect(await read(path)).toBeUndefined();
  });

  it('refuses an absolute path, also of a file inside the site folder', async () => {
    expect(await read(join(outside, 'secret.png'))).toBeUndefined();
    expect(await read(join(site, 'src/assets/a.png'))).toBeUndefined();
    expect(await read('/src/assets/a.png')).toBeUndefined();
  });

  it.each([
    '../secret.png',
    '../../outside/a.md',
    '//server/share/a.md',
    '\\\\server\\share/a.md',
    'C:/a.md',
  ])('refuses a document file %j that leaves the site', async (from) => {
    expect(await read('secret.png', from)).toBeUndefined();
  });

  it('refuses a folder link that leaves the site folder', async () => {
    await symlink(outside, join(site, 'src/linked'), 'junction');
    expect(await read('../../linked/secret.png')).toBeUndefined();
  });

  it('refuses a file link that leaves the site folder', async (ctx) => {
    const made = await link(
      join(outside, 'secret.png'),
      join(site, 'src/assets/l.png'),
      'file',
    );
    if (!made) ctx.skip();
    expect(await read('../../assets/l.png')).toBeUndefined();
  });

  it('follows a folder link that stays in the site folder', async () => {
    await symlink(
      join(site, 'src/assets'),
      join(site, 'src/linked'),
      'junction',
    );
    expect(await read('../../linked/a.png')).toEqual(['png', 'image/png']);
  });

  it('takes the type from the real file of a link, not from its name', async (ctx) => {
    const made = await link(
      join(site, 'src/assets/notes.txt'),
      join(site, 'src/assets/l.png'),
      'file',
    );
    if (!made) ctx.skip();
    expect(await read('../../assets/l.png')).toBeUndefined();
  });

  it('reads through a site folder that is itself a link', async () => {
    const alias = join(base, 'alias');
    await symlink(site, alias, 'junction');
    const image = await readSiteImage(alias, FROM, '../../assets/a.png');
    expect(image?.contentType).toBe('image/png');
  });
});
