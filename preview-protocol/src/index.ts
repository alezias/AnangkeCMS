// The postMessage protocol between an editor (parent window) and the bridge
// (preview-render-server/src/client/bridge.ts, inside the previewed page), v3,
// and the shapes of the render route's answers.
// Any editor that speaks it can drive the preview. No dependencies.

/** Bumped when a message changes shape. Carried by `preview:ready` and
 *  `preview:draft`; the render route's answers don't carry it (the route and
 *  the bridge ship in the same bundle). */
export const PROTOCOL_VERSION = 3;

/** A draft-value path into a document, from the root: object keys and list
 *  indexes in turn. For Markdown and MDX documents the body is `['body']` and
 *  a frontmatter field is `['data', ...key]` (so a schema field named body is
 *  `['data', 'body']`). Other formats keep the field's path (`['title']`). */
export type FieldPath = (string | number)[];

/** The number a number field's probe id is added to, so a probe's number token
 *  is a plain number that no real value collides with. Shared by the overlay
 *  (which writes it) and the bridge (which reads it). */
export const PROBE_NUMBER_BASE = 900000000;

/** The token of one probe id: `xcms` + base-36 id + `x`, lowercase ASCII
 *  alphanumeric (the bridge matches it case-insensitively). */
export function probeToken(id: number): string {
  return `xcms${id.toString(36)}x`;
}

/** What a render could not show. Add new
 *  values here so the render route and the editor agree on them. */
export type Limit =
  | 'mdx-body' // an MDX draft shows its saved body
  | 'schema-refinement' // a schema refinement threw instead of returning false
  | 'image-placeholder' // an empty or unresolved draft image shows the bundle's smallest image; the render names no document
  | 'markdown-plugins' // a Markdown plugin failed, or the site's markdown config did not load; the draft rendered without plugins
  | `code-language:${string}`; // a fence in a language not highlighted until publish

/** Whether a limit is an image placeholder. */
export function isImagePlaceholderLimit(limit: string): boolean {
  return limit === 'image-placeholder';
}

/** The head data of a rendered page that the bridge patches. */
export interface RenderedHead {
  title?: string;
  meta: Array<Record<string, string>>;
}

/** An image placeholder of a render: the `src` it received (`""` for an empty image). Once per `src`, with no document: the
 *  render does not know which document an empty image belongs to. */
export interface ImagePlaceholder {
  src: string;
}

/** The kinds of a probe-placed field, in one list. `ProbeKind` is derived from
 *  it, and the bridge checks the kinds of a probe's answer against it, so a kind
 *  is added here and nowhere else. */
export const PROBE_KINDS = [
  'string',
  'number',
  'link',
  'image',
  'markdown',
] as const;

/** How a probe-placed field renders, so the bridge can validate a locator
 *  against the field's current value before using it. `string` covers the string
 *  and text kinds; `image` covers the `image()` kind and public-image strings;
 *  `markdown` the body and markdown fields; image and markdown rely on the tag
 *  check alone. */
export type ProbeKind = (typeof PROBE_KINDS)[number];

/** One mappable field the probe render replaced: the token it put in the page's
 *  HTML, and the document and field path it stands for. The token carries no
 *  content, only the id. */
export interface ProbeToken {
  document: string;
  path: FieldPath;
  kind: ProbeKind;
}

/** The probe render's answer: every token the overlay allocated, and whether the
 *  5,000-token cap was reached (then the map is incomplete). */
export interface ProbeResult {
  tokens: Record<string, ProbeToken>;
  capped: boolean;
}

/** 200 answer of POST /__preview/render. */
export interface RenderResponse {
  html: string;
  head: RenderedHead;
  /** Keys of the documents the page read. */
  documents: string[];
  /** The whole-collection reads of the render (a collection name, no "/" or
   *  "data:"): the reads `documents` already expanded into their entries. */
  collections: string[];
  limits: Limit[];
  /** The image placeholders of the render, once per `src`: an empty image of either kind, and an unresolved path of an
   *  `image()` field. Each limit is the bare `image-placeholder`. */
  placeholders: ImagePlaceholder[];
  renderMs: number;
  /** For a page the site marks to reload: `reload` when the frame must load the page again, `same` when it already shows
   *  this render. Absent for a page that is patched. */
  mode?: 'reload' | 'same';
  /** Present on a probe render: the token map the bridge uses to locate fields. The `html` of a probe render is never
   *  patched into the page, and the bridge ignores its `head`. */
  probe?: ProbeResult;
}

