import type { CollectionSchemaJson } from 'preview-contract';
import { describe, expect, it, vi } from 'vitest';
import type { DocumentEntry } from '../bundle/read.ts';
import { codecFor } from '../codecs/by-format.ts';
import {
  holdingFileOfCreate,
  type PlanContext,
  planWrite,
  type WriteChange,
} from './plan-write.ts';

const TESTIMONIALS = 'src/content/testimonials.json';
const STATS = 'src/content/stats.yaml';

/** A context over `files` (path to text): a path that is not in `files` is missing. */
function ctxOf(
  files: Record<string, string>,
  documents: readonly DocumentEntry[] = [],
  collections: Record<string, CollectionSchemaJson> = {},
  config: PlanContext['config'] = { collections: {} },
): PlanContext {
  const texts = new Map(Object.entries(files));
  return {
    readText: async (path) => texts.get(path) ?? null,
    documents: new Map(
      documents.map((d): [string, DocumentEntry] => [d.key, d]),
    ),
    collections: new Map(Object.entries(collections)),
    config,
  };
}

/** A document record, with the fields a test does not vary filled in. */
function docOf(
  fields: Pick<DocumentEntry, 'key' | 'format'> & Partial<DocumentEntry>,
): DocumentEntry {
  return { buildTime: false, revision: 'r1', ...fields };
}

/** The collection of a file() loader over one shared file. */
function fileLoader(pattern: string): CollectionSchemaJson {
  return { loader: { kind: 'file', pattern } };
}

/** The collection of a glob loader. */
function globLoader(pattern: string, base: string): CollectionSchemaJson {
  return { loader: { kind: 'glob', pattern, base } };
}

describe('planWrite: file() collections', () => {
  it('adds an entry to testimonials.json', async () => {
    const ctx = ctxOf(
      { [TESTIMONIALS]: '[\n  { "id": "ana", "quote": "Great" }\n]\n' },
      [],
      { testimonials: fileLoader(TESTIMONIALS) },
    );
    const ops = await planWrite(
      [
        {
          op: 'create',
          collection: 'testimonials',
          id: 'ben',
          value: { quote: 'Fine' },
        },
      ],
      ctx,
    );
    expect(ops).toEqual([
      {
        op: 'write',
        path: TESTIMONIALS,
        text: '[\n  { "id": "ana", "quote": "Great" },\n  {\n    "id": "ben",\n    "quote": "Fine"\n  }\n]\n',
      },
    ]);
  });

  it('adds an entry to stats.yaml', async () => {
    const ctx = ctxOf({ [STATS]: '- id: a\n  value: 1\n' }, [], {
      stats: fileLoader(STATS),
    });
    const ops = await planWrite(
      [{ op: 'create', collection: 'stats', id: 'b', value: { value: 2 } }],
      ctx,
    );
    expect(ops).toEqual([
      {
        op: 'write',
        path: STATS,
        text: '- id: a\n  value: 1\n- id: b\n  value: 2\n',
      },
    ]);
  });

  it('applies two changes to one shared file in one save, in order', async () => {
    const ctx = ctxOf(
      { [TESTIMONIALS]: '[\n  { "id": "ana", "quote": "Great" }\n]\n' },
      [
        docOf({
          key: 'testimonials/ana',
          file: TESTIMONIALS,
          format: 'json',
          entryKey: 'ana',
        }),
      ],
      { testimonials: fileLoader(TESTIMONIALS) },
    );
    const changes: WriteChange[] = [
      {
        op: 'create',
        collection: 'testimonials',
        id: 'ben',
        value: { quote: 'Fine' },
      },
      { op: 'delete', key: 'testimonials/ana' },
    ];
    const ops = await planWrite(changes, ctx);
    expect(ops).toEqual([
      {
        op: 'write',
        path: TESTIMONIALS,
        text: '[\n  { "id": "ben", "quote": "Fine" }\n]\n',
      },
    ]);
  });

  it('keeps the file when its last entry is deleted', async () => {
    const ctx = ctxOf(
      { [TESTIMONIALS]: '[\n  { "id": "ana", "quote": "Great" }\n]\n' },
      [
        docOf({
          key: 'testimonials/ana',
          file: TESTIMONIALS,
          format: 'json',
          entryKey: 'ana',
        }),
      ],
      { testimonials: fileLoader(TESTIMONIALS) },
    );
    const ops = await planWrite(
      [{ op: 'delete', key: 'testimonials/ana' }],
      ctx,
    );
    expect(ops).toEqual([{ op: 'write', path: TESTIMONIALS, text: '[]\n' }]);
  });

  it('updates a file() entry in place', async () => {
    const ctx = ctxOf(
      { [STATS]: '- id: a\n  value: 1\n' },
      [
        docOf({
          key: 'stats/a',
          file: STATS,
          format: 'yaml',
          entryKey: 'a',
        }),
      ],
      { stats: fileLoader(STATS) },
    );
    const ops = await planWrite(
      [{ op: 'update', key: 'stats/a', value: { id: 'a', value: 5 } }],
      ctx,
    );
    expect(ops).toEqual([
      { op: 'write', path: STATS, text: '- id: a\n  value: 5\n' },
    ]);
  });

  it('refuses a create whose entry already exists (exists)', async () => {
    const ctx = ctxOf({ [STATS]: '- id: a\n  value: 1\n' }, [], {
      stats: fileLoader(STATS),
    });
    await expect(
      planWrite(
        [{ op: 'create', collection: 'stats', id: 'a', value: { value: 9 } }],
        ctx,
      ),
    ).rejects.toMatchObject({
      name: 'WritePlanError',
      code: 'exists',
      key: 'stats/a',
      file: STATS,
      message: 'An entry with the id "a" already exists',
    });
  });

  it('refuses a create when the shared file is missing (file-missing)', async () => {
    const ctx = ctxOf({}, [], { stats: fileLoader(STATS) });
    await expect(
      planWrite(
        [{ op: 'create', collection: 'stats', id: 'a', value: { value: 9 } }],
        ctx,
      ),
    ).rejects.toMatchObject({
      code: 'file-missing',
      key: 'stats/a',
      file: STATS,
      message: `The file "${STATS}" is missing`,
    });
  });

  it('refuses a create into a file() loader whose file has no codec (unwritable)', async () => {
    const ctx = ctxOf({ 'src/content/x.toml': 'a = 1\n' }, [], {
      x: fileLoader('src/content/x.toml'),
    });
    await expect(
      planWrite([{ op: 'create', collection: 'x', id: 'b', value: {} }], ctx),
    ).rejects.toMatchObject({
      code: 'unwritable',
      key: 'x/b',
      message: 'The file "src/content/x.toml" has no format the CMS can write',
    });
  });

  it('turns a CodecError into an unwritable refusal with the file and position', async () => {
    const ctx = ctxOf({ [STATS]: '- id: a\n  value: [\n' }, [], {
      stats: fileLoader(STATS),
    });
    await expect(
      planWrite(
        [{ op: 'create', collection: 'stats', id: 'b', value: { value: 2 } }],
        ctx,
      ),
    ).rejects.toMatchObject({
      name: 'WritePlanError',
      code: 'unwritable',
      key: 'stats/b',
      file: STATS,
      line: 3,
      column: 1,
    });
  });
});

