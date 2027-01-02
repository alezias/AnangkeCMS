import { mkdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  documentListAnswerSchema,
  documentName,
  schemaAnswerSchema,
  statusAnswerSchema,
} from 'cms-contract';
import { revisionOf, revisionOfEntry } from 'preview-contract';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTestApp, fakeAppDeps } from '../../test/helpers/app-deps.ts';
import {
  bundleFolder,
  FIXTURE_BUNDLE,
  removeBundleFolders,
} from '../../test/helpers/bundle.ts';
import {
  removeWorkingCopies,
  sampleWorkingCopy,
  tempWorkingCopy,
} from '../../test/helpers/working-copy.ts';
import { directoryBundleSource } from '../bundle/source.ts';
import { createBundleStore } from '../bundle/store.ts';
import { GitError } from '../git/exec.ts';
import type { Repo } from '../git/ops.ts';
import type { ChangedPath } from '../git/sync.ts';
import { logger } from '../log.ts';

// The working copy the route tests read from: a copy of the bundle fixture's source files, made before each test.
let sample = '';
beforeEach(async () => {
  sample = await sampleWorkingCopy();
});
afterEach(async () => {
  await removeBundleFolders();
  await removeWorkingCopies();
});

/** The app over one bundle folder and one working copy (the fixture source copy by default). */
const appOver = (dir: string, root: string = sample) =>
  createTestApp({
    ...fakeAppDeps(),
    bundle: createBundleStore(directoryBundleSource(dir)),
    workingCopy: root,
  });

/** A bundle document record. Its manifest revision is a placeholder: the routes never copy it. */
const record = (fields: Record<string, unknown>) => ({
  buildTime: false,
  revision: '0123456789abcdef',
  ...fields,
});

/** A bundle folder whose documents.json holds `records`. */
const bundleWith = (records: Record<string, unknown>[]) =>
  bundleFolder({ 'documents.json': JSON.stringify(records) });

/** The fixture's documents as [key, revision] pairs, in the file's order. */
async function fixtureRevisions(): Promise<[string, string][]> {
  const text = await readFile(join(FIXTURE_BUNDLE, 'documents.json'), 'utf8');
  const records = JSON.parse(text) as { key: string; revision: string }[];
  return records.map(({ key, revision }) => [key, revision]);
}

describe('the bundle routes in createApp', () => {
  it('registers the bundle routes only when the bundle dep is given', async () => {
    expect(
      (await createTestApp(fakeAppDeps()).request('/api/status')).status,
    ).toBe(404);
    expect((await appOver(FIXTURE_BUNDLE).request('/api/status')).status).toBe(
      200,
    );
  });
});

describe('GET /api/status', () => {
  it('names the bundle id and its commit', async () => {
    const response = await appOver(FIXTURE_BUNDLE).request('/api/status');
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      bundle: {
        bundleId: 'fixture-2026-11-03',
        siteCommit: 'a0bf7e8438f4130dd891ec14a5f479a99e29580c',
      },
    });
  });

  it('answers 200 with a null bundle when the folder has no bundle.json', async () => {
    const dir = await bundleFolder({ 'bundle.json': null });
    const response = await appOver(dir).request('/api/status');
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ bundle: null });
  });
});

describe('GET /api/status with the preview status', () => {
  // The status a holder would give: a builder that is on, a ready node, a changeset of three files.
  const SNAPSHOT = {
    builder: 'on',
    build: { state: 'idle', error: null, failedCommit: null },
    node: { state: 'ready', bundleId: 'fixture-2026-11-03', error: null },
    lastSync: null,
    syncError: null,
    renamed: [],
    changesetSize: 3,
    overwrittenSize: 0,
    publish: { state: 'idle', error: null },
    renderMode: 'shared',
    renderSpares: null,
    errors: { protocolMismatch: null, upstreamBuildFailed: null, swap: null },
  } as const;

  it('adds the status beside the bundle key', async () => {
    const app = createTestApp({
      ...fakeAppDeps(),
      bundle: createBundleStore(directoryBundleSource(FIXTURE_BUNDLE)),
      workingCopy: sample,
      status: { snapshot: () => Promise.resolve(SNAPSHOT) },
    });
    const response = await app.request('/api/status');
    expect(response.status).toBe(200);
    const body: unknown = await response.json();
    expect(statusAnswerSchema.safeParse(body).success).toBe(true);
    expect(body).toStrictEqual({
      bundle: {
        bundleId: 'fixture-2026-11-03',
        siteCommit: 'a0bf7e8438f4130dd891ec14a5f479a99e29580c',
      },
      ...SNAPSHOT,
    });
  });

  it('adds the status beside a null bundle as well', async () => {
    const dir = await bundleFolder({ 'bundle.json': null });
    const app = createTestApp({
      ...fakeAppDeps(),
      bundle: createBundleStore(directoryBundleSource(dir)),
      workingCopy: sample,
      status: { snapshot: () => Promise.resolve(SNAPSHOT) },
    });
    expect(await (await app.request('/api/status')).json()).toStrictEqual({
      bundle: null,
      ...SNAPSHOT,
    });
  });
});

