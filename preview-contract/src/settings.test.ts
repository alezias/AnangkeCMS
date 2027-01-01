import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  addressProblem,
  CONFIG_ONLY_KEYS,
  hiddenBySettings,
  labelProblem,
  nearestName,
  pageEntriesOf,
  parseSettings,
  permalinkProblem,
  SETTINGS_SCHEMA_URL,
  SettingsError,
  settingsJsonSchema,
  settingsManifestSchema,
  settingsWarning,
} from './settings.ts';

const parse = (value: unknown) => parseSettings(JSON.stringify(value));

/** The message of the SettingsError that parsing `value` throws. */
function failureOf(value: unknown): string {
  try {
    parse(value);
  } catch (error) {
    if (error instanceof SettingsError) return error.message;
    throw error;
  }
  throw new Error('the file was accepted');
}

describe('parseSettings', () => {
  it('returns every known key of a full file, without $schema and version', () => {
    const file = {
      $schema: SETTINGS_SCHEMA_URL,
      version: 1,
      collections: {
        articles: {
          label: { one: 'Article', many: 'Articles', new: 'New article' },
          permalink: '/articles/{id}/',
          shared: false,
          fixed: false,
          readOnly: true,
          visibility: { field: 'published', hiddenWhen: false },
          body: 'hidden',
          newEntryFormat: 'mdx',
        },
        authors: { label: 'Authors', permalink: false, visibility: 'none' },
      },
      pages: { '/': 'pages/home', '/contact/': 'pages/contact' },
      reload: ['/search/'],
      buildTimeFields: { 'data:src/data/site.json': ['title'] },
      uiHints: {
        'articles.summary': {
          label: 'Summary',
          widget: 'textarea',
          hidden: false,
        },
      },
      extraLanguages: ['rust'],
      placeholders: {
        threshold: { from: 'settings/shipping#threshold', label: 'Free from' },
      },
    };
    const { $schema, version, ...settings } = file;
    expect(parse(file)).toEqual({ settings, warnings: [] });
  });

  it('accepts a file with the version alone, also after a byte order mark', () => {
    expect(parseSettings('﻿{"version":1}')).toEqual({
      settings: {},
      warnings: [],
    });
  });

  it('fails on text that is not JSON, on one line', () => {
    expect(() => parseSettings('{\n"version": 1,\n}')).toThrow(
      /^anangke\.json: is not valid JSON \([^\n]+\)$/,
    );
  });

  it.each([[[]], [null], [1], ['x']])('fails on %j at the top', (value) => {
    expect(failureOf(value)).toBe('anangke.json: must be an object');
  });

  it('fails without a version', () => {
    expect(failureOf({})).toBe(
      'anangke.json: version is required (this CMS knows version 1)',
    );
  });

  it.each([[0], [1.5], ['1'], [null], [-1]])(
    'fails on the version %j',
    (version) => {
      expect(failureOf({ version })).toBe(
        'anangke.json: version must be a whole number, 1 or more',
      );
    },
  );

  it('warns on a newer version and keeps the keys it knows', () => {
    expect(parse({ version: 2, reload: ['/a'], later: true })).toEqual({
      settings: { reload: ['/a'] },
      warnings: [
        'anangke.json: version 2 is newer than this CMS knows (1); the keys it knows still work',
        'anangke.json: unknown key later',
      ],
    });
  });

  // A site's file must never say where a publish goes or turn a check off.
  it.each([...CONFIG_ONLY_KEYS])(
    'fails on %s, a key of cms.config.ts',
    (key) => {
      const message = `anangke.json: ${key} belongs in cms.config.ts; a settings file of a site cannot set it`;
      for (const value of [null, false, 'x', {}])
        expect(failureOf({ version: 1, [key]: value })).toBe(message);
      // Also without a version, and in a newer version of the file.
      expect(failureOf({ [key]: 1 })).toBe(message);
      expect(failureOf({ version: 9, [key]: 1 })).toBe(message);
    },
  );

  it('lists the keys of cms.config.ts', () => {
    expect([...CONFIG_ONLY_KEYS]).toEqual([
      'site',
      'remote',
      'branch',
      'siteDir',
      'previewSiteConfig',
      'origins',
      'publish',
      'media',
      'git',
      'syncIntervalSeconds',
    ]);
  });

  it.each([
    [{ $schema: 1 }, '$schema must be a string'],
    [{ collections: [] }, 'collections must be an object'],
    [{ collections: { a: true } }, 'collections.a must be an object'],
    [
      { collections: { a: { label: '' } } },
      'collections.a.label label must not be empty',
    ],
    [
      { collections: { a: { label: 1 } } },
      'collections.a.label must be a name or { one, many, new }',
    ],
    [
      { collections: { a: { label: { new: 2 } } } },
      'collections.a.label.new label must be a string',
    ],
    [
      { collections: { a: { permalink: true } } },
      'collections.a.permalink permalink must be a string or false',
    ],
    [
      { collections: { a: { permalink: '//x.test/{id}' } } },
      'collections.a.permalink permalink must start with a single "/"',
    ],
    [
      { collections: { a: { shared: 'yes' } } },
      'collections.a.shared must be true or false',
    ],
    [
      { collections: { a: { fixed: 0 } } },
      'collections.a.fixed must be true or false',
    ],
    [
      { collections: { a: { readOnly: null } } },
      'collections.a.readOnly must be true or false',
    ],
    [
      { collections: { a: { visibility: 'sometimes' } } },
      'collections.a.visibility must be "always", "none" or { field, hiddenWhen }',
    ],
    [
      { collections: { a: { visibility: { field: 'x' } } } },
      'collections.a.visibility must be "always", "none" or { field, hiddenWhen }',
    ],
    [
      {
        collections: {
          a: { visibility: { field: 'x', hiddenWhen: true, more: 1 } },
        },
      },
      'collections.a.visibility must be "always", "none" or { field, hiddenWhen }',
    ],
    [
      { collections: { a: { body: 'none' } } },
      'collections.a.body must be "shown" or "hidden"',
    ],
    [
      { collections: { a: { newEntryFormat: 'toml' } } },
      'collections.a.newEntryFormat must be "json", "md", "mdx" or "yaml"',
    ],
    [{ pages: [] }, 'pages must be an object'],
    [
      { pages: { contact: 'pages/contact' } },
      'pages.contact address must start with a single "/"',
    ],
    [
      { pages: { '/a': '' } },
      'pages["/a"] must be a document or { document, label }',
    ],
    [
      { pages: { '/a': 1 } },
      'pages["/a"] must be a document or { document, label }',
    ],
    [{ reload: '/a' }, 'reload must be a list'],
    [{ reload: ['a'] }, 'reload[0] address must start with a single "/"'],
    [
      { buildTimeFields: { 'a/b': 'x' } },
      'buildTimeFields["a/b"] must be a list',
    ],
    [
      { buildTimeFields: { 'a/b': [] } },
      'buildTimeFields["a/b"] must not be an empty list',
    ],
    [
      { buildTimeFields: { 'a/b': ['x', ''] } },
      'buildTimeFields["a/b"][1] must be a non-empty string',
    ],
    [{ uiHints: { 'a.b': 'x' } }, 'uiHints["a.b"] must be an object'],
    [
      { uiHints: { 'a.b': { widget: 'slider' } } },
      'uiHints["a.b"].widget must be "text", "textarea", "markdown" or "public-image"',
    ],
    [
      { uiHints: { 'a.b': { hidden: 'x' } } },
      'uiHints["a.b"].hidden must be true or false',
    ],
    [{ extraLanguages: [1] }, 'extraLanguages[0] must be a non-empty string'],
    [
      { placeholders: { 'a b': { from: 'x/y#z', label: 'A' } } },
      'placeholders["a b"] must be letters, digits, "_" or "-"',
    ],
    [
      { placeholders: { t: 'x' } },
      'placeholders.t must be an object with from',
    ],
    [
      { placeholders: { t: { from: 'x/y', label: 'A' } } },
      'placeholders.t from must be "collection/name#field"',
    ],
    [
      { placeholders: { t: { from: 'x/y#z#w', label: 'A' } } },
      'placeholders.t from must be "collection/name#field"',
    ],
    [
      { placeholders: { t: { from: 'x/y#z', label: 1 } } },
      'placeholders.t label must be a string',
    ],
    [
      { placeholders: { t: { from: 'x/y#z', label: '' } } },
      'placeholders.t label must not be empty',
    ],
  ])('fails on %j and names the key', (value, message) => {
    expect(failureOf({ version: 1, ...value })).toBe(
      `anangke.json: ${message}`,
    );
  });

  it('accepts a code without a label', () => {
    expect(
      parse({
        version: 1,
        placeholders: { threshold: { from: 'settings/shipping#threshold' } },
      }),
    ).toEqual({
      settings: {
        placeholders: {
          threshold: { from: 'settings/shipping#threshold' },
        },
      },
      warnings: [],
    });
  });

  it('warns on unknown keys at every level, with the nearest name', () => {
    expect(
      parse({
        version: 1,
        colections: {},
        collections: {
          a: { lable: 'A', label: { mnay: 'x' }, sections: [] },
        },
        uiHints: { 'a.b': { widgets: 'text' } },
      }),
    ).toEqual({
      settings: {
        collections: { a: { label: {} } },
        uiHints: { 'a.b': {} },
      },
      warnings: [
        'anangke.json: unknown key colections; the nearest is "collections"',
        'anangke.json: unknown key collections.a.lable; the nearest is "label"',
        'anangke.json: unknown key collections.a.label.mnay; the nearest is "many"',
        'anangke.json: unknown key collections.a.sections',
        'anangke.json: unknown key uiHints["a.b"].widgets; the nearest is "widget"',
      ],
    });
  });

  it('keeps names of Object.prototype as plain entries', () => {
    const { settings, warnings } = parseSettings(
      '{"version":1,"constructor":1,"collections":{"__proto__":{"shared":true},"toString":{"toString":1}}}',
    );
    expect(Object.keys(settings.collections ?? {})).toEqual([
      '__proto__',
      'toString',
    ]);
    expect(Object.getPrototypeOf(settings.collections)).toBe(Object.prototype);
    expect(warnings).toEqual([
      'anangke.json: unknown key constructor',
      'anangke.json: unknown key collections.toString.toString',
    ]);
  });
});