describe('planWrite: a removal in a one-line array', () => {
  it('writes valid JSON with the array still on one line, for a file and for a file() entry', async () => {
    const ctx = ctxOf(
      {
        'src/data/post.json': '{\n  "tags": ["a", "b", "c"]\n}\n',
        [TESTIMONIALS]: '[{"id":"ana"},{"id":"ben"}]\n',
      },
      [
        docOf({ key: 'data/post', file: 'src/data/post.json', format: 'json' }),
        docOf({
          key: 'testimonials/ben',
          file: TESTIMONIALS,
          format: 'json',
          entryKey: 'ben',
        }),
      ],
      { testimonials: fileLoader(TESTIMONIALS) },
    );
    const ops = await planWrite(
      [
        { op: 'update', key: 'data/post', value: { tags: ['a', 'b'] } },
        { op: 'delete', key: 'testimonials/ben' },
      ],
      ctx,
    );
    expect(ops).toEqual([
      {
        op: 'write',
        path: 'src/data/post.json',
        text: '{\n  "tags": ["a", "b"]\n}\n',
      },
      { op: 'write', path: TESTIMONIALS, text: '[{"id":"ana"}]\n' },
    ]);
  });
});

describe('planWrite: glob collections', () => {
  const HOME = 'src/content/homepage';

  it('writes a homepage create whose id matches the pattern (-index.md)', async () => {
    const ctx = ctxOf({}, [], {
      homepage: globLoader('**/-*.{md,mdx}', HOME),
    });
    const ops = await planWrite(
      [
        {
          op: 'create',
          collection: 'homepage',
          id: '-index',
          value: { data: { title: 'Hi' }, body: 'Text\n' },
        },
      ],
      ctx,
    );
    expect(ops).toEqual([
      {
        op: 'write',
        path: `${HOME}/-index.md`,
        text: '---\ntitle: Hi\n---\nText\n',
      },
    ]);
  });

  it('refuses a homepage create whose id does not match the pattern (index.md)', async () => {
    const ctx = ctxOf({}, [], {
      homepage: globLoader('**/-*.{md,mdx}', HOME),
    });
    await expect(
      planWrite(
        [
          {
            op: 'create',
            collection: 'homepage',
            id: 'index',
            value: { data: {}, body: 'Text\n' },
          },
        ],
        ctx,
      ),
    ).rejects.toMatchObject({
      code: 'pattern-mismatch',
      key: 'homepage/index',
      message: '"index.md" does not match the loader pattern "**/-*.{md,mdx}"',
    });
  });

  it('writes a Markdown create from an empty file: only the body when there is no data', async () => {
    const ctx = ctxOf({}, [], {
      blog: globLoader('**/*.{md,mdx}', 'src/content/blog'),
    });
    const ops = await planWrite(
      [
        {
          op: 'create',
          collection: 'blog',
          id: 'hello',
          value: { data: {}, body: 'Text\n' },
        },
      ],
      ctx,
    );
    expect(ops).toEqual([
      { op: 'write', path: 'src/content/blog/hello.md', text: 'Text\n' },
    ]);
  });

  it('writes an id with slashes as a nested file', async () => {
    const ctx = ctxOf({}, [], {
      blog: globLoader('**/*.md', 'src/content/blog'),
    });
    const ops = await planWrite(
      [
        {
          op: 'create',
          collection: 'blog',
          id: 'guides/intro',
          value: { data: {}, body: '' },
        },
      ],
      ctx,
    );
    expect(ops).toEqual([
      { op: 'write', path: 'src/content/blog/guides/intro.md', text: '' },
    ]);
  });

  it('uses newEntryFormat over the pattern extension in a mixed JSON and YAML collection', async () => {
    const pattern = '**/*.{json,yaml}';
    const base = 'src/content/items';
    const ctx = ctxOf(
      {
        [`${base}/a.json`]: '{\n  "name": "a"\n}\n',
        [`${base}/b.yaml`]: 'name: b\n',
      },
      [
        docOf({ key: 'items/a', file: `${base}/a.json`, format: 'json' }),
        docOf({ key: 'items/b', file: `${base}/b.yaml`, format: 'yaml' }),
      ],
      { items: globLoader(pattern, base) },
      { collections: { items: { newEntryFormat: 'yaml' } } },
    );
    const ops = await planWrite(
      [{ op: 'create', collection: 'items', id: 'c', value: { name: 'c' } }],
      ctx,
    );
    expect(ops).toEqual([
      { op: 'write', path: `${base}/c.yaml`, text: 'name: c\n' },
    ]);
  });

  it('writes a JSON create by the first extension when no newEntryFormat is set', async () => {
    const ctx = ctxOf({}, [], {
      items: globLoader('**/*.{json,yaml}', 'src/content/items'),
    });
    const ops = await planWrite(
      [{ op: 'create', collection: 'items', id: 'd', value: { name: 'd' } }],
      ctx,
    );
    expect(ops).toEqual([
      {
        op: 'write',
        path: 'src/content/items/d.json',
        text: '{\n  "name": "d"\n}\n',
      },
    ]);
  });

  it('refuses a glob create whose file already exists (exists)', async () => {
    const ctx = ctxOf({ 'src/content/blog/hello.md': 'old\n' }, [], {
      blog: globLoader('**/*.md', 'src/content/blog'),
    });
    await expect(
      planWrite(
        [
          {
            op: 'create',
            collection: 'blog',
            id: 'hello',
            value: { data: {}, body: 'x' },
          },
        ],
        ctx,
      ),
    ).rejects.toMatchObject({
      code: 'exists',
      key: 'blog/hello',
      file: 'src/content/blog/hello.md',
      message: 'The file "src/content/blog/hello.md" already exists',
    });
  });

  it('refuses a glob create when the pattern names no extension (unwritable)', async () => {
    const ctx = ctxOf({}, [], { misc: globLoader('**/*', 'src/content/misc') });
    await expect(
      planWrite(
        [{ op: 'create', collection: 'misc', id: 'a', value: {} }],
        ctx,
      ),
    ).rejects.toMatchObject({
      code: 'unwritable',
      key: 'misc/a',
      message: 'No format the CMS can write for the collection "misc"',
    });
  });

  it.each([['**/*.txt'], ['**/*.toml'], ['**/*.md-x'], ['**/*.{md,mdx}-x']])(
    'refuses a glob create whose pattern gives no writable format, for %s (unwritable)',
    async (pattern) => {
      const ctx = ctxOf({}, [], {
        misc: globLoader(pattern, 'src/content/misc'),
      });
      await expect(
        planWrite(
          [{ op: 'create', collection: 'misc', id: 'a', value: {} }],
          ctx,
        ),
      ).rejects.toMatchObject({
        code: 'unwritable',
        key: 'misc/a',
        message: 'No format the CMS can write for the collection "misc"',
      });
    },
  );

  it('deletes a document that is a file of its own', async () => {
    const ctx = ctxOf(
      { 'src/content/blog/hello.md': '---\ntitle: Hi\n---\nText\n' },
      [
        docOf({
          key: 'blog/hello',
          file: 'src/content/blog/hello.md',
          format: 'md',
        }),
      ],
      { blog: globLoader('**/*.md', 'src/content/blog') },
    );
    const ops = await planWrite([{ op: 'delete', key: 'blog/hello' }], ctx);
    expect(ops).toEqual([{ op: 'delete', path: 'src/content/blog/hello.md' }]);
  });

  it('updates a whole-file document with its codec', async () => {
    const ctx = ctxOf(
      { 'src/content/blog/hello.md': '---\ntitle: Hi\n---\nText\n' },
      [
        docOf({
          key: 'blog/hello',
          file: 'src/content/blog/hello.md',
          format: 'md',
        }),
      ],
      { blog: globLoader('**/*.md', 'src/content/blog') },
    );
    const ops = await planWrite(
      [
        {
          op: 'update',
          key: 'blog/hello',
          value: { data: { title: 'Yo' }, body: 'Text\n' },
        },
      ],
      ctx,
    );
    expect(ops).toEqual([
      {
        op: 'write',
        path: 'src/content/blog/hello.md',
        text: '---\ntitle: Yo\n---\nText\n',
      },
    ]);
  });

  it.each([
    [
      'a body with CRLF and a trailing newline',
      'Line one\r\nLine two\n\nEnd\r\n',
    ],
    ['an empty body, as a page that never shows its body leaves it', ''],
    ['a body of one line break', '\n'],
  ])(
    'writes %s back byte for byte when only a frontmatter field changes',
    async (_name, body) => {
      const ctx = ctxOf(
        { 'src/content/home/-index.md': `---\ntitle: Hi\n---\n${body}` },
        [
          docOf({
            key: 'home/-index',
            file: 'src/content/home/-index.md',
            format: 'md',
          }),
        ],
        { home: globLoader('**/-*.md', 'src/content/home') },
      );
      const ops = await planWrite(
        [
          {
            op: 'update',
            key: 'home/-index',
            value: { data: { title: 'Yo' }, body },
          },
        ],
        ctx,
      );
      expect(ops).toEqual([
        {
          op: 'write',
          path: 'src/content/home/-index.md',
          text: `---\ntitle: Yo\n---\n${body}`,
        },
      ]);
    },
  );

  it.each([
    ['md', '\n'],
    ['md', '\r\n'],
    ['mdx', '\n'],
    ['mdx', '\r\n'],
  ] as const)(
    'adds a body to a .%s file that ends at its closing fence, on its own line (%j)',
    async (ext, eol) => {
      const path = `src/content/home/-index.${ext}`;
      const ctx = ctxOf(
        { [path]: `---${eol}title: Hi${eol}---` },
        [docOf({ key: 'home/-index', file: path, format: ext })],
        { home: globLoader('**/-*.{md,mdx}', 'src/content/home') },
      );
      const ops = await planWrite(
        [
          {
            op: 'update',
            key: 'home/-index',
            value: { data: { title: 'Hi' }, body: 'First paragraph' },
          },
        ],
        ctx,
      );
      expect(ops).toEqual([
        {
          op: 'write',
          path,
          text: `---${eol}title: Hi${eol}---${eol}First paragraph`,
        },
      ]);
    },
  );

  it('refuses a delete of a document whose file is missing (file-missing)', async () => {
    const ctx = ctxOf(
      {},
      [
        docOf({
          key: 'blog/hello',
          file: 'src/content/blog/hello.md',
          format: 'md',
        }),
      ],
      { blog: globLoader('**/*.md', 'src/content/blog') },
    );
    await expect(
      planWrite([{ op: 'delete', key: 'blog/hello' }], ctx),
    ).rejects.toMatchObject({
      code: 'file-missing',
      key: 'blog/hello',
      file: 'src/content/blog/hello.md',
      message: 'The file "src/content/blog/hello.md" is missing',
    });
  });
});

