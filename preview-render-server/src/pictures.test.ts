import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  loadPictureCheck,
  namedFiles,
  PICTURE_EXTENSIONS,
  type SvgOptimizer,
  unreadablePictures,
} from './pictures.ts';

const astroRoot = path.dirname(
  createRequire(import.meta.url).resolve('astro/package.json'),
);

/** The 60 by 40 TIFF of the pictures fixture. */
const tiff = () =>
  fs.readFileSync(
    path.resolve(
      import.meta.dirname,
      '../test/fixtures/picture-site/src/assets/survey.tiff',
    ),
  );

const svg = (attributes: string, inner = '') =>
  Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" ${attributes}>${inner}</svg>`,
  );

let dir: string;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'preview-pictures-'));
});
afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

describe('PICTURE_EXTENSIONS', () => {
  it('is the list of the types Astro accepts in image(), with the dot', async () => {
    const consts = (await import(
      pathToFileURL(path.join(astroRoot, 'dist/assets/consts.js')).href
    )) as { VALID_INPUT_FORMATS: string[] };
    expect([...PICTURE_EXTENSIONS].sort()).toStrictEqual(
      consts.VALID_INPUT_FORMATS.map((format) => `.${format}`).sort(),
    );
  });
});

describe('namedFiles', () => {
  const logo = 'C:/site/src/assets/logo.svg';
  const spaced = 'C:/site/src/assets/My Logo.svg';

  it.each([
    ['its name alone', 'logo.svg'],
    ['a path to it', '__ASTRO_IMAGE_../../assets/logo.svg'],
    ['another folder, since only the name counts', '/elsewhere/logo.svg'],
    ['another case', 'LOGO.SVG'],
    ['a Markdown picture', 'Text ![a](./logo.svg "t") more.'],
    ['an escaped letter', 'assets/l%6Fgo.svg'],
    ['a suffix', 'logo.svg?v=2#mark'],
    ['a second place in the text', 'a.svg and logo.svg'],
    ['a longer name, which costs one picture more', 'the-logo.svg'],
  ])('finds a file by %s', (_case, text) => {
    expect(namedFiles([logo], text)).toStrictEqual(new Set([logo]));
  });

  it.each([
    ['nothing', ''],
    ['another name', 'logos.svg'],
    ['the name with no extension', 'logo'],
    ['another extension', 'logo.png'],
    ['the end of the name only', 'go.svg'],
  ])('finds no file in %s', (_case, text) => {
    expect(namedFiles([logo], text)).toStrictEqual(new Set());
  });

  it.each(['My Logo.svg', 'assets/My%20Logo.svg', 'assets/my%20logo.svg'])(
    'finds a name with a space written as %s',
    (text) => {
      expect(namedFiles([spaced], text)).toStrictEqual(new Set([spaced]));
    },
  );

  it('keeps a name that holds escapes, or a run of them that is no text', () => {
    const files = ['a%20b.svg', '50%ff.svg'];
    expect(namedFiles(files, ['a%20b.svg', '50%ff.svg'])).toStrictEqual(
      new Set(files),
    );
  });

  it.each([
    ['%E9.svg', '../assets/%E9.svg'],
    ['%E9_my logo.svg', '../assets/%E9_my%20logo.svg'],
    ['caf\u00e9.svg', '../assets/caf%C3%A9.svg'],
  ])('finds %s in a path with escapes, UTF-8 or not', (file, text) => {
    expect(namedFiles([file], text)).toStrictEqual(new Set([file]));
  });

  it('finds a name written with the accent apart or joined', () => {
    const file = 'caf\u00e9.svg';
    expect(namedFiles([file], 'cafe\u0301.svg')).toStrictEqual(new Set([file]));
  });

  it('looks at any depth, in lists, maps, sets, URLs and keys, past a value that holds itself', () => {
    const files = ['a', 'b', 'c', 'd', 'e', 'f', 'g'].map((n) => `${n}.svg`);
    const loop: Record<string, unknown> = { deep: [{ 'g.svg': 1 }] };
    loop.self = loop;
    expect(
      namedFiles(files, [
        { one: ['a.svg'] },
        new Map([['b.svg', 'c.svg']]),
        new Set(['d.svg']),
        new URL('https://example.test/e.svg'),
        ['x', ['f.svg']],
        loop,
        3,
        null,
        undefined,
      ]),
    ).toStrictEqual(new Set(files));
  });

  it('gives every file of one name, and each of two names', () => {
    const files = ['a/logo.svg', 'b/logo.svg', 'b/x.svg'];
    expect(namedFiles(files, 'logo.svg x.svg')).toStrictEqual(new Set(files));
  });
});