describe('GET /api/schema', () => {
  it('names the format a collection creates when the site config names one, and no format for the others', async () => {
    const app = createTestApp({
      ...fakeAppDeps(),
      bundle: createBundleStore(directoryBundleSource(FIXTURE_BUNDLE)),
      workingCopy: sample,
      collections: { blog: { newEntryFormat: 'json' } },
    });
    const body = (await (await app.request('/api/schema')).json()) as {
      collections: Array<{ name: string; newEntryFormat?: string }>;
    };
    const formats = new Map(
      body.collections.map((entry) => [entry.name, entry.newEntryFormat]),
    );
    expect(formats.get('blog')).toBe('json');
    expect(formats.get('authors')).toBeUndefined();
  });

  it('names the permalink of a collection when the site config names one, and none for the others', async () => {
    const app = createTestApp({
      ...fakeAppDeps(),
      bundle: createBundleStore(directoryBundleSource(FIXTURE_BUNDLE)),
      workingCopy: sample,
      collections: { blog: { permalink: '/blog/{id}' } },
    });
    const body = (await (await app.request('/api/schema')).json()) as {
      collections: Array<{ name: string; permalink?: string }>;
    };
    const links = new Map(
      body.collections.map((entry) => [entry.name, entry.permalink]),
    );
    expect(links.get('blog')).toBe('/blog/{id}');
    expect(links.get('authors')).toBeUndefined();
  });

  it('names the label of a collection when the site config names one, and none for the others', async () => {
    const app = createTestApp({
      ...fakeAppDeps(),
      bundle: createBundleStore(directoryBundleSource(FIXTURE_BUNDLE)),
      workingCopy: sample,
      collections: { blog: { label: 'Articles' } },
    });
    const body = (await (await app.request('/api/schema')).json()) as {
      collections: Array<{ name: string; label?: string }>;
    };
    const labels = new Map(
      body.collections.map((entry) => [entry.name, entry.label]),
    );
    expect(labels.get('blog')).toBe('Articles');
    expect(labels.get('authors')).toBeUndefined();
    expect(schemaAnswerSchema.safeParse(body).success).toBe(true);
  });

  it('does not read a label from the prototype of the config for a collection it does not name', async () => {
    const app = createTestApp({
      ...fakeAppDeps(),
      bundle: createBundleStore(directoryBundleSource(FIXTURE_BUNDLE)),
      workingCopy: sample,
      collections: Object.create({ blog: { label: 'Inherited' } }),
    });
    const body = (await (await app.request('/api/schema')).json()) as {
      collections: Array<{ name: string; label?: string }>;
    };
    expect(body.collections.map((entry) => entry.label)).not.toContain(
      'Inherited',
    );
  });

  it("adds what the bundle's settings file says, under what the site config says", async () => {
    const dir = await bundleFolder({
      'settings.json': JSON.stringify({
        settings: {
          collections: {
            blog: {
              label: 'From the file',
              permalink: '/blog/{id}',
              newEntryFormat: 'mdx',
            },
            authors: { label: { many: 'Writers' }, permalink: false },
          },
        },
        warnings: [],
      }),
    });
    const app = createTestApp({
      ...fakeAppDeps(),
      bundle: createBundleStore(directoryBundleSource(dir)),
      workingCopy: sample,
      collections: { blog: { label: 'Articles' } },
    });
    const body = (await (await app.request('/api/schema')).json()) as {
      collections: Array<Record<string, unknown>>;
    };
    const named = (name: string) =>
      body.collections.find((entry) => entry.name === name);
    expect(named('blog')).toMatchObject({
      label: 'Articles',
      permalink: '/blog/{id}',
      newEntryFormat: 'mdx',
    });
    expect(named('authors')).toMatchObject({ label: 'Writers' });
    expect(named('authors')).not.toHaveProperty('permalink');
  });

  it('marks the collections the settings file says the whole site uses, and no other', async () => {
    const dir = await bundleFolder({
      'settings.json': JSON.stringify({
        settings: {
          collections: {
            blog: { shared: true },
            authors: { label: 'Writers' },
          },
        },
        warnings: [],
      }),
    });
    const app = createTestApp({
      ...fakeAppDeps(),
      bundle: createBundleStore(directoryBundleSource(dir)),
      workingCopy: sample,
    });
    const body = (await (await app.request('/api/schema')).json()) as {
      collections: Array<{ name: string; shared?: boolean }>;
    };
    const shared = new Map(
      body.collections.map((entry) => [entry.name, entry.shared]),
    );
    expect(shared.get('blog')).toBe(true);
    expect(shared.get('authors')).toBeUndefined();
    expect(schemaAnswerSchema.safeParse(body).success).toBe(true);
  });

  it('names one document of a collection as the settings file does', async () => {
    const dir = await bundleFolder({
      'settings.json': JSON.stringify({
        settings: {
          collections: { blog: { label: { one: 'Post', many: 'Posts' } } },
        },
        warnings: [],
      }),
    });
    const app = createTestApp({
      ...fakeAppDeps(),
      bundle: createBundleStore(directoryBundleSource(dir)),
      workingCopy: sample,
    });
    const body = schemaAnswerSchema.parse(
      await (await app.request('/api/schema')).json(),
    );
    const singulars = new Map(
      body.collections.map((entry) => [entry.name, entry.singular]),
    );
    expect(singulars.get('blog')).toBe('Post');
    expect(singulars.get('authors')).toBeUndefined();
  });

  it('answers the pages of the settings file, and none when it names no pages', async () => {
    const dir = await bundleFolder({
      'settings.json': JSON.stringify({
        settings: { pages: { '/about': 'pages/about' } },
        warnings: [],
      }),
    });
    const app = createTestApp({
      ...fakeAppDeps(),
      bundle: createBundleStore(directoryBundleSource(dir)),
      workingCopy: sample,
    });
    const body = (await (await app.request('/api/schema')).json()) as {
      pages?: Record<string, string>;
    };
    expect(body.pages).toStrictEqual({ '/about': 'pages/about' });
    expect(schemaAnswerSchema.safeParse(body).success).toBe(true);
    const bareDir = await bundleFolder({
      'settings.json': JSON.stringify({ settings: {}, warnings: [] }),
    });
    const bare = createTestApp({
      ...fakeAppDeps(),
      bundle: createBundleStore(directoryBundleSource(bareDir)),
      workingCopy: sample,
    });
    const none = (await (await bare.request('/api/schema')).json()) as object;
    expect(none).not.toHaveProperty('pages');
  });

  it("names a list's index document by the label of the settings file", async () => {
    const dir = await bundleFolder({
      'settings.json': JSON.stringify({
        settings: { collections: { homepage: { label: 'Home page' } } },
        warnings: [],
      }),
      'documents.json': JSON.stringify([
        record({ key: 'homepage/-index', file: 'homepage.md', format: 'md' }),
      ]),
    });
    const root = await tempWorkingCopy({ 'homepage.md': '# Hello\n' });
    const response = await appOver(dir, root).request(
      '/api/documents?collection=homepage',
    );
    const body = (await response.json()) as {
      documents: Array<{ title: string }>;
    };
    expect(body.documents.map((entry) => entry.title)).toEqual(['Home page']);
  });

  it('lists the collections of schema.json, in the file order', async () => {
    const response = await appOver(FIXTURE_BUNDLE).request('/api/schema');
    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      collections: Array<{ name: string; loader?: unknown; schema?: unknown }>;
    };
    expect(body.collections.map((entry) => entry.name)).toEqual([
      'fixtures',
      'fixtures-union',
      'fixtures-help',
      'fixtures-strict',
      'fixtures-sections',
      'fixtures-meta',
      'homepage',
      'authors',
      'testimonials',
      'partners',
      'stats',
      'landing',
      'blog',
      'pages',
      'contact',
      'pricing',
      'faq',
    ]);
    expect(body.collections[8]).toMatchObject({
      name: 'testimonials',
      loader: { kind: 'file' },
    });
    expect(body.collections[8]?.schema).toBeDefined();
  });

  it('carries a collection error as it is in schema.json', async () => {
    const dir = await bundleFolder({
      'schema.json': '{"notes":{"error":"Zod cannot export this schema"}}',
    });
    const response = await appOver(dir).request('/api/schema');
    expect(await response.json()).toEqual({
      collections: [{ name: 'notes', error: 'Zod cannot export this schema' }],
      // The fixture's documents still hold the four data documents, whatever schema.json says.
      dataCollections: ['data:src/config'],
      fixedPages: ['/', '/blog', '/contact', '/faq', '/pricing'],
      siteUrl: 'https://bigspring-light-astro.vercel.app',
    });
  });

  it('lists the data collections beside the schema collections', async () => {
    const response = await appOver(FIXTURE_BUNDLE).request('/api/schema');
    expect(response.status).toBe(200);
    const body: unknown = await response.json();
    expect(schemaAnswerSchema.safeParse(body).success).toBe(true);
    // The four data documents of the fixture share one folder, which has no entry in schema.json.
    expect((body as { dataCollections: string[] }).dataCollections).toEqual([
      'data:src/config',
    ]);
  });

  it('lists each data folder once, in order, and leaves out documents that are not data', async () => {
    const dir = await bundleWith([
      record({
        key: 'data:src/zz/b.json',
        file: 'src/zz/b.json',
        format: 'json',
      }),
      record({
        key: 'data:src/config/a.json',
        file: 'src/config/a.json',
        format: 'json',
      }),
      record({
        key: 'data:src/config/c.json',
        file: 'src/config/c.json',
        format: 'json',
      }),
      record({
        key: 'data:src/zz/a.json',
        file: 'src/zz/a.json',
        format: 'json',
      }),
      record({
        key: 'blog/a',
        file: 'src/content/blog/blog-1.md',
        format: 'md',
      }),
    ]);
    const response = await appOver(dir).request('/api/schema');
    const body = (await response.json()) as { dataCollections: string[] };
    expect(body.dataCollections).toEqual(['data:src/config', 'data:src/zz']);
  });

  /** One route record of routes.json, as a static page unless `fields` says otherwise. */
  const route = (
    pattern: string,
    fields: { type?: string; dynamic?: boolean } = {},
  ) => ({
    pattern,
    component: 'src/pages/page.astro',
    type: 'page',
    dynamic: false,
    params: [],
    restParams: [],
    hasStaticPaths: false,
    ...fields,
  });

  /** A bundle folder whose routes.json holds `routes`. */
  const bundleWithRoutes = (routes: ReturnType<typeof route>[]) =>
    bundleFolder({ 'routes.json': JSON.stringify(routes) });

  it.each([
    ['a dynamic page', route('/blog/[slug]', { dynamic: true })],
    ['an endpoint', route('/feed', { type: 'endpoint' })],
    ['a redirect', route('/old', { type: 'redirect' })],
    ['a fallback', route('/[...missing]', { type: 'fallback' })],
    ['the 404 page', route('/404')],
    ['the 500 page', route('/500')],
    ['a nested 404 page', route('/es/404')],
    ['a nested 500 page', route('/es/500')],
  ])(
    'leaves out %s of routes.json from the fixed pages',
    async (_name, excluded) => {
      const dir = await bundleWithRoutes([excluded]);
      const response = await appOver(dir).request('/api/schema');
      expect(response.status).toBe(200);
      const body = (await response.json()) as { fixedPages: string[] };
      expect(body.fixedPages).toEqual([]);
    },
  );

  it('lists the fixed pages of routes.json with / first, once each, in plain string order', async () => {
    const dir = await bundleWithRoutes([
      route('/contact'),
      route('/blog/404-tips'),
      route('/Zeta'),
      route('/about'),
      route('/contact'),
      route('/alpha'),
      route('/'),
      route('/blog/[slug]', { dynamic: true }),
      route('/404'),
    ]);
    const response = await appOver(dir).request('/api/schema');
    expect(response.status).toBe(200);
    const body = (await response.json()) as { fixedPages: string[] };
    expect(body.fixedPages).toEqual([
      '/',
      '/Zeta',
      '/about',
      '/alpha',
      '/blog/404-tips',
      '/contact',
    ]);
  });

  it("answers the site's live address when the build has one", async () => {
    const identity = await readFile(
      join(FIXTURE_BUNDLE, 'bundle.json'),
      'utf8',
    );
    const dir = await bundleFolder({
      'bundle.json': JSON.stringify({
        ...JSON.parse(identity),
        site: 'https://example.com',
      }),
    });
    const res = await appOver(dir).request('/api/schema');
    expect(await res.json()).toMatchObject({ siteUrl: 'https://example.com' });
  });

  it("answers the site's base when the build has one", async () => {
    const identity = await readFile(
      join(FIXTURE_BUNDLE, 'bundle.json'),
      'utf8',
    );
    const dir = await bundleFolder({
      'bundle.json': JSON.stringify({ ...JSON.parse(identity), base: '/docs' }),
    });
    const response = await appOver(dir).request('/api/schema');
    const body = await response.json();
    expect(schemaAnswerSchema.safeParse(body).success).toBe(true);
    expect(body).toMatchObject({ base: '/docs' });
  });

  it('answers an empty fixedPages list when the site has no fixed page', async () => {
    const dir = await bundleWithRoutes([]);
    const response = await appOver(dir).request('/api/schema');
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(schemaAnswerSchema.safeParse(body).success).toBe(true);
    expect(body).toMatchObject({ fixedPages: [] });
  });
});

