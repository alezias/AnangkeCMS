// Bundles the editor (src/main.tsx) into dist/ with rolldown: content-hashed file names and a manifest.json that names
// them. `npm run build -w cms-editor` builds once; `-- --watch` rebuilds on every change and rewrites the manifest
// after each rebuild. cms-server serves dist/ and runs no bundler.
import { createHash } from 'node:crypto';
import {
  mkdir,
  readdir,
  readFile,
  rename,
  rm,
  writeFile,
} from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  type OutputAsset,
  type OutputChunk,
  type Plugin,
  rolldown,
  watch,
} from 'rolldown';
import { minify } from 'rolldown/utils';
import { buildThroughCache } from '../../scripts/lib/build-cache.ts';
import { editorBundleKey } from '../../scripts/lib/bundle-keys.ts';

/** What dist/manifest.json holds: the entry script, the stylesheets to link, the script of the page's head, and every
 *  file that may be served. */
export interface EditorManifest {
  readonly entry: string;
  readonly css: readonly string[];
  readonly files: readonly string[];
  /** The script the page runs in its head, before the first draw. */
  readonly boot?: string;
}

export const PACKAGE_DIR = new URL('../', import.meta.url);
const ENTRY = fileURLToPath(new URL('src/main.tsx', PACKAGE_DIR));
export const DEFAULT_OUT_DIR = fileURLToPath(new URL('dist/', PACKAGE_DIR));
const STYLESHEET = fileURLToPath(new URL('src/ui/shell.css', PACKAGE_DIR));
const BOOT_SCRIPT = fileURLToPath(new URL('src/theme-boot.js', PACKAGE_DIR));

/** The manifest of one bundle. Throws when the bundle has no entry chunk. */
export function manifestFrom(
  output: ReadonlyArray<OutputChunk | OutputAsset>,
): EditorManifest {
  const entry = output.find(
    (item): item is OutputChunk => item.type === 'chunk' && item.isEntry,
  );
  if (!entry) throw new Error('rolldown produced no entry chunk');
  const files = output.map((item) => item.fileName).sort();
  const boot = files.find((name) => name.startsWith('theme-boot-'));
  return {
    entry: entry.fileName,
    css: files.filter((name) => name.endsWith('.css')),
    files,
    ...(boot === undefined ? {} : { boot }),
  };
}

