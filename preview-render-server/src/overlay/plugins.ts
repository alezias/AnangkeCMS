// Vite plugins of the content overlay:
// - contentImportRewrite points the `astro:content` imports of the site's modules that read content at the shim;
// - dataModules turns imported JSON files into overlay-aware modules;
// - serverOnlyTripwire fails a build whose client bundle holds overlay code.
// The overlay runs on the server only: both rewrites skip client bundles.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Plugin } from 'vite';
import {
  type ContentReads,
  contentReads,
  DYNAMIC_IMPORT,
} from './content-imports.ts';
import { dataKey } from './keys.ts';

const DATA_ID_PREFIX = '\0preview-data:';
const REWRITTEN_EXTENSIONS = new Set([
  '.astro',
  '.ts',
  '.js',
  '.tsx',
  '.jsx',
  '.mdx',
]);
const CONTENT_CONFIG = /^content\.config\.[cm]?[jt]s$/;
// from "astro:content", import "astro:content", import("astro:content")
const IMPORT_PATTERNS = [
  /(\bfrom\s*)(["'])astro:content\2/g,
  /(\bimport\s*\(?\s*)(["'])astro:content\2/g,
];

/** Replaces every import of `astro:content` in `code` with `shimImport`. With
 *  `dynamic`, only the `import()` calls: the module's other imports take nothing
 *  that reads, and have to load the real module. */
export function rewriteContentImports(
  code: string,
  shimImport: string,
  reads: ContentReads = 'static',
): string {
  const target = JSON.stringify(shimImport);
  const patterns = reads === 'dynamic' ? [DYNAMIC_IMPORT] : IMPORT_PATTERNS;
  return patterns.reduce(
    (out, pattern) => out.replace(pattern, `$1${target}`),
    code,
  );
}

function isInside(file: string, dir: string): boolean {
  const relative = path.relative(dir, file);
  return !relative.startsWith('..') && !path.isAbsolute(relative);
}

/** Does a module belong to the rewrite? Everything under the site's `src/`
 *  that Vite compiles, except the content config. */
export function isRewritten(file: string, srcDir: string): boolean {
  if (!isInside(file, srcDir)) return false;
  return (
    REWRITTEN_EXTENSIONS.has(path.extname(file)) &&
    !CONTENT_CONFIG.test(path.basename(file))
  );
}

/** Is the module compiled for the server, where the overlay applies? Vite's
 *  environment names the consumer; without an environment, the call's `ssr`
 *  flag decides. */
export function isServerCompile(
  consumer: 'client' | 'server' | undefined,
  ssr: boolean | undefined,
): boolean {
  return consumer === undefined ? ssr === true : consumer === 'server';
}

/** `enforce: 'post'`, so it sees the compiled code of `.astro` and `.mdx`
 *  files. A module that takes no read function is left on the real module: the
 *  content config may import it, and Astro loads the config before the bundle
 *  that the shim needs exists. Modules outside `src/` (npm packages,
 *  integration components) are not rewritten, so their reads aren't overlaid:
 *  they get a build warning. Client bundles are left as Astro leaves them. */
export function contentImportRewrite({
  srcDir,
  shimFile,
}: {
  srcDir: string;
  shimFile: string;
}): Plugin {
  const shim = normalize(shimFile);
  const warned = new Set<string>();
  return {
    name: 'preview-render-server:content-import-rewrite',
    enforce: 'post',
    transform(code, id, options) {
      if (!isServerCompile(this.environment?.config.consumer, options?.ssr))
        return;
      if (!code.includes('astro:content') || id.startsWith('\0')) return;
      const file = id.replace(/\?.*/s, '');
      if (normalize(file) === shim) return;
      if (isInside(path.normalize(file), path.normalize(srcDir))) {
        if (!isRewritten(path.normalize(file), path.normalize(srcDir))) return; // the content config
        const reads = contentReads(code);
        if (reads === 'none') return;
        const out = rewriteContentImports(
          code,
          shimFile.replaceAll('\\', '/'),
          reads,
        );
        return out === code ? undefined : { code: out, map: null };
      }
      // Astro's own runtime and its generated files (.astro/) read
      // `astro:content` legitimately.
      const legitimate =
        /[\\/]node_modules[\\/]astro[\\/]/.test(file) ||
        /[\\/]\.astro[\\/]/.test(file);
      if (!legitimate && !warned.has(file)) {
        warned.add(file);
        this.warn(
          `${file} imports astro:content but is outside src/: its reads won't be overlaid in previews`,
        );
      }
    },
  };
}

/** Turns each JSON file in `files` (absolute paths) that the site's code
 *  imports into a module of Proxies (data-proxy.ts). Only imports from inside
 *  `srcDir` are affected. Primitive top-level values stay as built: a Proxy
 *  can't wrap them (documented limit). `onClientImport` gets the document key of each such file that a client script imports. */
export function dataModules({
  root,
  srcDir,
  files,
  proxyFile,
  onClientImport,
}: {
  root: string;
  srcDir: string;
  files: string[];
  proxyFile: string;
  onClientImport?: (key: string) => void;
}): Plugin {
  const wanted = new Set(files.map((file) => normalize(file)));
  return {
    name: 'preview-render-server:data-modules',
    enforce: 'pre',
    async resolveId(source, importer, options) {
      if (!importer || !source.endsWith('.json') || importer.startsWith('\0'))
        return;
      const from = path.normalize(importer.replace(/\?.*/s, ''));
      if (path.relative(srcDir, from).startsWith('..')) return;
      const resolved = await this.resolve(source, importer, {
        ...options,
        skipSelf: true,
      });
      if (!resolved || !wanted.has(normalize(resolved.id))) return;
      const file = path.normalize(resolved.id.replace(/\?.*/s, ''));
      // A client bundle gets the built JSON from Vite's own plugin.
      if (!isServerCompile(this.environment?.config.consumer, options?.ssr)) {
        onClientImport?.(dataKey(toPosix(path.relative(root, file))));
        return;
      }
      // A suffix that is not .json, so Vite's own JSON plugin leaves it alone.
      return `${DATA_ID_PREFIX}${file}.js`;
    },
    load(id) {
      if (!id.startsWith(DATA_ID_PREFIX)) return;
      const file = id.slice(DATA_ID_PREFIX.length, -'.js'.length);
      return dataModuleSource(
        JSON.parse(fs.readFileSync(file, 'utf8')),
        dataKey(toPosix(path.relative(root, file))),
        proxyFile,
      );
    },
  };
}

/** Vite plugin for the client bundles only: fails the build when overlay code
 *  or a data module is in one. The overlay folder defaults to this file's own
 *  folder, found from its URL. */
export function serverOnlyTripwire(
  overlayDir: string = path.dirname(fileURLToPath(import.meta.url)),
): Plugin {
  const dir = `${normalize(overlayDir)}/`;
  return {
    name: 'preview-render-server:server-only-tripwire',
    applyToEnvironment: (environment) =>
      environment.config.consumer === 'client',
    generateBundle() {
      for (const id of this.getModuleIds()) {
        if (!id.startsWith(DATA_ID_PREFIX) && !normalize(id).startsWith(dir))
          continue;
        const importer = this.getModuleInfo(id)?.importers[0] ?? 'no importer';
        this.error(
          `server-only preview code reached a client script: ${id} (imported by ${importer}). The overlay runs on the server only; a client script gets the built values.`,
        );
      }
    },
  };
}

/** The source of a data module for `built` (the parsed JSON file). */
export function dataModuleSource(
  built: unknown,
  key: string,
  proxyFile: string,
): string {
  const lines = [
    `import { proxyData } from ${JSON.stringify(proxyFile.replaceAll('\\', '/'))};`,
    `const built = ${JSON.stringify(built)};`,
    `export default (typeof built === 'object' && built !== null) ? proxyData(${JSON.stringify(key)}, built) : built;`,
  ];
  if (typeof built === 'object' && built !== null && !Array.isArray(built)) {
    for (const [name, value] of Object.entries(built)) {
      if (!/^[A-Za-z_$][\w$]*$/.test(name) || RESERVED.has(name)) continue;
      lines.push(
        typeof value === 'object' && value !== null
          ? `export const ${name} = proxyData(${JSON.stringify(key)}, built, ${JSON.stringify(name)});`
          : `export const ${name} = built[${JSON.stringify(name)}];`,
      );
    }
  }
  return lines.join('\n');
}

const RESERVED = new Set([
  'default',
  'class',
  'function',
  'var',
  'let',
  'const',
  'import',
  'export',
  'new',
  'delete',
  'if',
  'else',
  'return',
  'switch',
  'case',
  'for',
  'while',
  'do',
  'break',
  'continue',
  'typeof',
  'void',
  'null',
  'true',
  'false',
  'this',
  'super',
  'in',
  'of',
  'try',
  'catch',
  'throw',
  'with',
  'yield',
  'await',
  'enum',
  'implements',
  'interface',
  'package',
  'private',
  'protected',
  'public',
  'static',
  'eval',
  'arguments',
  'debugger',
  'instanceof',
  'extends',
]);

function normalize(p: string): string {
  return p.replaceAll('\\', '/').replace(/\?.*/s, '').toLowerCase();
}

function toPosix(p: string): string {
  return p.replaceAll('\\', '/');
}