/** Why a field failed. `invalid`: the schema rejected the value.
 *  `refinement-threw`: a refinement or transform threw instead of returning
 *  false, so the schema never judged the value (the site's code is at fault). */
export type FieldErrorKind = 'invalid' | 'refinement-threw';

/** One failing field, in the 422 answers of POST /__preview/render and /__preview/validate.
 *  `kind` is optional: bundles built before it existed send none, and a missing
 *  `kind` must be read as `invalid`. */
export interface FieldError {
  key: string;
  path: (string | number)[];
  message: string;
  kind?: FieldErrorKind;
}

/** 422 answer of POST /__preview/render and /__preview/validate: the message the editor shows, and the failing fields. */
export interface ValidationResponse {
  message: string;
  errors: FieldError[];
}

/** Metadata of an image that is not in the site's bundle. */
export interface MediaInfo {
  url: string;
  width: number;
  height: number;
  format: string;
}

/** editor -> page: the whole overlay, on every change. */
export interface DraftMessage {
  type: 'preview:draft';
  protocol: number;
  /** Document key to its raw value; `null` means deleted in the draft. */
  documents: Record<string, unknown>;
  media: Record<string, MediaInfo>;
  /** The editor's counter for this draft. Optional and additive: the answer to the draft echoes it. */
  draftId?: number;
}

/** editor -> page: turns the click-to-field mapping on and off. Off at each
 *  page load; the editor re-sends its state after each `preview:ready`. */
export interface EditClicksMessage {
  type: 'preview:edit-clicks';
  on: boolean;
}

/** editor -> page: scrolls the field of a document into view. */
export interface ScrollToMessage {
  type: 'preview:scroll-to';
  requestId: number;
  document: string;
  path: FieldPath;
}

/** What the editor may send the page. */
export type EditorMessage = DraftMessage | EditClicksMessage | ScrollToMessage;

/** page -> editor: a click on a located (or unlocated) element, with edit-clicks on. */
export interface ClickMessage {
  type: 'preview:click';
  /** Present when the map resolved the click to a document and field. */
  document?: string;
  path?: FieldPath;
  /** Always present, for the editor's fallback. */
  text: string;
  tag: string;
}

/** page -> editor: the answer to a `preview:scroll-to`. */
export interface ScrollResultMessage {
  type: 'preview:scroll-result';
  requestId: number;
  found: 'yes' | 'hidden' | 'no';
}

/** page -> editor: the fields a probe render found, per document. */
export interface ShownMessage {
  type: 'preview:shown';
  path: string;
  /** Document key to the field paths the probe located in the body and in the head (metadata), and the paths it
   *  allocated a token for (optional: absent from a bundle built before it existed). */
  documents: Record<
    string,
    { body: FieldPath[]; head: FieldPath[]; allocated?: FieldPath[] }
  >;
  /** False when the probe failed, timed out or was capped. */
  complete: boolean;
  /** The draftId of the render the answer was built for: the render whose path, bundle and reads the probe read. Absent
   *  from a bundle built before it existed, and from a probe of a render without a draft. */
  draftId?: number;
}

/** page -> editor */
export type PageMessage =
  | { type: 'preview:ready'; path: string; protocol: number }
  | {
      type: 'preview:rendered';
      path: string;
      documents: string[];
      limits: Limit[];
      /** The render's image placeholders. Optional: a bundle built before it existed sends none, and then no field is marked. */
      placeholders?: ImagePlaceholder[];
      /** The id of the draft this render answers. Absent from a bundle built before it existed. */
      draftId?: number;
      /** The whole-collection reads of the render (a collection name, without "/" or "data:"). The editor lists them. */
      collections?: string[];
      renderMs: number;
    }
  | {
      type: 'preview:error';
      path: string;
      status: number;
      message: string;
      errors?: FieldError[];
      /** The id of the draft this failure answers. Absent from a bundle built before it existed. */
      draftId?: number;
    }
  | ClickMessage
  | ScrollResultMessage
  | ShownMessage;

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** Runtime check for what the bridge receives. Only the envelope is checked;
 *  the render route validates the documents and the media entries. */
