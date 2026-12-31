import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { makeTestRoot, removeTestRoot } from '../../test/helpers/git.ts';
import type { DocumentEntry } from '../bundle/read.ts';
import type { BundleStore } from '../bundle/store.ts';
import { formValueIn, formValueOf } from './public-form.ts';

let site: string;
beforeEach(async () => {
  site = await makeTestRoot();
});
afterEach(async () => {
  await removeTestRoot(site);
});

/** Writes one JSON document per value, and answers their records. */
async function documentsOf(...values: unknown[]): Promise<DocumentEntry[]> {
  await mkdir(join(site, 'content'), { recursive: true });
  return Promise.all(
    values.map(async (value, at) => {
      const file = `content/d${at}.json`;
      await writeFile(join(site, file), JSON.stringify(value));
      return { key: `pages/d${at}`, file, format: 'json' } as DocumentEntry;
    }),
  );
}

const formOf = async (documents: DocumentEntry[], current?: string) =>
  formValueOf(current, '/docs', site, async () => documents);

describe('formValueOf under a base, with no path in the field', () => {
  it('writes the base when every public image path of the documents has it', async () => {
    const documents = await documentsOf(
      { image: '/docs/images/a.png' },
      { blocks: [{ photo: '/docs/b.svg?v=1' }], link: '/about' },
    );
    expect(await formOf(documents)).toBe('/docs');
  });

  it('does not when none has it', async () => {
    const documents = await documentsOf({ image: '/images/a.png' });
    expect(await formOf(documents)).toBeUndefined();
  });

  it('does not when some have it and some do not', async () => {
    const documents = await documentsOf(
      { image: '/docs/images/a.png' },
      { image: '/images/b.png' },
    );
    expect(await formOf(documents)).toBeUndefined();
  });

  it('does not when the documents hold no public image path', async () => {
    const documents = await documentsOf(
      { image: '/src/assets/a.png', other: '../a.png' },
      { image: 'https://cdn.example.com/a.png', link: '/docs/about' },
    );
    expect(await formOf(documents)).toBeUndefined();
    expect(await formOf([])).toBeUndefined();
  });

  it('reads no public path in a source path or a relative one', async () => {
    const documents = await documentsOf({
      image: '/docs/a.png',
      source: '/src/assets/a.png',
      beside: 'a.png',
    });
    expect(await formOf(documents)).toBe('/docs');
  });

  it('reads the entry of a shared file', async () => {
    await mkdir(join(site, 'content'), { recursive: true });
    await writeFile(
      join(site, 'content/all.json'),
      JSON.stringify({ one: { image: '/docs/a.png' } }),
    );
    const entry = {
      key: 'people/one',
      file: 'content/all.json',
      format: 'json',
      entryKey: 'one',
    } as DocumentEntry;
    expect(await formOf([entry])).toBe('/docs');
  });

  it('reads more documents than one batch holds', async () => {
    const based = Array.from({ length: 20 }, () => ({ image: '/docs/a.png' }));
    expect(await formOf(await documentsOf(...based))).toBe('/docs');
    const later = await documentsOf(...based, { image: '/images/b.png' });
    expect(await formOf(later)).toBeUndefined();
  });

  it('passes over a document that does not read', async () => {
    const documents = await documentsOf({ image: '/docs/a.png' });
    await writeFile(join(site, 'content/bad.json'), '{');
    const bad = { key: 'pages/bad', file: 'content/bad.json', format: 'json' };
    const gone = { key: 'pages/gone', file: 'content/no.json', format: 'json' };
    expect(await formOf([...documents, bad, gone] as DocumentEntry[])).toBe(
      '/docs',
    );
  });

  it('keeps a current value that is no path when the documents do not say', async () => {
    const external = 'https://cdn.example.com/a.png';
    expect(await formOf([], external)).toBe(external);
  });

  it('takes the form of the documents for an external current value', async () => {
    const documents = await documentsOf({ image: '/docs/a.png' });
    expect(await formOf(documents, 'https://cdn.example.com/a.png')).toBe(
      '/docs',
    );
  });
});

describe('formValueOf: when the documents are not read', () => {
  it.each([
    ['a current path under a base', '/images/a.png', '/docs'],
    ['a site at the root', undefined, undefined],
    ['a base that is the root', undefined, '/'],
  ])('keeps the current value for %s', async (_name, current, base) => {
    const read = vi.fn(async () => []);
    expect(await formValueOf(current, base, site, read)).toBe(current);
    expect(read).not.toHaveBeenCalled();
  });
});

describe('formValueIn', () => {
  it('reads the documents of the current build', async () => {
    const documents = await documentsOf({ image: '/docs/a.png' });
    const bundles = {
      current: async () => ({
        documents: new Map(documents.map((entry) => [entry.key, entry])),
      }),
    } as unknown as BundleStore;
    expect(await formValueIn(bundles, site)(undefined, '/docs')).toBe('/docs');
  });

  it.each([
    ['there is no build', async () => undefined],
    ['the build does not read', () => Promise.reject(new Error('broken'))],
  ])('says nothing when %s', async (_name, current) => {
    const bundles = { current } as unknown as BundleStore;
    expect(
      await formValueIn(bundles, site)(undefined, '/docs'),
    ).toBeUndefined();
  });
});
