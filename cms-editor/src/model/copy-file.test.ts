import type { SchemaBody } from 'cms-contract';
import { describe, expect, it } from 'vitest';
import { copyFileOf, copyLayoutOf, hasRelativePath } from './copy-file.ts';

type SchemaEntry = SchemaBody['collections'][number];

const entry: SchemaEntry = {
  name: 'notes',
  loader: { kind: 'glob', base: './src/notes', pattern: '**/*.{md,mdx}' },
};

/** The file of a copy named `new` of the document `notes/<id>` held in `file`, or undefined for no copy. */
function copyOf(id: string, file: string, of = entry): string | undefined {
  const layout = copyLayoutOf(of, `notes/${id}`, `src/notes/${file}`);
  if (layout === undefined) return undefined;
  const folder = id.slice(0, Math.max(id.lastIndexOf('/'), 0));
  const key = folder === '' ? 'notes/new' : `notes/${folder}/new`;
  return copyFileOf(of, layout, key);
}

describe('the file of a copy', () => {
  it.each([
    ['a file', 'first', 'first.md', 'src/notes/new.md'],
    ['an .mdx file', 'first', 'first.mdx', 'src/notes/new.mdx'],
    ['a file in a folder', 'es/first', 'es/first.md', 'src/notes/es/new.md'],
    [
      'an index of its folder',
      'first',
      'first/index.md',
      'src/notes/new/index.md',
    ],
    [
      'a nested index',
      'es/first',
      'es/first/index.mdx',
      'src/notes/es/new/index.mdx',
    ],
    [
      'a folder whose name is not its id',
      'my-year/first',
      'My Year/first.md',
      'src/notes/My Year/new.md',
    ],
    [
      'a name the build takes from a slug',
      'es/other',
      'es/first.md',
      'src/notes/es/new.md',
    ],
    ['an index of the base itself', 'index', 'index.md', 'src/notes/new.md'],
    [
      'a folder named in another script',
      'año/first',
      'año/first.md',
      'src/notes/año/new.md',
    ],
  ])('keeps the shape of %s', (_source, id, file, expected) => {
    expect(copyOf(id, file)).toBe(expected);
  });

  it('keeps a folder of one plain part and one written in capitals and spaces', () => {
    expect(copyOf('es/my-year/first', 'es/My Year/first.md')).toBe(
      'src/notes/es/My Year/new.md',
    );
  });

  it.each([
    ['its id is in another folder', 'es/first', '2020/first.md'],
    ['its file has no extension', 'first', 'first'],
    ['its folder cannot be read as an id', 'v1/first', 'v.1/first.md'],
    ['one part of its folder cannot', 'es/v1/first', 'es/v.1/first.md'],
    ['its folder is unusual at its start only', '.v/first', '.V/first.md'],
    ['its folder is unusual at its end only', 'v./first', 'V./first.md'],
  ])('offers none when %s', (_why, id, file) => {
    expect(copyOf(id, file)).toBeUndefined();
  });

  it('offers none outside the base, without a file, or where entries are not files', () => {
    expect(
      copyLayoutOf(entry, 'notes/first', 'src/other/first.md'),
    ).toBeUndefined();
    expect(copyLayoutOf(entry, 'notes/first', undefined)).toBeUndefined();
    for (const loader of [
      { kind: 'file', pattern: 'src/notes.json' },
      { kind: 'glob', base: 'src/notes', pattern: '*.md', customId: true },
    ] as const)
      expect(
        copyLayoutOf({ name: 'notes', loader }, 'notes/a', 'src/notes/a.md'),
      ).toBeUndefined();
    expect(
      copyLayoutOf(undefined, 'notes/a', 'src/notes/a.md'),
    ).toBeUndefined();
  });

  it('names a file of a loader with no base from the site folder', () => {
    const rootless: SchemaEntry = {
      name: 'notes',
      loader: { kind: 'glob', pattern: '*.md' },
    };
    const layout = copyLayoutOf(rootless, 'notes/first', 'first.md');
    expect(layout && copyFileOf(rootless, layout, 'notes/new')).toBe('new.md');
  });
});

describe('a relative path in a value', () => {
  it.each([
    './cover.png',
    '../shared/cover.png?w=2',
    '../files/list.pdf',
    './list.pdf',
    'cover.PNG',
    'pictures/cover.webp',
    'text ![a](cover.png) more',
    '[the list](../list.md)',
    '[guide](guide)',
    'a\n\n[ref]: ./cover.png',
    '<img src="cover.png">',
    "<a href='../other'>x</a>",
    "import Card from './card.astro';",
    "const more = import('../more.js');",
    '<Card src={"./a.png"} />',
  ])('is found in %j', (text) => {
    expect(hasRelativePath({ data: { list: [{ text }] }, body: '' })).toBe(
      true,
    );
    expect(hasRelativePath(text)).toBe(true);
  });

  it.each([
    '/images/cover.png',
    'https://example.org/cover.png',
    '~/cover.png',
    '@assets/cover.png',
    '../about',
    './',
    'A sentence. Then ./ another.',
    '[home](/) and [top](#top) and [mail](mailto:a@example.org)',
    '<a href="https://example.org">x</a>',
    "import Card from '@components/card.astro';",
  ])('is not seen in %j', (text) => {
    expect(hasRelativePath([text])).toBe(false);
  });

  it('is not seen in values that are no text', () => {
    expect(hasRelativePath([1, true, null, undefined])).toBe(false);
  });
});
