// The request body of the render and validate routes:
// `{ documents, media }`. Checked before anything else; a
// failure names the part that is wrong and becomes a 400.
import {
  type FieldPath,
  isOwnRule,
  isPathLists,
  isProbeOptions,
  type OwnRule,
  type ProbeOptions,
} from 'preview-protocol';
import { z } from 'zod';
import type { BookedOwn } from '../book/types.ts';
import type { MediaEntry, MediaMap } from '../overlay/context.ts';

// The formats of Astro's ImageMetadata.
const IMAGE_FORMATS = new Set([
  'png',
  'jpg',
  'jpeg',
  'tiff',
  'webp',
  'gif',
  'svg',
  'avif',
]);

export interface Envelope {
  documents: Record<string, unknown>;
  media: MediaMap;
  /** Set on a probe render: the overlay replaces mappable values with tokens.
   *  The options say what to leave alone. */
  probe?: true | ProbeOptions;
  /** Reserved (optional) for the base-URL pass-through; not read yet. */
  base?: string;
  /** The address book's renders only: the collections that getStaticPaths read whole while it listed the routes. */
  kept?: string[];
  /** Set by the node (pool/front.ts): the document its address book holds for the page. */
  booked?: BookedOwn;
  /** The address book's renders only: answer which documents the page shows. With `probe` by the markers in the page,
   *  without it by the values of the documents. */
  shows?: true;
  /** With `shows` and no `probe`: the fields whose values count, by document. Absent: all of them. */
  only?: Record<string, FieldPath[]>;
  /** The keys that the working copy has beyond the build, and those it no longer has: for `reference()` checks. */
  unbuilt?: { added: string[]; removed: string[] };
}

export type EnvelopeResult =
  | ({ ok: true } & Envelope)
  | { ok: false; message: string };

const isPositiveInteger = (value: unknown): value is number =>
  Number.isInteger(value) && (value as number) > 0;
const positiveInteger = (field: string) =>
  z.custom<number>(isPositiveInteger, {
    error: `"${field}" must be a positive integer`,
  });

// Messages are the text after the entry's location; `entryMessage` adds it, so
// today's 400 bodies stay as they were.
const mediaEntrySchema = z.object(
  {
    url: z
      .string({ error: '"url" must be a string' })
      .min(1, { error: '"url" must be a string' }),
    width: positiveInteger('width'),
    height: positiveInteger('height'),
    format: z.custom<string>(
      (value) => typeof value === 'string' && IMAGE_FORMATS.has(value),
      { error: `"format" must be one of ${[...IMAGE_FORMATS].join(', ')}` },
    ),
  },
  { error: 'must be an object' },
) satisfies z.ZodType<MediaEntry>;

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
// `z.record` would drop a `__proto__` key, so objects are only checked here and
// the media entries are validated one by one in `parseEnvelope`.
const objectOf = (error: string) =>
  z.custom<Record<string, unknown>>(isObject, { error });

// Checked in place, not with `z.record`, to keep a `__proto__` document key.
const probeSchema = z.union(
  [z.literal(true), z.custom<ProbeOptions>(isProbeOptions)],
  { error: '"probe" must be true or probe options' },
);

const KEPT = '"kept" must be a list of strings';

const BOOKED = '"booked" must be a route, a document and its rule';
const bookedSchema = z.object(
  {
    route: z.string({ error: BOOKED }),
    document: z.string({ error: BOOKED }),
    rule: z.custom<OwnRule>(isOwnRule, { error: BOOKED }),
  },
  { error: BOOKED },
);

const UNBUILT = '"unbuilt" must list added and removed keys';
const keyList = z.array(z.string({ error: UNBUILT }), { error: UNBUILT });

const envelopeSchema = z.object(
  {
    documents: objectOf('"documents" must be an object'),
    media: objectOf('"media" must be an object').optional(),
    probe: probeSchema.optional(),
    base: z.string().optional(),
    kept: z.array(z.string({ error: KEPT }), { error: KEPT }).optional(),
    booked: bookedSchema.optional(),
    shows: z.literal(true, { error: '"shows" must be true' }).optional(),
    // Checked in place, not with `z.record`, to keep a `__proto__` document key.
    only: z
      .custom<Record<string, FieldPath[]>>(isPathLists, {
        error: '"only" must list field paths by document',
      })
      .optional(),
    unbuilt: z
      .object({ added: keyList, removed: keyList }, { error: UNBUILT })
      .optional(),
  },
  { error: 'Body must be a JSON object with "documents"' },
);

/** The first issue as a one-line message that names the failing part. */
function entryMessage(ref: string, error: z.ZodError): string {
  const issue = error.issues[0];
  const where = `"media" entry "${ref}"`;
  if (!issue) return `${where} is invalid`;
  return issue.path.length === 0
    ? `${where} ${issue.message}`
    : `${where}: ${issue.message}`;
}

export function parseEnvelope(body: unknown): EnvelopeResult {
  const parsed = envelopeSchema.safeParse(body);
  if (!parsed.success)
    return {
      ok: false,
      message: parsed.error.issues[0]?.message ?? 'Invalid body',
    };
  // Entries are collected and then turned into an object, so that a ref named
  // `__proto__` becomes an ordinary key and not the prototype of the map.
  const media: Array<[string, MediaEntry]> = [];
  for (const [ref, value] of Object.entries(parsed.data.media ?? {})) {
    const entry = mediaEntrySchema.safeParse(value);
    if (!entry.success)
      return { ok: false, message: entryMessage(ref, entry.error) };
    media.push([ref, entry.data]);
  }
  return {
    ok: true,
    documents: parsed.data.documents,
    media: Object.fromEntries(media),
    ...(parsed.data.probe === undefined ? {} : { probe: parsed.data.probe }),
    ...(parsed.data.base === undefined ? {} : { base: parsed.data.base }),
    ...(parsed.data.kept === undefined ? {} : { kept: parsed.data.kept }),
    ...(parsed.data.booked === undefined ? {} : { booked: parsed.data.booked }),
    ...(parsed.data.shows === undefined ? {} : { shows: parsed.data.shows }),
    ...(parsed.data.only === undefined ? {} : { only: parsed.data.only }),
    ...(parsed.data.unbuilt === undefined
      ? {}
      : { unbuilt: parsed.data.unbuilt }),
  };
}