describe('GET /api/documents?collection=', () => {
  it('names a document with the contract function, so the editor and the list cannot differ', async () => {
    const app = appOver(FIXTURE_BUNDLE);
    const list = async (collection: string) =>
      (
        (await (
          await app.request(`/api/documents?collection=${collection}`)
        ).json()) as {
          documents: { key: string; title: string }[];
        }
      ).documents;
    const data = await list('data:src/config');
    expect(data.length).toBeGreaterThan(0);
    for (const { key, title } of data)
      expect(title).toBe(documentName(key, undefined));
    const blog = await list('blog');
    expect(blog.slice(0, 3).map(({ key, title }) => [key, title])).toEqual([
      ['blog/-index', documentName('blog/-index', { title: 'Latest news' })],
      [
        'blog/blog-1',
        documentName('blog/blog-1', {
          title: 'What you need to know about Photography',
        }),
      ],
      [
        'blog/blog-2',
        documentName('blog/blog-2', {
          title: 'How to make toys from old Olarpaper',
        }),
      ],
    ]);
  });

  it('lists the documents of a collection with their revisions', async () => {
    const response = await appOver(FIXTURE_BUNDLE).request(
      '/api/documents?collection=blog',
    );
    expect(await response.json()).toEqual({
      documents: [
        {
          key: 'blog/-index',
          file: 'src/content/blog/-index.md',
          revision: 'f951b0d3d5a329e9',
          format: 'md',
          editable: true,
          buildTime: false,
          title: 'Latest news',
        },
        {
          key: 'blog/blog-1',
          file: 'src/content/blog/blog-1.md',
          revision: 'f0a7b71033203392',
          format: 'md',
          editable: true,
          buildTime: false,
          title: 'What you need to know about Photography',
        },
        {
          key: 'blog/blog-2',
          file: 'src/content/blog/blog-2.md',
          revision: '7aea0085ca521e1e',
          format: 'md',
          editable: true,
          buildTime: false,
          title: 'How to make toys from old Olarpaper',
        },
        {
          key: 'blog/blog-3',
          file: 'src/content/blog/blog-3.md',
          revision: 'df5d163626342f30',
          format: 'md',
          editable: true,
          buildTime: false,
          title: 'What you need to know about Photography',
        },
        {
          key: 'blog/blog-4',
          file: 'src/content/blog/blog-4.md',
          revision: '841030777fedd3d2',
          format: 'md',
          editable: true,
          buildTime: false,
          title: 'How to make toys from old Olarpaper',
        },
        {
          key: 'blog/blog-5',
          file: 'src/content/blog/blog-5.md',
          revision: '72ba33c895eafa59',
          format: 'md',
          editable: true,
          buildTime: false,
          title: 'Adversus is a web-based dialer and practical CRM solution',
        },
      ],
    });
  });

  it('answers editable false for a document that is not editable', async () => {
    const response = await appOver(FIXTURE_BUNDLE).request(
      '/api/documents?collection=fixtures',
    );
    expect(await response.json()).toEqual({
      documents: [
        {
          key: 'fixtures/define-vars',
          file: 'src/content/fixtures/define-vars.json',
          revision: '9ef732885ca3cc6a',
          format: 'json',
          editable: false,
          buildTime: false,
          title: 'Define vars',
        },
      ],
    });
  });

  it('leaves out the entry key of a file() entry, and keeps its own file', async () => {
    const response = await appOver(FIXTURE_BUNDLE).request(
      '/api/documents?collection=stats',
    );
    expect(await response.json()).toEqual({
      documents: [
        {
          key: 'stats/editors',
          file: 'src/content/stats.yaml',
          revision: 'b877e991d4201f6c',
          format: 'yaml',
          editable: true,
          buildTime: false,
          // No title or name: the first string field of the entry, its id.
          title: 'editors',
        },
        {
          key: 'stats/sites',
          file: 'src/content/stats.yaml',
          revision: 'f60a1c3cab76660a',
          format: 'yaml',
          editable: true,
          buildTime: false,
          title: 'sites',
        },
        {
          key: 'stats/uptime',
          file: 'src/content/stats.yaml',
          revision: '26f950f0c2fd32c5',
          format: 'yaml',
          editable: true,
          buildTime: false,
          title: 'uptime',
        },
      ],
    });
  });

  it('shows the build-time flags, and a document with no file', async () => {
    const dir = await bundleFolder({
      'documents.json': JSON.stringify([
        {
          key: 'blog/a',
          format: 'md',
          buildTime: true,
          buildTimeFields: ['*'],
          revision: '0123456789abcdef',
        },
        {
          key: 'blog/b',
          format: 'other',
          buildTime: false,
          editable: false,
          revision: 'fedcba9876543210',
        },
      ]),
    });
    const response = await appOver(dir).request(
      '/api/documents?collection=blog',
    );
    expect(await response.json()).toEqual({
      documents: [
        {
          key: 'blog/a',
          revision: null,
          format: 'md',
          editable: true,
          buildTime: true,
          buildTimeFields: ['*'],
          title: 'A',
          error: true,
        },
        {
          key: 'blog/b',
          revision: null,
          format: 'other',
          editable: false,
          buildTime: false,
          title: 'B',
          error: true,
        },
      ],
    });
  });

  it('answers an empty list for a collection with no documents in documents.json', async () => {
    const dir = await bundleWith([]);
    const response = await appOver(dir).request(
      '/api/documents?collection=pricing',
    );
    expect(response.status).toBe(200);
    const body: unknown = await response.json();
    expect(documentListAnswerSchema.safeParse(body).success).toBe(true);
    expect(body).toEqual({ documents: [] });
  });

  it('finds a collection named __proto__ as an ordinary key', async () => {
    const dir = await bundleFolder({
      'schema.json': '{"__proto__":{}}',
      'documents.json':
        '[{"key":"__proto__/a","format":"md","buildTime":false,"revision":"0123456789abcdef"}]',
    });
    const response = await appOver(dir).request(
      '/api/documents?collection=__proto__',
    );
    expect(await response.json()).toEqual({
      documents: [
        {
          key: '__proto__/a',
          revision: null,
          format: 'md',
          editable: true,
          buildTime: false,
          title: 'A',
          error: true,
        },
      ],
    });
  });

  it('leaves out a document whose key has no slash, even under a collection of that name', async () => {
    const dir = await bundleFolder({
      'schema.json': '{"loose":{}}',
      'documents.json':
        '[{"key":"loose","format":"md","buildTime":false,"revision":"0123456789abcdef"}]',
    });
    const response = await appOver(dir).request(
      '/api/documents?collection=loose',
    );
    expect(await response.json()).toEqual({ documents: [] });
  });

  it.each(['constructor', 'toString', '__proto__'])(
    'answers 404 for "%s" when schema.json has no such collection',
    async (collection) => {
      const response = await appOver(FIXTURE_BUNDLE).request(
        `/api/documents?collection=${collection}`,
      );
      expect(response.status).toBe(404);
      expect(await response.json()).toEqual({
        error: 'unknown-collection',
        message: `The bundle has no collection "${collection}".`,
      });
    },
  );
});

