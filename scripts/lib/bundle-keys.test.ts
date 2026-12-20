import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { editorBundleKey, previewBundleKey } from './bundle-keys.ts';

const made: string[] = [];

afterEach(() => {
  for (const dir of made.splice(0))
    rmSync(dir, { recursive: true, force: true });
});

const FILES = [
  'preview-render-server/src/a.ts',
  'preview-render-server/sites/sample-site.config.ts',
  'preview-render-server/test/browser/site.config.ts',
  'sample-site/src/page.astro',
  'preview-protocol/src/p.ts',
  'preview-contract/src/c.ts',
  'cms-contract/src/k.ts',
  'cms-editor/src/main.tsx',
  'cms-editor/scripts/build.ts',
  'package.json',
  'package-lock.json',
];

function makeRepo(): string {
  const root = mkdtempSync(join(tmpdir(), 'bundle-keys-'));
  made.push(root);
  for (const file of FILES) write(root, file, `// ${file}`);
  return root;
}

function write(root: string, file: string, text: string): void {
  mkdirSync(dirname(join(root, file)), { recursive: true });
  writeFileSync(join(root, file), text);
}

const CONFIG = 'sites/sample-site.config.ts';
const preview = (root: string, fixtures = '1', dev = '1') =>
  previewBundleKey(root, CONFIG, fixtures, dev);

describe('previewBundleKey', () => {
  it('is equal for unchanged inputs, in another checkout folder too', () => {
    expect(preview(makeRepo())).toBe(preview(makeRepo()));
    expect(preview(makeRepo())).toMatch(/^[0-9a-f]{32}$/);
  });

  it.each([
    ['the renderer source', 'preview-render-server/src/a.ts'],
    ['a new renderer source file', 'preview-render-server/src/b.ts'],
    ['the sample site', 'sample-site/src/page.astro'],
    ['a file added to the sample site', 'sample-site/src/new.astro'],
    ['the sites folder', 'preview-render-server/sites/sample-site.config.ts'],
    ['the protocol source', 'preview-protocol/src/p.ts'],
    ['the preview contract source', 'preview-contract/src/c.ts'],
    ['the cms contract source', 'cms-contract/src/k.ts'],
    ['the lockfile', 'package-lock.json'],
  ])('changes with %s', (_name, file) => {
    const root = makeRepo();
    const before = preview(root);
    write(root, file, 'changed');
    expect(preview(root)).not.toBe(before);
  });

  it('changes with the site config it is given', () => {
    const root = makeRepo();
    const before = previewBundleKey(root, CONFIG, '1', '1');
    const other = previewBundleKey(
      root,
      'test/browser/site.config.ts',
      '1',
      '1',
    );
    expect(other).not.toBe(before);
    write(root, 'preview-render-server/test/browser/site.config.ts', 'changed');
    expect(
      previewBundleKey(root, 'test/browser/site.config.ts', '1', '1'),
    ).not.toBe(other);
  });

  it('changes with SAMPLE_SITE_FIXTURES and with PREVIEW_DEV', () => {
    const root = makeRepo();
    expect(preview(root, '')).not.toBe(preview(root, '1'));
    expect(preview(root, '1', '')).not.toBe(preview(root, '1', '1'));
  });

  it('changes with the Node version', () => {
    const root = makeRepo();
    const before = preview(root);
    const real = process.version;
    Object.defineProperty(process, 'version', {
      value: 'v0.0.1',
      configurable: true,
    });
    try {
      expect(preview(root)).not.toBe(before);
    } finally {
      Object.defineProperty(process, 'version', {
        value: real,
        configurable: true,
      });
    }
  });

  it('ignores tool output inside the hashed folders', () => {
    const root = makeRepo();
    const before = preview(root);
    write(root, 'sample-site/node_modules/x/index.js', 'x');
    write(root, 'sample-site/.astro/types.d.ts', 'x');
    write(root, 'sample-site/dist/index.html', 'x');
    expect(preview(root)).toBe(before);
  });

  it('ignores the editor source', () => {
    const root = makeRepo();
    const before = preview(root);
    write(root, 'cms-editor/src/main.tsx', 'changed');
    expect(preview(root)).toBe(before);
  });
});

describe.each([
  ['previewBundleKey', preview],
  ['editorBundleKey', editorBundleKey],
])('%s on another runtime', (_name, keyOf) => {
  it.each([
    ['version', 'v0.0.1'],
    ['platform', 'plan9'],
    ['arch', 'riscv128'],
  ] as const)('changes with the Node %s', (property, other) => {
    const root = makeRepo();
    const before = keyOf(root);
    const real = process[property];
    Object.defineProperty(process, property, {
      value: other,
      configurable: true,
    });
    try {
      expect(keyOf(root)).not.toBe(before);
    } finally {
      Object.defineProperty(process, property, {
        value: real,
        configurable: true,
      });
    }
    expect(keyOf(root)).toBe(before);
  });
});

describe('editorBundleKey', () => {
  it('is equal for unchanged inputs', () => {
    expect(editorBundleKey(makeRepo())).toBe(editorBundleKey(makeRepo()));
  });

  it.each([
    ['the editor source', 'cms-editor/src/main.tsx'],
    ['a new editor source file', 'cms-editor/src/new.tsx'],
    ['its build script', 'cms-editor/scripts/build.ts'],
    ['the lockfile', 'package-lock.json'],
    ['the product version', 'package.json'],
    ['the cms contract source', 'cms-contract/src/k.ts'],
    ['the preview contract source', 'preview-contract/src/c.ts'],
    ['the protocol source', 'preview-protocol/src/p.ts'],
  ])('changes with %s', (_name, file) => {
    const root = makeRepo();
    const before = editorBundleKey(root);
    write(root, file, 'changed');
    expect(editorBundleKey(root)).not.toBe(before);
  });

  it('ignores the renderer source and the built bundle', () => {
    const root = makeRepo();
    const before = editorBundleKey(root);
    write(root, 'preview-render-server/src/a.ts', 'changed');
    write(root, 'cms-editor/dist/main.js', 'built');
    write(root, 'cms-editor/src/dist/x.js', 'x');
    expect(editorBundleKey(root)).toBe(before);
  });
});
