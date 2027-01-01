import { signal } from '@preact/signals';
import { schemaAnswerSchema } from 'cms-contract';
import { describe, expect, it } from 'vitest';
import type { ApiResult } from '../api/api.ts';
import {
  createSiteSchema,
  loadWhenReady,
  permalinksOf,
} from './site-schema.ts';

const BODY = schemaAnswerSchema.parse({
  collections: [
    { name: 'posts', permalink: '/blog/{id}', schema: {} },
    { name: 'authors', schema: {} },
  ],
});

const GOOD: ApiResult<typeof BODY> = { ok: true, body: BODY };
const BAD: ApiResult<typeof BODY> = {
  ok: false,
  failure: { kind: 'shape', status: 500, text: 'The answer failed' },
};

describe('permalinksOf', () => {
  it('maps each collection that has a permalink to its template, and leaves out the others', () => {
    expect(permalinksOf(BODY)).toStrictEqual(
      new Map([['posts', '/blog/{id}']]),
    );
  });
});

describe('createSiteSchema', () => {
  it('has no permalinks before a read succeeds', () => {
    const schema = createSiteSchema(
      () => new Promise<ApiResult<typeof BODY>>(() => undefined),
    );
    expect(schema.permalinks.value.size).toBe(0);
  });

  it('reads once while a read is on its way, and both callers get its answer', async () => {
    let reads = 0;
    const schema = createSiteSchema(async () => {
      reads += 1;
      return GOOD;
    });
    const [first, second] = await Promise.all([schema.load(), schema.load()]);
    expect(reads).toBe(1);
    expect(first).toBe(GOOD);
    expect(second).toBe(GOOD);
  });

  it('keeps a successful answer, so a later call does not read again', async () => {
    let reads = 0;
    const schema = createSiteSchema(async () => {
      reads += 1;
      return GOOD;
    });
    await schema.load();
    expect(await schema.load()).toBe(GOOD);
    expect(reads).toBe(1);
  });

  it('keeps the permalinks of a successful read in its signal', async () => {
    const schema = createSiteSchema(async () => GOOD);
    await schema.load();
    expect(schema.permalinks.value.get('posts')).toBe('/blog/{id}');
    expect(schema.permalinks.value.has('authors')).toBe(false);
  });

  it('keeps the fixed pages of a successful read, and none for an answer without them', async () => {
    const listed = createSiteSchema(async () => ({
      ok: true,
      body: {
        ...BODY,
        fixedPages: ['/', '/faq'],
        base: '/docs',
        siteUrl: 'https://example.com/docs',
      },
    }));
    await listed.load();
    expect(listed.fixedPages.value).toStrictEqual(['/', '/faq']);
    expect(listed.base.value).toBe('/docs');
    const named = createSiteSchema(async () => ({
      ok: true,
      body: { ...BODY, pages: { '/about': 'pages/about' } },
    }));
    await named.load();
    expect(named.pageDocuments.value).toStrictEqual(
      new Map([['/about', 'pages/about']]),
    );
    expect(listed.liveOrigin.value).toBe('https://example.com');
    // A permalink is written without the base, so one that starts with its text is kept whole.
    expect(permalinksOf({ ...BODY, base: '/blog' }).get('posts')).toBe(
      '/blog/{id}',
    );
    const unlisted = createSiteSchema(async () => GOOD);
    await unlisted.load();
    expect(unlisted.fixedPages.value).toStrictEqual([]);
    expect(unlisted.liveOrigin.value).toBeUndefined();
  });

  it('does not keep a failure, so the next call reads again', async () => {
    const answers = [BAD, GOOD];
    let reads = 0;
    const schema = createSiteSchema(async () => {
      reads += 1;
      return answers[reads - 1] ?? GOOD;
    });
    expect(await schema.load()).toBe(BAD);
    expect(schema.permalinks.value.size).toBe(0);
    expect(await schema.load()).toBe(GOOD);
    expect(reads).toBe(2);
    expect(schema.permalinks.value.get('posts')).toBe('/blog/{id}');
  });
});