describe('GET /api/documents?collection= of a data folder', () => {
  it('lists a Windows-style data key under its folder and names it by its file name made readable', async () => {
    const dir = await bundleWith([
      record({
        key: 'data:src\\windows\\file.json',
        file: 'src\\windows\\file.json',
        format: 'json',
      }),
    ]);
    const app = appOver(dir);
    const body = (await (
      await app.request('/api/documents?collection=data:src/windows')
    ).json()) as { documents: { key: string; title: string }[] };
    expect(body.documents.map((d) => [d.key, d.title])).toEqual([
      ['data:src\\windows\\file.json', 'File'],
    ]);
    const schema = (await (await app.request('/api/schema')).json()) as {
      dataCollections: string[];
    };
    expect(schema.dataCollections).toEqual(['data:src/windows']);
  });

  it('lists the data documents of a folder, each named by its file name made readable', async () => {
    const response = await appOver(FIXTURE_BUNDLE).request(
      '/api/documents?collection=data:src/config',
    );
    expect(response.status).toBe(200);
    const body: unknown = await response.json();
    expect(documentListAnswerSchema.safeParse(body).success).toBe(true);
    expect(body).toEqual({
      documents: [
        {
          key: 'data:src/config/config.json',
          file: 'src/config/config.json',
          revision: '7c45dcb03b8738b2',
          format: 'json',
          editable: true,
          buildTime: true,
          buildTimeFields: [
            'site.base_url',
            'site.base_path',
            'site.trailing_slash',
          ],
          title: 'Config',
        },
        {
          key: 'data:src/config/menu.json',
          file: 'src/config/menu.json',
          revision: '79bcea37dbe0c11f',
          format: 'json',
          editable: true,
          buildTime: false,
          title: 'Menu',
        },
        {
          key: 'data:src/config/social.json',
          file: 'src/config/social.json',
          revision: 'e9efc478e2cfc213',
          format: 'json',
          editable: true,
          buildTime: false,
          title: 'Social',
        },
        {
          key: 'data:src/config/theme.json',
          file: 'src/config/theme.json',
          revision: '70df3841b1c2ea25',
          format: 'json',
          editable: true,
          buildTime: true,
          buildTimeFields: ['*'],
          title: 'Theme',
        },
      ],
    });
  });

  it.each(['data:src', 'data:src/config/nested', 'data:nope'])(
    'answers 404 unknown-collection for "%s", a data folder with no documents',
    async (collection) => {
      const response = await appOver(FIXTURE_BUNDLE).request(
        `/api/documents?collection=${collection}`,
      );
      expect(response.status).toBe(404);
      expect(await response.json()).toEqual({
        error: 'unknown-collection',
        message: `The bundle has no collection "${collection}".`,
      });
    },
  );

  it('lists a folder without its subfolders, and leaves a schema collection as it is', async () => {
    const dir = await bundleWith([
      record({
        key: 'data:src/config/menu.json',
        file: 'src/config/menu.json',
        format: 'json',
      }),
      record({
        key: 'data:src/config/deep/other.json',
        file: 'src/config/deep/other.json',
        format: 'json',
      }),
      record({
        key: 'data:src/root.json',
        file: 'src/root.json',
        format: 'json',
      }),
      record({
        key: 'blog/a',
        file: 'src/content/blog/blog-1.md',
        format: 'md',
      }),
    ]);
    const app = appOver(dir, await tempWorkingCopy({}));
    const listOf = async (collection: string): Promise<unknown> =>
      (await app.request(`/api/documents?collection=${collection}`)).json();
    expect(await listOf('data:src/config')).toEqual({
      documents: [
        {
          key: 'data:src/config/menu.json',
          file: 'src/config/menu.json',
          revision: null,
          format: 'json',
          editable: true,
          buildTime: false,
          title: 'Menu',
          error: true,
        },
      ],
    });
    expect(await listOf('data:src')).toEqual({
      documents: [
        {
          key: 'data:src/root.json',
          file: 'src/root.json',
          revision: null,
          format: 'json',
          editable: true,
          buildTime: false,
          title: 'Root',
          error: true,
        },
      ],
    });
    expect(await listOf('blog')).toEqual({
      documents: [
        {
          key: 'blog/a',
          file: 'src/content/blog/blog-1.md',
          revision: null,
          format: 'md',
          editable: true,
          buildTime: false,
          title: 'A',
          error: true,
        },
      ],
    });
  });
});

describe('GET /api/documents query rules', () => {
  it('answers 400 when neither collection nor key is given', async () => {
    const response = await appOver(FIXTURE_BUNDLE).request('/api/documents');
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({
      error: 'missing-query',
      message: 'Give a collection or a key.',
    });
  });

  it('lets key win over collection', async () => {
    const response = await appOver(FIXTURE_BUNDLE).request(
      '/api/documents?collection=blog&key=fixtures/define-vars',
    );
    expect(response.status).toBe(200);
    expect((await response.json()).key).toBe('fixtures/define-vars');
  });
});