/** The `node:` specifiers a script imports. The bundle runs in a browser, so any is a mistake. */
export function findNodeImports(code: string): string[] {
  const found = code.matchAll(
    /(?:\bfrom\s*|\bimport\s*\(?\s*|\brequire\s*\(\s*)["'](node:[^"']+)["']/g,
  );
  return [...new Set([...found].map((match) => match[1] ?? ''))];
}

/** Writes the manifest next to the bundle, through a temporary file so a reader never sees half of it. */
async function writeManifest(
  dir: string,
  manifest: EditorManifest,
): Promise<void> {
  const target = `${dir}/manifest.json`;
  await writeFile(`${target}.tmp`, `${JSON.stringify(manifest, null, 2)}\n`);
  await rename(`${target}.tmp`, target);
}

/** Deletes the files of `dir` that the manifest does not list (the hashed files of an earlier watch build), and keeps manifest.json. */
export async function pruneStale(
  dir: string,
  manifest: EditorManifest,
): Promise<void> {
  const keep = new Set([...manifest.files, 'manifest.json']);
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    if (!keep.has(entry.name))
      await rm(join(dir, entry.name), { recursive: true, force: true });
  }
}

/** Runs after each write of the bundle (a build, or a rebuild in watch mode): refuses a `node:` import, writes the manifest. */
function manifestPlugin(dir: string): Plugin {
  return {
    name: 'editor-manifest',
    async writeBundle(_options, bundle) {
      const output = Object.values(bundle);
      for (const item of output) {
        if (item.type !== 'chunk') continue;
        const nodeImports = findNodeImports(item.code);
        if (nodeImports.length > 0) {
          throw new Error(
            `${item.fileName} imports ${nodeImports.join(', ')}: the editor bundle runs in a browser`,
          );
        }
      }
      const manifest = manifestFrom(output);
      await writeManifest(dir, manifest);
      await pruneStale(dir, manifest);
    },
  };
}

/** No CSS grammar reads a space after these (NO_SPACE_AFTER) or before these (NO_SPACE_BEFORE), so `minifyStylesheet` drops it. */
const NO_SPACE_AFTER = new Set(['{', '}', ';', ',', ':']);
const NO_SPACE_BEFORE = new Set(['{', '}', ';', ',']);
const HEX_DIGIT = /[0-9a-fA-F]/;
const NAME_CHARACTER = /[\w\-\u0080-\uffff]/;

function isSpace(character: string): boolean {
  return (
    character === ' ' ||
    character === '\n' ||
    character === '\r' ||
    character === '\t' ||
    character === '\f'
  );
}

/**
 * The length of the text at `at` that `minifyStylesheet` copies as it is: a string, an escape, or the contents of an
 * unquoted url(). Zero for any other text. An unclosed string ends at its line, as a CSS parser ends it.
 */
function copiedLength(css: string, at: number): number {
  const first = css.charAt(at);
  if (first === '"' || first === "'") {
    let i = at + 1;
    while (i < css.length && css.charAt(i) !== first) {
      const character = css.charAt(i);
      if (character === '\n' || character === '\r' || character === '\f')
        return i - at;
      // An escape skips the next character, or both characters of an escaped CRLF line break.
      if (character === '\\') i += css.slice(i + 1, i + 3) === '\r\n' ? 3 : 2;
      else i += 1;
    }
    return Math.min(i + 1, css.length) - at;
  }
  if (first === '\\') {
    let i = at + 1;
    if (!HEX_DIGIT.test(css.charAt(i))) return Math.min(i + 1, css.length) - at;
    while (i < at + 7 && HEX_DIGIT.test(css.charAt(i))) i += 1;
    // A hex escape ends at one whitespace character, which is part of it.
    if (css.slice(i, i + 2) === '\r\n') return i + 2 - at;
    return isSpace(css.charAt(i)) ? i + 1 - at : i - at;
  }
  if (
    css.slice(at, at + 4).toLowerCase() === 'url(' &&
    !NAME_CHARACTER.test(css.charAt(at - 1))
  ) {
    let i = at + 4;
    while (isSpace(css.charAt(i))) i += 1;
    // A quoted url() is a function: its string is copied on its own.
    if (css.charAt(i) === '"' || css.charAt(i) === "'") return 0;
    while (i < css.length && css.charAt(i) !== ')')
      i += css.charAt(i) === '\\' ? 2 : 1;
    return Math.min(i + 1, css.length) - at;
  }
  return 0;
}

/**
 * Whether a space is read between `before`, the last token written, and `after`, the first character of the next one.
 * The sets hold single characters, so an escape such as `\:` is never one of them.
 */
function needsSpace(before: string, after: string): boolean {
  return (
    before !== '' && !NO_SPACE_AFTER.has(before) && !NO_SPACE_BEFORE.has(after)
  );
}

/**
 * The stylesheet without its comments and indentation. Nothing else changes: the rules keep their order, and a string,
 * an escape or an unquoted url() is copied as it is. A run of whitespace becomes one space, and the space is dropped
 * only where `needsSpace` says no grammar reads it. A comment with no space beside it, between two tokens that need a
 * space, is kept as it is, since a space would change what it separates. A space between two words, the spaces around
 * the operators of calc() and the combinators, and the space before a colon stay.
 */
export function minifyStylesheet(css: string): string {
  let out = '';
  let last = '';
  let gap = false;
  let at = 0;
  while (at < css.length) {
    if (isSpace(css.charAt(at))) {
      gap = true;
      at += 1;
    } else if (css.startsWith('/*', at)) {
      const end = css.indexOf('*/', at + 2);
      if (end === -1)
        throw new Error('The stylesheet has a comment that is not closed.');
      const after = end + 2;
      const comment = css.slice(at, after);
      const joins =
        !gap &&
        after < css.length &&
        !isSpace(css.charAt(after)) &&
        needsSpace(last, css.charAt(after));
      if (joins) {
        out += comment;
        last = comment;
      } else {
        gap = true;
      }
      at = after;
    } else {
      const token = css.slice(at, at + (copiedLength(css, at) || 1));
      if (gap && needsSpace(last, token.charAt(0))) out += ' ';
      out += token;
      last = token;
      gap = false;
      at += token.length;
    }
  }
  return out;
}

/** A content-hashed file name of the output. */
function hashedName(stem: string, source: string, extension: string): string {
  const hash = createHash('sha256').update(source).digest('hex').slice(0, 8);
  return `${stem}-${hash}.${extension}`;
}

/** The script of the page's head is a classic script of its own, not part of the module bundle, so it is minified here:
 *  its comments are for readers of the source, not for every visit. */
function bootScriptPlugin(): Plugin {
  return {
    name: 'editor-boot-script',
    async generateBundle() {
      const { code, errors } = await minify(
        BOOT_SCRIPT,
        await readFile(BOOT_SCRIPT, 'utf8'),
        { module: false },
      );
      const [error] = errors;
      if (error !== undefined) this.error(error.message);
      const fileName = hashedName('theme-boot', code, 'js');
      this.emitFile({ type: 'asset', fileName, source: code });
    },
  };
}

/**
 * rolldown does not bundle CSS, so the stylesheet is copied into the output as a content-hashed file (manifest.css lists
 * it). The copy is `minifyStylesheet` of the source, which keeps its comments; the hash is of the copy.
 */
function stylesheetPlugin(): Plugin {
  return {
    name: 'editor-stylesheet',
    async generateBundle() {
      const source = minifyStylesheet(await readFile(STYLESHEET, 'utf8'));
      const fileName = hashedName('shell', source, 'css');
      this.emitFile({ type: 'asset', fileName, source });
    },
  };
}

/** The CMS's version, from the workspace's root package.json: the one version the product has. */
export async function productVersion(): Promise<string> {
  const text = await readFile(
    fileURLToPath(new URL('../package.json', PACKAGE_DIR)),
    'utf8',
  );
  const { version } = JSON.parse(text) as { version?: unknown };
  if (typeof version !== 'string')
    throw new Error('package.json has no version');
  return version;
}

function options(dir: string, version: string) {
  return {
    input: ENTRY,
    transform: { define: { __PRODUCT_VERSION__: JSON.stringify(version) } },
    platform: 'browser' as const,
    logLevel: 'warn' as const,
    plugins: [stylesheetPlugin(), bootScriptPlugin(), manifestPlugin(dir)],
    output: {
      dir,
      format: 'esm' as const,
      minify: true,
      entryFileNames: '[name]-[hash].js',
      chunkFileNames: '[name]-[hash].js',
      assetFileNames: '[name]-[hash][extname]',
    },
  };
}

/** One build into `dir` (emptied first). */
export async function buildEditor(
  dir: string = DEFAULT_OUT_DIR,
): Promise<void> {
  await rm(dir, { recursive: true, force: true });
  await mkdir(dir, { recursive: true });
  const { output, ...input } = options(dir, await productVersion());
  const bundle = await rolldown(input);
  try {
    await bundle.write(output);
  } finally {
    await bundle.close();
  }
}

/**
 * `buildEditor` through the content-hash cache (scripts/lib/build-cache.ts): an unchanged source reuses the last
 * build. NO_BUNDLE_CACHE=1 builds every time. Returns whether the cache served it.
 */
export async function buildEditorCached(
  dir: string = DEFAULT_OUT_DIR,
): Promise<boolean> {
  const root = fileURLToPath(new URL('../', PACKAGE_DIR));
  await rm(dir, { recursive: true, force: true });
  return buildThroughCache({
    cacheRoot: fileURLToPath(new URL('.build/bundle-cache/', PACKAGE_DIR)),
    key: editorBundleKey(root),
    target: dir,
    build: buildEditor,
  });
}

/** Rebuilds on every change until the process ends. */
export async function watchEditor(
  dir: string = DEFAULT_OUT_DIR,
): Promise<void> {
  await rm(dir, { recursive: true, force: true });
  await mkdir(dir, { recursive: true });
  const watcher = watch(options(dir, await productVersion()));
  watcher.on('event', async (event) => {
    if (event.code === 'BUNDLE_END') {
      await event.result.close();
      console.log('cms-editor: rebuilt');
    } else if (event.code === 'ERROR') {
      await event.result.close();
      console.error(`cms-editor: build failed: ${event.error.message}`);
    }
  });
  process.on('SIGINT', () => {
    void watcher.close().then(() => process.exit(0));
  });
}

if (import.meta.main) {
  try {
    if (process.argv.includes('--watch')) await watchEditor();
    else if (await buildEditorCached())
      console.log('cms-editor: reused the cached build');
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}
