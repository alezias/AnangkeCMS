// The postMessage protocol between an editor (parent window) and the bridge
// (preview-render-server/src/client/bridge.ts, inside the previewed page), v4,
// and the shapes of the render route's answers.
// Any editor that speaks it can drive the preview. No dependencies.

/** Bumped when a message changes shape. Carried by `preview:ready` and
 *  `preview:draft`; the render route's answers don't carry it (the route and
 *  the bridge ship in the same bundle). */
export const PROTOCOL_VERSION = 5;

/** A draft-value path into a document, from the root: object keys and list
 *  indexes in turn. For Markdown and MDX documents the body is `['body']` and
 *  a frontmatter field is `['data', ...key]` (so a schema field named body is
 *  `['data', 'body']`). Other formats keep the field's path (`['title']`). */
export type FieldPath = (string | number)[];

/** The token of one probe id: `xcms` + base-36 id + `x`, lowercase ASCII
 *  alphanumeric (the bridge matches it case-insensitively). */
export function probeToken(id: number): string {
  return `xcms${id.toString(36)}x`;
}

/** What a render could not show. Add new
 *  values here so the render route and the editor agree on them. */
export type Limit =
  | 'mdx-body' // an MDX draft shows its saved body
  | `mdx-unshown:${string}` // the text of the MDX document with this key differs from the built one, which is shown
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
export const PROBE_KINDS = ['string', 'link', 'image', 'markdown'] as const;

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
  /** A body that starts with a list: its first block is the list around its token, not the item or the paragraph. */
  list?: true;
  /** A body that starts with a quote: its first block is the quote around its token, not the paragraph in it. */
  quote?: true;
  /** The mark at the end of a body, in its last line that can take one, beside the token of the field. It is no position of
   *  the field. `last`: the body shows nothing after the block that holds it. `more`: it does (a code block, HTML, a table),
   *  so only the blocks up to the mark are known to be the body's. */
  end?: 'last' | 'more';
  /** A field of a Markdown frontmatter: the `data` its path starts with is no group of the document. */
  frontmatter?: true;
}

/** The probe render's answer: every token the overlay allocated, and whether the
 *  5,000-token cap of collection entries was reached (then the map is incomplete). */
export interface ProbeResult {
  tokens: Record<string, ProbeToken>;
  capped: boolean;
  /** Document key to the fields the probe left alone, and the fields of a document that code outside the probe reads too.
   *  The latter also have a token: without a position, whether the page shows them is unknown. */
  skipped?: Record<string, FieldPath[]>;
  /** The fields that name another document. Absent when there is none, and from a bundle built before it existed. */
  references?: FieldReference[];
  /** The list items that have an `id`, which a `data-cms` mark can name them by. Absent when there is none. */
  items?: ListItemId[];
  /** The fields of JSON data files that name a picture by its path. They get no token: the page finds one by its address.
   *  Absent when there is none, and from a bundle built before it existed. */
  pictures?: ProbePictures;
}

/** The picture paths of a probe, and what the page needs to compare them with its addresses. */
export interface ProbePictures {
  /** The site's `base`, when it is not at the root. */
  base?: string;
  fields: PictureField[];
}

/** A field whose value is the path of a picture. */
export interface PictureField {
  document: string;
  path: FieldPath;
  value: string;
}

/** A list item with an id of its own. */
export interface ListItemId {
  document: string;
  /** The path of the item: it ends with its index. */
  path: FieldPath;
  id: string;
}

/** A field that names another document, and the key of that document. */
export interface FieldReference {
  document: string;
  path: FieldPath;
  target: string;
}

/** What a probe render must leave alone. One shape for the render request,
 *  `preview:probe-options` and `preview:shown`. */
export interface ProbeOptions {
  /** No tokens in the values of JSON documents. */
  json?: false;
  /** Document key to the fields that get no token. */
  exclude?: Record<string, FieldPath[]>;
}

/** The landmark element a field is located in. */
export type Landmark = 'header' | 'nav' | 'main' | 'aside' | 'footer';

