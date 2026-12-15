// The overlay's probe render: replaces every mappable value of a document with
// a token, so the bridge can locate where each field appears in the page's
// HTML. The kinds come from the editor's field tree (cms-contract), exactly as
// the save's public-image check reads them, so the probe and the form agree.
// A token carries no content, only an id; the probe HTML is never shown,
// patched or cached as the page.
import type { ImageMetadata } from 'astro';
import { type FieldNode, fieldTree } from 'cms-contract';
import type { FieldPath, ProbeToken } from 'preview-protocol';

/** The number a number field's id is added to: large enough that no real value
 *  collides with it, still a plain number so arithmetic on the value keeps
 *  working in the probe render. */
export const NUMBER_BASE = 900000000;

/** The most tokens one probe allocates. Past it the probe is capped and the
 *  rest of the values are left alone. */
export const PROBE_TOKEN_CAP = 5000;

/** Marks a probe-tagged ImageMetadata, so the image service passes it through
 *  unchanged instead of optimizing it. */
export const PROBE_TAG = Symbol.for('preview-render-server.probe');

/** ImageMetadata the probe tagged: its `src` carries the token as a fragment. */
export type TaggedProbeImage = ImageMetadata & { [PROBE_TAG]: true };

/** Whether a value is a probe-tagged image. */
export function isProbeMetadata(value: unknown): value is TaggedProbeImage {
  return (
    typeof value === 'object' &&
    value !== null &&
    (value as Record<symbol, unknown>)[PROBE_TAG] === true
  );
}

/** The token of one id: `xcms` + base-36 id + `x`, lowercase ASCII
 *  alphanumeric (the bridge matches it case-insensitively). */
export function tokenOf(id: number): string {
  return `xcms${id.toString(36)}x`;
}

/** The state of one probe render: the tokens it allocated and the cap flag. */
export interface ProbeState {
  /** Token to the document and field path it stands for. */
  readonly entries: Map<string, ProbeToken>;
  capped: boolean;
  next: number;
}

export function createProbe(): ProbeState {
  return { entries: new Map(), capped: false, next: 1 };
}

/** The probe's answer, as the render route sends it. */
export function probeResult(probe: ProbeState): {
  tokens: Record<string, ProbeToken>;
  capped: boolean;
} {
  return { tokens: Object.fromEntries(probe.entries), capped: probe.capped };
}

/** One document the probe walks: its parsed data and body, the schema.json
 *  entry that names the kinds, and the document key the tokens name. */
export interface ProbeInput {
  data: unknown;
  body: string | undefined;
  /** The collection's schema.json entry (ui hints included), or undefined. */
  entry: unknown;
  format: 'json' | 'md' | 'mdx';
  document: string;
}

type Obj = Record<string, unknown>;

/** A string that is a URL the probe keeps whole: an absolute URL (a scheme) or
 *  a site-absolute path. The token is appended as a fragment, so `new URL()`
 *  and path checks still work on the probe value. */
const ABSOLUTE_URL = /^[a-z][a-z0-9+.-]*:/i;

function isUrlLike(text: string): boolean {
  return text.startsWith('/') || ABSOLUTE_URL.test(text);
}

function isObject(value: unknown): value is Obj {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isImageMetadata(value: unknown): value is ImageMetadata {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as { src?: unknown }).src === 'string'
  );
}

/** The next id and its token, or undefined past the cap (which is then set). */
function nextToken(
  probe: ProbeState,
): { id: number; token: string } | undefined {
  if (probe.next > PROBE_TOKEN_CAP) {
    probe.capped = true;
    return undefined;
  }
  const id = probe.next;
  probe.next += 1;
  return { id, token: tokenOf(id) };
}

/** Allocates one token for a string-shaped value and records its field. */
function allocate(
  probe: ProbeState,
  document: string,
  path: FieldPath,
): string | undefined {
  const allocated = nextToken(probe);
  if (allocated === undefined) return undefined;
  probe.entries.set(allocated.token, { document, path });
  return allocated.token;
}

/** The body with a token paragraph before the text, so the token is the first
 *  paragraph element of the rendered Markdown. */
function probedBody(probe: ProbeState, body: string, document: string): string {
  const token = allocate(probe, document, ['body']);
  return token === undefined ? body : `${token}\n\n${body}`;
}

/** Replaces the mappable values of `value`, walking `fields` (a group's own, or
 *  a union branch's). Keys the fields do not name ("Other fields") stay. */
function replaceFields(
  probe: ProbeState,
  fields: readonly FieldNode[],
  value: Obj,
  path: FieldPath,
  document: string,
): Obj {
  return Object.fromEntries(
    Object.entries(value).map(([key, child]) => {
      const field = fields.find((node) => node.key === key);
      return field === undefined
        ? [key, child]
        : [key, walk(probe, field, child, [...path, key], document)];
    }),
  );
}

/** One value of a document, replaced by its kind. Lists and groups recurse;
 *  hidden fields (a union's discriminator) and non-mappable kinds stay. */
function walk(
  probe: ProbeState,
  node: FieldNode,
  value: unknown,
  path: FieldPath,
  document: string,
): unknown {
  if (node.hidden) return value;
  switch (node.kind) {
    case 'string':
    case 'text': {
      if (typeof value !== 'string') return value;
      const token = allocate(probe, document, path);
      if (token === undefined) return value;
      return isUrlLike(value) ? `${value}#${token}` : `${token} ${value}`;
    }
    case 'markdown': {
      if (typeof value !== 'string') return value;
      const token = allocate(probe, document, path);
      if (token === undefined) return value;
      return `${token}\n\n${value}`;
    }
    case 'image': {
      if (!isImageMetadata(value)) return value;
      const token = allocate(probe, document, path);
      if (token === undefined) return value;
      return { ...value, src: `${value.src}#${token}`, [PROBE_TAG]: true };
    }
    case 'number': {
      if (typeof value !== 'number' || !Number.isInteger(value)) return value;
      const allocated = nextToken(probe);
      if (allocated === undefined) return value;
      probe.entries.set(allocated.token, { document, path });
      return NUMBER_BASE + allocated.id;
    }
    case 'list': {
      if (!Array.isArray(value)) return value;
      return value.map((item, index) =>
        walk(probe, node.item, item, [...path, index], document),
      );
    }
    case 'group': {
      if (!isObject(value)) return value;
      return replaceFields(probe, node.fields, value, path, document);
    }
    case 'union': {
      if (!isObject(value)) return value;
      const type = value[node.discriminator];
      const branch = node.branches.find((item) => item.type === type);
      return branch === undefined
        ? value
        : replaceFields(probe, branch.fields, value, path, document);
    }
    default:
      return value;
  }
}

/** The document's data and body with every mappable value replaced. The field
 *  tree is built without a value, so an image field keeps its kind even though
 *  its parsed value is an ImageMetadata, and a string keeps its kind whether or
 *  not it holds a line break (the replacement is the same either way). */
export function replaceEntry(
  probe: ProbeState,
  input: ProbeInput,
): { data: unknown; body: string | undefined } {
  const tree = fieldTree({
    document: { format: input.format },
    entry: input.entry,
  });
  const data = isObject(input.data)
    ? replaceFields(probe, tree.fields, input.data, [], input.document)
    : input.data;
  const body =
    input.body === undefined
      ? undefined
      : probedBody(probe, input.body, input.document);
  return { data, body };
}
