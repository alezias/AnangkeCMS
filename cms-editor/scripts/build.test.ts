import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import postcss, { type ChildNode } from 'postcss';
import type { OutputAsset, OutputChunk } from 'rolldown';
import { afterEach, describe, expect, it } from 'vitest';
import {
  buildEditor,
  DEFAULT_OUT_DIR,
  type EditorManifest,
  findNodeImports,
  manifestFrom,
  minifyStylesheet,
  productVersion,
  pruneStale,
} from './build.ts';

function chunk(fileName: string, isEntry: boolean, code = ''): OutputChunk {
  return { type: 'chunk', fileName, isEntry, code } as unknown as OutputChunk;
}
function asset(fileName: string): OutputAsset {
  return { type: 'asset', fileName } as unknown as OutputAsset;
}

describe('manifestFrom', () => {
  it('names the entry chunk, the stylesheets, and every file sorted', () => {
    expect(
      manifestFrom([
        chunk('lazy-b.js', false),
        asset('main-a.css'),
        chunk('main-a.js', true),
      ]),
    ).toEqual({
      entry: 'main-a.js',
      css: ['main-a.css'],
      files: ['lazy-b.js', 'main-a.css', 'main-a.js'],
    });
  });

  it('names the script of the page head', () => {
    expect(
      manifestFrom([chunk('main-a.js', true), asset('theme-boot-a.js')]).boot,
    ).toBe('theme-boot-a.js');
  });

  it('throws when no chunk is an entry', () => {
    expect(() => manifestFrom([chunk('a.js', false), asset('a.css')])).toThrow(
      'rolldown produced no entry chunk',
    );
  });
});

describe('findNodeImports', () => {
  it.each([
    ['import fs from "node:fs";', ['node:fs']],
    ["import{a}from'node:path';", ['node:path']],
    ['const x = await import("node:url");', ['node:url']],
    ['const y = require("node:os");', ['node:os']],
    ['import "node:crypto";', ['node:crypto']],
    ['import "node:fs"; import "node:fs";', ['node:fs']],
  ])('finds the specifier in %s', (code, expected) => {
    expect(findNodeImports(code)).toEqual(expected);
  });

  it('ignores other imports and a node: text in a string', () => {
    expect(findNodeImports('import a from "preact"; x("node:fs");')).toEqual(
      [],
    );
  });
});

/** The checks every built folder passes, a fresh build or the one in cms-editor/dist. */
function expectBuilt(dir: string): void {
  const manifest = JSON.parse(
    readFileSync(path.join(dir, 'manifest.json'), 'utf8'),
  ) as EditorManifest;
  expect(manifest.entry).toMatch(/^main-[\w-]{8,}\.js$/);
  expect(manifest.files).toContain(manifest.entry);
  expect(readdirSync(dir).sort()).toEqual(
    [...manifest.files, 'manifest.json'].sort(),
  );
  for (const file of manifest.files.filter((name) => name.endsWith('.js'))) {
    expect(findNodeImports(readFileSync(path.join(dir, file), 'utf8'))).toEqual(
      [],
    );
  }
}