/** How the render found the document of a page: the settings file names it for the address, it is the entry in the props
 *  of getStaticPaths, an entry read by name during the render that matches a param, or a param matches one entry of the
 *  collections getStaticPaths read. */
export type OwnRule = 'pages' | 'props' | 'read' | 'param';

/** The rules this side knows. A render that names another rule still counts; its `own` is dropped. */
const OWN_RULES: ReadonlySet<string> = new Set<OwnRule>([
  'pages',
  'props',
  'read',
  'param',
]);

/** Whether a rule of a render's `own` is one this side knows. */
export function isOwnRule(value: unknown): value is OwnRule {
  return typeof value === 'string' && OWN_RULES.has(value);
}

/** The document a page is about. */
export interface OwnDocument {
  document: string;
  rule: OwnRule;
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
  /** The page's own document. Absent when no rule finds exactly one, and from a bundle built before it existed. */
  own?: OwnDocument;
  /** Keys of the entries read by name during the page's render; what getStaticPaths read is not in it. Absent from a
   *  bundle built before it existed. */
  named?: string[];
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
  /** The file of each document the build lacks that is not at the usual one (the render request's `files`). Optional and
   *  additive. */
  files?: Record<string, string>;
  /** The editor's counter for this draft. Optional and additive: the answer to the draft echoes it. */
  draftId?: number;
  /** The list items added since the last save, for the page to mark once this draft is on it. Optional and additive. */
  added?: readonly AddedItem[];
}

/** A list item added since the last save, and what the page shows for it. */
export interface AddedItem {
  document: string;
  /** Its place in the sent documents; for one that is left out of them, the place it would take. */
  path: FieldPath;
  /** The words of its tag. An `open` item has one only while something is to fill in. */
  tag?: string | undefined;
  /** `open`: added since the last save, so it has a light tint over it until the save, and its tag if it has one. `line`:
   *  it is left out, and a line stands where it would go. Absent: the tag alone, or nothing but the page going there. */
  mark?: 'open' | 'line' | undefined;
  /** The number of the add that the page is to bring into view, once. */
  go?: number | undefined;
}

/** editor -> page: turns the click-to-field mapping on and off. Off at each
 *  page load; the editor re-sends its state after each `preview:ready`. */
export interface EditClicksMessage {
  type: 'preview:edit-clicks';
  on: boolean;
}

/** editor -> page: the name of the field the page asked about with `preview:hover`. The page draws the outline with it
 *  only while the pointer still rests on that field. */
export interface HoverNameMessage {
  type: 'preview:hover-name';
  document: string;
  path: FieldPath;
  name: string;
}

/** page -> editor: a mouse pointer rests on a field whose position is known, with edit-clicks on. Sent for the outline
 *  and the name only: the editor changes nothing for it. It carries the payload of `preview:click`; the editor reads the
 *  fields named here and ignores the others. */
export interface HoverMessage {
  type: 'preview:hover';
  document: string;
  path: FieldPath;
  /** As in `preview:click`: for a body, the text of the block under the pointer. */
  text?: string;
  /** As in `preview:click`: on a text of a part the page does not know, a click looks for that text. */
  target?: ClickMessage['target'];
  /** The `data-cms` mark at the place, as in `preview:click`. */
  mark?: string;
  /** As in `preview:click`: the text is the whole text of a link or a button. */
  whole?: true;
}

/** editor -> page: scrolls the field of a document into view. */
export interface ScrollToMessage {
  type: 'preview:scroll-to';
  requestId: number;
  document: string;
  path: FieldPath;
  /** Move only when no part of what the page outlines for the path is in view. */
  ifAway?: boolean;
}

/** editor -> page: asks for the answers for the fields of a document, the one open in the form. The page gives them with
 *  `preview:shown`, now and after each later probe, until it is asked for another document. */
export interface FieldsMessage {
  type: 'preview:fields';
  document: string;
}

/** editor -> page: marks a field in the page, or clears the mark (`none`). The mark goes round the element that stands for
 *  the field, or for the list item or object that the path names. */