describe('settingsWarning', () => {
  it('adds the nearest of the names when one is close', () => {
    expect(settingsWarning('x', 'blgo', ['authors', 'blog'])).toBe(
      'anangke.json: x; the nearest is "blog"',
    );
    expect(settingsWarning('x', 'blgo', ['authors'])).toBe('anangke.json: x');
    expect(settingsWarning('x')).toBe('anangke.json: x');
  });
});

describe('nearestName', () => {
  it.each([
    ['lable', ['one', 'label'], 'label'],
    ['Label', ['label'], 'label'],
    ['ab', ['cd'], 'cd'],
    ['abc', ['xyz'], undefined],
    ['abcdefghi', ['abcdef'], 'abcdef'],
    ['abcdefghi', ['abcde'], undefined],
    ['blog', ['blog'], 'blog'],
    ['blog', ['blogs', 'blob'], 'blogs'],
    ['blog', [], undefined],
  ])('reads %s among %j as %s', (name, names, expected) => {
    expect(nearestName(name, names)).toBe(expected);
  });
});

describe('the address and label rules', () => {
  it.each([
    ['a', 'must start with a single "/"'],
    ['//a', 'must start with a single "/"'],
    ['/a://b', 'must be a path: no scheme, host or backslash'],
    ['/a\\b', 'must be a path: no scheme, host or backslash'],
    ['/a\u0001', 'must not contain control characters'],
    ['/a\x7f', 'must not contain control characters'],
    ['/a//b', 'must not contain an empty path segment ("//")'],
    ['/a?b', 'must not contain "?" or "#"'],
    ['/a#b', 'must not contain "?" or "#"'],
    ['/a/../b', 'must not contain ".."'],
  ])('refuses the address %j', (value, reason) => {
    expect(addressProblem(value)).toBe(reason);
  });

  it('accepts an address, with a space and dots in a name', () => {
    expect(addressProblem('/a b/c..d/')).toBeUndefined();
  });

  it('needs exactly one {id} in a permalink', () => {
    const reason = 'permalink must contain exactly one {id}';
    expect(permalinkProblem('/a/')).toBe(reason);
    expect(permalinkProblem('/{id}/{id}')).toBe(reason);
    expect(permalinkProblem('/{id}')).toBeUndefined();
  });

  it('limits a label to 80 characters on one line', () => {
    expect(labelProblem('a'.repeat(80))).toBeUndefined();
    expect(labelProblem('a'.repeat(81))).toBe(
      'label must be at most 80 characters',
    );
    expect(labelProblem('  ')).toBe('label must not be empty');
    expect(labelProblem('a\nb')).toBe(
      'label must be one line of text, with no control characters',
    );
  });
});