describe('buildEditor', () => {
  let dir: string | undefined;
  afterEach(async () => {
    if (dir !== undefined) await rm(dir, { recursive: true, force: true });
    dir = undefined;
  });

  it('writes hashed files and a manifest that names them, with no node: import', async () => {
    dir = await mkdtemp(path.join(tmpdir(), 'cms-editor-build-'));
    await buildEditor(dir);
    expectBuilt(dir);
    const manifest = JSON.parse(
      await readFile(path.join(dir, 'manifest.json'), 'utf8'),
    ) as EditorManifest;
    const script = await readFile(path.join(dir, manifest.entry), 'utf8');
    expect(script).toContain('Documents on this page');
    // The version is the workspace's, written into the entry by the build's define; no placeholder is left.
    const rootVersion = (
      JSON.parse(
        readFileSync(new URL('../../package.json', import.meta.url), 'utf8'),
      ) as { version: string }
    ).version;
    expect(await productVersion()).toBe(rootVersion);
    expect(script).toContain(rootVersion);
    expect(script).not.toContain('__PRODUCT_VERSION__');
    // English is in the entry, the fallback; Spanish is a chunk of its own, listed in the manifest and absent from the entry.
    expect(script).toContain('Save and publish');
    expect(script).not.toContain('Guardar y publicar');
    const spanish = manifest.files.filter((name) =>
      /^es-[\w-]+\.js$/.test(name),
    );
    expect(spanish).toHaveLength(1);
    const chunk = await readFile(path.join(dir, spanish[0] ?? ''), 'utf8');
    expect(chunk).toContain('Guardar y publicar');
    expect(chunk).not.toContain('Save and publish');
  });

  it('writes the script of the page head without comments, named by the hash of the text it writes', async () => {
    dir = await mkdtemp(path.join(tmpdir(), 'cms-editor-build-'));
    await buildEditor(dir);
    const manifest = JSON.parse(
      await readFile(path.join(dir, 'manifest.json'), 'utf8'),
    ) as EditorManifest;
    const script = await readFile(path.join(dir, manifest.boot ?? ''), 'utf8');
    const source = await readFile(
      new URL('../src/theme-boot.js', import.meta.url),
      'utf8',
    );
    const hash = createHash('sha256').update(script).digest('hex').slice(0, 8);
    expect(manifest.boot).toBe(`theme-boot-${hash}.js`);
    expect(script.length).toBeLessThan(source.length);
    expect(script).not.toContain('//');
    expect(script).not.toContain('/*');
    // What it does is unchanged: a classic script that sets the kept theme on the root element.
    const root = { dataset: {} as Record<string, string> };
    new Function('localStorage', 'document', script)(
      { getItem: (key: string) => (key === 'avc:v1:theme' ? 'dark' : null) },
      { documentElement: root },
    );
    expect(root.dataset).toEqual({ theme: 'dark' });
  });

  it('writes the stylesheet without comments, named by the hash of the text it writes', async () => {
    dir = await mkdtemp(path.join(tmpdir(), 'cms-editor-build-'));
    await buildEditor(dir);
    const manifest = JSON.parse(
      await readFile(path.join(dir, 'manifest.json'), 'utf8'),
    ) as EditorManifest;
    expect(manifest.css).toHaveLength(1);
    const [name = ''] = manifest.css;
    const written = await readFile(path.join(dir, name), 'utf8');
    const source = await readFile(
      new URL('../src/ui/shell.css', import.meta.url),
      'utf8',
    );
    expect(written).toBe(minifyStylesheet(source));
    expect(name).toBe(
      `shell-${createHash('sha256').update(written).digest('hex').slice(0, 8)}.css`,
    );
  });
});