describe('planWrite: the id the build gives the new file', () => {
  const BLOG = { blog: globLoader('**/*.md', 'src/content/blog') };

  it('refuses an id the build would not give the file, and names both ids', async () => {
    await expect(
      planWrite(
        [
          {
            op: 'create',
            collection: 'blog',
            id: 'My Post',
            value: { data: { title: 'x' }, body: '' },
          },
        ],
        ctxOf({}, [], BLOG),
      ),
    ).rejects.toMatchObject({
      name: 'WritePlanError',
      code: 'pattern-mismatch',
      key: 'blog/My Post',
      message:
        'The id "My Post" would be saved as "my-post": the build gives a file its id from its frontmatter slug or its path',
    });
  });

  it('refuses an index id, which the build gives the id without its /index', async () => {
    await expect(
      planWrite(
        [
          {
            op: 'create',
            collection: 'blog',
            id: 'guides/index',
            value: { data: {}, body: '' },
          },
        ],
        ctxOf({}, [], BLOG),
      ),
    ).rejects.toMatchObject({
      code: 'pattern-mismatch',
      message:
        'The id "guides/index" would be saved as "guides": the build gives a file its id from its frontmatter slug or its path',
    });
  });

  it('refuses an id that the frontmatter slug of the value replaces', async () => {
    await expect(
      planWrite(
        [
          {
            op: 'create',
            collection: 'blog',
            id: 'post',
            value: { data: { slug: 'other' }, body: '' },
          },
        ],
        ctxOf({}, [], BLOG),
      ),
    ).rejects.toMatchObject({
      code: 'pattern-mismatch',
      message:
        'The id "post" would be saved as "other": the build gives a file its id from its frontmatter slug or its path',
    });
  });

  it('accepts an id the build gives back, with a slash in it', async () => {
    const ops = await planWrite(
      [
        {
          op: 'create',
          collection: 'blog',
          id: 'guides/setup',
          value: { data: { title: 'x' }, body: '' },
        },
      ],
      ctxOf({}, [], BLOG),
    );
    expect(ops).toMatchObject([
      { op: 'write', path: 'src/content/blog/guides/setup.md' },
    ]);
  });
});