describe('the published JSON Schema', () => {
  it('is the committed file', () => {
    const file = new URL('../../docs/anangke.schema.json', import.meta.url);
    expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual(
      settingsJsonSchema(),
    );
  });

  it('requires the version, names every key and refuses those of cms.config.ts', () => {
    const schema = settingsJsonSchema();
    expect(schema.required).toEqual(['version']);
    expect(Object.keys(schema.properties)).toEqual([
      '$schema',
      'version',
      'collections',
      'documents',
      'pages',
      'reload',
      'buildTimeFields',
      'uiHints',
      'extraLanguages',
      'decimalSign',
      'placeholders',
      ...CONFIG_ONLY_KEYS,
    ]);
    for (const key of CONFIG_ONLY_KEYS)
      expect(schema.properties[key]).toBe(false);
  });
});

describe('settingsManifestSchema', () => {
  it('reads what the build writes', () => {
    const manifest = {
      settings: {
        collections: {
          a: { label: { many: 'As' }, permalink: false, shared: true },
        },
        pages: { '/': 'a/home' },
        reload: ['/x'],
      },
      warnings: ['anangke.json: unknown key x'],
    };
    expect(settingsManifestSchema.parse(manifest)).toEqual(manifest);
  });

  it.each([
    [{}],
    [{ settings: {} }],
    [{ settings: { collections: { a: { permalink: true } } }, warnings: [] }],
    [{ settings: { reload: 'x' }, warnings: [] }],
  ])('refuses %j', (manifest) => {
    expect(settingsManifestSchema.safeParse(manifest).success).toBe(false);
  });
});