export function isDraftMessage(data: unknown): data is DraftMessage {
  return (
    isObject(data) &&
    data.type === 'preview:draft' &&
    isObject(data.documents) &&
    isObject(data.media)
  );
}

/** Whether a value is a field path: an array of object keys and list indexes. */
function isFieldPath(value: unknown): value is FieldPath {
  return (
    Array.isArray(value) &&
    value.every((part) => typeof part === 'string' || typeof part === 'number')
  );
}

/** Runtime check for the click-toggle the editor sends. */
export function isEditClicksMessage(data: unknown): data is EditClicksMessage {
  return (
    isObject(data) &&
    data.type === 'preview:edit-clicks' &&
    typeof data.on === 'boolean'
  );
}

/** Runtime check for the scroll request the editor sends. */
export function isScrollToMessage(data: unknown): data is ScrollToMessage {
  return (
    isObject(data) &&
    data.type === 'preview:scroll-to' &&
    typeof data.requestId === 'number' &&
    typeof data.document === 'string' &&
    isFieldPath(data.path)
  );
}

/** Runtime check for any message the editor sends the bridge. */
export function isEditorMessage(data: unknown): data is EditorMessage {
  return (
    isDraftMessage(data) || isEditClicksMessage(data) || isScrollToMessage(data)
  );
}

/** Runtime check for what the editor receives from the bridge. */
export function isPageMessage(data: unknown): data is PageMessage {
  if (!isObject(data)) return false;
  switch (data.type) {
    case 'preview:ready':
      return typeof data.path === 'string';
    case 'preview:rendered':
      return (
        typeof data.path === 'string' &&
        Array.isArray(data.documents) &&
        // Each limit is a string: the editor reads them as strings, and a null one would throw in the shell.
        Array.isArray(data.limits) &&
        data.limits.every((limit) => typeof limit === 'string') &&
        // Optional and additive (no protocol bump): absent from an old bundle, and an unknown key is ignored.
        (data.placeholders === undefined ||
          (Array.isArray(data.placeholders) &&
            data.placeholders.every(
              (item) => isObject(item) && typeof item.src === 'string',
            ))) &&
        (data.draftId === undefined || typeof data.draftId === 'number') &&
        (data.collections === undefined ||
          (Array.isArray(data.collections) &&
            data.collections.every((name) => typeof name === 'string'))) &&
        typeof data.renderMs === 'number'
      );
    case 'preview:error':
      return (
        typeof data.path === 'string' &&
        typeof data.status === 'number' &&
        typeof data.message === 'string' &&
        (data.errors === undefined || Array.isArray(data.errors)) &&
        (data.draftId === undefined || typeof data.draftId === 'number')
      );
    case 'preview:click':
      return (
        typeof data.text === 'string' &&
        typeof data.tag === 'string' &&
        (data.document === undefined || typeof data.document === 'string') &&
        (data.path === undefined || isFieldPath(data.path))
      );
    case 'preview:scroll-result':
      return (
        typeof data.requestId === 'number' &&
        (data.found === 'yes' || data.found === 'hidden' || data.found === 'no')
      );
    case 'preview:shown':
      return (
        typeof data.path === 'string' &&
        isObject(data.documents) &&
        Object.values(data.documents).every(
          (entry) =>
            isObject(entry) &&
            Array.isArray(entry.body) &&
            entry.body.every(isFieldPath) &&
            Array.isArray(entry.head) &&
            entry.head.every(isFieldPath) &&
            (entry.allocated === undefined ||
              (Array.isArray(entry.allocated) &&
                entry.allocated.every(isFieldPath))),
        ) &&
        typeof data.complete === 'boolean' &&
        (data.draftId === undefined || typeof data.draftId === 'number')
      );
    default:
      return false;
  }
}

/** Why a message from the other side can't be trusted to mean what we think,
 *  or null when its version matches. A missing `protocol` counts as a
 *  mismatch: it comes from a bundle built before the field existed. The guards
 *  above accept both shapes on purpose, so a mismatch is reported rather than
 *  looking like a preview that never loads. */
export function protocolMismatch(message: {
  protocol?: unknown;
}): string | null {
  if (message.protocol === PROTOCOL_VERSION) return null;
  const theirs =
    message.protocol === undefined ? 'none' : String(message.protocol);
  return `protocol mismatch: this side speaks ${PROTOCOL_VERSION}, the other sent ${theirs}; rebuild the preview bundle or update the editor`;
}
