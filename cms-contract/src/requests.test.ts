import { describe, expect, it } from 'vitest';
import {
  documentsQuerySchema,
  mediaFileQuerySchema,
  previewUrlQuerySchema,
  saveRequestSchema,
  settleRequestSchema,
  undoRequestSchema,
} from './requests.ts';

describe('saveRequestSchema', () => {
  it('accepts an update, a create and a delete', () => {
    const body = {
      changes: [
        { document: 'posts/a', baseRevision: 'r1', data: { title: 'A' } },
        { document: 'posts/b', baseRevision: null, data: {} },
        { document: 'posts/c', baseRevision: 'r2', deleted: true },
      ],
    };
    expect(saveRequestSchema.safeParse(body).success).toBe(true);
  });

  it('takes the file of a new document', () => {
    const body = {
      changes: [
        {
          document: 'posts/b',
          baseRevision: null,
          data: {},
          file: 'src/content/posts/b/index.md',
        },
      ],
    };
    expect(saveRequestSchema.parse(body)).toEqual(body);
  });

  it.each([
    ['a saved document', { baseRevision: 'r', data: {} }],
    ['a delete', { baseRevision: null, deleted: true }],
  ])('refuses a file for %s', (_what, change) => {
    const result = saveRequestSchema.safeParse({
      changes: [{ document: 'posts/a', ...change, file: 'src/a.md' }],
    });
    expect(result.error?.issues.map((issue) => issue.path)).toStrictEqual([
      ['changes', 0, 'file'],
    ]);
  });

  it('keeps a key with a space and with "~", the printable characters at the edges of the control range', () => {
    const body = {
      changes: [{ document: 'posts/a b~', baseRevision: 'r', data: {} }],
    };
    expect(saveRequestSchema.parse(body)).toEqual(body);
  });

  it.each([
    ['an empty list', { changes: [] }, 'changes: must not be empty'],
    [
      'a key with a line break',
      { changes: [{ document: 'a\nb', baseRevision: 'r', data: {} }] },
      'changes.0.document: must not contain control characters',
    ],
    [
      'an empty key',
      { changes: [{ document: '', baseRevision: 'r', data: {} }] },
      'changes.0.document: must not be empty',
    ],
    [
      'a base revision that is a number',
      { changes: [{ document: 'a/b', baseRevision: 1, data: {} }] },
      'changes.0.baseRevision: must be a string or null',
    ],
    [
      'an update without data',
      { changes: [{ document: 'a/b', baseRevision: 'r' }] },
      'changes.0.data: is needed unless "deleted" is true',
    ],
    [
      'an update with "deleted" false and no data',
      { changes: [{ document: 'a/b', baseRevision: 'r', deleted: false }] },
      'changes.0.data: is needed unless "deleted" is true',
    ],
    [
      'a key with a tab',
      { changes: [{ document: 'a\tb', baseRevision: 'r', data: {} }] },
      'changes.0.document: must not contain control characters',
    ],
    [
      'a key with a NUL character',
      { changes: [{ document: 'a\u0000b', baseRevision: 'r', data: {} }] },
      'changes.0.document: must not contain control characters',
    ],
    [
      'a key with the last control character before the space',
      { changes: [{ document: 'a\u001fb', baseRevision: 'r', data: {} }] },
      'changes.0.document: must not contain control characters',
    ],
    [
      'a key with DEL',
      { changes: [{ document: 'a\u007fb', baseRevision: 'r', data: {} }] },
      'changes.0.document: must not contain control characters',
    ],
    [
      'a document that is a number',
      { changes: [{ document: 1, baseRevision: 'r', data: {} }] },
      'changes.0.document: must be a string',
    ],
    [
      'a delete flag that is text',
      { changes: [{ document: 'a/b', baseRevision: 'r', deleted: 'yes' }] },
      'changes.0.deleted: must be true or false',
    ],
    ['changes that is not a list', { changes: 'x' }, 'changes: must be a list'],
  ])('refuses %s', (_name, body, message) => {
    const result = saveRequestSchema.safeParse(body);
    expect(result.success).toBe(false);
    const issue = result.error?.issues[0];
    expect(`${issue?.path.join('.')}: ${issue?.message}`).toBe(message);
  });

  it('answers a body that is not an object with the body message', () => {
    const result = saveRequestSchema.safeParse(null);
    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.message).toBe(
      'Body must be a JSON object with "changes"',
    );
  });
});