describe('documents, hidden, decimalSign and the object form of pages', () => {
  it('takes them as written', () => {
    const settings = {
      collections: { notes: { hidden: true } },
      documents: {
        'notes/a': { label: 'First' },
        'data:src/b.json': { hidden: false },
      },
      pages: {
        '/a': 'notes/a',
        '/b': { document: 'notes/b', label: 'Second' },
        '/c': { label: 'Third' },
      },
      decimalSign: ',',
    };
    expect(parse({ version: 1, ...settings })).toStrictEqual({
      settings,
      warnings: [],
    });
    expect(
      settingsManifestSchema.parse({ settings, warnings: [] }).settings,
    ).toStrictEqual(settings);
  });

  it.each<[string, unknown, string]>([
    [
      'a hidden that is no boolean',
      { documents: { 'a/b': { hidden: 'yes' } } },
      'documents["a/b"].hidden must be true or false',
    ],
    [
      'an empty label',
      { documents: { 'a/b': { label: ' ' } } },
      'documents["a/b"].label label must not be empty',
    ],
    [
      'a document that is no object',
      { documents: { 'a/b': 'Name' } },
      'documents["a/b"] must be an object',
    ],
    [
      'an empty page object',
      { pages: { '/a': {} } },
      'pages["/a"] must not be empty',
    ],
    [
      'a page that is a number',
      { pages: { '/a': 1 } },
      'pages["/a"] must be a document or { document, label }',
    ],
    [
      'a page label that is too long',
      { pages: { '/a': { label: 'x'.repeat(81) } } },
      'pages["/a"].label label must be at most 80 characters',
    ],
    [
      'another decimal sign',
      { decimalSign: ';' },
      'decimalSign must be "." or ","',
    ],
  ])('stops the build for %s', (_name, value, message) => {
    expect(failureOf({ version: 1, ...(value as object) })).toBe(
      `anangke.json: ${message}`,
    );
  });

  it('lists what each address has', () => {
    expect(
      pageEntriesOf({ pages: { '/a': 'x/y', '/b': { label: 'B' } } }),
    ).toStrictEqual([
      ['/a', { document: 'x/y' }],
      ['/b', { label: 'B' }],
    ]);
    expect(pageEntriesOf(undefined)).toStrictEqual([]);
  });

  it('lists what is hidden, and only what says true', () => {
    expect(
      hiddenBySettings({
        collections: { a: { hidden: true }, b: { hidden: false }, c: {} },
        documents: { 'c/d': { hidden: true }, 'c/e': { label: 'E' } },
      }),
    ).toStrictEqual({ collections: ['a'], documents: ['c/d'] });
    expect(hiddenBySettings(undefined)).toStrictEqual({
      collections: [],
      documents: [],
    });
  });
});
