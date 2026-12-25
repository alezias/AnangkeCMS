// End-to-end: the probe render of the sample site's pages. The values of its JSON data files carry tokens like the fields
// of its collections, and a page that cannot work with such a token still answers a probe that leaves those files alone.
import type { ProbeResult } from 'preview-protocol';
import { describe, expect, it } from 'vitest';
import { post, readJson, render } from './client.ts';

const MENU = 'data:src/config/menu.json';
const SOCIAL = 'data:src/config/social.json';
const PAGES = ['/', '/blog/blog-1', '/pricing', '/faq', '/contact'];
/** A page that fails on a value of a data file it does not know. */
const LOOKUP = '/fixtures/json-lookup';

interface Probed {
  html: string;
  probe: ProbeResult;
}

const probe = async (path: string, options: unknown = true) => {
  const answer = await post(
    'render',
    { documents: {}, probe: options },
    `?path=${encodeURIComponent(path)}`,
  );
  return { status: answer.status, json: answer.json as Probed };
};

/** The paths of a document whose token is in the page. */
const located = ({ html, probe: { tokens } }: Probed, document: string) =>
  Object.entries(tokens)
    .filter(
      ([token, entry]) => entry.document === document && html.includes(token),
    )
    .map(([, entry]) => entry.path);

/** The path of every string in a JSON value. */
const strings = (value: unknown, path: (string | number)[] = []): unknown[] => {
  if (typeof value === 'string') return [path];
  if (typeof value !== 'object' || value === null) return [];
  return Object.entries(value).flatMap(([key, child]) =>
    strings(child, [...path, Array.isArray(value) ? Number(key) : key]),
  );
};

const sorted = (paths: unknown[]) =>
  paths.map((path) => JSON.stringify(path)).sort();

describe('the probe render of the sample site', () => {
  it.each(PAGES)('locates every value of the menu on %s', async (path) => {
    const { status, json } = await probe(path);
    expect(status).toBe(200);
    const menu = strings(readJson('src/config/menu.json'));
    expect(menu).toHaveLength(31);
    expect(sorted(located(json, MENU))).toEqual(sorted(menu));
  });

  it('leaves no token in a plain render that follows a probe', async () => {
    const { json } = await probe('/');
    const plain = await render('/');
    expect(plain.status).toBe(200);
    expect(
      Object.keys(json.probe.tokens).filter((token) =>
        plain.text.includes(token),
      ),
    ).toEqual([]);
    expect(plain.json.html).toContain('Quick Start');
  });

  it('names the numbers and images of the site settings as skipped', async () => {
    const { json } = await probe('/');
    expect(json.probe.skipped?.['data:src/config/config.json']).toEqual(
      expect.arrayContaining([
        ['site', 'logo'],
        ['site', 'logo_width'],
        ['site', 'base_url'],
        ['settings', 'pagination'],
      ]),
    );
  });
});

describe('a page that fails on the token of a data file', () => {
  it('answers a probe without the token of that one field, and with every other one', async () => {
    expect((await render(LOOKUP)).status).toBe(200);
    const { status, json } = await probe(LOOKUP);
    expect(status).toBe(200);
    expect(json.probe.skipped?.[SOCIAL]).toContainEqual(['main', 0, 'icon']);
    const social = Object.values(json.probe.tokens)
      .filter((entry) => entry.document === SOCIAL)
      .map((entry) => entry.path);
    expect(social).toContainEqual(['main', 0, 'name']);
    expect(social).not.toContainEqual(['main', 0, 'icon']);
    expect(located(json, MENU)).toHaveLength(31);
    expect(located(json, 'blog/blog-1')).toContainEqual(['data', 'title']);
  });

  it('gives the positions of its collection to a probe that asks for no tokens in data files', async () => {
    const { status, json } = await probe(LOOKUP, { json: false });
    expect(status).toBe(200);
    expect(located(json, 'blog/blog-1')).toContainEqual(['data', 'title']);
    expect(
      Object.values(json.probe.tokens).filter((entry) =>
        entry.document.startsWith('data:'),
      ),
    ).toEqual([]);
  });
});