describe('planWrite: refusals', () => {
  it.each([
    ['update', { op: 'update', key: 'blog/a', value: {} }],
    ['delete', { op: 'delete', key: 'blog/a' }],
  ] as const)(
    'refuses a %s of a read-only document (read-only)',
    async (_name, change) => {
      const ctx = ctxOf({ 'src/content/a.json': '{}' }, [
        docOf({
          key: 'blog/a',
          file: 'src/content/a.json',
          format: 'json',
          editable: false,
        }),
      ]);
      await expect(planWrite([change], ctx)).rejects.toMatchObject({
        code: 'read-only',
        key: 'blog/a',
        message: 'The document "blog/a" is read-only',
      });
    },
  );

  it('refuses an update of a document that has no file (unwritable)', async () => {
    const ctx = ctxOf({}, [docOf({ key: 'blog/a', format: 'md' })]);
    await expect(
      planWrite([{ op: 'update', key: 'blog/a', value: {} }], ctx),
    ).rejects.toMatchObject({
      name: 'WritePlanError',
      code: 'unwritable',
      key: 'blog/a',
      message: 'The document "blog/a" has no file',
    });
  });

  it('rethrows an error from a codec that is not a CodecError, unchanged', async () => {
    const codec = codecFor('yaml');
    if (codec === null) throw new Error('yaml has no codec');
    const boom = new Error('codec broke');
    const spy = vi.spyOn(codec, 'write').mockImplementation(() => {
      throw boom;
    });
    const ctx = ctxOf({ [STATS]: '- id: a\n  value: 1\n' }, [
      docOf({ key: 'stats/a', file: STATS, format: 'yaml' }),
    ]);
    try {
      await expect(
        planWrite(
          [{ op: 'update', key: 'stats/a', value: { id: 'a', value: 5 } }],
          ctx,
        ),
      ).rejects.toBe(boom);
    } finally {
      spy.mockRestore();
    }
  });

  it('refuses a change when the working copy cannot be read (unreadable)', async () => {
    const ctx: PlanContext = {
      ...ctxOf({}, [
        docOf({ key: 'blog/a', file: 'src/content/a.json', format: 'json' }),
      ]),
      readText: async () => {
        throw new Error('EACCES');
      },
    };
    await expect(
      planWrite([{ op: 'update', key: 'blog/a', value: {} }], ctx),
    ).rejects.toMatchObject({
      code: 'unreadable',
      key: 'blog/a',
      file: 'src/content/a.json',
      message: 'The file "src/content/a.json" cannot be read',
    });
  });

  it.each([
    ['../x'],
    ['/x'],
    ['a\\b'],
    ['a/../../x'],
    ['a//b'],
    ['a/./b'],
    [''],
  ])(
    'refuses the id %j as a path outside the site (outside-site)',
    async (id) => {
      const ctx = ctxOf({}, [], {
        blog: globLoader('**/*.md', 'src/content/blog'),
      });
      await expect(
        planWrite(
          [
            {
              op: 'create',
              collection: 'blog',
              id,
              value: { data: {}, body: '' },
            },
          ],
          ctx,
        ),
      ).rejects.toMatchObject({
        code: 'outside-site',
        key: `blog/${id}`,
        message: `The id "${id}" is not a path inside the site`,
      });
    },
  );

  it('refuses a document whose file leaves the site (outside-site)', async () => {
    const ctx = ctxOf({}, [
      docOf({ key: 'blog/a', file: '../secret.json', format: 'json' }),
    ]);
    await expect(
      planWrite([{ op: 'update', key: 'blog/a', value: {} }], ctx),
    ).rejects.toMatchObject({
      code: 'outside-site',
      key: 'blog/a',
      message: '"../secret.json" is outside the site',
    });
  });

  it('refuses a glob create whose base leaves the site (outside-site)', async () => {
    const ctx = ctxOf({}, [], { blog: globLoader('**/*.md', '../elsewhere') });
    await expect(
      planWrite(
        [
          {
            op: 'create',
            collection: 'blog',
            id: 'a',
            value: { data: {}, body: '' },
          },
        ],
        ctx,
      ),
    ).rejects.toMatchObject({
      code: 'outside-site',
      key: 'blog/a',
      message: '"../elsewhere/a.md" is outside the site',
    });
  });

  it('refuses a file() loader whose file is outside the site (outside-site)', async () => {
    const ctx = ctxOf({}, [], { stats: fileLoader('../stats.yaml') });
    await expect(
      planWrite(
        [{ op: 'create', collection: 'stats', id: 'a', value: {} }],
        ctx,
      ),
    ).rejects.toMatchObject({
      code: 'outside-site',
      key: 'stats/a',
      message: '"../stats.yaml" is outside the site',
    });
  });

  it('refuses an update of a document whose file is missing (file-missing)', async () => {
    const ctx = ctxOf({}, [
      docOf({ key: 'blog/a', file: 'src/content/a.json', format: 'json' }),
    ]);
    await expect(
      planWrite([{ op: 'update', key: 'blog/a', value: {} }], ctx),
    ).rejects.toMatchObject({
      code: 'file-missing',
      key: 'blog/a',
      file: 'src/content/a.json',
      message: 'The file "src/content/a.json" is missing',
    });
  });

  it.each([
    [
      'two updates of one key',
      [
        { op: 'update', key: 'blog/a', value: { data: {}, body: 'x' } },
        { op: 'update', key: 'blog/a', value: { data: {}, body: 'y' } },
      ],
    ],
    [
      'a delete and a create of one key',
      [
        { op: 'delete', key: 'blog/a' },
        {
          op: 'create',
          collection: 'blog',
          id: 'a',
          value: { data: {}, body: '' },
        },
      ],
    ],
  ] as const)(
    'refuses %s in one save (duplicate-key)',
    async (_name, changes) => {
      const ctx = ctxOf(
        { 'src/content/a.md': 'x' },
        [docOf({ key: 'blog/a', file: 'src/content/a.md', format: 'md' })],
        { blog: globLoader('**/*.md', 'src/content/blog') },
      );
      await expect(planWrite([...changes], ctx)).rejects.toMatchObject({
        code: 'duplicate-key',
        key: 'blog/a',
        message: 'More than one change to "blog/a" in one save',
      });
    },
  );

  it('refuses a create into a read-only collection (read-only)', async () => {
    const ctx = ctxOf({}, [], {
      fixtures: {
        ...globLoader('**/*.json', 'src/content/fixtures'),
        readOnly: true,
      },
    });
    await expect(
      planWrite(
        [{ op: 'create', collection: 'fixtures', id: 'a', value: {} }],
        ctx,
      ),
    ).rejects.toMatchObject({
      code: 'read-only',
      key: 'fixtures/a',
      message: 'The collection "fixtures" is read-only',
    });
  });

  it('refuses a create into a glob whose ids come from generateId (unwritable)', async () => {
    const ctx = ctxOf({}, [], {
      people: {
        loader: {
          kind: 'glob',
          pattern: '**/*.json',
          base: 'src/content/people',
          customId: true as const,
        },
      },
    });
    await expect(
      planWrite(
        [{ op: 'create', collection: 'people', id: 'ana', value: {} }],
        ctx,
      ),
    ).rejects.toMatchObject({
      code: 'unwritable',
      key: 'people/ana',
      message:
        'The id "ana" of "people" cannot be turned into a path: its ids come from generateId',
    });
  });

  it.each([
    ['a collection the bundle does not have', 'missing'],
    ['a collection with no loader', 'loaderless'],
    ['a key named __proto__', '__proto__'],
    ['a key named constructor', 'constructor'],
    ['a key named toString', 'toString'],
  ])('refuses a create into %s (unwritable)', async (_name, collection) => {
    const ctx = ctxOf({}, [], { loaderless: {} });
    await expect(
      planWrite([{ op: 'create', collection, id: 'a', value: {} }], ctx),
    ).rejects.toMatchObject({
      code: 'unwritable',
      key: `${collection}/a`,
      message: `The collection "${collection}" has no loader to write into`,
    });
  });

  it('refuses an update of a key the bundle does not have (unwritable)', async () => {
    const ctx = ctxOf({});
    await expect(
      planWrite([{ op: 'update', key: 'blog/none', value: {} }], ctx),
    ).rejects.toMatchObject({
      code: 'unwritable',
      key: 'blog/none',
      message: 'There is no document "blog/none"',
    });
  });

  it('refuses an update of a document in a format with no codec (unwritable)', async () => {
    const ctx = ctxOf({ 'src/content/a.toml': 'a = 1\n' }, [
      docOf({ key: 'blog/a', file: 'src/content/a.toml', format: 'toml' }),
    ]);
    await expect(
      planWrite([{ op: 'update', key: 'blog/a', value: {} }], ctx),
    ).rejects.toMatchObject({
      code: 'unwritable',
      key: 'blog/a',
      message: 'The format "toml" cannot be written',
    });
  });

  it('refuses an update whose value the codec cannot write, with the position (unwritable)', async () => {
    const ctx = ctxOf({ 'src/content/a.json': '{ "a": 1,' }, [
      docOf({ key: 'blog/a', file: 'src/content/a.json', format: 'json' }),
    ]);
    await expect(
      planWrite([{ op: 'update', key: 'blog/a', value: { a: 2 } }], ctx),
    ).rejects.toMatchObject({
      code: 'unwritable',
      key: 'blog/a',
      file: 'src/content/a.json',
    });
  });
});

