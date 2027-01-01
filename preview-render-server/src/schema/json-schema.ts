import type { Visibility } from 'cms-contract';
// The CMS's own zod: this file runs in the build process, not in the bundle, and a CMS need not have an Astro.
import { z } from 'zod';
import { errorMessage } from '../error-message.ts';
import type { BodyHint } from '../types.ts';
import type { CollectionInfo, LoaderInfo } from './stubs-flavor1.ts';

/** One collection in schema.json. `schema` is absent when the collection has
 *  none or Zod can't export it (then `error` says why). */
export interface CollectionSchema {
  loader?: LoaderInfo;
  schema?: object;
  error?: string;
  /** Set only for a collection named in `readOnlyCollections`. */
  readOnly?: boolean;
  /** Set only for a collection named in `fixedCollections` that is not read-only. */
  fixed?: boolean;
  /** Whether the page shows the collection's Markdown body (the site config's `body`): the editor's form reads it. Absent: no hint. */
  body?: BodyHint;
  /** The site config's `visibility` entry, which the editor's switch reads. Absent: the `draft` convention. */
  visibility?: Visibility;
}

/** The collections in `fixedCollections` whose glob loader sets its own ids, minus those already read-only. The CMS
 *  cannot check that an edit keeps such an id, so these are made read-only. A name the build lacks is not listed, and the result follows the order of the collections. */
export function customIdFixedCollections(
  collections: Record<string, CollectionInfo>,
  fixedCollections?: readonly string[],
  readOnlyCollections?: readonly string[],
): string[] {
  const fixed = new Set(fixedCollections);
  const readOnly = new Set(readOnlyCollections);
  return Object.entries(collections)
    .filter(
      ([name, { loader }]) =>
        fixed.has(name) &&
        !readOnly.has(name) &&
        loader?.kind === 'glob' &&
        loader.customId === true,
    )
    .map(([name]) => name);
}

/** Shapes schema.json: a JSON Schema per collection, `image()` and
 *  `reference()` fields marked with `cms`. `io: 'input'` exports what an
 *  author writes, before transforms and defaults. A collection named in
 *  `readOnlyCollections` gets `readOnly: true`, so a create into it is refused. One in `fixedCollections` (and not
 *  read-only) gets `fixed: true`, so a create or a delete is refused.
 *  Dates and discriminated unions get their markers from `addCmsMarkers`. */
export function shapeSchemas(
  collections: Record<string, CollectionInfo>,
  readOnlyCollections?: readonly string[],
  fixedCollections?: readonly string[],
): Record<string, CollectionSchema> {
  const readOnly = new Set(readOnlyCollections);
  const fixed = new Set(fixedCollections);
  return Object.fromEntries(
    Object.entries(collections).map(([name, { loader, schema }]) => {
      const out: CollectionSchema = loader ? { loader } : {};
      if (readOnly.has(name)) out.readOnly = true;
      else if (fixed.has(name)) out.fixed = true;
      if (schema) {
        try {
          // The schema objects come from the site's zod (the flavor 1 pass bundles it), and this copy exports them. The
          // export reads no instanceof, and zod 4 keeps `.meta()` marks in a registry on globalThis, so the image mark
          // comes through; own-astro.e2e.test.ts checks it on Astro 7.3.1.
          out.schema = z.toJSONSchema(schema, {
            io: 'input',
            unrepresentable: 'any',
            override: addCmsMarkers,
          });
        } catch (error) {
          out.error = errorMessage(error);
        }
      }
      return [name, out];
    }),
  );
}

/** Whether a schema is a date, looking through one optional() (`z.date().optional()` is still a date). */
function isDateSchema(schema: z.core.$ZodType): boolean {
  const def = schema._zod.def;
  if (def.type === 'optional') {
    return isDateSchema((def as z.core.$ZodOptionalDef).innerType);
  }
  return def.type === 'date';
}

/** Adds the markers Zod's export leaves out. A date, from `z.date()` or `z.coerce.date()`, exports as
 *  `{ type: 'string', cms: 'date' }` with no `format`. A `z.discriminatedUnion` names its key in `cmsDiscriminator`; a
 *  plain `z.union` gets no such key, so `cms` stays a string everywhere. */
const addCmsMarkers: NonNullable<z.core.ToJSONSchemaParams['override']> = ({
  zodSchema,
  jsonSchema,
}) => {
  const def = zodSchema._zod.def;
  if (def.type === 'date') {
    jsonSchema.type = 'string';
    jsonSchema.cms = 'date';
  }
  // A nullable date exports as anyOf [date, null]; the marker goes on the wrapper too, so the field still reads as a date.
  // An optional() between the two (`z.date().optional().nullable()`) does not change that.
  if (def.type === 'nullable' && isDateSchema(def.innerType)) {
    jsonSchema.cms = 'date';
  }
  // Only a discriminated union has the key; a plain union has none (Zod omits it), so the `in` test alone decides.
  if (def.type === 'union' && 'discriminator' in def) {
    jsonSchema.cmsDiscriminator = def.discriminator;
  }
};