export type HighlightMessage = { type: 'preview:highlight' } & (
  | { kind: 'none' }
  | {
      kind: 'editing';
      document: string;
      path: FieldPath;
      /** The text of the tag drawn on the outline. The page draws it only when no element that is seen shows the field. A
       *  value longer than 40 characters is cut to 40 and ends with an ellipsis; the label stays whole. */
      tag?: string;
      /** The word that ends the tag when the field stands where nobody sees it now. */
      hidden?: string;
      /** For a field that names another document, that document's key: the page marks where it shows that document for the
       *  field. Optional and additive. */
      chosen?: string;
    }
  | {
      kind: 'moved';
      document: string;
      /** Where the field is now. */
      path: FieldPath;
      /** Where it was. */
      from: FieldPath;
      /** The draft that carries the move. */
      draftId: number;
    }
);

/** editor -> page: what an earlier probe of this page ended with, sent after
 *  `preview:ready` and before the draft. It never starts a probe. */
export interface ProbeOptionsMessage {
  type: 'preview:probe-options';
  options: ProbeOptions;
}

/** What the editor may send the page. */
export type EditorMessage =
  | DraftMessage
  | EditClicksMessage
  | ScrollToMessage
  | HighlightMessage
  | FieldsMessage
  | ProbeOptionsMessage
  | HoverNameMessage;

/** What stands around a clicked element in another document than the clicked one: the start its located fields have in
 *  common there, or a `data-cms` mark that names a field or section of it, as the page wrote it. */
export type NearPlace =
  | { document: string; path: FieldPath }
  | { mark: string };

/** page -> editor: a click on a located (or unlocated) element, with edit-clicks on. */
export interface ClickMessage {
  type: 'preview:click';
  /** Present when the map resolved the click to a document and field. */
  document?: string;
  path?: FieldPath;
  /** Always present, for the editor's fallback: the clicked element's own text,
   *  whitespace collapsed, cut at 200 characters. For a click on a block of a
   *  body it is the whole text of that block (a paragraph, a list item, a cell). */
  text: string;
  tag: string;
  /** The point of the click, in the frame's viewport coordinates. */
  x: number;
  y: number;
  /** What was clicked. */
  target: 'text' | 'image' | 'other';
  /** The click's character position inside `text`. */
  offset?: number;
  /** One entry per other document around a click that resolved a field, the closest first. Says which of several places
   *  that hold the clicked document was clicked. Absent from a bundle built before it existed. */
  near?: readonly NearPlace[];
  /** The same clues for the other elements that show a field of the clicked document, each differing list once. With
   *  them the editor knows whether every place of that document is accounted for. */
  others?: readonly (readonly NearPlace[])[];
  /** The address of the link the click is on, as the page wrote it. */
  href?: string;
  /** The `data-cms` mark of the clicked element or of the nearest one around it, as the page wrote it. Absent for an
   *  unmarked click, and from a bundle built before it existed. With a mark of a whole document (no `#`), `path` is only
   *  of a field located below the marked element. */
  mark?: string;
  /** Present, as `true`, when `text` is the whole text of a link or a button the click is on: words the site wrote, which
   *  no field holds unless the editor's search finds one. Absent for any other click, and from a bundle built before it
   *  existed; then the click is answered as it was before. */
  whole?: true;
}

/** page -> editor: the answer to a `preview:scroll-to`. */
export interface ScrollResultMessage {
  type: 'preview:scroll-result';
  requestId: number;
  found: 'yes' | 'hidden' | 'no';
  /** With `hidden`: the field may show at another width of the page. Absent when it is in a closed panel. */
  size?: boolean;
}

/** page -> editor: a shortcut typed inside the frame. */
export interface KeyMessage {
  type: 'preview:key';
  key: string;
  /** Ctrl, or Command on a Mac. */
  mod: boolean;
  shift: boolean;
  alt: boolean;
}

/** A key press, as `preview:key` carries it. */
export type KeyPress = Omit<KeyMessage, 'type'>;

/** The part of a DOM keyboard event a key press is read from. */
export interface PressedKey {
  readonly key: string;
  readonly ctrlKey: boolean;
  readonly metaKey: boolean;
  readonly altKey: boolean;
  readonly shiftKey: boolean;
}