describe('GET /api/documents?key=', () => {
  it('answers an editable JSON document with its value, revision and build-time flags', async () => {
    const text = '{"color":"teal"}';
    const dir = await bundleWith([
      record({
        key: 'config/theme',
        file: 'src/config/theme.json',
        format: 'json',
        buildTime: true,
        buildTimeFields: ['*'],
      }),
    ]);
    const root = await tempWorkingCopy({ 'src/config/theme.json': text });
    const response = await appOver(dir, root).request(
      '/api/documents?key=config/theme',
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      key: 'config/theme',
      file: 'src/config/theme.json',
      revision: revisionOf(text),
      format: 'json',
      editable: true,
      buildTime: true,
      buildTimeFields: ['*'],
      value: { color: 'teal' },
    });
  });

  it('answers Markdown with its data and body', async () => {
    const text = '---\ntitle: Hi\n---\nBody\n';
    const dir = await bundleWith([
      record({ key: 'blog/post', file: 'src/post.md', format: 'md' }),
    ]);
    const root = await tempWorkingCopy({ 'src/post.md': text });
    expect(
      await (
        await appOver(dir, root).request('/api/documents?key=blog/post')
      ).json(),
    ).toEqual({
      key: 'blog/post',
      file: 'src/post.md',
      revision: revisionOf(text),
      format: 'md',
      editable: true,
      buildTime: false,
      value: { data: { title: 'Hi' }, body: 'Body\n' },
    });
  });

  it('answers a file() entry with its raw entry, id included, and not its entry key', async () => {
    const text = '[{"id":"p1","name":"Rex"}]';
    const dir = await bundleWith([
      record({
        key: 'pets/p1',
        file: 'src/pets.json',
        format: 'json',
        entryKey: 'p1',
      }),
    ]);
    const root = await tempWorkingCopy({ 'src/pets.json': text });
    expect(
      await (
        await appOver(dir, root).request('/api/documents?key=pets/p1')
      ).json(),
    ).toEqual({
      key: 'pets/p1',
      file: 'src/pets.json',
      revision: revisionOfEntry({ name: 'Rex' }),
      format: 'json',
      editable: true,
      buildTime: false,
      value: { id: 'p1', name: 'Rex' },
    });
  });

  it('answers a read-only document with its flags and no value', async () => {
    const response = await appOver(FIXTURE_BUNDLE).request(
      '/api/documents?key=fixtures/define-vars',
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      key: 'fixtures/define-vars',
      file: 'src/content/fixtures/define-vars.json',
      revision: '9ef732885ca3cc6a',
      format: 'json',
      editable: false,
      buildTime: false,
    });
  });

  it('finds a document that a save created, and answers 404 for a key that nothing made', async () => {
    const text = '{"name":"New"}';
    const root = await tempWorkingCopy({
      'src/content/authors/new-one.json': text,
    });
    const repo: Repo = {
      warmAt: () => Promise.resolve(),
      changedPaths: async () => [
        { path: 'src/content/authors/new-one.json', status: 'created' },
      ],
      committedFiles: async () => new Set<string>(),
      mergeBase: async () => 'base',
      revParse: () => Promise.reject(new Error('revParse is not used here')),
      showAtBytes: async () => null,
      askedSince: async () => new Map(),
      overwrittenSince: async () => new Map(),
      fetchOrigin: () =>
        Promise.reject(new Error('fetchOrigin is not used here')),
      changesetReader: () =>
        Promise.reject(new Error('changesetReader is not used here')),
      locked: () => Promise.reject(new Error('GET takes no lock')),
      showAt: () => Promise.reject(new Error('GET reads no text')),
    };
    const app = createTestApp({
      ...fakeAppDeps(),
      bundle: createBundleStore(directoryBundleSource(FIXTURE_BUNDLE)),
      workingCopy: root,
      repo,
    });
    const created = await app.request('/api/documents?key=authors/new-one');
    expect(created.status).toBe(200);
    expect(await created.json()).toEqual({
      key: 'authors/new-one',
      file: 'src/content/authors/new-one.json',
      revision: revisionOf(text),
      format: 'json',
      editable: true,
      buildTime: false,
      value: { name: 'New' },
    });
    const missing = await app.request('/api/documents?key=authors/nobody');
    expect(missing.status).toBe(404);
    expect(await missing.json()).toEqual({
      error: 'unknown-document',
      message: 'The bundle has no document "authors/nobody".',
    });
  });

  it('answers 500 changes-unavailable, not 404, when the changes of an unknown key cannot be read', async () => {
    const root = await tempWorkingCopy({});
    const repo: Repo = {
      warmAt: () => Promise.resolve(),
      changedPaths: () =>
        Promise.reject(
          new GitError('failed', 'git diff --name-status failed (exit 128)'),
        ),
      committedFiles: async () => new Set<string>(),
      mergeBase: async () => 'base',
      revParse: () => Promise.reject(new Error('revParse is not used here')),
      showAtBytes: async () => null,
      askedSince: async () => new Map(),
      overwrittenSince: async () => new Map(),
      fetchOrigin: () =>
        Promise.reject(new Error('fetchOrigin is not used here')),
      changesetReader: () =>
        Promise.reject(new Error('changesetReader is not used here')),
      locked: () => Promise.reject(new Error('GET takes no lock')),
      showAt: () => Promise.reject(new Error('GET reads no text')),
    };
    const app = createTestApp({
      ...fakeAppDeps(),
      bundle: createBundleStore(directoryBundleSource(FIXTURE_BUNDLE)),
      workingCopy: root,
      repo,
    });
    const response = await app.request('/api/documents?key=authors/nobody');
    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({
      error: 'changes-unavailable',
      message: 'git diff --name-status failed (exit 128)',
    });
  });

  it('answers 500 as an unhandled error, not changes-unavailable and not 404, when the changes of an unknown key fail for another reason', async () => {
    const logged = vi.spyOn(logger, 'error').mockImplementation(() => {});
    try {
      const root = await tempWorkingCopy({});
      const repo: Repo = {
        warmAt: () => Promise.resolve(),
        changedPaths: () => Promise.reject(new Error('boom')),
        committedFiles: async () => new Set<string>(),
        mergeBase: async () => 'base',
        revParse: () => Promise.reject(new Error('revParse is not used here')),
        showAtBytes: async () => null,
        askedSince: async () => new Map(),
        overwrittenSince: async () => new Map(),
        fetchOrigin: () =>
          Promise.reject(new Error('fetchOrigin is not used here')),
        changesetReader: () =>
          Promise.reject(new Error('changesetReader is not used here')),
        locked: () => Promise.reject(new Error('GET takes no lock')),
        showAt: () => Promise.reject(new Error('GET reads no text')),
      };
      const app = createTestApp({
        ...fakeAppDeps(),
        bundle: createBundleStore(directoryBundleSource(FIXTURE_BUNDLE)),
        workingCopy: root,
        repo,
      });
      const response = await app.request('/api/documents?key=authors/nobody');
      expect(response.status).toBe(500);
      expect(await response.json()).toStrictEqual({ error: 'internal_error' });
    } finally {
      logged.mockRestore();
    }
  });

  it('answers 404 unknown-document for a key the bundle does not have', async () => {
    const response = await appOver(FIXTURE_BUNDLE).request(
      '/api/documents?key=blog/nope',
    );
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({
      error: 'unknown-document',
      message: 'The bundle has no document "blog/nope".',
    });
  });

  it.each(['__proto__', 'constructor', 'toString', 'hasOwnProperty', ''])(
    'answers 404 unknown-document for the key "%s", which is not a document',
    async (key) => {
      const response = await appOver(FIXTURE_BUNDLE).request(
        `/api/documents?key=${encodeURIComponent(key)}`,
      );
      expect(response.status).toBe(404);
      expect(await response.json()).toEqual({
        error: 'unknown-document',
        message: `The bundle has no document "${key}".`,
      });
    },
  );

  it('takes a key with slashes whole', async () => {
    const text = '---\ntitle: Deep\n---\n';
    const dir = await bundleWith([
      record({ key: 'blog/nested/post-1', file: 'src/post.md', format: 'md' }),
    ]);
    const root = await tempWorkingCopy({ 'src/post.md': text });
    const body = await (
      await appOver(dir, root).request(
        `/api/documents?key=${encodeURIComponent('blog/nested/post-1')}`,
      )
    ).json();
    expect(body).toEqual({
      key: 'blog/nested/post-1',
      file: 'src/post.md',
      revision: revisionOf(text),
      format: 'md',
      editable: true,
      buildTime: false,
      value: { data: { title: 'Deep' }, body: '' },
    });
  });

  it('answers 404 document-missing when the file of the document is gone', async () => {
    const root = await sampleWorkingCopy({
      'src/content/blog/blog-1.md': null,
    });
    const response = await appOver(FIXTURE_BUNDLE, root).request(
      '/api/documents?key=blog/blog-1',
    );
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({
      error: 'document-missing',
      message: 'Document "blog/blog-1" is missing from the working copy.',
    });
  });

  it('answers 404 document-missing when the entry is not in its shared file', async () => {
    const dir = await bundleWith([
      record({
        key: 'pets/p9',
        file: 'src/pets.json',
        format: 'json',
        entryKey: 'p9',
      }),
    ]);
    const root = await tempWorkingCopy({ 'src/pets.json': '[{"id":"p1"}]' });
    const response = await appOver(dir, root).request(
      '/api/documents?key=pets/p9',
    );
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({
      error: 'document-missing',
      message: 'Document "pets/p9" is missing from the working copy.',
    });
  });

  it('answers 200 with editable false, the error and no value when a Markdown file has TOML frontmatter', async () => {
    const text = '+++\ntitle = "x"\n+++\nBody\n';
    const root = await sampleWorkingCopy({
      'src/content/blog/blog-1.md': text,
    });
    const response = await appOver(FIXTURE_BUNDLE, root).request(
      '/api/documents?key=blog/blog-1',
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      key: 'blog/blog-1',
      file: 'src/content/blog/blog-1.md',
      revision: revisionOf(text),
      format: 'md',
      editable: false,
      buildTime: false,
      error: {
        code: 'parse-error',
        message:
          'TOML frontmatter (+++) is not supported: the document is read-only',
      },
    });
  });

  it('gives the position of a JSON error, and keeps the revision of the bytes', async () => {
    const text = '{\n  "a": 1,,\n}';
    const root = await sampleWorkingCopy({ 'src/config/theme.json': text });
    const response = await appOver(FIXTURE_BUNDLE, root).request(
      `/api/documents?key=${encodeURIComponent('data:src/config/theme.json')}`,
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      key: 'data:src/config/theme.json',
      file: 'src/config/theme.json',
      revision: revisionOf(text),
      format: 'json',
      editable: false,
      buildTime: true,
      buildTimeFields: ['*'],
      error: {
        code: 'parse-error',
        message: 'Invalid JSON at line 2, column 10: PropertyNameExpected',
        line: 2,
        column: 10,
      },
    });
  });

  it('answers a file() entry of a shared file that does not parse with a null revision and the error', async () => {
    const root = await sampleWorkingCopy({
      'src/content/testimonials.json': '[',
    });
    const response = await appOver(FIXTURE_BUNDLE, root).request(
      '/api/documents?key=testimonials/t-ana',
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      key: 'testimonials/t-ana',
      file: 'src/content/testimonials.json',
      revision: null,
      format: 'json',
      editable: false,
      buildTime: false,
      error: {
        code: 'parse-error',
        message: 'Invalid JSON at line 1, column 2: CloseBracketExpected',
        line: 1,
        column: 2,
      },
    });
  });

  it('answers the revision the fixture has for every document, with the fixture source files as the working copy', async () => {
    const expected = await fixtureRevisions();
    const app = appOver(FIXTURE_BUNDLE);
    const answers = await Promise.all(
      expected.map(async ([key]) => {
        const response = await app.request(
          `/api/documents?key=${encodeURIComponent(key)}`,
        );
        const body = (await response.json()) as { revision: string | null };
        return [key, body.revision];
      }),
    );
    expect(answers).toEqual(expected);
  });

  it('gives the same revisions in a collection list as the key route does', async () => {
    const expected = await fixtureRevisions();
    for (const collection of [
      'authors',
      'blog',
      'fixtures',
      'stats',
      'testimonials',
    ]) {
      const response = await appOver(FIXTURE_BUNDLE).request(
        `/api/documents?collection=${collection}`,
      );
      const body = (await response.json()) as {
        documents: { key: string; revision: string | null }[];
      };
      expect(
        body.documents.map(({ key, revision }) => [key, revision]),
      ).toEqual(expected.filter(([key]) => key.startsWith(`${collection}/`)));
    }
  });
});

