import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  removeWorkingCopies,
  tempWorkingCopy,
} from '../../test/helpers/working-copy.ts';
import type { Bundle } from '../bundle/read.ts';
import {
  type NamingDocument,
  readSourceImage,
  sourceMediaOf,
} from './source-images.ts';

const SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="4" height="3"/>';
const ORIGIN = 'http://cms.localhost:4400';

const image = { type: 'string', cms: 'image' };
const SCHEMA = {
  type: 'object',
  properties: {
    cover: image,
    logo: image,
    author: { type: 'string', cms: 'reference', collection: 'authors' },
  },
};

let site: string;

beforeEach(async () => {
  site = await tempWorkingCopy({
    'src/assets/a.svg': SVG,
    'src/assets/b.svg': SVG,
    'src/content/posts/one.md': '',
  });
});

afterEach(removeWorkingCopies);

/** A bundle whose `posts` collection has the schema given, and whose images.json holds the paths given. */
function bundleOf(
  schema: Record<string, unknown>,
  built: string[],
): Pick<Bundle, 'images' | 'collections'> {
  return {
    images: built.map((path) => ({ path, hash: 'built' })),
    collections: new Map([
      [
        'posts',
        {
          loader: {
            kind: 'glob',
            pattern: '**/*.md',
            base: 'src/content/posts',
          },
          schema,
        },
      ],
    ]),
  };
}

/** The files that get a media entry for one post that holds `data`. */
async function named(
  data: Record<string, unknown>,
  {
    document = {},
    schema = SCHEMA,
    built = [],
  }: {
    document?: Partial<NamingDocument>;
    schema?: Record<string, unknown>;
    built?: string[];
  } = {},
): Promise<string[]> {
  const media = await sourceMediaOf({
    siteFolder: site,
    cmsOrigin: ORIGIN,
    bundle: bundleOf(schema, built),
    documents: [
      {
        key: 'posts/one',
        value: { data, body: '' },
        file: 'src/content/posts/one.md',
        markdown: true,
        ...document,
      },
    ],
  });
  return Object.keys(media);
}

describe('sourceMediaOf', () => {
  it('names the files the image fields hold, relative or from the site folder', async () => {
    expect(
      await named({ cover: '../../assets/a.svg', logo: '/src/assets/b.svg' }),
    ).toStrictEqual(['src/assets/a.svg', 'src/assets/b.svg']);
  });

  it('reads the value itself for a document that is not Markdown', async () => {
    expect(
      await named(
        {},
        {
          document: {
            value: { cover: '../../assets/a.svg' },
            markdown: false,
          },
        },
      ),
    ).toStrictEqual(['src/assets/a.svg']);
  });

  it('gives nothing to a file images.json holds, or to one that is gone', async () => {
    expect(
      await named(
        { cover: '../../assets/a.svg', logo: '../../assets/gone.svg' },
        { built: ['src/assets/a.svg'] },
      ),
    ).toStrictEqual([]);
  });

  it('takes no path from a field that is not an image()', async () => {
    expect(await named({ author: '../../assets/a.svg' })).toStrictEqual([]);
  });

  it.each([
    ['a number', 7],
    ['a web address', 'https://example.com/a.svg'],
  ])('keeps the other pictures when an image() holds %s', async (_, value) => {
    expect(
      await named({ cover: value, logo: '../../assets/b.svg' }),
    ).toStrictEqual(['src/assets/b.svg']);
  });

  it('names nothing for a document with no file', async () => {
    expect(
      await named(
        { cover: '/src/assets/a.svg' },
        { document: { file: undefined } },
      ),
    ).toStrictEqual([]);
  });

  it('names nothing when the schema cannot be walked to its end', async () => {
    const schema = {
      type: 'object',
      properties: { cover: image, broken: { $ref: '#/$defs/missing' } },
    };
    expect(
      await named({ cover: '../../assets/a.svg', broken: 'x' }, { schema }),
    ).toStrictEqual([]);
  });
});

describe('readSourceImage', () => {
  it('reads a file under src/', async () => {
    expect((await readSourceImage(site, 'src/assets/a.svg'))?.extension).toBe(
      'svg',
    );
  });

  it('refuses a path that does not start at src/, even one that ends there', async () => {
    expect(
      await readSourceImage(site, 'public/../src/assets/a.svg'),
    ).toBeUndefined();
  });

  // Windows cannot hold such a name: there a backslash is a separator and a colon names a stream.
  it.skipIf(process.platform === 'win32').each(['a:b.svg', 'a\\b.svg'])(
    'refuses the file name %j',
    async (name) => {
      const root = await tempWorkingCopy({ [`src/${name}`]: SVG });
      expect(await readSourceImage(root, `src/${name}`)).toBeUndefined();
    },
  );
});
