import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { readBundle } from './bundle.ts';

const BUNDLE = {
  bundleId: 'b1',
  siteCommit: null,
  protocolVersion: 4,
  astroVersion: '7.4.0',
  builtAt: '2026-01-01T00:00:00.000Z',
};
const DOCUMENT = {
  key: 'blog/a',
  format: 'md',
  buildTime: false,
  revision: 'r',
};
const ROUTE = {
  pattern: '/',
  component: 'src/pages/index.astro',
  type: 'page',
  dynamic: false,
  params: [],
  restParams: [],
  hasStaticPaths: false,
};

let dir: string;

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'report-bundle-'));
  mkdirSync(path.join(dir, 'manifest'));
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

function write(name: string, value: unknown): void {
  writeFileSync(
    path.join(dir, 'manifest', name),
    typeof value === 'string' ? value : JSON.stringify(value),
  );
}

function writeNeeded(): void {
  write('bundle.json', BUNDLE);
  write('documents.json', [DOCUMENT]);
  write('routes.json', [ROUTE]);
}

describe('readBundle', () => {
  it('reads a bundle with no schema and no settings file', () => {
    writeNeeded();
    expect(readBundle(dir)).toStrictEqual({
      bundleId: 'b1',
      siteCommit: null,
      base: '/',
      routes: [ROUTE],
      documents: [DOCUMENT],
      collections: {},
      settings: undefined,
    });
  });

  it('reads the base, the commit, the schema and the settings', () => {
    writeNeeded();
    write('bundle.json', {
      ...BUNDLE,
      siteCommit: 'a'.repeat(40),
      base: '/docs',
    });
    write('schema.json', { blog: { schema: { type: 'object' } } });
    write('settings.json', { settings: { reload: ['/a'] }, warnings: ['w'] });
    const facts = readBundle(dir);
    expect(facts.base).toBe('/docs');
    expect(facts.siteCommit).toBe('a'.repeat(40));
    expect(facts.collections).toStrictEqual({
      blog: { schema: { type: 'object' } },
    });
    expect(facts.settings).toStrictEqual({
      settings: { reload: ['/a'] },
      warnings: ['w'],
    });
  });

  it.each(['bundle.json', 'documents.json', 'routes.json'])(
    'is no bundle without %s',
    (missing) => {
      writeNeeded();
      rmSync(path.join(dir, 'manifest', missing));
      expect(() => readBundle(dir)).toThrow(
        new Error(
          `${dir} is not a built preview bundle: bundle.json, documents.json and routes.json are needed. Build the preview first.`,
        ),
      );
    },
  );

  it('names a manifest file it cannot read', () => {
    writeNeeded();
    write('routes.json', '{');
    expect(() => readBundle(dir)).toThrow(
      /^routes\.json of the bundle cannot be read: /,
    );
  });

  it('passes on an error that is not a missing file', () => {
    writeNeeded();
    rmSync(path.join(dir, 'manifest', 'routes.json'));
    mkdirSync(path.join(dir, 'manifest', 'routes.json'));
    expect(() => readBundle(dir)).toThrow(/EISDIR/);
  });
});