describe('GET /api/documents?collection= reads the working copy', () => {
  it('takes the display name from title or name, only from a string, and names a read-only document by its id', async () => {
    const files = {
      'src/a.md': '---\ntitle: Alpha\n---\nx\n',
      'src/b.json': '{"title":5,"name":"Beta"}',
      'src/c.json': '{"title":"Gamma"}',
    };
    const dir = await bundleWith([
      record({ key: 'pages/a', file: 'src/a.md', format: 'md' }),
      record({ key: 'pages/b', file: 'src/b.json', format: 'json' }),
      record({
        key: 'pages/c',
        file: 'src/c.json',
        format: 'json',
        editable: false,
      }),
    ]);
    const root = await tempWorkingCopy(files);
    const response = await appOver(dir, root).request(
      '/api/documents?collection=pages',
    );
    const [a, b, c] = [
      files['src/a.md'],
      files['src/b.json'],
      files['src/c.json'],
    ];
    expect(await response.json()).toEqual({
      documents: [
        {
          key: 'pages/a',
          file: 'src/a.md',
          revision: revisionOf(a),
          format: 'md',
          editable: true,
          buildTime: false,
          title: 'Alpha',
        },
        {
          key: 'pages/b',
          file: 'src/b.json',
          revision: revisionOf(b),
          format: 'json',
          editable: true,
          buildTime: false,
          title: 'Beta',
        },
        {
          key: 'pages/c',
          file: 'src/c.json',
          revision: revisionOf(c),
          format: 'json',
          editable: false,
          buildTime: false,
          title: 'C',
        },
      ],
    });
  });

  it('takes an MDX name from its data, and names a document with no string name by its id, also for a null value', async () => {
    const files = {
      'src/d.mdx': '---\ntitle: Delta\n---\nx\n',
      'src/e.json': '{"name":5}',
      'src/f.json': 'null',
    };
    const dir = await bundleWith([
      record({ key: 'pages/d', file: 'src/d.mdx', format: 'mdx' }),
      record({ key: 'pages/e', file: 'src/e.json', format: 'json' }),
      record({ key: 'pages/f', file: 'src/f.json', format: 'json' }),
    ]);
    const root = await tempWorkingCopy(files);
    const response = await appOver(dir, root).request(
      '/api/documents?collection=pages',
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      documents: [
        {
          key: 'pages/d',
          file: 'src/d.mdx',
          revision: revisionOf(files['src/d.mdx']),
          format: 'mdx',
          editable: true,
          buildTime: false,
          title: 'Delta',
        },
        {
          key: 'pages/e',
          file: 'src/e.json',
          revision: revisionOf(files['src/e.json']),
          format: 'json',
          editable: true,
          buildTime: false,
          title: 'E',
        },
        {
          key: 'pages/f',
          file: 'src/f.json',
          revision: revisionOf(files['src/f.json']),
          format: 'json',
          editable: true,
          buildTime: false,
          title: 'F',
        },
      ],
    });
  });

  it('names an index document by the label of its collection, else by its slug, and any other id by its last segment as words', async () => {
    const files = {
      'src/home.json': '{"count":1}',
      'src/idx.json': '{}',
      'src/post.json': '{}',
    };
    const dir = await bundleWith([
      record({ key: 'homepage/-index', file: 'src/home.json', format: 'json' }),
      record({ key: 'homepage/blog-1', file: 'src/post.json', format: 'json' }),
      record({ key: 'blog/index', file: 'src/idx.json', format: 'json' }),
    ]);
    const root = await tempWorkingCopy(files);
    const titlesOf = async (
      collections: Record<string, { label?: string }>,
      collection: string,
    ) => {
      const app = createTestApp({
        ...fakeAppDeps(),
        bundle: createBundleStore(directoryBundleSource(dir)),
        workingCopy: root,
        collections,
      });
      const body = (await (
        await app.request(`/api/documents?collection=${collection}`)
      ).json()) as { documents: { key: string; title: string }[] };
      return body.documents.map((doc) => [doc.key, doc.title]);
    };
    expect(await titlesOf({}, 'homepage')).toEqual([
      ['homepage/-index', 'Homepage'],
      ['homepage/blog-1', 'Blog 1'],
    ]);
    expect(
      await titlesOf({ homepage: { label: 'Home page' } }, 'homepage'),
    ).toEqual([
      ['homepage/-index', 'Home page'],
      ['homepage/blog-1', 'Blog 1'],
    ]);
    expect(
      await titlesOf({ homepage: { label: 'Home page' } }, 'blog'),
    ).toEqual([['blog/index', 'Blog']]);
    // The list and the editor read the same rule: the title is what the contract function answers for the key.
    for (const [key, title] of await titlesOf({}, 'homepage'))
      expect(title).toBe(documentName(key as string, undefined));
  });

  it('lists a document whose file does not parse with its id as the name and the error flag, and the other documents as they are', async () => {
    const text = '+++\ntitle = "x"\n+++\nBody\n';
    const root = await sampleWorkingCopy({
      'src/content/blog/blog-1.md': text,
    });
    const dir = await bundleWith([
      record({
        key: 'blog/blog-1',
        file: 'src/content/blog/blog-1.md',
        format: 'md',
      }),
    ]);
    const response = await appOver(dir, root).request(
      '/api/documents?collection=blog',
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      documents: [
        {
          key: 'blog/blog-1',
          file: 'src/content/blog/blog-1.md',
          revision: revisionOf(text),
          format: 'md',
          editable: true,
          buildTime: false,
          title: 'Blog 1',
          error: true,
        },
      ],
    });
  });

  it('lists the entries of a broken shared file with a null revision and the error flag', async () => {
    const root = await sampleWorkingCopy({
      'src/content/testimonials.json': '[',
    });
    const dir = await bundleWith([
      record({
        key: 'testimonials/t-ana',
        file: 'src/content/testimonials.json',
        format: 'json',
        entryKey: 't-ana',
      }),
    ]);
    const response = await appOver(dir, root).request(
      '/api/documents?collection=testimonials',
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      documents: [
        {
          key: 'testimonials/t-ana',
          file: 'src/content/testimonials.json',
          revision: null,
          format: 'json',
          editable: true,
          buildTime: false,
          title: 'T ana',
          error: true,
        },
      ],
    });
  });

  it('lists a missing file and a missing entry with a null revision and the error flag', async () => {
    const dir = await bundleWith([
      record({ key: 'pages/gone', file: 'src/gone.json', format: 'json' }),
      record({
        key: 'pages/nope',
        file: 'src/shared.json',
        format: 'json',
        entryKey: 'nope',
      }),
    ]);
    const root = await tempWorkingCopy({
      'src/shared.json': '[{"id":"here","name":"X"}]',
    });
    const response = await appOver(dir, root).request(
      '/api/documents?collection=pages',
    );
    expect(await response.json()).toEqual({
      documents: [
        {
          key: 'pages/gone',
          file: 'src/gone.json',
          revision: null,
          format: 'json',
          editable: true,
          buildTime: false,
          title: 'Gone',
          error: true,
        },
        {
          key: 'pages/nope',
          file: 'src/shared.json',
          revision: null,
          format: 'json',
          editable: true,
          buildTime: false,
          title: 'Nope',
          error: true,
        },
      ],
    });
  });
});

describe('GET /api/documents?collection= with the changes of a save', () => {
  /** A repo whose changed paths are `changed`, and whose merge base holds the files of `base` (path to text). The list reads only these. */
  const changesRepo = (
    changed: ChangedPath[],
    base: Record<string, string> = {},
  ): Repo => ({
    warmAt: () => Promise.resolve(),
    changedPaths: async () => changed,
    committedFiles: async () => new Set<string>(),
    mergeBase: async () => 'base',
    revParse: () => Promise.reject(new Error('revParse is not used here')),
    showAtBytes: async (_ref, path) => {
      const text = base[path];
      return text === undefined ? null : Buffer.from(text);
    },
    askedSince: async () => new Map(),
    overwrittenSince: async () => new Map(),
    fetchOrigin: () =>
      Promise.reject(new Error('fetchOrigin is not used here')),
    changesetReader: () =>
      Promise.reject(new Error('changesetReader is not used here')),
    locked: () => Promise.reject(new Error('GET takes no lock')),
    showAt: () => Promise.reject(new Error('GET reads no text')),
  });

  const appWithRepo = (dir: string, root: string, repo: Repo) =>
    createTestApp({
      ...fakeAppDeps(),
      bundle: createBundleStore(directoryBundleSource(dir)),
      workingCopy: root,
      repo,
    });

  it('lists a document a save created after the bundle documents of its collection, and not the documents of another', async () => {
    const existing = '{"name":"Ana"}';
    const created = '{"name":"New"}';
    const post = '---\ntitle: Post\n---\n';
    const dir = await bundleWith([
      record({
        key: 'authors/ana',
        file: 'src/content/authors/ana.json',
        format: 'json',
      }),
    ]);
    const root = await tempWorkingCopy({
      'src/content/authors/ana.json': existing,
      'src/content/authors/new-one.json': created,
      'src/content/blog/new-post.md': post,
    });
    const repo = changesRepo([
      { path: 'src/content/authors/new-one.json', status: 'created' },
      { path: 'src/content/blog/new-post.md', status: 'created' },
    ]);
    const app = appWithRepo(dir, root, repo);
    expect(
      await (await app.request('/api/documents?collection=authors')).json(),
    ).toEqual({
      documents: [
        {
          key: 'authors/ana',
          file: 'src/content/authors/ana.json',
          revision: revisionOf(existing),
          format: 'json',
          editable: true,
          buildTime: false,
          title: 'Ana',
        },
        {
          key: 'authors/new-one',
          file: 'src/content/authors/new-one.json',
          revision: revisionOf(created),
          format: 'json',
          editable: true,
          buildTime: false,
          title: 'New',
        },
      ],
    });
    expect(
      await (await app.request('/api/documents?collection=blog')).json(),
    ).toEqual({
      documents: [
        {
          key: 'blog/new-post',
          file: 'src/content/blog/new-post.md',
          revision: revisionOf(post),
          format: 'md',
          editable: true,
          buildTime: false,
          title: 'Post',
        },
      ],
    });
  });

  it('leaves out a document a save deleted, and keeps the other documents of its collection', async () => {
    const dir = await bundleWith([
      record({
        key: 'authors/ana',
        file: 'src/content/authors/ana.json',
        format: 'json',
      }),
      record({
        key: 'authors/kofi',
        file: 'src/content/authors/kofi.json',
        format: 'json',
      }),
    ]);
    const kofi = '{"name":"Kofi"}';
    const root = await tempWorkingCopy({
      'src/content/authors/kofi.json': kofi,
    });
    const repo = changesRepo(
      [{ path: 'src/content/authors/ana.json', status: 'deleted' }],
      { 'src/content/authors/ana.json': '{"name":"Ana"}' },
    );
    const response = await appWithRepo(dir, root, repo).request(
      '/api/documents?collection=authors',
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      documents: [
        {
          key: 'authors/kofi',
          file: 'src/content/authors/kofi.json',
          revision: revisionOf(kofi),
          format: 'json',
          editable: true,
          buildTime: false,
          title: 'Kofi',
        },
      ],
    });
  });

  it('lists one record for two changed files that name the same key, the one the key route finds', async () => {
    const first = '---\nslug: same-post\ntitle: First\n---\n';
    const second = '---\nslug: same-post\ntitle: Second\n---\n';
    const dir = await bundleWith([]);
    const root = await tempWorkingCopy({
      'src/content/blog/first.md': first,
      'src/content/blog/second.md': second,
    });
    const repo = changesRepo([
      { path: 'src/content/blog/first.md', status: 'created' },
      { path: 'src/content/blog/second.md', status: 'created' },
    ]);
    const app = appWithRepo(dir, root, repo);
    expect(
      await (await app.request('/api/documents?collection=blog')).json(),
    ).toEqual({
      documents: [
        {
          key: 'blog/same-post',
          file: 'src/content/blog/first.md',
          revision: revisionOf(first),
          format: 'md',
          editable: true,
          buildTime: false,
          title: 'First',
        },
      ],
    });
    const keyed = await app.request('/api/documents?key=blog/same-post');
    expect(keyed.status).toBe(200);
    expect(await keyed.json()).toMatchObject({
      file: 'src/content/blog/first.md',
      revision: revisionOf(first),
    });
  });

  it('answers 404 unknown-collection before it reads the changes, for a collection the bundle lacks', async () => {
    const dir = await bundleWith([]);
    const root = await tempWorkingCopy({});
    const repo: Repo = {
      ...changesRepo([]),
      changedPaths: () =>
        Promise.reject(
          new GitError('failed', 'git diff --name-status failed (exit 128)'),
        ),
    };
    const app = appWithRepo(dir, root, repo);
    const response = await app.request('/api/documents?collection=nope');
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({
      error: 'unknown-collection',
      message: 'The bundle has no collection "nope".',
    });
  });

  it('lists a Markdown document whose file does not parse by its id, with the error flag', async () => {
    const dir = await bundleWith([
      record({
        key: 'blog/broken',
        file: 'src/content/blog/broken.md',
        format: 'md',
      }),
    ]);
    const root = await tempWorkingCopy({
      'src/content/blog/broken.md': '+++\ntitle = "Broken"\n+++\n',
    });
    const app = appWithRepo(dir, root, changesRepo([]));
    expect(
      await (await app.request('/api/documents?collection=blog')).json(),
    ).toMatchObject({
      documents: [{ key: 'blog/broken', title: 'Broken', error: true }],
    });
  });

  it('answers 500 as an unhandled error, not changes-unavailable, when the changes of the list fail for another reason', async () => {
    const logged = vi.spyOn(logger, 'error').mockImplementation(() => {});
    try {
      const dir = await bundleWith([]);
      const root = await tempWorkingCopy({});
      const repo: Repo = {
        ...changesRepo([]),
        changedPaths: () => Promise.reject(new Error('boom')),
      };
      const app = appWithRepo(dir, root, repo);
      const response = await app.request('/api/documents?collection=blog');
      expect(response.status).toBe(500);
      expect(await response.json()).toStrictEqual({ error: 'internal_error' });
    } finally {
      logged.mockRestore();
    }
  });

  it('answers 500 changes-unavailable when the changes of the save cannot be read', async () => {
    const root = await tempWorkingCopy({});
    const repo: Repo = {
      ...changesRepo([]),
      changedPaths: () =>
        Promise.reject(
          new GitError('failed', 'git diff --name-status failed (exit 128)'),
        ),
    };
    const response = await appWithRepo(FIXTURE_BUNDLE, root, repo).request(
      '/api/documents?collection=authors',
    );
    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({
      error: 'changes-unavailable',
      message: 'git diff --name-status failed (exit 128)',
    });
  });
});

