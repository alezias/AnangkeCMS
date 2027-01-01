import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type RouteRecord, SettingsError } from 'preview-contract';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { DataStore } from './manifest/documents.ts';
import {
  applySchemaSettings,
  buildTimeFieldsWith,
  hasFieldIn,
  readSiteSettings,
  reloadEnvironmentWith,
  unmatchedNames,
  withSiteLists,
} from './site-settings.ts';

let folder: string;
beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), 'site-settings-'));
});
afterEach(() => {
  rmSync(folder, { recursive: true, force: true });
});

const put = (file: string, text = '{}') => {
  mkdirSync(join(folder, file, '..'), { recursive: true });
  writeFileSync(join(folder, file), text);
};

describe('readSiteSettings', () => {
  it('is undefined for a site without the file', () => {
    expect(readSiteSettings(folder)).toBeUndefined();
  });

  it('reads anangke.json of the site folder', () => {
    put('anangke.json', '{"version":1,"reload":["/a"]}');
    expect(readSiteSettings(folder)).toEqual({
      settings: { reload: ['/a'] },
      warnings: [],
    });
  });

  it('parses the file, never running it', () => {
    put('anangke.json', 'process.exit(1)');
    expect(() => readSiteSettings(folder)).toThrow(SettingsError);
  });

  it('names no path of the machine when the file cannot be read', () => {
    mkdirSync(join(folder, 'anangke.json'));
    expect(() => readSiteSettings(folder)).toThrow(
      new SettingsError('cannot be read (EISDIR)'),
    );
  });
});

describe('withSiteLists', () => {
  it('adds the lists of the file to those of the site config', () => {
    const result = withSiteLists(
      {
        readOnlyCollections: ['a'],
        fixedCollections: ['b'],
        extraLanguages: ['rust'],
        reload: ['/x'],
      },
      {
        collections: {
          c: { readOnly: true, fixed: true },
          d: { readOnly: false, fixed: false },
        },
        extraLanguages: ['go'],
        reload: ['/y'],
      },
    );
    expect(result).toEqual({
      readOnlyCollections: ['a', 'c'],
      readOnlyDocuments: [],
      fixedCollections: ['b', 'c'],
      extraLanguages: ['rust', 'go'],
      warnings: [],
    });
  });

  it('keeps the config lists for a site without settings', () => {
    expect(withSiteLists({ readOnlyCollections: ['a'] }, undefined)).toEqual({
      readOnlyCollections: ['a'],
      readOnlyDocuments: [],
      fixedCollections: [],
      extraLanguages: [],
      warnings: [],
    });
  });

  it('says which settings are in both files, and keeps the config', () => {
    const result = withSiteLists(
      {
        readOnlyCollections: ['a'],
        fixedCollections: ['b'],
        extraLanguages: ['rust'],
        reload: ['/x'],
        body: { c: 'shown' },
        visibility: { d: 'none' },
        uiHints: { 'e.f': { label: 'F' } },
      },
      {
        collections: {
          a: { readOnly: false },
          b: { fixed: true },
          c: { body: 'hidden' },
          d: { visibility: 'always' },
        },
        uiHints: { 'e.f': { label: 'G' } },
        extraLanguages: ['rust'],
        reload: ['/x'],
      },
    );
    const both = (name: string) =>
      `anangke.json: ${name} is also set in the preview site config, which wins`;
    expect(result.warnings).toEqual([
      both('collections.a.readOnly'),
      both('collections.b.fixed'),
      both('collections.c.body'),
      both('collections.d.visibility'),
      both('uiHints["e.f"]'),
      both('extraLanguages "rust"'),
      both('reload "/x"'),
    ]);
    expect(result.readOnlyCollections).toEqual(['a']);
    expect(result.fixedCollections).toEqual(['b']);
    expect(result.extraLanguages).toEqual(['rust']);
  });
});