describe('holdingFileOfCreate', () => {
  const collections = new Map<string, CollectionSchemaJson>(
    Object.entries({
      testimonials: fileLoader(TESTIMONIALS),
      authors: globLoader('**/*.{json,yaml}', 'src/content/authors'),
      posts: globLoader('**/*.{md,mdx}', 'src/content/posts'),
      rootless: { loader: { kind: 'glob' as const, pattern: '*.json' } },
      custom: {
        loader: {
          kind: 'glob' as const,
          pattern: '**/*.json',
          base: 'src/content/custom',
          customId: true as const,
        },
      },
      bare: {},
      noext: globLoader('**/*', 'src/content/noext'),
    }),
  );
  const config: PlanContext['config'] = {
    collections: { posts: { newEntryFormat: 'mdx' } },
  };
  const holding = (collection: string, id: string): string | undefined =>
    holdingFileOfCreate(collection, id, { collections, config });

  it('is the shared file of a file() collection', () => {
    expect(holding('testimonials', 'ben')).toBe(TESTIMONIALS);
  });

  it('is the new file below the base, with the first extension of the pattern', () => {
    expect(holding('authors', 'lee')).toBe('src/content/authors/lee.json');
    expect(holding('authors', 'team/lee')).toBe(
      'src/content/authors/team/lee.json',
    );
  });

  it('uses the configured newEntryFormat before the pattern', () => {
    expect(holding('posts', 'first')).toBe('src/content/posts/first.mdx');
  });

  it('uses the site folder when the loader has no base', () => {
    expect(holding('rootless', 'x')).toBe('x.json');
  });

  it('is undefined when the planner would refuse: no collection, no loader, a custom id, no extension', () => {
    expect(holding('missing', 'x')).toBeUndefined();
    expect(holding('bare', 'x')).toBeUndefined();
    expect(holding('custom', 'x')).toBeUndefined();
    expect(holding('noext', 'x')).toBeUndefined();
  });

  it('does not read an Object.prototype member as a configured format', () => {
    expect(
      holdingFileOfCreate('authors', 'lee', {
        collections,
        config: { collections: {} },
      }),
    ).toBe('src/content/authors/lee.json');
    expect(holding('constructor', 'x')).toBeUndefined();
  });
});

