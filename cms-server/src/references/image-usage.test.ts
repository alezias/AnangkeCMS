import { mkdir, symlink, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { makeTestRoot, removeTestRoot } from '../../test/helpers/git.ts';
import type { DocumentEntry } from '../bundle/read.ts';
import { imageRefsOf, imageUsageOf } from './image-usage.ts';

/** A collection with one image() field, one list of them, and one plain string. */
const schema = () => ({
  type: 'object',
  properties: {
    cover: { type: 'string', cms: 'image' },
    gallery: { type: 'array', items: { type: 'string', cms: 'image' } },
    text: { type: 'string' },
  },
});

describe('imageRefsOf', () => {
  const HOLDING = 'src/content/blog/post.md';

  it.each([
    ['./a.png', 'src/content/blog/a.png'],
    ['../../assets/a.png', 'src/assets/a.png'],
    // Astro reads a bare name beside the file that holds it.
    ['a.png', 'src/content/blog/a.png'],
    ['img/a.png', 'src/content/blog/img/a.png'],
    ['../../../public/a.png', 'public/a.png'],
    ['/images/a.png', 'public/images/a.png'],
  ])('resolves the image() value %j to %j', (value, file) => {
    expect(imageRefsOf({ cover: value }, schema(), HOLDING)).toStrictEqual([
      { file, path: ['cover'] },
    ]);
  });

  it.each([
    'https://cdn.example/a.png',
    'data:image/png;base64,AA',
    '//cdn.example/a.png',
    'C:/a.png',
    '..\\a.png',
    '../../../../a.png',
    '/../a.png',
    '',
  ])('names no file for the image() value %j', (value) => {
    expect(imageRefsOf({ cover: value }, schema(), HOLDING)).toStrictEqual([]);
  });

  it('reads a root path in any string, and a relative path only in an image() field', () => {
    const value = {
      text: '/images/a.png',
      other: ['./a.png', { deep: '/b.png?v=2' }],
      gallery: ['./g.png', 7, null],
    };
    expect(imageRefsOf(value, schema(), HOLDING)).toStrictEqual([
      { file: 'public/images/a.png', path: ['text'] },
      { file: 'public/b.png', path: ['other', 1, 'deep'] },
      { file: 'src/content/blog/g.png', path: ['gallery', 0] },
    ]);
  });

  it('reads only root paths when there is no schema', () => {
    expect(
      imageRefsOf(
        { cover: './a.png', logo: '/l.svg' },
        undefined,
        'src/c.json',
      ),
    ).toStrictEqual([{ file: 'public/l.svg', path: ['logo'] }]);
  });

  it('names no file for prose that holds a path', () => {
    expect(
      imageRefsOf({ text: 'See /images/a.png' }, schema(), HOLDING),
    ).toStrictEqual([]);
  });

  it('keeps prototype names as ordinary keys of the path', () => {
    const value: unknown = JSON.parse('{"__proto__":{"constructor":"/a.png"}}');
    expect(imageRefsOf(value, schema(), HOLDING)).toStrictEqual([
      { file: 'public/a.png', path: ['__proto__', 'constructor'] },
    ]);
  });
});

describe('imageUsageOf', () => {
  let site: string;
  beforeEach(async () => {
    site = await makeTestRoot();
  });
  afterEach(async () => {
    await removeTestRoot(site);
  });

  async function put(file: string, text = 'x'): Promise<void> {
    const path = join(site, file);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, text);
  }

  const record = (
    key: string,
    file: string | undefined,
    format: DocumentEntry['format'],
    more: Partial<DocumentEntry> = {},
  ): DocumentEntry => ({
    key,
    ...(file === undefined ? {} : { file }),
    format,
    buildTime: false,
    revision: '0',
    ...more,
  });

  const usageOf = (documents: readonly DocumentEntry[]) =>
    imageUsageOf({
      siteFolder: site,
      documents,
      collections: new Map([['blog', { schema: schema() }]]),
    });

  it('lists every image under src/ and public/ with the fields that name it', async () => {
    await put('src/assets/a.png');
    await put('src/assets/unused.tiff');
    await put('src/assets/notes.txt');
    await put('public/images/b c.svg');
    await put('elsewhere/d.png');
    await put(
      'src/content/blog/two.md',
      '---\ncover: ../../assets/a.png\ntext: /images/b%20c.svg\n---\n![x](./body.png)\n',
    );
    await put(
      'src/content/blog/one.json',
      '{"gallery":["../../assets/a.png","../../assets/gone.png","../../../elsewhere/d.png"]}',
    );
    expect(
      await usageOf([
        record('blog/two', 'src/content/blog/two.md', 'md'),
        record('blog/one', 'src/content/blog/one.json', 'json'),
      ]),
    ).toStrictEqual({
      images: [
        {
          file: 'public/images/b c.svg',
          usedBy: [{ document: 'blog/two', path: ['text'] }],
        },
        {
          file: 'src/assets/a.png',
          usedBy: [
            { document: 'blog/one', path: ['gallery', 0] },
            { document: 'blog/two', path: ['cover'] },
          ],
        },
        { file: 'src/assets/unused.tiff', usedBy: [] },
      ],
      unread: [],
    });
  });

  it('reads an entry of a shared file from the folder of that file', async () => {
    await put('src/data/a.png');
    await put('src/data/list.json', '[{"id":"one","cover":"./a.png"}]');
    const answer = await usageOf([
      record('blog/one', 'src/data/list.json', 'json', { entryKey: 'one' }),
    ]);
    expect(answer.images).toStrictEqual([
      {
        file: 'src/data/a.png',
        usedBy: [{ document: 'blog/one', path: ['cover'] }],
      },
    ]);
  });

  it('reads a read-only document and a data document too', async () => {
    await put('public/a.png');
    await put('src/config/menu.json', '{"logo":"/a.png"}');
    await put('src/content/blog/ro.json', '{"text":"/a.png"}');
    const answer = await usageOf([
      record('data:src/config/menu.json', 'src/config/menu.json', 'json'),
      record('blog/ro', 'src/content/blog/ro.json', 'json', {
        editable: false,
      }),
    ]);
    expect(answer).toStrictEqual({
      images: [
        {
          file: 'public/a.png',
          usedBy: [
            { document: 'blog/ro', path: ['text'] },
            { document: 'data:src/config/menu.json', path: ['logo'] },
          ],
        },
      ],
      unread: [],
    });
  });

  it('says which documents it could not read, and answers for the others', async () => {
    await put('public/a.png');
    await put('src/content/blog/broken.json', '{');
    await put('src/content/blog/list.json', '[');
    await put('src/content/blog/site.toml', 'logo = "/a.png"');
    await mkdir(join(site, 'src/content/blog/folder.json'), {
      recursive: true,
    });
    await put('src/content/blog/good.json', '{"text":"/a.png"}');
    await put('src/content/other/x.json', '{"text":"/a.png"}');
    expect(
      await usageOf([
        record('blog/toml', 'src/content/blog/site.toml', 'toml'),
        record('blog/nofile', undefined, 'json'),
        record('blog/folder', 'src/content/blog/folder.json', 'json'),
        record('blog/entry', 'src/content/blog/list.json', 'json', {
          entryKey: 'a',
        }),
        record('blog/broken', 'src/content/blog/broken.json', 'json'),
        record('blog/good', 'src/content/blog/good.json', 'json'),
        record('other/x', 'src/content/other/x.json', 'json'),
      ]),
    ).toStrictEqual({
      images: [
        {
          file: 'public/a.png',
          usedBy: [
            { document: 'blog/good', path: ['text'] },
            { document: 'other/x', path: ['text'] },
          ],
        },
      ],
      unread: [
        { document: 'blog/broken', reason: 'parse-error' },
        { document: 'blog/entry', reason: 'parse-error' },
        { document: 'blog/folder', reason: 'unreadable' },
        { document: 'blog/nofile', reason: 'unreadable' },
        { document: 'blog/toml', reason: 'unreadable' },
        { document: 'other/x', reason: 'no-schema' },
      ],
    });
  });

  it('says no-schema for a schema that cannot be walked, and keeps its root paths', async () => {
    await put('public/a.png');
    await put('src/content/blog/good.json', '{"text":"/a.png"}');
    const answer = await imageUsageOf({
      siteFolder: site,
      documents: [record('blog/good', 'src/content/blog/good.json', 'json')],
      collections: new Map([['blog', { schema: { $ref: '#/$defs/none' } }]]),
    });
    expect(answer.images[0]?.usedBy).toStrictEqual([
      { document: 'blog/good', path: ['text'] },
    ]);
    expect(answer.unread).toStrictEqual([
      { document: 'blog/good', reason: 'no-schema' },
    ]);
  });

  it('leaves out a document whose file is gone', async () => {
    expect(
      await usageOf([
        record('blog/gone', 'src/content/blog/gone.json', 'json'),
      ]),
    ).toStrictEqual({ images: [], unread: [] });
  });

  it('does not follow a link to images outside src/ and public/', async () => {
    await put('outside/a.png');
    await mkdir(join(site, 'src'), { recursive: true });
    await symlink(join(site, 'outside'), join(site, 'src', 'link'), 'junction');
    expect((await usageOf([])).images).toStrictEqual([]);
  });
});