describe('applySchemaSettings', () => {
  const collections = () => ({
    blog: {
      schema: {
        type: 'object',
        properties: {
          title: { type: 'string' },
          published: { type: 'boolean' },
          blocks: {
            type: 'array',
            items: { type: 'object', properties: { text: {} } },
          },
        },
      },
    },
    faq: { schema: { type: 'object', properties: {} } },
  });

  it('puts the body, visibility and hints of the file on the schema', () => {
    const warnings: string[] = [];
    const result = applySchemaSettings(
      collections(),
      {},
      {
        collections: {
          blog: {
            body: 'hidden',
            visibility: { field: 'published', hiddenWhen: false },
          },
        },
        uiHints: { 'blog.title': { label: 'Name' } },
      },
      warnings,
    );
    expect(result.blog).toMatchObject({
      body: 'hidden',
      visibility: { field: 'published', hiddenWhen: false },
      schema: { properties: { title: { ui: { label: 'Name' } } } },
    });
    expect(warnings).toEqual([]);
  });

  it('leaves what the site config sets', () => {
    const configured = collections();
    const result = applySchemaSettings(
      configured,
      {
        body: { blog: 'shown' },
        visibility: { blog: 'none' },
        uiHints: { 'blog.title': { label: 'Config' } },
      },
      {
        collections: { blog: { body: 'hidden', visibility: 'always' } },
        uiHints: { 'blog.title': { label: 'File' } },
      },
      [],
    );
    expect(result).toEqual(configured);
  });

  it('warns, with the nearest name, on a field that does not match', () => {
    const warnings: string[] = [];
    applySchemaSettings(
      collections(),
      {},
      {
        collections: {
          blog: { visibility: { field: 'publised', hiddenWhen: false } },
          // An unknown collection is reported with the other names.
          blgo: { body: 'hidden', visibility: 'none' },
        },
        uiHints: {
          'blog.titel': { label: 'x' },
          'blog.blocks[].txt': { label: 'x' },
        },
      },
      warnings,
    );
    expect(warnings).toEqual([
      'anangke.json: visibility "blog" names "publised", which is not a top-level boolean field, so it is not applied; the nearest is "published"',
      'anangke.json: ui hint "blog.titel" matches no field, so it is not applied; the nearest is "blog.title"',
      'anangke.json: ui hint "blog.blocks[].txt" matches no field, so it is not applied; the nearest is "blog.blocks[].text"',
    ]);
  });

  it('only warns when a hinted collection has no exported schema', () => {
    const warnings: string[] = [];
    applySchemaSettings(
      { blog: { error: 'no export' } },
      {},
      { uiHints: { 'blog.title': { label: 'x' } } },
      warnings,
    );
    expect(warnings).toEqual([
      'anangke.json: ui hint "blog.title" cannot be checked: the schema of "blog" did not export (no export)',
    ]);
  });
});

describe('buildTimeFieldsWith', () => {
  const scan = () => ({
    buildTimeFiles: ['src/built.json'],
    dataModules: ['src/built.json', 'src/read.json'],
  });

  it('keeps the config when the file has none', () => {
    const configured = { 'data:src/x.json': ['a'] };
    expect(buildTimeFieldsWith(configured, undefined, scan(), folder)).toEqual({
      fields: configured,
      warnings: [],
    });
  });

  it('adds documents, and never narrows one the build already reads', () => {
    put('src/extra.yaml', 'a: 1');
    const result = buildTimeFieldsWith(
      { 'data:src/set.json': ['config'] },
      {
        'blog/post': ['title'],
        'data:src/read.json': ['a'],
        'data:src/extra.yaml': ['a'],
        'data:src/built.json': ['a'],
        'data:src/set.json': ['file'],
      },
      scan(),
      folder,
    );
    expect(result.fields).toEqual({
      'blog/post': ['title'],
      'data:src/read.json': ['a'],
      'data:src/extra.yaml': ['a'],
      'data:src/built.json': ['*'],
      'data:src/set.json': ['config'],
    });
    expect(result.warnings).toEqual([
      'anangke.json: buildTimeFields["data:src/built.json"] is ignored: the build already reads this file, and a settings file cannot narrow which fields need a build',
      'anangke.json: buildTimeFields["data:src/set.json"] is also set in the preview site config, which wins',
    ]);
  });

  it.each([
    'data:src/none.json',
    'data:package.json',
    'data:anangke.json',
    'data:src/../package.json',
    'data:src\\..\\package.json',
    'data:src/code.ts',
    'data:src/folder.json',
  ])('drops %s, which is no data file under src/', (key) => {
    put('package.json');
    put('anangke.json');
    put('src/code.ts', '');
    mkdirSync(join(folder, 'src', 'folder.json'));
    const result = buildTimeFieldsWith({}, { [key]: ['a'] }, scan(), folder);
    expect(result.fields).toEqual({});
    expect(result.warnings).toEqual([
      expect.stringContaining('is not a JSON or YAML file under src/'),
    ]);
  });
});

describe('buildTimeFieldsWith: a data file the system cannot look at', () => {
  // A null byte makes stat throw, with the file's full path in the message, on every system.
  it('drops it, with no path of the machine', () => {
    const result = buildTimeFieldsWith(
      {},
      { 'data:src/a\u0000.json': ['a'] },
      { buildTimeFiles: [], dataModules: [] },
      folder,
    );
    expect(result).toEqual({
      fields: {},
      warnings: [
        'anangke.json: buildTimeFields["data:src/a\\u0000.json"] is ignored: it is not a JSON or YAML file under src/',
      ],
    });
  });
});