describe('planWrite: fixed collections', () => {
  const PAGES = 'src/content/pages';
  const homeFile = `${PAGES}/home.json`;
  const home = docOf({ key: 'pages/home', file: homeFile, format: 'json' });
  const fixedPages = (
    extra: Partial<CollectionSchemaJson> = {},
  ): Record<string, CollectionSchemaJson> => ({
    pages: { ...globLoader('*.json', PAGES), fixed: true, ...extra },
  });
  const message = (what: string): string =>
    `The documents of the collection "pages" are a fixed set, so ${what}`;

  it('refuses a create into a fixed collection', async () => {
    const ctx = ctxOf({}, [home], fixedPages());
    await expect(
      planWrite(
        [{ op: 'create', collection: 'pages', id: 'extra', value: {} }],
        ctx,
      ),
    ).rejects.toMatchObject({
      name: 'WritePlanError',
      code: 'fixed-collection',
      key: 'pages/extra',
      message: message('"pages/extra" cannot be created'),
    });
  });

  it('refuses a delete of a document of a fixed collection', async () => {
    const ctx = ctxOf({ [homeFile]: '{}' }, [home], fixedPages());
    await expect(
      planWrite([{ op: 'delete', key: 'pages/home' }], ctx),
    ).rejects.toMatchObject({
      code: 'fixed-collection',
      key: 'pages/home',
      message: message('"pages/home" cannot be deleted'),
    });
  });

  it('still saves a document of a fixed collection in its own file', async () => {
    const ctx = ctxOf({ [homeFile]: '{"title":"Old"}' }, [home], fixedPages());
    const ops = await planWrite(
      [{ op: 'update', key: 'pages/home', value: { title: 'New' } }],
      ctx,
    );
    expect(ops).toEqual([
      { op: 'write', path: homeFile, text: '{"title":"New"}' },
    ]);
  });

  it('refuses a save that gives the document another id through its slug', async () => {
    const ctx = ctxOf({ [homeFile]: '{"title":"Old"}' }, [home], fixedPages());
    await expect(
      planWrite(
        [{ op: 'update', key: 'pages/home', value: { slug: 'start' } }],
        ctx,
      ),
    ).rejects.toMatchObject({
      code: 'fixed-collection',
      key: 'pages/home',
      message: message('"pages/home" cannot change its id'),
    });
  });

  it('accepts a slug that is the id the document already has', async () => {
    const ctx = ctxOf({ [homeFile]: '{"slug":"home"}' }, [home], fixedPages());
    const ops = await planWrite(
      [{ op: 'update', key: 'pages/home', value: { slug: 'home', a: 1 } }],
      ctx,
    );
    expect(ops).toHaveLength(1);
  });

  describe('a glob whose ids come from a custom id function', () => {
    const PEOPLE = 'src/content/people';
    const anaFile = `${PEOPLE}/ana.json`;
    const ana = docOf({ key: 'people/ana', file: anaFile, format: 'json' });
    const people = (
      extra: Partial<CollectionSchemaJson> = {},
    ): Record<string, CollectionSchemaJson> => ({
      people: {
        loader: {
          kind: 'glob',
          pattern: '**/*.json',
          base: PEOPLE,
          customId: true,
        },
        ...extra,
      },
    });

    it('refuses an update, because the id it keeps cannot be checked', async () => {
      const ctx = ctxOf(
        { [anaFile]: '{"name":"Ana"}' },
        [ana],
        people({ fixed: true }),
      );
      await expect(
        planWrite(
          [{ op: 'update', key: 'people/ana', value: { name: 'Ana' } }],
          ctx,
        ),
      ).rejects.toMatchObject({
        name: 'WritePlanError',
        code: 'fixed-collection',
        key: 'people/ana',
        message:
          'The documents of the collection "people" are a fixed set, but their ids come from a custom id function, so the id of "people/ana" cannot be checked and it cannot be saved',
      });
    });

    it('refuses an update of an entry that changes the name too', async () => {
      const ctx = ctxOf(
        { [anaFile]: '{"name":"Ana"}' },
        [ana],
        people({ fixed: true }),
      );
      await expect(
        planWrite(
          [{ op: 'update', key: 'people/ana', value: { name: 'Anna' } }],
          ctx,
        ),
      ).rejects.toMatchObject({ code: 'fixed-collection', key: 'people/ana' });
    });

    it('still saves an update when the collection is not fixed', async () => {
      const ctx = ctxOf({ [anaFile]: '{"name":"Ana"}' }, [ana], people());
      const ops = await planWrite(
        [{ op: 'update', key: 'people/ana', value: { name: 'Anna' } }],
        ctx,
      );
      expect(ops).toEqual([
        { op: 'write', path: anaFile, text: '{"name":"Anna"}' },
      ]);
    });
  });

  it('reads the slug of a Markdown document under its data', async () => {
    const file = `${PAGES}/about.md`;
    const about = docOf({ key: 'pages/about', file, format: 'md' });
    const ctx = ctxOf({ [file]: '---\ntitle: A\n---\nbody\n' }, [about], {
      pages: { ...globLoader('*.md', PAGES), fixed: true },
    });
    await expect(
      planWrite(
        [
          {
            op: 'update',
            key: 'pages/about',
            value: { data: { slug: 'me' }, body: 'x' },
          },
        ],
        ctx,
      ),
    ).rejects.toMatchObject({ code: 'fixed-collection', key: 'pages/about' });
  });

  it('refuses a save that changes the discriminator of an entry of a file() collection', async () => {
    const entry = docOf({
      key: 'settings/site',
      file: 'src/settings.json',
      format: 'json',
      entryKey: 'site',
    });
    const ctx = ctxOf(
      { 'src/settings.json': '{"site":{"template":"a"}}' },
      [entry],
      {
        settings: {
          ...fileLoader('src/settings.json'),
          fixed: true,
          schema: { cmsDiscriminator: 'template' },
        },
      },
    );
    await expect(
      planWrite(
        [{ op: 'update', key: 'settings/site', value: { template: 'b' } }],
        ctx,
      ),
    ).rejects.toMatchObject({
      code: 'fixed-collection',
      message:
        'The documents of the collection "settings" are a fixed set, so "settings/site" cannot change its discriminator "template"',
    });
    const ops = await planWrite(
      [{ op: 'update', key: 'settings/site', value: { template: 'a', x: 1 } }],
      ctx,
    );
    expect(ops).toHaveLength(1);
  });

  it('refuses a delete of an entry of a fixed file() collection', async () => {
    const entry = docOf({
      key: 'settings/site',
      file: 'src/settings.json',
      format: 'json',
      entryKey: 'site',
    });
    const ctx = ctxOf({ 'src/settings.json': '{"site":{}}' }, [entry], {
      settings: { ...fileLoader('src/settings.json'), fixed: true },
    });
    await expect(
      planWrite([{ op: 'delete', key: 'settings/site' }], ctx),
    ).rejects.toMatchObject({ code: 'fixed-collection' });
  });

  describe('a root discriminator', () => {
    const union = { cmsDiscriminator: 'template' };

    it('refuses a save that changes it', async () => {
      const ctx = ctxOf(
        { [homeFile]: '{"template":"home","title":"A"}' },
        [home],
        fixedPages({ schema: union }),
      );
      await expect(
        planWrite(
          [
            {
              op: 'update',
              key: 'pages/home',
              value: { template: 'product', title: 'A' },
            },
          ],
          ctx,
        ),
      ).rejects.toMatchObject({
        code: 'fixed-collection',
        key: 'pages/home',
        message: message(
          '"pages/home" cannot change its discriminator "template"',
        ),
      });
    });

    it('refuses a save that removes it', async () => {
      const ctx = ctxOf(
        { [homeFile]: '{"template":"home"}' },
        [home],
        fixedPages({ schema: union }),
      );
      await expect(
        planWrite(
          [{ op: 'update', key: 'pages/home', value: { title: 'A' } }],
          ctx,
        ),
      ).rejects.toMatchObject({ code: 'fixed-collection' });
    });

    it('accepts a save that keeps it', async () => {
      const ctx = ctxOf(
        { [homeFile]: '{"template":"home","title":"A"}' },
        [home],
        fixedPages({ schema: union }),
      );
      const ops = await planWrite(
        [
          {
            op: 'update',
            key: 'pages/home',
            value: { template: 'home', title: 'B' },
          },
        ],
        ctx,
      );
      expect(ops).toHaveLength(1);
    });

    it('reads the discriminator of a Markdown document under its data', async () => {
      const file = `${PAGES}/about.md`;
      const about = docOf({ key: 'pages/about', file, format: 'md' });
      const ctx = ctxOf(
        { [file]: '---\ntemplate: about\n---\nbody\n' },
        [about],
        {
          pages: {
            ...globLoader('*.md', PAGES),
            fixed: true,
            schema: union,
          },
        },
      );
      await expect(
        planWrite(
          [
            {
              op: 'update',
              key: 'pages/about',
              value: { data: { template: 'home' }, body: '' },
            },
          ],
          ctx,
        ),
      ).rejects.toMatchObject({ code: 'fixed-collection' });
    });

    it('does not check a collection that is not fixed', async () => {
      const ctx = ctxOf({ [homeFile]: '{"template":"home"}' }, [home], {
        pages: { ...globLoader('*.json', PAGES), schema: union },
      });
      const ops = await planWrite(
        [{ op: 'update', key: 'pages/home', value: { template: 'product' } }],
        ctx,
      );
      expect(ops).toHaveLength(1);
    });

    it('ignores a discriminator that is not a name', async () => {
      const ctx = ctxOf(
        { [homeFile]: '{"template":"home"}' },
        [home],
        fixedPages({ schema: { cmsDiscriminator: 7 } }),
      );
      const ops = await planWrite(
        [{ op: 'update', key: 'pages/home', value: { template: 'product' } }],
        ctx,
      );
      expect(ops).toHaveLength(1);
    });
  });

  it('leaves a data document and a collection that is not fixed alone', async () => {
    const dataDoc = docOf({
      key: 'data:src/menu.json',
      file: 'src/menu.json',
      format: 'json',
    });
    const ctx = ctxOf(
      { 'src/menu.json': '{}', [homeFile]: '{}' },
      [dataDoc, home],
      {
        pages: globLoader('*.json', PAGES),
      },
    );
    const ops = await planWrite(
      [
        { op: 'update', key: 'data:src/menu.json', value: { a: 1 } },
        { op: 'delete', key: 'pages/home' },
      ],
      ctx,
    );
    expect(ops).toHaveLength(2);
  });

  it('refuses a read-only document as read-only, not as fixed', async () => {
    const ctx = ctxOf(
      { [homeFile]: '{}' },
      [{ ...home, editable: false }],
      fixedPages(),
    );
    await expect(
      planWrite([{ op: 'delete', key: 'pages/home' }], ctx),
    ).rejects.toMatchObject({ code: 'read-only' });
  });

  it('refuses a create into a collection that is both read-only and fixed as read-only', async () => {
    const ctx = ctxOf({}, [], fixedPages({ readOnly: true }));
    await expect(
      planWrite(
        [{ op: 'create', collection: 'pages', id: 'x', value: {} }],
        ctx,
      ),
    ).rejects.toMatchObject({ code: 'read-only' });
  });
});