export function keyPressOf(event: PressedKey): KeyPress {
  return {
    key: event.key,
    // One of the two alone: both together is another combination.
    mod: event.ctrlKey !== event.metaKey,
    shift: event.shiftKey,
    alt: event.altKey,
  };
}

/** The editor's shortcuts: `save` saves, `panel` hides or shows the editing panel. */
export type Shortcut = 'save' | 'panel';

/** The shortcut a key press is: Ctrl or Command with the key, no Alt (so no AltGr either) and no Shift. The editor
 *  decides with it for its own window and for `preview:key`, and the bridge for what it forwards. */
export function shortcutOf(press: KeyPress): Shortcut | undefined {
  if (!press.mod || press.alt || press.shift) return undefined;
  if (press.key === 's' || press.key === 'S') return 'save';
  if (press.key === '\\') return 'panel';
  return undefined;
}

/** page -> editor: the fields a probe render found, per document. */
export interface ShownMessage {
  type: 'preview:shown';
  path: string;
  /** Document key to the field paths the probe located in the body and in the head (metadata), and the paths it
   *  allocated a token for (optional: absent from a bundle built before it existed). A field is in the first of `body`,
   *  `head` and `skipped` that applies. */
  documents: Record<
    string,
    {
      body: FieldPath[];
      head: FieldPath[];
      allocated?: FieldPath[];
      /** Fields the probe left alone, the ones a client script reads included. */
      skipped?: FieldPath[];
      /** The located fields in each landmark. A field in none is in no list. */
      landmarks?: Partial<Record<Landmark, FieldPath[]>>;
      /** Only for the document that `preview:fields` asked for: the fields, items and groups that an element stands for,
       *  the ones whose element also stands for a field in them that has none, and the ones whose element may be
       *  another's. `stepOf` reads a field's answer from these. */
      own?: FieldPath[];
      parts?: FieldPath[];
      unsure?: FieldPath[];
    }
  >;
  /** The probe options the last probe ended with, when it had any. */
  options?: ProbeOptions;
  /** False when the probe failed, timed out or was capped. */
  complete: boolean;
  /** The draftId of the render the answer was built for: the render whose path, bundle and reads the probe read. Absent
   *  from a bundle built before it existed, and from a probe of a render without a draft. */
  draftId?: number;
}

/** page -> editor */
export type PageMessage =
  | { type: 'preview:ready'; path: string; protocol: number }
  /** Sent by the preview node's 404 page: the address shows no page, so no bridge will announce itself. */
  | { type: 'preview:missing'; path: string }
  /** Sent by the preview node's 500 page: the page threw while it was loaded, so no bridge will announce itself.
   *  `message` is the first line of the error, when it is known. Added without a protocol bump: ignored when unknown. */
  | { type: 'preview:failed'; path: string; message?: string }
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
      /** The page's own document, as the render found it. Absent when no rule finds one, and from a bundle built before it existed. */
      own?: OwnDocument;
      /** The entries the page read by name while it rendered. Absent from a bundle built before it existed. */
      named?: string[];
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
  | ShownMessage
  | KeyMessage
  | HoverMessage;

/** Whether a value is an object that is not a list. */
export const isObject = (value: unknown): value is Record<string, unknown> =>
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
export function isFieldPath(value: unknown): value is FieldPath {
  return (
    Array.isArray(value) &&
    value.every((part) => typeof part === 'string' || typeof part === 'number')
  );
}

const isNearPlaces = (value: unknown): boolean =>
  Array.isArray(value) &&
  value.every(
    (near) =>
      isObject(near) &&
      (typeof near.mark === 'string' ||
        (typeof near.document === 'string' && isFieldPath(near.path))),
  );

/** Whether a value is one of the listed ones. */
const isOneOf = (value: unknown, allowed: readonly unknown[]): boolean =>
  allowed.includes(value);

const isFieldPaths = (value: unknown): value is FieldPath[] =>
  Array.isArray(value) && value.every(isFieldPath);

/** Whether every value of an object is a list of field paths. */
export const isPathLists = (
  value: unknown,
): value is Record<string, FieldPath[]> =>
  isObject(value) && Object.values(value).every(isFieldPaths);