describe('query schemas', () => {
  it('reads a key and a collection, each optional', () => {
    expect(documentsQuerySchema.parse({ key: 'posts/a' })).toEqual({
      key: 'posts/a',
    });
    expect(documentsQuerySchema.parse({ collection: 'posts' })).toEqual({
      collection: 'posts',
    });
    expect(documentsQuerySchema.parse({})).toEqual({});
  });

  it('needs a path for the preview URL', () => {
    expect(previewUrlQuerySchema.safeParse({}).success).toBe(false);
    expect(previewUrlQuerySchema.parse({ path: '/about' })).toEqual({
      path: '/about',
    });
  });
});

describe('undoRequestSchema', () => {
  it.each([
    [
      'named documents, one of them deleted',
      {
        documents: [
          { document: 'posts/a', revision: 'r1' },
          { document: 'posts/b', revision: null },
        ],
      },
    ],
    ['"all" with no document', { documents: [], all: true }],
  ])('accepts %s', (_name, body) => {
    expect(undoRequestSchema.parse(body)).toEqual(body);
  });

  it.each([
    [
      'an empty list without "all"',
      { documents: [] },
      'documents: must not be empty unless "all" is true',
    ],
    [
      'an empty list with "all" false',
      { documents: [], all: false },
      'documents: must not be empty unless "all" is true',
    ],
    ['no list', { all: true }, 'documents: must be a list'],
    [
      'a key with a line break',
      { documents: [{ document: 'a\nb', revision: 'r' }] },
      'documents.0.document: must not contain control characters',
    ],
    [
      'no revision',
      { documents: [{ document: 'a/b' }] },
      'documents.0.revision: must be a string or null',
    ],
    [
      '"all" that is a string',
      { documents: [], all: 'yes' },
      'all: must be true or false',
    ],
    ['a list as the body', [], ': Body must be a JSON object with "documents"'],
  ])('refuses %s', (_name, body, message) => {
    const issue = undoRequestSchema.safeParse(body).error?.issues[0];
    expect(`${issue?.path.join('.')}: ${issue?.message}`).toBe(message);
  });
});

describe('settleRequestSchema', () => {
  const body = {
    document: 'pages/home',
    revision: 'r1',
    baseRevision: 'b1',
    keep: 'saved',
    paths: [['title']],
  };

  it('takes an answer for either side', () => {
    expect(settleRequestSchema.safeParse(body).data).toStrictEqual(body);
    const other = { ...body, keep: 'other' };
    expect(settleRequestSchema.safeParse(other).success).toBe(true);
  });

  it.each([
    [{ revision: 1 }, 'revision', 'must be a string'],
    [{ baseRevision: undefined }, 'baseRevision', 'must be a string'],
    [{ keep: 'both' }, 'keep', 'must be "saved" or "other"'],
    [{ paths: 'title' }, 'paths', 'must be a list of paths'],
    [{ paths: [] }, 'paths', 'must not be empty'],
  ])('refuses %o', (part, field, message) => {
    const result = settleRequestSchema.safeParse({ ...body, ...part });
    expect(result.error?.issues).toMatchObject([{ path: [field], message }]);
  });

  it('refuses a body that is not an object', () => {
    expect(settleRequestSchema.safeParse(null).error?.issues[0]?.message).toBe(
      'Body must be a JSON object with "document" and "paths"',
    );
  });
});

describe('mediaFileQuerySchema', () => {
  it('takes a document file and a path, and needs both', () => {
    const query = { from: 'src/content/a.md', path: './a.png' };
    expect(mediaFileQuerySchema.parse(query)).toEqual(query);
    expect(mediaFileQuerySchema.safeParse({ from: query.from }).success).toBe(
      false,
    );
    expect(mediaFileQuerySchema.safeParse({ path: query.path }).success).toBe(
      false,
    );
  });
});