describe('planWrite: the settings file of the site', () => {
  const refusal = {
    code: 'read-only',
    file: 'anangke.json',
    message:
      '"anangke.json" is the site\'s settings file, which the CMS never writes',
  };

  it.each(['.', './'])(
    'refuses a new document of a collection over the site folder, with the base %s',
    async (base) => {
      const ctx = ctxOf({}, [], { root: globLoader('*.json', base) });
      await expect(
        planWrite(
          [{ op: 'create', collection: 'root', id: 'anangke', value: {} }],
          ctx,
        ),
      ).rejects.toMatchObject({ ...refusal, key: 'root/anangke' });
    },
  );

  it.each(['anangke.json', 'Anangke.json'])(
    'refuses a new entry of a file() collection over %s',
    async (file) => {
      const ctx = ctxOf({ [file]: '{}\n' }, [], { root: fileLoader(file) });
      await expect(
        planWrite(
          [{ op: 'create', collection: 'root', id: 'x', value: {} }],
          ctx,
        ),
      ).rejects.toMatchObject(refusal);
    },
  );

  it('writes a file of the same name in another folder', async () => {
    const ctx = ctxOf({}, [], { data: globLoader('*.json', 'src/data') });
    const ops = await planWrite(
      [{ op: 'create', collection: 'data', id: 'anangke', value: {} }],
      ctx,
    );
    expect(ops.map((op) => op.path)).toEqual(['src/data/anangke.json']);
  });
});

describe('planWrite: dates', () => {
  const NOTES = 'src/content/notes';
  const DATED: CollectionSchemaJson = {
    ...globLoader('**/*.{yaml,md}', NOTES),
    schema: {
      type: 'object',
      properties: {
        title: { type: 'string' },
        date: { type: 'string', cms: 'date' },
      },
    },
  };

  /** The text that one change of the collection `notes` writes. */
  async function textOf(
    change: WriteChange,
    files: Record<string, string>,
    documents: readonly DocumentEntry[],
    collection: CollectionSchemaJson = DATED,
  ): Promise<string | undefined> {
    const ops = await planWrite(
      [change],
      ctxOf(files, documents, { notes: collection }),
    );
    expect(ops).toHaveLength(1);
    return ops[0]?.op === 'write' ? ops[0].text : undefined;
  }

  it('leaves the line of an untouched date, and writes a changed one unquoted, in YAML', async () => {
    const file = `${NOTES}/a.yaml`;
    const files = { [file]: 'title: Old\ndate:   2025-04-04 # first day\n' };
    const documents = [docOf({ key: 'notes/a', format: 'yaml', file })];
    const update = (title: string, date: string): WriteChange => ({
      op: 'update',
      key: 'notes/a',
      value: { title, date },
    });
    expect(
      await textOf(update('Old', '2025-04-04T00:00:00.000Z'), files, documents),
    ).toBe(files[file]);
    expect(
      await textOf(update('Old', '2025-05-05T00:00:00.000Z'), files, documents),
    ).toBe('title: Old\ndate: 2025-05-05 # first day\n');
  });

  it('leaves the line of an untouched date in Markdown', async () => {
    const file = `${NOTES}/a.md`;
    expect(
      await textOf(
        {
          op: 'update',
          key: 'notes/a',
          value: {
            data: { title: 'New', date: '2025-04-04T00:00:00.000Z' },
            body: 'Text\n',
          },
        },
        { [file]: '---\ntitle: Old\ndate: 2025-04-04\n---\nText\n' },
        [docOf({ key: 'notes/a', format: 'md', file })],
      ),
    ).toBe('---\ntitle: New\ndate: 2025-04-04\n---\nText\n');
  });

  it('writes the date of a new document unquoted, and a text that looks like one quoted', async () => {
    expect(
      await textOf(
        {
          op: 'create',
          collection: 'notes',
          id: 'b',
          value: { title: '2025-05-05', date: '2025-05-05' },
        },
        {},
        [],
      ),
    ).toBe('title: "2025-05-05"\ndate: 2025-05-05\n');
  });

  it('writes the dates of a replaced and of a new entry of a shared file unquoted', async () => {
    const file = 'src/content/notes.yaml';
    const text = '- id: a\n  title: Old\n  date: 2025-04-04\n';
    const collection = { ...DATED, ...fileLoader(file) };
    expect(
      await textOf(
        {
          op: 'update',
          key: 'notes/a',
          value: { id: 'a', title: 'New', date: '2025-04-04T00:00:00.000Z' },
        },
        { [file]: text },
        [docOf({ key: 'notes/a', format: 'yaml', file, entryKey: 'a' })],
        collection,
      ),
    ).toBe('- id: a\n  title: New\n  date: 2025-04-04\n');
    expect(
      await textOf(
        {
          op: 'create',
          collection: 'notes',
          id: 'b',
          value: { title: 'B', date: '2025-05-05' },
        },
        { [file]: text },
        [],
        collection,
      ),
    ).toBe(`${text}- id: b\n  title: B\n  date: 2025-05-05\n`);
  });

  it('writes an update into an empty text, as a sync does for a file upstream removed', async () => {
    const file = `${NOTES}/a.yaml`;
    expect(
      await textOf(
        {
          op: 'update',
          key: 'notes/a',
          value: { title: 'A', date: new Date('2025-04-04') },
        },
        { [file]: '' },
        [docOf({ key: 'notes/a', format: 'yaml', file })],
      ),
    ).toBe('title: A\ndate: 2025-04-04\n');
  });
});

