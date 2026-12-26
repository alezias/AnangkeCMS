import { CONFIG_ONLY_KEYS, parseSettings } from 'preview-contract';
import { describe, expect, it } from 'vitest';
import { CONFIG_KEYS, parseConfig } from '../config/schema.ts';
import {
  collectionsWithSettings,
  settingsOverridden,
  singularOf,
} from './settings.ts';

const manifest = (collections: Record<string, unknown>) =>
  parseSettings(JSON.stringify({ version: 1, collections }));

const configured = (collections: Record<string, unknown>) =>
  parseConfig({
    site: 'demo',
    remote: 'r',
    previewSiteConfig: 'preview.config.ts',
    origins: { cms: 'http://a.test', preview: 'http://b.test' },
    collections,
  }).collections;

describe('collectionsWithSettings', () => {
  it('is the config as it is for a bundle without the file', () => {
    const config = configured({ post: { label: 'Posts' } });
    expect(collectionsWithSettings(config, {})).toEqual(config);
  });

  it('adds what the file says, a label object by its name for many', () => {
    const settings = manifest({
      post: { label: 'Articles', permalink: '/a/{id}', newEntryFormat: 'mdx' },
      team: { label: { one: 'Person', many: 'People' } },
    });
    expect(collectionsWithSettings(configured({}), { settings })).toEqual({
      post: { label: 'Articles', permalink: '/a/{id}', newEntryFormat: 'mdx' },
      team: { label: 'People' },
    });
  });

  it('keeps what cms.config.ts says, field by field', () => {
    const config = configured({
      post: { label: 'Posts', newEntryFormat: 'md' },
      page: {},
    });
    const settings = manifest({
      post: { label: 'Articles', permalink: '/a/{id}', newEntryFormat: 'mdx' },
    });
    expect(collectionsWithSettings(config, { settings })).toEqual({
      post: { label: 'Posts', permalink: '/a/{id}', newEntryFormat: 'md' },
      page: {},
    });
  });

  it('names nothing from a label with no name for many, or a permalink of false', () => {
    const settings = manifest({
      post: { label: { one: 'Post' }, permalink: false, shared: true },
    });
    expect(collectionsWithSettings(configured({}), { settings })).toEqual({
      post: {},
    });
  });

  it('takes a collection named as a key of every object', () => {
    const settings = manifest(
      JSON.parse('{"__proto__":{"label":"P"},"constructor":{"label":"C"}}'),
    );
    const merged = collectionsWithSettings(configured({}), { settings });
    expect(Object.entries(merged)).toEqual([
      ['__proto__', { label: 'P' }],
      ['constructor', { label: 'C' }],
    ]);
  });
});

describe('singularOf', () => {
  const settings = () =>
    manifest({
      team: { label: { one: 'Person', many: 'People' } },
      post: { label: 'Articles' },
      tag: { label: { many: 'Tags' } },
    });

  it('is the file’s name for one, when the file gives it', () => {
    expect(
      singularOf(configured({}), { settings: settings() }, 'team'),
    ).toStrictEqual({ singular: 'Person' });
  });

  it('keeps it when the config names the collection’s other keys only', () => {
    const config = configured({ team: { permalink: '/t/{id}' } });
    expect(singularOf(config, { settings: settings() }, 'team')).toStrictEqual({
      singular: 'Person',
    });
  });

  it.each(['post', 'tag', 'ghost', 'constructor', '__proto__'])(
    'is empty for %s',
    (name) => {
      expect(
        singularOf(configured({}), { settings: settings() }, name),
      ).toStrictEqual({});
    },
  );

  it('is empty without the file, and when the config names the collection', () => {
    expect(singularOf(configured({}), {}, 'team')).toStrictEqual({});
    const config = configured({ team: { label: 'Crew' } });
    expect(singularOf(config, { settings: settings() }, 'team')).toStrictEqual(
      {},
    );
  });
});

describe('settingsOverridden', () => {
  it('names each setting that both files have', () => {
    const config = configured({
      post: { label: 'Posts', permalink: '/p/{id}', newEntryFormat: 'md' },
      team: { label: 'Team' },
    });
    const { settings } = manifest({
      post: { label: 'A', permalink: false, newEntryFormat: 'mdx' },
      team: { permalink: '/t/{id}' },
      constructor: { label: 'C' },
    });
    const both = (key: string) =>
      `anangke.json: collections.post.${key} is also set in cms.config.ts, which wins`;
    expect(settingsOverridden(config, settings)).toEqual([
      both('label'),
      both('permalink'),
      both('newEntryFormat'),
    ]);
  });

  it('names nothing without collections', () => {
    expect(settingsOverridden(configured({}), {})).toEqual([]);
  });
});

describe('the keys of cms.config.ts', () => {
  it('are each refused in a settings file, but collections', () => {
    expect([...CONFIG_ONLY_KEYS, 'collections'].sort()).toEqual(
      [...CONFIG_KEYS].sort(),
    );
  });

  it.each(CONFIG_KEYS.filter((key) => key !== 'collections'))(
    '%s fails the build',
    (key) => {
      expect(() =>
        parseSettings(JSON.stringify({ version: 1, [key]: 'x' })),
      ).toThrow(`anangke.json: ${key} belongs in cms.config.ts`);
    },
  );
});
