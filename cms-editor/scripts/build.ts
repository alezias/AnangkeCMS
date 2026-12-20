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
import { buildThroughCache } from '../../scripts/lib/build-cache.ts';
import { editorBundleKey } from '../../scripts/lib/bundle-keys.ts';

/** What dist/manifest.json holds: the entry script, the stylesheets to link, and every file that may be served. */
export interface EditorManifest {
  readonly entry: string;
  readonly css: readonly string[];
  readonly files: readonly string[];
}

export const PACKAGE_DIR = new URL('../', import.meta.url);
const ENTRY = fileURLToPath(new URL('src/main.tsx', PACKAGE_DIR));
export const DEFAULT_OUT_DIR = fileURLToPath(new URL('dist/', PACKAGE_DIR));
const STYLESHEET = fileURLToPath(new URL('src/ui/shell.css', PACKAGE_DIR));

/** The manifest of one bundle. Throws when the bundle has no entry chunk. */
export function manifestFrom(
  output: ReadonlyArray<OutputChunk | OutputAsset>,
): EditorManifest {
  const entry = output.find(
    (item): item is OutputChunk => item.type === 'chunk' && item.isEntry,
  );
  if (!entry) throw new Error('rolldown produced no entry chunk');
  const files = output.map((item) => item.fileName).sort();
  return {
    entry: entry.fileName,
    css: files.filter((name) => name.endsWith('.css')),
    files,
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

/** rolldown does not bundle CSS, so the stylesheet is copied into the output as a content-hashed file (manifest.css lists it). */
function stylesheetPlugin(): Plugin {
  return {
    name: 'editor-stylesheet',
    async generateBundle() {
      const source = await readFile(STYLESHEET, 'utf8');
      const hash = createHash('sha256')
        .update(source)
        .digest('hex')
        .slice(0, 8);
      this.emitFile({ type: 'asset', fileName: `shell-${hash}.css`, source });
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
    plugins: [stylesheetPlugin(), manifestPlugin(dir)],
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