describe('planWrite: a create at the key of a removed document', () => {
  const create: WriteChange = {
    op: 'create',
    collection: 'blog',
    id: 'hello',
    value: { data: {}, body: 'Text\n' },
  };
  const ctxWith = (former: Partial<DocumentEntry>): PlanContext => ({
    ...ctxOf({}, [], {
      blog: globLoader('**/*.{md,mdx}', 'src/content/blog'),
    }),
    former: new Map([
      ['blog/hello', docOf({ key: 'blog/hello', format: 'mdx', ...former })],
    ]),
  });

  it('writes the file that the document had', async () => {
    const ctx = ctxWith({ file: 'src/content/blog/hello/index.mdx' });
    await expect(planWrite([create], ctx)).resolves.toEqual([
      {
        op: 'write',
        path: 'src/content/blog/hello/index.mdx',
        text: 'Text\n',
      },
    ]);
  });

  it.each([
    { former: 'md', usual: 'json' },
    { former: 'json', usual: 'md' },
  ] as const)(
    'refuses a $former file where a new one is $usual: the value would not fit it',
    async ({ former, usual }) => {
      const ctx: PlanContext = {
        ...ctxWith({
          file: `src/content/blog/hello.${former}`,
          format: former,
        }),
        collections: new Map([
          ['blog', globLoader('**/*.{md,json}', 'src/content/blog')],
        ]),
        config: { collections: { blog: { newEntryFormat: usual } } },
      };
      await expect(planWrite([create], ctx)).rejects.toMatchObject({
        code: 'unwritable',
        key: 'blog/hello',
        message: `The format "${former}" cannot be written`,
      });
    },
  );

  it('keeps the former format when the pattern names no usual one', async () => {
    const ctx: PlanContext = {
      ...ctxWith({ file: 'src/content/blog/hello.mdx' }),
      collections: new Map([['blog', globLoader('**/*', 'src/content/blog')]]),
    };
    await expect(planWrite([create], ctx)).resolves.toEqual([
      { op: 'write', path: 'src/content/blog/hello.mdx', text: 'Text\n' },
    ]);
  });

  it.each([
    {
      what: 'a read-only document',
      former: { file: 'src/content/blog/hello.mdx', editable: false as const },
      code: 'read-only',
      message: 'The document "blog/hello" is read-only',
    },
    {
      what: 'a format with no codec',
      former: { file: 'src/content/blog/hello.toml', format: 'toml' as const },
      code: 'unwritable',
      message: 'The format "toml" cannot be written',
    },
    {
      what: 'a file outside the loader base',
      former: { file: 'src/other/hello.mdx' },
      code: 'pattern-mismatch',
      message:
        '"src/other/hello.mdx" does not match the loader pattern "**/*.{md,mdx}"',
    },
    {
      what: 'a file the pattern does not match',
      former: { file: 'src/content/blog/hello.markdown' },
      code: 'pattern-mismatch',
      message:
        '"hello.markdown" does not match the loader pattern "**/*.{md,mdx}"',
    },
    {
      what: 'a file whose path gives another id',
      former: { file: 'src/content/blog/other.mdx' },
      code: 'pattern-mismatch',
      message:
        'The id "hello" would be saved as "other": the build gives a file its id from its frontmatter slug or its path',
    },
  ])('refuses $what', async ({ former, code, message }) => {
    await expect(planWrite([create], ctxWith(former))).rejects.toMatchObject({
      code,
      key: 'blog/hello',
      message,
    });
  });
});

describe('planWrite: a document the settings file hides', () => {
  it('refuses a create at its key, and takes one at another key', async () => {
    const files = { [TESTIMONIALS]: '[\n  { "id": "ana" }\n]\n' };
    const ctx = () => ({
      ...ctxOf(files, [], { testimonials: fileLoader(TESTIMONIALS) }),
      hidden: new Set(['testimonials/ben']),
    });
    const create = (id: string): WriteChange[] => [
      { op: 'create', collection: 'testimonials', id, value: {} },
    ];
    await expect(planWrite(create('ben'), ctx())).rejects.toMatchObject({
      code: 'read-only',
      key: 'testimonials/ben',
    });
    await expect(planWrite(create('cy'), ctx())).resolves.toHaveLength(1);
  });
});

describe('planWrite: a create that names its file', () => {
  const create = (id: string, file: string): WriteChange => ({
    op: 'create',
    collection: 'blog',
    id,
    value: { data: {}, body: 'Text\n' },
    file,
  });
  const notes = { blog: globLoader('**/*.md', 'src/content/blog') };

  it.each([
    ['a file() loader', fileLoader('src/content/blog.json')],
    [
      'ids of its own',
      {
        loader: {
          kind: 'glob',
          pattern: '**/*.md',
          base: 'src/content/blog',
          customId: true,
        },
      },
    ],
  ] satisfies [string, CollectionSchemaJson][])(
    'is refused for a collection with %s',
    async (_what, blog) => {
      await expect(
        planWrite(
          [create('a', 'src/content/blog/a.md')],
          ctxOf({}, [], { blog }),
        ),
      ).rejects.toMatchObject({ code: 'unwritable', key: 'blog/a' });
    },
  );

  it.each([
    ['an id from a slug', 'night', 'src/content/blog/dawn.md'],
    [
      'a folder whose name is not its id',
      'my-year/a',
      'src/content/blog/My Year/a.md',
    ],
  ])(
    'is refused when a known document has the id by %s',
    async (_why, id, file) => {
      const known = docOf({ key: `blog/${id}`, format: 'md', file });
      await expect(
        planWrite(
          [create(id, `src/content/blog/${id}.md`)],
          ctxOf({ [file]: 'Held\n' }, [known], notes),
        ),
      ).rejects.toMatchObject({ code: 'exists', file });
    },
  );

  it('is refused for a named file of a format that cannot be written', async () => {
    const blog = globLoader('**/*.{md,toml}', 'src/content/blog');
    await expect(
      planWrite(
        [create('a', 'src/content/blog/a.toml')],
        ctxOf({}, [], { blog }),
      ),
    ).rejects.toMatchObject({ code: 'unwritable', key: 'blog/a' });
  });

  it('is refused at the key of a removed document that had another file', async () => {
    const ctx: PlanContext = {
      ...ctxOf({}, [], notes),
      former: new Map([
        [
          'blog/a',
          docOf({
            key: 'blog/a',
            format: 'md',
            file: 'src/content/blog/a/index.md',
          }),
        ],
      ]),
    };
    await expect(
      planWrite([create('a', 'src/content/blog/a.md')], ctx),
    ).rejects.toMatchObject({ code: 'unwritable', key: 'blog/a' });
  });
});
