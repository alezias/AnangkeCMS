// Which copy of a package the build takes, for the two packages of the CMS that meet the site's Astro: the Node adapter
// and the Markdown renderer. A site can bring its own packages, in a node_modules folder that the CMS's own packages are
// not in, and then a plain import finds the site's copy or none.
import { createRequire } from 'node:module';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import type { Plugin } from 'vite';

const ADAPTER = '@astrojs/node';
const MARKDOWN = '@astrojs/markdown-remark';

/** True for the package itself and for a file of it. */
function isOf(name: string, specifier: string): boolean {
  return specifier === name || specifier.startsWith(`${name}/`);
}

/** The file that `specifier` is, seen from the module or folder manifest at `from`, or undefined when there is none. */
function resolveFrom(from: string, specifier: string): string | undefined {
  try {
    return createRequire(from).resolve(specifier);
  } catch {
    return undefined;
  }
}

/**
 * The build plugin that gives the adapter: always the CMS's copy, whatever the site has, and with its own dependencies
 * from the CMS too. Its `astro` imports are left alone: they stay in the bundle as they are, and find the site's Astro
 * there. An import that both sides resolve to the same file is left alone as well.
 */
export function cmsAdapter(
  siteRoot: string,
  cmsFile: string = import.meta.filename,
): Plugin {
  const fromSite = path.join(path.resolve(siteRoot), 'package.json');
  const manifest = resolveFrom(cmsFile, `${ADAPTER}/package.json`);
  const adapterFolder =
    manifest === undefined
      ? undefined
      : `${toPosix(path.dirname(manifest)).toLowerCase()}/`;
  return {
    name: 'preview-render-server:cms-adapter',
    enforce: 'pre',
    resolveId(source, importer) {
      const fromAdapter =
        adapterFolder !== undefined &&
        importer !== undefined &&
        toPosix(importer).toLowerCase().startsWith(adapterFolder);
      let ours: string | undefined;
      if (isOf(ADAPTER, source)) ours = resolveFrom(cmsFile, source);
      else if (fromAdapter && isPackage(source) && !isOf('astro', source))
        ours = resolveFrom(importer.replace(/\?.*/s, ''), source);
      if (ours === undefined || ours === resolveFrom(fromSite, source)) return;
      return ours;
    },
  };
}

/**
 * The build plugin that gives the renderer of Markdown drafts its package: the one the site resolves, then the one the
 * site's Astro resolves, else the CMS's. Only an import by a module in `cmsSource`, the CMS's own source, is answered. An
 * import by Astro or by the site finds what the site's real build finds: with the CMS's copy the preview could draw what
 * the live site cannot. A copy that the bundle would not find by itself stays outside the bundle, at its own place, so
 * that its dependencies are its own and not those of the site, which can have other versions.
 */
export function draftMarkdown(
  siteRoot: string,
  siteAstroRoot: string,
  cmsSource: string = import.meta.dirname,
): Plugin {
  const source = `${toPosix(path.resolve(cmsSource)).toLowerCase()}/`;
  const inSite = path.join(path.resolve(siteRoot), 'package.json');
  return {
    name: 'preview-render-server:draft-markdown',
    enforce: 'pre',
    resolveId(specifier, importer) {
      if (
        specifier !== MARKDOWN ||
        importer === undefined ||
        !toPosix(importer).toLowerCase().startsWith(source) ||
        resolveFrom(inSite, MARKDOWN) !== undefined
      )
        return;
      const file =
        resolveFrom(path.join(siteAstroRoot, 'package.json'), MARKDOWN) ??
        resolveFrom(path.join(cmsSource, 'package.json'), MARKDOWN);
      if (file === undefined) return;
      return { id: pathToFileURL(file).href, external: true };
    },
  };
}

/** True for a package's name or a file of a package: not a path, not a Node builtin, not a module the build makes. */
function isPackage(specifier: string): boolean {
  return /^(?:@[a-z0-9~-][\w.~-]*\/)?[a-z0-9~-][\w.~-]*(?:\/[^:]*)?$/i.test(
    specifier,
  );
}

function toPosix(file: string): string {
  return file.replaceAll('\\', '/');
}