describe('unmatchedNames', () => {
  const route = (pattern: string, type: RouteRecord['type'] = 'page') => ({
    pattern,
    component: 'src/pages/x.astro',
    type,
    dynamic: pattern.includes('['),
    params: [],
    restParams: [],
    hasStaticPaths: false,
  });
  const site = () => ({
    collections: ['blog', 'authors'],
    documents: ['blog/post', 'pages/home', 'data:src/config/site.json'],
    routes: [
      route('/'),
      route('/contact'),
      route('/team/[id]'),
      route('/docs/[...slug]'),
      route('/feed.xml', 'endpoint'),
    ],
  });

  it('accepts names that match', () => {
    expect(
      unmatchedNames(
        {
          collections: { blog: {}, 'data:src/config': {} },
          pages: {
            '/': 'pages/home',
            '/contact/': 'pages/home',
            '/team/ana': 'blog/post',
            '/docs': 'blog/post',
            '/docs/a/b/': 'blog/post',
          },
          reload: ['/contact'],
          buildTimeFields: { 'blog/post': ['a'], 'data:src/none.json': ['a'] },
        },
        site(),
      ),
    ).toEqual([]);
  });

  it('warns for each key of a folder of data files but readOnly', () => {
    const entry = {
      label: 'L',
      permalink: '/a/{id}',
      shared: true,
      fixed: false,
      readOnly: true,
      visibility: 'none' as const,
      body: 'hidden' as const,
      newEntryFormat: 'md' as const,
    };
    const warning = (folder: string, key: string) =>
      `anangke.json: collections.${folder}.${key} has no effect on a folder of data files; only readOnly and hidden work there`;
    expect(
      unmatchedNames(
        {
          collections: {
            'data:src/config': entry,
            'data:': { fixed: true },
            blog: entry,
          },
        },
        {
          ...site(),
          documents: ['data:theme.json', 'data:src\\config\\site.json'],
        },
      ),
    ).toEqual([
      ...[
        'label',
        'permalink',
        'shared',
        'fixed',
        'visibility',
        'body',
        'newEntryFormat',
      ].map((key) => warning('data:src/config', key)),
      warning('data:', 'fixed'),
    ]);
  });

  it('warns on each name that matches nothing, with the nearest', () => {
    expect(
      unmatchedNames(
        {
          collections: { blgo: {} },
          pages: { '/contcat': 'pages/hmoe', '/team/a/b': 'blog/post' },
          reload: ['/feed.xml'],
          buildTimeFields: { 'blog/psot': ['a'] },
        },
        site(),
      ),
    ).toEqual([
      'anangke.json: collections.blgo matches no collection; the nearest is "blog"',
      'anangke.json: pages "/contcat" matches no page of the site; the nearest is "/contact"',
      'anangke.json: pages["/contcat"] names "pages/hmoe", which is no document; the nearest is "pages/home"',
      'anangke.json: pages "/team/a/b" matches no page of the site',
      'anangke.json: reload "/feed.xml" matches no page of the site',
      'anangke.json: buildTimeFields["blog/psot"] matches no document; the nearest is "blog/post"',
    ]);
  });
});

describe('reloadEnvironmentWith', () => {
  it('adds the reload list of settings.json to the variable, each path once', () => {
    put('settings.json', '{"settings":{"reload":["/a","/b"]},"warnings":[]}');
    expect(reloadEnvironmentWith('["/b","/c"]', folder)).toBe(
      '["/b","/c","/a"]',
    );
    expect(reloadEnvironmentWith(undefined, folder)).toBe('["/a","/b"]');
  });

  it('keeps the variable for a bundle without the file, or without a list', () => {
    expect(reloadEnvironmentWith('["/c"]', folder)).toBe('["/c"]');
    put('settings.json', '{"settings":{},"warnings":[]}');
    expect(reloadEnvironmentWith('', folder)).toBe('[]');
  });

  it('fails on a settings.json that cannot be read', () => {
    mkdirSync(join(folder, 'settings.json'));
    expect(() => reloadEnvironmentWith('[]', folder)).toThrow(/EISDIR/);
  });
});