describe('GET /api/documents?collection= and the hidden flag', () => {
  const PAGES_SCHEMA = {
    type: 'object',
    properties: {
      title: { type: 'string' },
      draft: { type: 'boolean' },
      live: { type: 'boolean' },
    },
    required: ['title'],
  };

  /** The list of a `pages` collection of one JSON document, whose text is `text`, under the schema.json entry `entry`. */
  async function listOnePage(
    text: string,
    entry: Record<string, unknown> = {},
    schema: Record<string, unknown> = PAGES_SCHEMA,
  ): Promise<{ documents: Record<string, unknown>[] }> {
    const dir = await bundleFolder({
      'documents.json': JSON.stringify([
        record({ key: 'pages/one', file: 'src/one.json', format: 'json' }),
      ]),
      'schema.json': JSON.stringify({
        pages: { ...entry, schema },
      }),
    });
    const root = await tempWorkingCopy({ 'src/one.json': text });
    const response = await appOver(dir, root).request(
      '/api/documents?collection=pages',
    );
    return (await response.json()) as { documents: Record<string, unknown>[] };
  }

  it('adds hidden to a document whose switch is off', async () => {
    const text = '{"title":"One","draft":true}';
    expect(await listOnePage(text)).toEqual({
      documents: [
        {
          key: 'pages/one',
          file: 'src/one.json',
          revision: revisionOf(text),
          format: 'json',
          editable: true,
          buildTime: false,
          title: 'One',
          hidden: true,
        },
      ],
    });
  });

  it('leaves out hidden for a document whose switch is on', async () => {
    const text = '{"title":"One","draft":false}';
    expect(await listOnePage(text)).toEqual({
      documents: [
        {
          key: 'pages/one',
          file: 'src/one.json',
          revision: revisionOf(text),
          format: 'json',
          editable: true,
          buildTime: false,
          title: 'One',
        },
      ],
    });
  });

  it('leaves out hidden for a document with no value for the field, which reads as shown', async () => {
    const text = '{"title":"One"}';
    expect(await listOnePage(text)).toEqual({
      documents: [
        {
          key: 'pages/one',
          file: 'src/one.json',
          revision: revisionOf(text),
          format: 'json',
          editable: true,
          buildTime: false,
          title: 'One',
        },
      ],
    });
  });

  it('leaves out hidden for a collection where the convention is off', async () => {
    const text = '{"title":"One","draft":true}';
    expect(await listOnePage(text, { visibility: 'none' })).toEqual({
      documents: [
        {
          key: 'pages/one',
          file: 'src/one.json',
          revision: revisionOf(text),
          format: 'json',
          editable: true,
          buildTime: false,
          title: 'One',
        },
      ],
    });
  });

  it('adds hidden to a document with no value for the field when the schema default hides it', async () => {
    const text = '{"title":"One"}';
    const schema = {
      ...PAGES_SCHEMA,
      properties: {
        ...PAGES_SCHEMA.properties,
        draft: { type: 'boolean', default: true },
      },
    };
    expect(await listOnePage(text, {}, schema)).toEqual({
      documents: [
        {
          key: 'pages/one',
          file: 'src/one.json',
          revision: revisionOf(text),
          format: 'json',
          editable: true,
          buildTime: false,
          title: 'One',
          hidden: true,
        },
      ],
    });
  });

  it('leaves out hidden for an always shown collection, even with the hiding value stored', async () => {
    const text = '{"title":"One","draft":true}';
    expect(await listOnePage(text, { visibility: 'always' })).toEqual({
      documents: [
        {
          key: 'pages/one',
          file: 'src/one.json',
          revision: revisionOf(text),
          format: 'json',
          editable: true,
          buildTime: false,
          title: 'One',
        },
      ],
    });
  });

  it('leaves out hidden for a fixed collection, even with the hiding value stored', async () => {
    const text = '{"title":"One","draft":true}';
    expect(await listOnePage(text, { fixed: true })).toEqual({
      documents: [
        {
          key: 'pages/one',
          file: 'src/one.json',
          revision: revisionOf(text),
          format: 'json',
          editable: true,
          buildTime: false,
          title: 'One',
        },
      ],
    });
  });

  it('reads the field and the value that the site config names, not the convention field', async () => {
    const text = '{"title":"One","draft":true,"live":true}';
    expect(
      await listOnePage(text, {
        visibility: { field: 'live', hiddenWhen: false },
      }),
    ).toEqual({
      documents: [
        {
          key: 'pages/one',
          file: 'src/one.json',
          revision: revisionOf(text),
          format: 'json',
          editable: true,
          buildTime: false,
          title: 'One',
        },
      ],
    });
  });
});

describe('errors of the bundle routes', () => {
  it('answers internal_error for an error that is not a BundleError, not bundle-invalid', async () => {
    const app = createTestApp({
      ...fakeAppDeps(),
      bundle: {
        current: async () => {
          throw new Error('disk on fire');
        },
      },
      workingCopy: sample,
    });
    const response = await app.request('/api/schema');
    expect(response.status).toBe(500);
    expect(await response.json()).toStrictEqual({ error: 'internal_error' });
  });

  it.each([
    ['/api/schema'],
    ['/api/documents?collection=blog'],
    ['/api/documents?key=blog/blog-1'],
  ])('answers 503 no-bundle for %s with no bundle.json', async (path) => {
    const dir = await bundleFolder({ 'bundle.json': null });
    const response = await appOver(dir).request(path);
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ error: 'no-bundle' });
  });

  it.each([
    ['/api/schema'],
    ['/api/documents?collection=blog'],
    ['/api/documents?key=blog/blog-1'],
    ['/api/status'],
  ])(
    'answers 500 bundle-invalid for %s when a file is corrupt',
    async (path) => {
      const dir = await bundleFolder({ 'documents.json': '[' });
      const response = await appOver(dir).request(path);
      expect(response.status).toBe(500);
      expect(await response.json()).toEqual({
        error: 'bundle-invalid',
        message: 'documents.json: is not valid JSON',
      });
    },
  );
});