const SITE = {
  ...BODY,
  fixedPages: ['/', '/faq'],
  base: '/docs',
  siteUrl: 'https://example.com:8443/docs/?a=1',
};

describe('the signals of createSiteSchema', () => {
  it('are empty before a read succeeds, and after a failed one', async () => {
    const schema = createSiteSchema(async () => BAD);
    const signals = () => [
      schema.permalinks.value,
      schema.fixedPages.value,
      schema.pageDocuments.value,
      schema.base.value,
      schema.liveOrigin.value,
    ];
    const empty = [new Map(), [], new Map(), undefined, undefined];
    expect(signals()).toStrictEqual(empty);
    await schema.load();
    expect(signals()).toStrictEqual(empty);
  });

  it('hold what a successful read answered, the live address as its origin only', async () => {
    const schema = createSiteSchema(async () => ({ ok: true, body: SITE }));
    await schema.load();
    expect(schema.fixedPages.value).toStrictEqual(['/', '/faq']);
    expect(schema.base.value).toBe('/docs');
    expect(schema.liveOrigin.value).toBe('https://example.com:8443');
  });

  it.each([
    ['no live address', undefined],
    ['a live address that is not a URL', 'example.com'],
  ])('name no live origin for %s', async (_name, siteUrl) => {
    const schema = createSiteSchema(async () => ({
      ok: true,
      body: { ...SITE, siteUrl },
    }));
    await expect(schema.load()).resolves.toMatchObject({ ok: true });
    expect(schema.liveOrigin.value).toBeUndefined();
    expect(schema.base.value).toBe('/docs');
  });

  it('pass on a read that throws, and do not keep it', async () => {
    const reason = new Error('offline');
    let reads = 0;
    const schema = createSiteSchema(async () => {
      reads += 1;
      if (reads === 1) throw reason;
      return GOOD;
    });
    await expect(schema.load()).rejects.toBe(reason);
    expect(await schema.load()).toBe(GOOD);
    expect(reads).toBe(2);
  });
});

describe('loadWhenReady', () => {
  it('reads again when the site becomes ready after a failed read, and fills the permalinks', async () => {
    const answers = [BAD, GOOD];
    let reads = 0;
    const schema = createSiteSchema(async () => {
      reads += 1;
      return answers[reads - 1] ?? GOOD;
    });
    const ready = signal(false);
    loadWhenReady(schema, ready);
    expect(reads).toBe(0);
    expect(await schema.load()).toBe(BAD);
    expect(schema.permalinks.value.size).toBe(0);
    ready.value = true;
    expect(await schema.load()).toBe(GOOD);
    expect(reads).toBe(2);
    expect(schema.permalinks.value.get('posts')).toBe('/blog/{id}');
  });

  it('reads nothing more once a read has succeeded, however often the site becomes ready', async () => {
    let reads = 0;
    const schema = createSiteSchema(async () => {
      reads += 1;
      return GOOD;
    });
    const ready = signal(false);
    loadWhenReady(schema, ready);
    ready.value = true;
    await schema.load();
    ready.value = false;
    ready.value = true;
    await schema.load();
    expect(reads).toBe(1);
  });
});

describe('contextOf', () => {
  it('gives the label of the settings file and the entry of the collection', async () => {
    const body = schemaAnswerSchema.parse({
      collections: [{ name: 'posts', label: 'Posts', schema: {} }],
      documents: { 'posts/a': { label: 'First' }, 'posts/b': { hidden: true } },
    });
    const schema = createSiteSchema(() => Promise.resolve({ ok: true, body }));
    expect(schema.contextOf('posts/a')).toStrictEqual({
      label: undefined,
      collectionLabel: undefined,
      entry: undefined,
    });
    await schema.load();
    const entry = body.collections[0];
    expect(schema.contextOf('posts/a')).toStrictEqual({
      label: 'First',
      collectionLabel: 'Posts',
      entry,
    });
    expect(schema.contextOf('posts/b').label).toBeUndefined();
    expect(schema.contextOf('loose')).toStrictEqual({
      label: undefined,
      collectionLabel: undefined,
      entry: undefined,
    });
  });
});