describe('loadPictureCheck', () => {
  /** The check of an Astro that has it, which says nothing. */
  const checkOf = async (svgOptimizer?: SvgOptimizer) => {
    const warn = vi.fn();
    const check = await loadPictureCheck(astroRoot, warn, svgOptimizer);
    expect(warn).not.toHaveBeenCalled();
    if (check === undefined) throw new Error('no check');
    return check;
  };

  /** A package folder that holds `files` under dist/assets. */
  const astroWith = (files: Record<string, string>) => {
    fs.writeFileSync(path.join(dir, 'package.json'), '{"type":"module"}');
    for (const [file, text] of Object.entries(files)) {
      const full = path.join(dir, 'dist/assets', file);
      fs.mkdirSync(path.dirname(full), { recursive: true });
      fs.writeFileSync(full, text);
    }
    return dir;
  };

  it.each([
    ['logo.svg', svg('viewBox="0 0 40 20"')],
    ['logo.SVG', svg('width="40" height="20"')],
    ['scan.tiff', tiff()],
  ])('accepts %s', async (name, bytes) => {
    const check = await checkOf();
    await expect(check(name, bytes)).resolves.toBeUndefined();
  });

  it.each([
    [
      'a sprite with no viewBox',
      'sprite.svg',
      svg('', '<symbol id="a" viewBox="0 0 1 1"/>'),
    ],
    ['a size in per cent', 'wide.svg', svg('width="100%" height="100%"')],
    ['a viewBox with commas', 'commas.svg', svg('viewBox="0,0,40,20"')],
    [
      'an svg element inside another root',
      'wrapped.svg',
      Buffer.from('<x><svg width="4" height="2"></svg></x>'),
    ],
    ['text with a picture name', 'broken.png', Buffer.from('not a picture')],
    ['an empty file', 'empty.png', Buffer.alloc(0)],
  ])('refuses %s', async (_case, name, bytes) => {
    const check = await checkOf();
    await expect(check(name, bytes)).rejects.toThrow();
  });

  it('reads an svg as a component only under the exact extension Astro does that for', async () => {
    const check = await checkOf();
    const wrapped = Buffer.from('<x><svg width="4" height="2"></svg></x>');
    await expect(check('wrapped.SVG', wrapped)).resolves.toBeUndefined();
  });

  it('gives an svg to the site optimizer, and refuses the file it throws on', async () => {
    const optimize = vi.fn(async () => {
      throw new Error('cannot optimize');
    });
    const check = await checkOf({ name: 'fails', optimize });
    await expect(check('logo.svg', svg('viewBox="0 0 4 2"'))).rejects.toThrow();
    expect(optimize).toHaveBeenCalledOnce();
  });

  it.each<[string, Record<string, string>]>([
    ['has none of the files', {}],
    [
      'has no imageMetadata in its module',
      {
        'utils/index.js': 'export const measure = () => {};',
        'svg/utils.js': 'export const parseSvgComponentData = () => {};',
      },
    ],
    [
      'has a module that does not load',
      { 'utils/index.js': "import './gone.js';" },
    ],
    [
      'has an imageMetadata that throws on everything',
      {
        'utils/index.js':
          "export const imageMetadata = async () => { throw new Error('no'); };",
      },
    ],
  ])(
    'gives no check for an Astro that %s, and says so once',
    async (_case, files) => {
      const warn = vi.fn();
      await expect(
        loadPictureCheck(astroWith(files), warn),
      ).resolves.toBeUndefined();
      expect(warn.mock.calls).toStrictEqual([
        [expect.stringContaining('are not checked before the build')],
      ]);
    },
  );

  it.each<[string, Record<string, string>]>([
    ['has no module for it', {}],
    ['has no such function', { 'svg/utils.js': 'export const parse = 1;' }],
    [
      'has a function that throws on everything',
      {
        'svg/utils.js':
          "export const parseSvgComponentData = async () => { throw new Error('no'); };",
      },
    ],
  ])(
    'only measures when the Astro that reads an SVG %s, and says so once',
    async (_case, files) => {
      const warn = vi.fn();
      const check = await loadPictureCheck(
        astroWith({
          'utils/index.js': `export const imageMetadata = async (bytes) => {
          if (bytes.length === 0) throw new Error('empty');
          return {};
        };`,
          ...files,
        }),
        warn,
      );
      await expect(check?.('a.svg', svg(''))).resolves.toBeUndefined();
      await expect(check?.('a.svg', Buffer.alloc(0))).rejects.toThrow('empty');
      expect(warn.mock.calls).toStrictEqual([
        [expect.stringContaining('are only measured before the build')],
      ]);
    },
  );
});

describe('unreadablePictures', () => {
  it('gives the files the check rejects, in the order given, each read whole', async () => {
    const files = ['a.png', 'b.png', 'c.png'].map((name) => {
      const file = path.join(dir, name);
      fs.writeFileSync(file, `bytes of ${name}`);
      return file;
    });
    const seen: string[] = [];
    const rejected = await unreadablePictures(files, async (file, bytes) => {
      seen.push(bytes.toString());
      if (!file.endsWith('b.png')) throw new Error('no');
    });
    expect(rejected).toStrictEqual([files[0], files[2]]);
    expect(seen).toStrictEqual([
      'bytes of a.png',
      'bytes of b.png',
      'bytes of c.png',
    ]);
  });

  it('rejects for a file it cannot open, which is no verdict on the picture', async () => {
    const check = vi.fn(async () => {});
    await expect(
      unreadablePictures([path.join(dir, 'gone.png')], check),
    ).rejects.toMatchObject({ code: 'ENOENT' });
    expect(check).not.toHaveBeenCalled();
  });
});