describe('minifyStylesheet', () => {
  it.each([
    [
      'drops comments and indentation',
      '/* head */\n.a {\n  color: red; /* note */\n  margin: 0 auto;\n}\n',
      '.a{color:red;margin:0 auto;}',
    ],
    [
      'keeps a comment-like text in a string',
      '.a::before {\n  content: "/* x */  y";\n}',
      '.a::before{content:"/* x */  y";}',
    ],
    [
      'keeps an escaped quote and the text after it',
      '.a { content: "say \\"/*\\" now"; }',
      '.a{content:"say \\"/*\\" now";}',
    ],
    [
      'keeps an escaped CRLF line break inside a string',
      '.a { content: "x\\\r\n  y"; }',
      '.a{content:"x\\\r\n  y";}',
    ],
    [
      'keeps the other kind of quote, and its spaces',
      ".a { font-family: 'a  b' , serif }",
      ".a{font-family:'a  b',serif}",
    ],
    [
      'keeps an unquoted url() as it is',
      '.a { background: url( data:image/svg+xml;utf8,<svg/*x*/> ) ; }',
      '.a{background:url( data:image/svg+xml;utf8,<svg/*x*/> );}',
    ],
    [
      'keeps a quoted url() with a comment-like text',
      '.a { background: url( "a /* b */.png" ) }',
      '.a{background:url( "a /* b */.png" )}',
    ],
    [
      'keeps the space of a descendant selector and of a pseudo-class',
      '.a  .b :hover { }',
      '.a .b :hover{}',
    ],
    [
      'keeps the spaces around the operators of calc()',
      '.a { width: calc(1px  +  2px); height: calc(2 * var(--x)) }',
      '.a{width:calc(1px + 2px);height:calc(2 * var(--x))}',
    ],
    [
      'keeps the space between the parts of a value, one space wide',
      '.a { margin:  0   auto }',
      '.a{margin:0 auto}',
    ],
    [
      'keeps the spaces of a custom property value, one space wide',
      '.a { --x:  1px   2px }',
      '.a{--x:1px 2px}',
    ],
    [
      'drops the space after the comma of a selector list',
      '.a ,\n  .b { }',
      '.a,.b{}',
    ],
    ['keeps the space that ends a hex escape', '.\\31 0 { }', '.\\31 0{}'],
    ['keeps an escaped space', '.a\\ b { }', '.a\\ b{}'],
    ['keeps the space after an escaped colon', '.a\\: .b { }', '.a\\: .b{}'],
    ['keeps the space after an escaped comma', '.a\\, .b { }', '.a\\, .b{}'],
    ['keeps the space after an escaped brace', '.a\\{ .b { }', '.a\\{ .b{}'],
    [
      'keeps the space after an escaped semicolon',
      '.a\\; .b { }',
      '.a\\; .b{}',
    ],
    [
      'keeps a comment between two words when no space is around it',
      '.a/* c */.b { }',
      '.a/* c */.b{}',
    ],
    [
      'keeps a comment before a pseudo-class when no space is around it',
      '.a/**/:hover { }',
      '.a/**/:hover{}',
    ],
    [
      'keeps a comment between two numbers when no space is around it',
      '.a { width: 1px/**/2px }',
      '.a{width:1px/**/2px}',
    ],
    [
      'keeps a comment between a keyword and a parenthesis',
      '@media screen and/**/(min-width: 1px) { }',
      '@media screen and/**/(min-width:1px){}',
    ],
    [
      'keeps two comments with no space between them',
      '.a/**//**/.b { }',
      '.a/**//**/.b{}',
    ],
    [
      'drops a comment that touches a block or a declaration',
      '.a/**/{ color: red;/**/margin: 0 }',
      '.a{color:red;margin:0}',
    ],
    [
      'drops a comment that has a space beside it, and keeps the space',
      '.a/* c */ .b { }',
      '.a .b{}',
    ],
    [
      'drops a comment that has a space before it, and keeps the space',
      '.a /* c */.b { }',
      '.a .b{}',
    ],
    [
      'drops a comment at the start and at the end',
      '/* a */.a { }/* b */',
      '.a{}',
    ],
    [
      'keeps the spaces of an at-rule query, and drops the space before its block',
      '@media (min-width: 40rem) and (max-width: 50rem) {\n  .a { }\n}',
      '@media (min-width:40rem) and (max-width:50rem){.a{}}',
    ],
  ])('%s', (_name, input, expected) => {
    expect(minifyStylesheet(input)).toBe(expected);
  });

  it('throws when a comment is not closed', () => {
    expect(() => minifyStylesheet('.a { }\n/* open')).toThrow(
      new Error('The stylesheet has a comment that is not closed.'),
    );
  });
});

/** A parsed rule as plain data: its selector, at-rule prelude or declaration, and the rules in its block. */
interface ParsedRule {
  readonly head: string;
  readonly body?: readonly ParsedRule[];
}