/** The most fields one set of options may exclude, over all its documents. */
export const PROBE_EXCLUDE_CAP = 5000;

/** Runtime check for the options of a probe, for each side that receives them. An
 *  option this version does not know is refused. */
export function isProbeOptions(value: unknown): value is ProbeOptions {
  return (
    isObject(value) &&
    Object.keys(value).every((key) => isOneOf(key, ['json', 'exclude'])) &&
    (value.json === undefined || value.json === false) &&
    (value.exclude === undefined ||
      (isPathLists(value.exclude) &&
        Object.values(value.exclude).flat().length <= PROBE_EXCLUDE_CAP))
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

/** Runtime check for the name the editor answers a hover with. */
export function isHoverNameMessage(data: unknown): data is HoverNameMessage {
  return (
    isObject(data) &&
    data.type === 'preview:hover-name' &&
    typeof data.document === 'string' &&
    isFieldPath(data.path) &&
    typeof data.name === 'string'
  );
}

/** Runtime check for the scroll request the editor sends. */
export function isScrollToMessage(data: unknown): data is ScrollToMessage {
  return (
    isObject(data) &&
    data.type === 'preview:scroll-to' &&
    typeof data.requestId === 'number' &&
    typeof data.document === 'string' &&
    isFieldPath(data.path) &&
    (data.ifAway === undefined || typeof data.ifAway === 'boolean')
  );
}

/** Runtime check for the request for a document's answers. */
export function isFieldsMessage(data: unknown): data is FieldsMessage {
  return (
    isObject(data) &&
    data.type === 'preview:fields' &&
    typeof data.document === 'string'
  );
}

/** How many keys lead to the innermost list item that a field is in: nothing further out stands for the field. 0 for a field
 *  in no list item. An item is not in itself, and neither is a value of a list of single values. */
export const itemDepth = (path: readonly (string | number)[]): number =>
  path.slice(0, -1).findLastIndex((key) => typeof key === 'number') + 1;

/** What the page answers for a field, from the lists of `preview:shown`: an element shows it (`own`, also one that nobody
 *  sees now), the part around it stands for it (`near`), the page has it in its head only (`head`), it has a token that the
 *  page shows nowhere (`absent`), or nothing is known. It gives what the page's own resolver gives. `root` is the length of the
 *  path that every field of the document starts with. Nothing is said of a field beside one that is in the head, nor of one
 *  in a list item of which the page shows nothing. */
export function stepOf(
  shown: Pick<
    ShownMessage['documents'][string],
    'body' | 'head' | 'allocated' | 'own' | 'parts' | 'unsure'
  >,
  path: readonly (string | number)[],
  root = 0,
): 'own' | 'near' | 'head' | 'absent' | undefined {
  const { own, parts = [], unsure = [], body, head, allocated = [] } = shown;
  const starts = (other: FieldPath): boolean =>
    other.every((key, index) => key === path[index]);
  const has = (paths: FieldPath[]): boolean =>
    paths.some((other) => other.length === path.length && starts(other));
  if (!own) return undefined;
  if (has(own)) return 'own';
  if (has(head)) return 'head';
  const nearest = (paths: FieldPath[]): number =>
    Math.max(-1, ...paths.filter(starts).map(({ length }) => length));
  const depth = itemDepth(path);
  const part = nearest(parts.filter(({ length }) => length >= depth));
  const doubt = nearest(unsure);
  if (part !== doubt) return part > doubt ? 'near' : undefined;
  const group = path.slice(0, -1);
  const isBesideHead =
    group.length > root &&
    head.some((other) => group.every((key, index) => key === other[index]));
  const isInUnseenItem =
    depth > 0 &&
    !own.some((other) =>
      path.slice(0, depth).every((key, index) => key === other[index]),
    );
  return has(allocated) && !has(body) && !isBesideHead && !isInUnseenItem
    ? 'absent'
    : undefined;
}

/** Runtime check for the mark the editor asks for. */
export function isHighlightMessage(data: unknown): data is HighlightMessage {
  if (!isObject(data) || data.type !== 'preview:highlight') return false;
  if (data.kind === 'none') return true;
  return (
    typeof data.document === 'string' &&
    isFieldPath(data.path) &&
    (data.tag === undefined || typeof data.tag === 'string') &&
    (data.hidden === undefined || typeof data.hidden === 'string') &&
    (data.chosen === undefined || typeof data.chosen === 'string') &&
    (data.kind === 'editing' ||
      (data.kind === 'moved' &&
        isFieldPath(data.from) &&
        typeof data.draftId === 'number'))
  );
}

/** Runtime check for the probe options the editor sends back. */
export function isProbeOptionsMessage(
  data: unknown,
): data is ProbeOptionsMessage {
  return (
    isObject(data) &&
    data.type === 'preview:probe-options' &&
    isProbeOptions(data.options)
  );
}

/** Runtime check for any message the editor sends the bridge. */
export function isEditorMessage(data: unknown): data is EditorMessage {
  return (
    isDraftMessage(data) ||
    isEditClicksMessage(data) ||
    isScrollToMessage(data) ||
    isHighlightMessage(data) ||
    isFieldsMessage(data) ||
    isProbeOptionsMessage(data) ||
    isHoverNameMessage(data)
  );
}

/** Runtime check for what the editor receives from the bridge. */
export function isPageMessage(data: unknown): data is PageMessage {
  if (!isObject(data)) return false;
  switch (data.type) {
    case 'preview:ready':
    case 'preview:missing':
      return typeof data.path === 'string';
    case 'preview:failed':
      return (
        typeof data.path === 'string' &&
        (data.message === undefined || typeof data.message === 'string')
      );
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
        // Optional and additive too. A rule this side does not know is not refused here: the editor drops `own` for it.
        (data.own === undefined ||
          (isObject(data.own) &&
            typeof data.own.document === 'string' &&
            typeof data.own.rule === 'string')) &&
        (data.named === undefined ||
          (Array.isArray(data.named) &&
            data.named.every((key) => typeof key === 'string'))) &&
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
        (data.path === undefined || isFieldPath(data.path)) &&
        Number.isFinite(data.x) &&
        Number.isFinite(data.y) &&
        isOneOf(data.target, ['text', 'image', 'other']) &&
        (data.href === undefined || typeof data.href === 'string') &&
        (data.mark === undefined || typeof data.mark === 'string') &&
        isOneOf(data.whole, [undefined, true]) &&
        (data.near === undefined || isNearPlaces(data.near)) &&
        (data.others === undefined ||
          (Array.isArray(data.others) && data.others.every(isNearPlaces))) &&
        (data.offset === undefined ||
          (Number.isInteger(data.offset) && Number(data.offset) >= 0))
      );
    case 'preview:hover':
      return (
        typeof data.document === 'string' &&
        isFieldPath(data.path) &&
        (data.text === undefined || typeof data.text === 'string') &&
        isOneOf(data.target, [undefined, 'text', 'image', 'other']) &&
        (data.mark === undefined || typeof data.mark === 'string') &&
        isOneOf(data.whole, [undefined, true])
      );
    case 'preview:scroll-result':
      return (
        typeof data.requestId === 'number' &&
        isOneOf(data.found, ['yes', 'hidden', 'no']) &&
        isOneOf(data.size, [undefined, true, false])
      );
    case 'preview:key':
      return (
        typeof data.key === 'string' &&
        [data.mod, data.shift, data.alt].every((on) => typeof on === 'boolean')
      );
    case 'preview:shown':
      return (
        typeof data.path === 'string' &&
        isObject(data.documents) &&
        Object.values(data.documents).every(
          (entry) =>
            isObject(entry) &&
            isFieldPaths(entry.body) &&
            isFieldPaths(entry.head) &&
            [
              entry.allocated,
              entry.skipped,
              entry.own,
              entry.parts,
              entry.unsure,
            ].every((paths) => paths === undefined || isFieldPaths(paths)) &&
            (entry.landmarks === undefined || isPathLists(entry.landmarks)),
        ) &&
        (data.options === undefined || isProbeOptions(data.options)) &&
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