describe("GET /api/documents?key= with the settings file's codes", () => {
  /** A bundle whose settings declare codes, and whose `pages` schema names some of them in its help texts. The document
   *  `pages/home` holds `home`, and `settings/shipping` holds `shipping`. */
  const codesBundle = async (home: string, shipping: string) => {
    const dir = await bundleFolder({
      'documents.json': JSON.stringify([
        record({
          key: 'pages/home',
          file: 'src/pages/home.json',
          format: 'json',
        }),
        record({
          key: 'settings/shipping',
          file: 'src/settings/shipping.json',
          format: 'json',
        }),
      ]),
      'schema.json': JSON.stringify({
        pages: {
          schema: {
            type: 'object',
            properties: {
              note: {
                type: 'string',
                description:
                  'Ship from {store}. Above {threshold} and {threshold}, not {unknown}.',
              },
              city: {
                type: 'string',
                description:
                  'Helps at {city} and {flag}, {ghost}, {constructor}.',
              },
            },
          },
        },
      }),
      'settings.json': JSON.stringify({
        settings: {
          placeholders: {
            threshold: {
              from: 'settings/shipping#rates.threshold',
              label: 'Free from',
            },
            store: { from: 'settings/shipping#name', label: 'Store' },
            city: { from: 'settings/missing#city', label: 'City' },
            flag: { from: 'settings/shipping#enabled', label: 'Flag' },
            unused: { from: 'settings/shipping#name', label: 'Unused' },
          },
        },
        warnings: [],
      }),
    });
    const root = await tempWorkingCopy({
      'src/pages/home.json': home,
      'src/settings/shipping.json': shipping,
    });
    return { dir, root };
  };

  /** A repo whose change list fails, as git does when it cannot run. Nothing else is used by these reads. */
  const repoWhoseGitFails = (): Repo => ({
    warmAt: () => Promise.resolve(),
    changedPaths: () =>
      Promise.reject(
        new GitError('failed', 'git diff --name-status failed (exit 128)'),
      ),
    committedFiles: async () => new Set<string>(),
    mergeBase: async () => 'base',
    revParse: () => Promise.reject(new Error('revParse is not used here')),
    showAtBytes: async () => null,
    askedSince: async () => new Map(),
    overwrittenSince: async () => new Map(),
    fetchOrigin: () =>
      Promise.reject(new Error('fetchOrigin is not used here')),
    changesetReader: () =>
      Promise.reject(new Error('changesetReader is not used here')),
    locked: () => Promise.reject(new Error('GET takes no lock')),
    showAt: () => Promise.reject(new Error('GET reads no text')),
  });

  it('draws each code the help texts name with the saved value of its field, as text, and names no others', async () => {
    const { dir, root } = await codesBundle(
      '{"note":"x"}',
      JSON.stringify({ rates: { threshold: 30 }, name: 'Shop', enabled: true }),
    );
    const body = await (
      await appOver(dir, root).request('/api/documents?key=pages/home')
    ).json();
    expect(body.placeholders).toEqual({
      threshold: { from: 'settings/shipping#rates.threshold', text: '30' },
      store: { from: 'settings/shipping#name', text: 'Shop' },
      city: { from: 'settings/missing#city' },
      flag: { from: 'settings/shipping#enabled' },
    });
  });

  it('cuts a text value at 40 characters', async () => {
    const { dir, root } = await codesBundle(
      '{"note":"x"}',
      JSON.stringify({ name: 'n'.repeat(45) }),
    );
    const body = await (
      await appOver(dir, root).request('/api/documents?key=pages/home')
    ).json();
    expect(body.placeholders.store).toEqual({
      from: 'settings/shipping#name',
      text: 'n'.repeat(40),
    });
  });

  it('leaves a code as written, and still opens the document, when git cannot read its source', async () => {
    const { dir, root } = await codesBundle(
      '{"note":"x"}',
      JSON.stringify({ rates: { threshold: 30 }, name: 'Shop', enabled: true }),
    );
    const response = await createTestApp({
      ...fakeAppDeps(),
      bundle: createBundleStore(directoryBundleSource(dir)),
      workingCopy: root,
      repo: repoWhoseGitFails(),
    }).request('/api/documents?key=pages/home');
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.key).toBe('pages/home');
    expect(body.placeholders.city).toEqual({ from: 'settings/missing#city' });
  });

  it('leaves a code as written, and still opens the document, when its source file cannot be read', async () => {
    const dir = await bundleFolder({
      'documents.json': JSON.stringify([
        record({
          key: 'pages/home',
          file: 'src/pages/home.json',
          format: 'json',
        }),
        record({
          key: 'settings/shipping',
          file: 'src/settings/shipping.json',
          format: 'json',
        }),
      ]),
      'schema.json': JSON.stringify({
        pages: {
          schema: {
            type: 'object',
            properties: {
              note: { type: 'string', description: 'Ship from {store}.' },
            },
          },
        },
      }),
      'settings.json': JSON.stringify({
        settings: {
          placeholders: {
            store: { from: 'settings/shipping#name', label: 'Store' },
          },
        },
        warnings: [],
      }),
    });
    const root = await tempWorkingCopy({ 'src/pages/home.json': '{}' });
    // A folder where the source file should be: reading it fails, and it is not a missing file.
    await mkdir(join(root, 'src/settings/shipping.json'), { recursive: true });
    const body = await (
      await appOver(dir, root).request('/api/documents?key=pages/home')
    ).json();
    expect(body.placeholders).toEqual({
      store: { from: 'settings/shipping#name' },
    });
  });

  it('answers no codes for a document whose help texts name none that the file declares', async () => {
    const dir = await bundleFolder({
      'documents.json': JSON.stringify([
        record({
          key: 'pages/home',
          file: 'src/pages/home.json',
          format: 'json',
        }),
      ]),
      'settings.json': JSON.stringify({
        settings: {
          placeholders: { threshold: { from: 'a/b#c', label: 'C' } },
        },
        warnings: [],
      }),
    });
    const root = await tempWorkingCopy({ 'src/pages/home.json': '{}' });
    const body = await (
      await appOver(dir, root).request('/api/documents?key=pages/home')
    ).json();
    expect(body).not.toHaveProperty('placeholders');
  });
});

describe('the documents, hidden collections and decimal sign of the settings file', () => {
  const settings = () => ({
    'settings.json': JSON.stringify({
      settings: {
        collections: { authors: { hidden: true } },
        documents: {
          'homepage/b': { label: 'Second' },
          'homepage/a': { hidden: true },
        },
        pages: { '/': { label: 'Start' }, '/about': 'homepage/a' },
        decimalSign: ',',
      },
      warnings: [],
    }),
    'documents.json': JSON.stringify([
      record({ key: 'homepage/a', file: 'a.md', format: 'md' }),
      record({ key: 'homepage/b', file: 'b.md', format: 'md' }),
    ]),
  });

  it('carries them to the editor, the documents in their order', async () => {
    const app = appOver(await bundleFolder(settings()));
    const body = schemaAnswerSchema.parse(
      await (await app.request('/api/schema')).json(),
    );
    expect(Object.entries(body.documents ?? {})).toStrictEqual([
      ['homepage/b', { label: 'Second' }],
      ['homepage/a', { hidden: true }],
    ]);
    expect(body.hiddenCollections).toStrictEqual(['authors']);
    expect(body.decimalSign).toBe(',');
    expect(body.pages).toStrictEqual({ '/about': 'homepage/a' });
    expect(body.pageLabels).toStrictEqual({ '/': 'Start' });
  });

  it('gives no written title to a document named by its own text as written', async () => {
    const dir = await bundleFolder(settings());
    const root = await tempWorkingCopy({
      'a.md': '---\ntitle: Own\n---\n',
      'b.md': '---\ntitle: Second\n---\n',
    });
    const body = (await (
      await appOver(dir, root).request('/api/documents?collection=homepage')
    ).json()) as { documents: Array<Record<string, unknown>> };
    expect(body.documents.map((item) => 'writtenTitle' in item)).toStrictEqual([
      false,
      false,
    ]);
  });

  it('names a listed document by its label, and gives its own text only when the name differs from it', async () => {
    const dir = await bundleFolder(settings());
    const root = await tempWorkingCopy({
      'a.md': '---\ntitle: "**Big** news"\n---\n',
      'b.md': '---\ntitle: Own\n---\n',
    });
    const body = (await (
      await appOver(dir, root).request('/api/documents?collection=homepage')
    ).json()) as { documents: Array<Record<string, unknown>> };
    expect(
      body.documents.map(({ key, title, writtenTitle }) => ({
        key,
        title,
        writtenTitle,
      })),
    ).toStrictEqual([
      { key: 'homepage/a', title: 'Big news', writtenTitle: '**Big** news' },
      { key: 'homepage/b', title: 'Second', writtenTitle: 'Own' },
    ]);
  });
});