/**
 * The text with its whitespace read as a CSS grammar reads it: a run of whitespace is one space, and the space beside
 * , { } ; or after a colon goes. Strings, url() and escapes are left as they are, so an escaped `\:` is not a colon.
 */
function canonicalSpacing(text: string): string {
  return text
    .split(
      /(url\([^)]*\)|"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'|\\[0-9a-f]{1,6}(?:\r\n|[ \t\r\n\f])?|\\[\s\S])/i,
    )
    .map((part, index) =>
      index % 2 === 1
        ? part
        : part
            .replace(/\s+/g, ' ')
            .replace(/ ?([,{};]) ?/g, '$1')
            .replace(/: /g, ':'),
    )
    .join('')
    .trim();
}

function parsedNodes(nodes: readonly ChildNode[]): ParsedRule[] {
  const rules: ParsedRule[] = [];
  for (const node of nodes) {
    if (node.type === 'decl') {
      const important = node.important ? ' !important' : '';
      rules.push({
        head: `${node.prop}:${canonicalSpacing(node.value)}${important}`,
      });
    } else if (node.type === 'rule') {
      rules.push({
        head: canonicalSpacing(node.selector),
        body: parsedNodes(node.nodes),
      });
    } else if (node.type === 'atrule') {
      rules.push({
        head: `@${node.name} ${canonicalSpacing(node.params)}`,
        body: parsedNodes(node.nodes ?? []),
      });
    }
  }
  return rules;
}

/** The rules of a stylesheet as a parser reads them, in order. Comments are not rules. */
function parsedRules(css: string): ParsedRule[] {
  return parsedNodes(postcss.parse(css).nodes);
}

describe('the parsed rules of the editor stylesheet', () => {
  it('are the same after minifying, and the minified text has no comment', async () => {
    const source = await readFile(
      new URL('../src/ui/shell.css', import.meta.url),
      'utf8',
    );
    const minified = minifyStylesheet(source);
    expect(source).toContain('/*');
    expect(minified).not.toContain('/*');
    expect(parsedRules(source).length).toBeGreaterThan(0);
    expect(parsedRules(minified)).toEqual(parsedRules(source));
  });

  it('tell a removed space that matters, a changed string and a dropped comma space apart', () => {
    expect(parsedRules('.a { width: calc(1px+2px) }')).not.toEqual(
      parsedRules('.a { width: calc(1px + 2px) }'),
    );
    expect(parsedRules('.a b { }')).not.toEqual(parsedRules('.ab { }'));
    expect(parsedRules('.a { content: "/* x */" }')).not.toEqual(
      parsedRules('.a { content: "" }'),
    );
    expect(parsedRules('.a , .b { }')).toEqual(parsedRules('.a,.b{}'));
    expect(parsedRules('.a\\: .b { }')).not.toEqual(parsedRules('.a\\:.b { }'));
  });
});

describe.skipIf(!existsSync(path.join(DEFAULT_OUT_DIR, 'manifest.json')))(
  'cms-editor/dist, when it is built',
  () => {
    it('holds hashed files, a manifest, and no node: import', () => {
      expectBuilt(DEFAULT_OUT_DIR);
    });
  },
);

describe('pruneStale', () => {
  it('deletes the files and folders the manifest does not list, and keeps the listed ones and manifest.json', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'cms-editor-prune-'));
    try {
      await writeFile(path.join(dir, 'main-new.js'), 'new');
      await writeFile(path.join(dir, 'main-old.js'), 'old');
      await writeFile(path.join(dir, 'manifest.json'), '{}');
      await mkdir(path.join(dir, 'old-dir'));
      await pruneStale(dir, {
        entry: 'main-new.js',
        css: [],
        files: ['main-new.js'],
      });
      expect(readdirSync(dir).sort()).toEqual(['main-new.js', 'manifest.json']);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
