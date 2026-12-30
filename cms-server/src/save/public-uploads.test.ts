import { createHash } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  bundleOf,
  documentOf,
  saveContext,
} from '../../test/helpers/save-context.ts';
import {
  removeWorkingCopies,
  tempWorkingCopy,
} from '../../test/helpers/working-copy.ts';
import type { Bundle } from '../bundle/read.ts';
import { publicUploadPath } from '../media/public-uploads.ts';
import type { SaveChange } from './body.ts';
import type { SaveContext } from './context.ts';
import { copyPublicUploads } from './public-uploads.ts';

afterEach(removeWorkingCopies);

const BYTES = 'the picture';
const ID = createHash('sha256').update(BYTES).digest('hex');
const NAME = `team-${ID.slice(0, 8)}.png`;
const VALUE = `/images/${NAME}`;
const TO = `public/images/${NAME}`;

const COLLECTIONS: () => Bundle['collections'] = () =>
  new Map([
    [
      'pages',
      {
        loader: {
          kind: 'glob',
          pattern: '**/*.{json,md}',
          base: 'src/content/pages',
        },
        schema: {
          type: 'object',
          properties: {
            hero: { type: 'string' },
            icon: { type: 'string' },
            cover: { type: 'string', cms: 'image' },
          },
        },
      },
    ],
    [
      'notes',
      {
        loader: {
          kind: 'glob',
          pattern: '**/*.json',
          base: 'src/content/notes',
        },
      },
    ],
    [
      'broken',
      {
        loader: {
          kind: 'glob',
          pattern: '**/*.json',
          base: 'src/content/broken',
        },
        schema: { $ref: '#/$defs/none' },
      },
    ],
  ]);

/** A site with one staged upload, and the context of a save of `changes`. */
async function save(
  changes: SaveChange[],
  files: Record<string, string> = {},
  overrides: Partial<SaveContext> = {},
): Promise<{ ctx: SaveContext; from: string }> {
  const site = await tempWorkingCopy({
    [`staging/${ID}.png`]: BYTES,
    ...files,
  });
  const ctx = saveContext({
    siteFolder: site,
    changes,
    bundle: bundleOf([], COLLECTIONS()),
    documents: bundleOf([
      documentOf('pages/a', { file: 'src/content/pages/a.json' }),
      documentOf('pages/m', { file: 'src/content/pages/m.md', format: 'md' }),
    ]).documents,
    media: {
      stagingDir: join(site, 'staging'),
      mediaFile: join(site, 'media.json'),
      cmsOrigin: 'http://cms.localhost:4400',
    },
    ...overrides,
  });
  return { ctx, from: join(site, 'staging', `${ID}.png`) };
}

const update = (document: string, data: unknown): SaveChange => ({
  document,
  baseRevision: 'r',
  deleted: false,
  data,
});

describe('copyPublicUploads', () => {
  it('lists the copy of the staged file to the path the value names, and keeps the value', async () => {
    const change = update('pages/a', { hero: VALUE, icon: VALUE });
    const earlier = { from: 'x', to: 'src/assets/uploads/x.png' };
    const { ctx, from } = await save([change], {}, { copies: [earlier] });

    expect(await copyPublicUploads(ctx)).toBeUndefined();

    expect(ctx.copies).toStrictEqual([earlier, { from, to: TO }]);
    expect(ctx.changes).toStrictEqual([change]);
  });

  it('needs nothing but the staging folder, as after a restart of the server', async () => {
    const { ctx, from } = await save([
      update('data:src/site', { logo: VALUE }),
    ]);

    expect(await copyPublicUploads(ctx)).toBeUndefined();

    expect(ctx.copies).toStrictEqual([{ from, to: TO }]);
  });

  it.each([
    ['whose collection has no schema', 'notes/a'],
    ['whose schema cannot be walked', 'broken/a'],
  ])('lists the copy for a document %s', async (_case, document) => {
    const { ctx, from } = await save([update(document, { hero: VALUE })]);

    expect(await copyPublicUploads(ctx)).toBeUndefined();

    expect(ctx.copies).toStrictEqual([{ from, to: TO }]);
  });

  it('removes the base of the site from the path of the file', async () => {
    const bundle = bundleOf([], COLLECTIONS());
    const { ctx, from } = await save(
      [update('pages/a', { hero: `/docs${VALUE}` })],
      {},
      {
        bundle: { ...bundle, identity: { ...bundle.identity, base: '/docs' } },
      },
    );

    expect(await copyPublicUploads(ctx)).toBeUndefined();

    expect(ctx.copies).toStrictEqual([{ from, to: TO }]);
  });

  it('lists a file that already holds the bytes, so the commit holds it', async () => {
    const { ctx, from } = await save([update('pages/a', { hero: VALUE })], {
      [TO]: BYTES,
    });

    expect(await copyPublicUploads(ctx)).toBeUndefined();

    expect(ctx.copies).toStrictEqual([{ from, to: TO }]);
  });

  it('writes the uploaded picture after a sync replaced a file of the plain name that held the same bytes', async () => {
    const { ctx, from } = await save([update('pages/a', { hero: VALUE })], {
      'public/images/team.png': BYTES,
    });
    const path = await publicUploadPath({
      siteFolder: ctx.siteFolder,
      publicFolder: 'images',
      base: undefined,
      name: 'team.png',
      current: undefined,
      id: ID,
      format: 'png',
    });
    expect(path).toBe(VALUE);
    await writeFile(
      join(ctx.siteFolder, 'public/images/team.png'),
      'pulled in',
    );

    expect(await copyPublicUploads(ctx)).toBeUndefined();

    expect(ctx.copies).toStrictEqual([{ from, to: TO }]);
  });

  it('refuses a name that holds other bytes', async () => {
    const { ctx } = await save(
      [
        update('pages/a', { hero: VALUE }),
        update('pages/m', { data: { hero: VALUE }, body: '' }),
      ],
      { [TO]: 'other bytes' },
    );

    const refused = (path: (string | number)[], key: string) => ({
      key,
      path,
      message: `Another image is already saved as "${TO}". Pick a different image.`,
      code: 'media-collision',
    });
    expect(await copyPublicUploads(ctx)).toStrictEqual({
      status: 422,
      body: {
        error: 'invalid',
        errors: [
          refused(['hero'], 'pages/a'),
          refused(['data', 'hero'], 'pages/m'),
        ],
      },
    });
    expect(ctx.copies).toStrictEqual([]);
  });

  it.each([
    ['a value with ..', { hero: `/images/../${NAME}` }],
    ['an encoded ..', { hero: `/images/%2e%2e/${NAME}` }],
    ['a name with no hash', { hero: '/images/team.png' }],
    ['a hash with no staged file', { hero: '/images/team-00000000.png' }],
    ['a path that is not from the root', { hero: `images/${NAME}` }],
    ['an image() field', { cover: VALUE }],
    ['a number', { hero: 1 }],
  ])('lists no copy for %s', async (_case, data) => {
    const { ctx } = await save([update('pages/a', data)]);

    expect(await copyPublicUploads(ctx)).toBeUndefined();

    expect(ctx.copies).toStrictEqual([]);
  });

  it('lists no copy for a value that did not change, or a deleted document', async () => {
    const { ctx } = await save(
      [
        update('pages/a', { hero: VALUE }),
        { document: 'pages/m', baseRevision: 'r', deleted: true },
      ],
      {},
      { stored: new Map([['pages/a', { hero: VALUE }]]) },
    );

    expect(await copyPublicUploads(ctx)).toBeUndefined();

    expect(ctx.copies).toStrictEqual([]);
  });
});
