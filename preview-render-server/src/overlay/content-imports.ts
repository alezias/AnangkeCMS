// What a module takes from `astro:content`. Only the read functions differ in a preview (content-shim.ts); the shim
// hands everything else through from the real module, so a module that takes none of them needs no rewrite.
import { parseSync } from 'rolldown/utils';

/** The exports of `astro:content` that the shim replaces. */
export const READ_FUNCTIONS: ReadonlySet<string> = new Set([
  'getCollection',
  'getEntry',
  'getEntries',
  'render',
]);

/** An `import('astro:content')` call. The text is matched, so one in a comment (a JSDoc type) counts too. */
export const DYNAMIC_IMPORT = /(\bimport\s*\(\s*)(["'])astro:content\2/g;

/** `static`: an import or re-export that may give the module a read function as it loads. `dynamic`: only an
 *  `import('astro:content')`. `none`: no way to read content. */
export type ContentReads = 'static' | 'dynamic' | 'none';

interface Name {
  name?: string;
  value?: string;
}

const isRead = (name: Name) => {
  const text = name.name ?? name.value ?? '';
  // A default import or re-export is not a name the module has; it counts, so that doubt rewrites.
  return text === 'default' || READ_FUNCTIONS.has(text);
};

/** `code` is JavaScript: TypeScript is already removed. Code that does not parse counts as `static`. */
export function contentReads(code: string): ContentReads {
  const { program, errors } = parseSync('module.js', code);
  if (errors.length > 0) return 'static';
  const reads = program.body.some((node) => {
    switch (node.type) {
      case 'ImportDeclaration':
        return (
          node.source.value === 'astro:content' &&
          node.specifiers.some(
            (specifier) =>
              specifier.type !== 'ImportSpecifier' ||
              isRead(specifier.imported),
          )
        );
      case 'ExportNamedDeclaration':
        return (
          node.source?.value === 'astro:content' &&
          node.specifiers.some((specifier) => isRead(specifier.local))
        );
      case 'ExportAllDeclaration':
        return node.source.value === 'astro:content';
      default:
        return false;
    }
  });
  if (reads) return 'static';
  return code.search(DYNAMIC_IMPORT) === -1 ? 'none' : 'dynamic';
}