describe('the codes of the settings file in unmatchedNames', () => {
  const site = (
    hasField: (key: string, field: string) => boolean | undefined = () =>
      undefined,
  ) => ({
    collections: ['settings'],
    documents: ['settings/shipping', 'data:src/config/site.json'],
    routes: [],
    hasField,
  });

  it('accepts a code whose document and field the build has, or cannot read', () => {
    expect(
      unmatchedNames(
        {
          placeholders: {
            rate: { from: 'settings/shipping#rates.threshold', label: 'R' },
            site: { from: 'data:src/config/site.json#title', label: 'S' },
          },
        },
        site(() => undefined),
      ),
    ).toEqual([]);
    expect(unmatchedNames({ placeholders: {} }, site())).toEqual([]);
  });

  it('warns for a code that names no document of the build, with the nearest one', () => {
    expect(
      unmatchedNames(
        {
          placeholders: {
            rate: { from: 'settings/shipin#threshold', label: 'R' },
            other: { from: 'settings/nope#x', label: 'O' },
          },
        },
        site(),
      ),
    ).toEqual([
      'anangke.json: placeholders["rate"] names "settings/shipin", which is no document; the nearest is "settings/shipping"',
      'anangke.json: placeholders["other"] names "settings/nope", which is no document',
    ]);
  });

  it('warns for a field that the build copy of its document lacks', () => {
    expect(
      unmatchedNames(
        {
          placeholders: {
            rate: { from: 'settings/shipping#rates.threshold', label: 'R' },
          },
        },
        site(() => false),
      ),
    ).toEqual([
      'anangke.json: placeholders["rate"] names "settings/shipping#rates.threshold", which has no such field',
    ]);
  });
});

describe('hasFieldIn', () => {
  const store = new Map([
    [
      'settings',
      new Map([
        ['shipping', { id: 'shipping', data: { rates: { threshold: 30 } } }],
        ['empty', { id: 'empty' }],
      ]),
    ],
  ]) as DataStore;

  it('reads a content entry from the store, by its key', () => {
    expect(
      hasFieldIn(store, folder, 'settings/shipping', 'rates.threshold'),
    ).toBe(true);
    expect(hasFieldIn(store, folder, 'settings/shipping', 'rates.other')).toBe(
      false,
    );
    expect(hasFieldIn(store, folder, 'settings/none', 'rates')).toBeUndefined();
    expect(
      hasFieldIn(store, folder, 'settings/empty', 'rates'),
    ).toBeUndefined();
  });

  it('reads a JSON data file under src/, and no other file', () => {
    put('src/config/site.json', '{"title":"Shop"}');
    put('src/config/site.yaml', 'title: Shop\n');
    put('src/config/broken.json', '{');
    put('site.json', '{"title":"Root"}');
    const empty = new Map() as DataStore;
    expect(
      hasFieldIn(empty, folder, 'data:src/config/site.json', 'title'),
    ).toBe(true);
    expect(hasFieldIn(empty, folder, 'data:src/config/site.json', 'name')).toBe(
      false,
    );
    expect(
      hasFieldIn(empty, folder, 'data:src/config/site.yaml', 'title'),
    ).toBeUndefined();
    expect(
      hasFieldIn(empty, folder, 'data:src/config/broken.json', 'title'),
    ).toBeUndefined();
    expect(
      hasFieldIn(empty, folder, 'data:site.json', 'title'),
    ).toBeUndefined();
  });
});

describe('documents and hidden files in the settings', () => {
  it('makes a hidden collection and a hidden document read-only', () => {
    const lists = withSiteLists(
      { readOnlyCollections: ['legal'] },
      {
        collections: { notes: { hidden: true }, legal: { hidden: false } },
        documents: { 'team/a': { hidden: true }, 'team/b': { label: 'B' } },
      },
    );
    expect(lists.readOnlyCollections).toStrictEqual(['legal', 'notes']);
    expect(lists.readOnlyDocuments).toStrictEqual(['team/a']);
  });

  it('warns about a document that matches nothing, and takes a page with a name alone', () => {
    expect(
      unmatchedNames(
        {
          collections: { 'data:src/x': { hidden: true, readOnly: true } },
          documents: { 'pages/hom': { label: 'Home' } },
          pages: { '/': { label: 'Start' } },
        },
        {
          collections: [],
          documents: ['pages/home', 'data:src/x/a.json'],
          routes: [
            {
              pattern: '/',
              component: 'src/pages/index.astro',
              type: 'page',
              dynamic: false,
              params: [],
              restParams: [],
              hasStaticPaths: false,
            },
          ],
        },
      ),
    ).toStrictEqual([
      'anangke.json: documents["pages/hom"] matches no document; the nearest is "pages/home"',
    ]);
  });
});
