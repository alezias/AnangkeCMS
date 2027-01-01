// Which copy of a package the build takes for the CMS's own code. In a build a plain import stays outside the bundle when it
// resolves from the site's folder, whichever module has it, and the bundle then loads the site's copy. A site that brings
// its own packages can have another version of one the CMS uses, such as Zod 3, so the CMS's imports are answered here.
import { isBuiltin } from 'node:module';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
// As an import resolves, from any folder: `require.resolve` answers with a package's CommonJS file, and
// `import.meta.resolve` takes another importer only with a Node flag.
import { ResolverFactory } from 'rolldown/experimental';
import type { Plugin } from 'vite';

const ADAPTER = '@astrojs/node';
const MARKDOWN = '@astrojs/markdown-remark';

/** The folders of the CMS's source that a build compiles in. */
const CMS_SOURCES = [
  'preview-render-server',
  'preview-contract',
  'preview-protocol',
  'cms-contract',
].map((name) => path.resolve(import.meta.dirname, '../..', name, 'src'));

/** True for the package itself and for a file of it. */
function isOf(name: string, specifier: string): boolean {
  return specifier === name || specifier.startsWith(`${name}/`);
}

/**
 * The build plugin that gives an import of the CMS the CMS's copy. An import of the CMS is one by its own source, or by a
 * package that was answered with its copy. The rest of the rule:
 *
 * - `astro` is always the site's. The Node adapter is always the CMS's, whoever imports it.
 * - The renderer of Markdown drafts is the copy the site resolves, then the one the site's Astro resolves, else the CMS's.
 *   An import of it by Astro or by the site is not answered: with the CMS's copy the preview could draw what the live site
 *   cannot.
 * - An import that the site resolves to the same file is left alone.
 *
 * A copy stays outside the bundle, at its own place, so that Node finds its dependencies beside it and not those of the
 * site. Only the adapter is compiled in: it imports modules that the build makes.
 */
export function cmsPackages(
  siteRoot: string,
  siteAstroRoot: string,
  cmsSources: readonly string[] = CMS_SOURCES,
): Plugin {
  // As Node resolves an import.
  const resolver = new ResolverFactory({
    conditionNames: ['node', 'import', 'module-sync'],
    extensions: ['.js', '.json', '.node'],
    mainFields: ['main'],
  });
  const resolveFrom = (folder: string, specifier: string) =>
    resolver.sync(folder, specifier).path;
  const site = path.resolve(siteRoot);
  const renderer = cmsSources[0] ?? import.meta.dirname;
  const adapter = resolveFrom(renderer, ADAPTER);
  const compiled = cmsSources.map(folderKey);
  if (adapter !== undefined) {
    const at = toPosix(adapter).lastIndexOf(`/${ADAPTER}/`);
    compiled.push(folderKey(adapter.slice(0, at + ADAPTER.length + 1)));
  }
  return {
    name: 'preview-render-server:cms-packages',
    enforce: 'pre',
    // The browser's modules are all compiled in, each with the copy beside its importer.
    applyToEnvironment: (environment) =>
      environment.config.consumer === 'server',
    resolveId(source, importer) {
      if (!isPackage(source) || isOf('astro', source)) return;
      const isAdapter = isOf(ADAPTER, source);
      const from = importer?.replace(/\?.*/s, '');
      const byCms =
        from !== undefined &&
        compiled.some((folder) =>
          toPosix(from).toLowerCase().startsWith(folder),
        );
      if (!isAdapter && !byCms) return;
      const inSite = resolveFrom(site, source);
      if (isOf(MARKDOWN, source)) {
        if (inSite !== undefined) return;
        const inAstro = resolveFrom(siteAstroRoot, source);
        if (inAstro !== undefined) return outside(inAstro);
      }
      const ours = resolveFrom(
        isAdapter || from === undefined ? renderer : path.dirname(from),
        source,
      );
      // A package of this workspace is source of the CMS, and is compiled in as any import of a file is.
      if (ours === undefined || ours === inSite || !isInstalled(ours)) return;
      return isAdapter ? toPosix(ours) : outside(ours);
    },
  };
}

function outside(file: string): { id: string; external: true } {
  return { id: pathToFileURL(file).href, external: true };
}

function isInstalled(file: string): boolean {
  return toPosix(file).includes('/node_modules/');
}

/** True for a package's name or a file of a package: not a path, not a Node builtin, not a module the build makes. */
function isPackage(specifier: string): boolean {
  return (
    !isBuiltin(specifier) &&
    /^(?:@[a-z0-9~-][\w.~-]*\/)?[a-z0-9~-][\w.~-]*(?:\/[^:]*)?$/i.test(
      specifier,
    )
  );
}

/** How a folder's files start, on a disk that can ignore case. */
function folderKey(folder: string): string {
  return `${toPosix(path.resolve(folder)).toLowerCase()}/`;
}

function toPosix(file: string): string {
  return file.replaceAll('\\', '/');
}
