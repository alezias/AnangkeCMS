// Which files under a site's src/ are pictures that the preview build imports. Each import costs build time, so an SVG,
// of which a site can hold a great many icons, is imported only when its content names it. Astro also stops the whole
// build on a picture it cannot read (a sprite with no size, a broken file), so those are left out.
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import type { AstroConfig } from 'astro';

/** The extensions of the files that `image()` accepts: Astro's VALID_INPUT_FORMATS
 *  (https://github.com/withastro/astro/blob/main/packages/astro/src/assets/consts.ts). A test keeps the two equal. */
export const PICTURE_EXTENSIONS: ReadonlySet<string> = new Set([
  '.jpeg',
  '.jpg',
  '.png',
  '.apng',
  '.tiff',
  '.webp',
  '.gif',
  '.svg',
  '.avif',
]);

export type SvgOptimizer = AstroConfig['experimental']['svgOptimizer'];

/** The form in which names and texts are compared. */
const folded = (text: string): string => text.normalize('NFC').toLowerCase();

/** `text` with its percent-escapes read, such as `my%20logo.svg`. A run of them that is no UTF-8 stays. */
function unescaped(text: string): string {
  return text.replace(/(?:%[0-9a-f]{2})+/gi, (run) => {
    try {
      return decodeURIComponent(run);
    } catch {
      return run;
    }
  });
}

/** Every string in `value`, at any depth, keys included. A value may hold itself. */
function* stringsOf(value: unknown, seen: Set<object>): Generator<string> {
  if (typeof value === 'string') yield value;
  if (typeof value !== 'object' || value === null || seen.has(value)) return;
  seen.add(value);
  if (value instanceof URL) yield value.href;
  const parts =
    value instanceof Map || value instanceof Set
      ? [...value.keys(), ...value.values()]
      : [...Object.keys(value), ...Object.values(value)];
  for (const part of parts) yield* stringsOf(part, seen);
}

/** The files among `files` whose name a string of `values` holds, anywhere in it, also written with percent-escapes. Only
 *  the name is compared, not the folder, and case is ignored: a file too many costs a little build time, one too few has
 *  its path refused on save. */
export function namedFiles(
  files: readonly string[],
  values: unknown,
): Set<string> {
  const byName = new Map<string, string[]>();
  for (const file of files) {
    const name = folded(path.basename(file));
    byName.set(name, [...(byName.get(name) ?? []), file]);
  }
  // A name can only end where its extension does, so only those places of a text are looked at.
  const endings = new Set(files.map((file) => folded(path.extname(file))));
  const lengths = new Set([...byName.keys()].map((name) => name.length));
  const found = new Set<string>();
  const look = (text: string) => {
    for (const ending of endings) {
      for (
        let at = text.indexOf(ending);
        at !== -1;
        at = text.indexOf(ending, at + 1)
      ) {
        const end = at + ending.length;
        for (const length of lengths) {
          const name = text.slice(Math.max(end - length, 0), end);
          for (const file of byName.get(name) ?? []) found.add(file);
        }
      }
    }
  };
  for (const text of stringsOf(values, new Set())) {
    look(folded(text));
    look(folded(unescaped(text)));
  }
  return found;
}

/** Rejects when Astro cannot import the file as a picture. */
export type PictureCheck = (file: string, bytes: Buffer) => Promise<void>;

interface MetadataModule {
  imageMetadata: (data: Uint8Array, src: string) => Promise<object>;
}
interface SvgModule {
  parseSvgComponentData: (
    meta: object,
    contents: string,
    svgOptimizer: SvgOptimizer,
  ) => Promise<unknown>;
}

/** The check that the Astro in `packageRoot` makes on an imported picture: it measures it, and reads an SVG as a
 *  component. Those are two of Astro's own modules, loaded here so that an Astro without them fails the build rather than
 *  every picture. */
export async function loadPictureCheck(
  packageRoot: string,
  svgOptimizer?: SvgOptimizer,
): Promise<PictureCheck> {
  const load = (file: string) =>
    import(pathToFileURL(path.join(packageRoot, 'dist/assets', file)).href);
  const { imageMetadata } = (await load('utils/metadata.js')) as MetadataModule;
  const { parseSvgComponentData } = (await load('svg/utils.js')) as SvgModule;
  return async (file, bytes) => {
    const metadata = await imageMetadata(bytes, file);
    // Astro makes a component of a file whose name ends in this exact spelling, and of no other.
    if (file.endsWith('.svg'))
      await parseSvgComponentData(
        { ...metadata, fsPath: file },
        bytes.toString('utf8'),
        svgOptimizer,
      );
  };
}

/** The files among `files` that `check` rejects. They are read one at a time, so a large folder of pictures is not held
 *  in memory. A file that cannot be opened rejects the whole call. */
export async function unreadablePictures(
  files: readonly string[],
  check: PictureCheck,
): Promise<string[]> {
  const unreadable: string[] = [];
  for (const file of files) {
    const bytes = fs.readFileSync(file);
    try {
      await check(file, bytes);
    } catch {
      unreadable.push(file);
    }
  }
  return unreadable;
}
