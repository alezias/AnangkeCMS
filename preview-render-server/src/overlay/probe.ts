// The overlay's probe render: replaces every mappable value of a document with
// a token, so the bridge can locate where each field appears in the page's
// HTML. The kinds come from the editor's field tree (cms-contract), exactly as
// the save's public-image check reads them, so the probe and the form agree.
// A token carries no content, only an id; the probe HTML is never shown,
// patched or cached as the page.
import type { ImageMetadata } from 'astro';
import { branchOf, type FieldNode, fieldTree, rootUnionOf } from 'cms-contract';
import type {
  FieldPath,
  FieldReference,
  ListItemId,
  PictureField,
  ProbeKind,
  ProbeResult,
  ProbeToken,
} from 'preview-protocol';
import { probeToken } from 'preview-protocol';
import { entryKey, splitKey } from './keys.ts';
import { isBuildTimePath, isImagePath, isStaticSkip } from './probe-skips.ts';

/** The most tokens one probe allocates to the entries of collections. Past it the probe is capped and the
 *  rest of the values are left alone. */
export const PROBE_TOKEN_CAP = 5000;

/** The most tokens past that cap for the entries a page is likely about: the one whose id the address shows and the
 *  ones it reads by name. Entries get their tokens in the order they are read, so in a big collection a page's own entry
 *  may come after the cap. */
export const PROBE_OWN_TOKEN_CAP = 500;

/** The most tokens one probe allocates to JSON data files. Past it a field is named as skipped. It is a count of its own, so
 *  a large data file takes no token from the entries of the page. */
export const PROBE_DATA_TOKEN_CAP = 2000;

/** The longest picture path the probe names for the page to find by address. A longer one is an inline image, which every
 *  answer of the probe would carry whole. */
const PICTURE_PATH_CAP = 2000;

/** Marks a probe-tagged ImageMetadata, so the image service passes it through
 *  unchanged instead of optimizing it. */
const PROBE_TAG = Symbol.for('preview-render-server.probe');

/** Marks an entry the probe replaced, so the content API's `render` runs the
 *  probed body through the markdown pipeline (which reads `entry.body`) instead
 *  of the built renderer, which would show the saved body. */
export const PROBED = Symbol.for('preview-render-server.probed');

/** ImageMetadata the probe tagged: its `src` carries the token as a fragment. That of an SVG is a component too. */
export type TaggedProbeImage = ImageMetadata & { [PROBE_TAG]: true };

/** Whether a value is a probe-tagged image. */
export function isProbeMetadata(value: unknown): value is TaggedProbeImage {
  return (
    isObjectOrFunction(value) &&
    (value as Record<symbol, unknown>)[PROBE_TAG] === true
  );
}

/** Astro gives an SVG as a component: a function that holds the metadata. */
function isObjectOrFunction(value: unknown): value is object {
  return (
    typeof value === 'function' || (typeof value === 'object' && value !== null)
  );
}

/** What one probe render knows before it starts, all of it about JSON data files. */
export interface ProbeSetup {
  /** False: the values of JSON data files get no token. */
  json?: boolean;
  /** Document key to the field paths that get no token. They are named as skipped. */
  exclude?: Readonly<Record<string, readonly FieldPath[]>>;
  /** Places in the schema (`placeOf`) whose fields get no token. They are named as skipped. */
  excludedPlaces?: ReadonlySet<string>;
  /** Document key to the field paths that build code reads (`*`: the whole file). */
  buildTimeFields?: Readonly<Record<string, readonly string[]>>;
  /** Keys of the data files a client script imports: it writes the built values, so a field that is not found may still
   *  be on the page. */
  clientRead?: readonly string[];
  /** The last marker number an earlier render of the same request gave. A value the site kept from that render still
   *  holds its marker, which must not name another field now. */
  after?: number;
  /** Whether the page's address shows the id of this document. */
  shown?: (document: string) => boolean;
  /** True: the render keeps the site's values, and the probe only records the value of each token. Nothing limits how
   *  many it records. */
  record?: boolean;
  /** The site's `base`. */
  base?: string;
}

/** The state of one probe render: the tokens it allocated and the cap flag. */
export interface ProbeState {
  /** Token to the document and field path it stands for. */
  readonly entries: Map<string, ProbeToken>;
  /** Document key to the fields that were left alone. */
  readonly skipped: Map<string, FieldPath[]>;
  /** Document key to its fields that name another document. */
  readonly references: Map<string, FieldReference[]>;
  /** Document key to its list items that have an id. */
  readonly items: Map<string, ListItemId[]>;
  /** The fields of data files whose value is the path of a picture. */
  readonly pictures: PictureField[];
  readonly base: string;
  /** Documents that were also read where the probe has no say: a field of theirs that is not found may be on the page. */
  readonly unsure: Set<string>;
  readonly json: boolean;
  /** Document key to the excluded field paths, each as JSON. */
  readonly exclude: ReadonlyMap<string, ReadonlySet<string>>;
  readonly excludedPlaces: ReadonlySet<string>;
  readonly buildTimeFields: ReadonlyMap<string, readonly string[]>;
  /** How many of the tokens stand for a field of a JSON data file. */
  dataTokens: number;
  /** How many of the tokens were given past PROBE_TOKEN_CAP. */
  ownTokens: number;
  /** How many of the tokens mark the end of a body: they take no place of a field under the cap. */
  endTokens: number;
  /** Documents with a value that got no token because of the cap. */
  readonly short: Set<string>;
  readonly shown: (document: string) => boolean;
  capped: boolean;
  /** The number before this probe's first marker: the caps count from there. */
  readonly after: number;
  next: number;
  /** Of a probe that records: the value each token stands for. The pages of such a probe read the values themselves. */
  readonly values?: Map<string, string>;
}

export function createProbe(setup: ProbeSetup = {}): ProbeState {
  return {
    entries: new Map(),
    skipped: new Map(),
    references: new Map(),
    items: new Map(),
    pictures: [],
    base: setup.base ?? '/',
    unsure: new Set(setup.clientRead),
    json: setup.json ?? true,
    exclude: new Map(
      Object.entries(setup.exclude ?? {}).map(([document, paths]) => [
        document,
        new Set(paths.map((path) => JSON.stringify(path))),
      ]),
    ),
    excludedPlaces: setup.excludedPlaces ?? new Set(),
    buildTimeFields: new Map(Object.entries(setup.buildTimeFields ?? {})),
    dataTokens: 0,
    ownTokens: 0,
    endTokens: 0,
    short: new Set(),
    shown: setup.shown ?? (() => false),
    capped: false,
    after: setup.after ?? 0,
    next: (setup.after ?? 0) + 1,
    ...(setup.record === true && { values: new Map<string, string>() }),
  };
}

/** Where a field sits in the schema: its collection (a data file has a schema of its own) and its path, in which the
 *  items of a list are all one. */
export function placeOf(document: string, path: FieldPath): string {
  return JSON.stringify([
    splitKey(document)?.collection ?? document,
    path.map((step) => (typeof step === 'number' ? null : step)),
  ]);
}

function isExcluded(
  probe: ProbeState,
  document: string,
  path: FieldPath,
): boolean {
  return (
    probe.exclude.get(document)?.has(JSON.stringify(path)) === true ||
    probe.excludedPlaces.has(placeOf(document, path))
  );
}

/** The probe's answer, as the render route sends it. A field of an unsure document has a token and is also named as
 *  skipped: when the page does not hold its token, nothing is known about it. So is a text at the root of a data file: a
 *  named import of it is a plain value, which the overlay does not see read. */
export function probeResult(probe: ProbeState): ProbeResult {
  const skipped = new Map(
    [...probe.skipped].map(([document, paths]) => [document, [...paths]]),
  );
  for (const { document, path, end } of probe.entries.values())
    if (
      end === undefined &&
      (probe.unsure.has(document) ||
        (document.startsWith('data:') && path.length === 1))
    )
      addTo(skipped, document, path);
  const references = [...probe.references.values()].flat();
  const items = [...probe.items.values()].flat();
  const { pictures, base } = probe;
  return {
    tokens: Object.fromEntries(probe.entries),
    capped: probe.capped,
    ...(skipped.size === 0 ? {} : { skipped: Object.fromEntries(skipped) }),
    ...(references.length === 0 ? {} : { references }),
    ...(items.length === 0 ? {} : { items }),
    ...(pictures.length === 0
      ? {}
      : {
          pictures: { ...(base !== '/' && { base }), fields: [...pictures] },
        }),
  };
}

function addTo<Value>(
  lists: Map<string, Value[]>,
  document: string,
  value: Value,
): void {
  const list = lists.get(document);
  if (list === undefined) lists.set(document, [value]);
  else list.push(value);
}

/** Notes a list item that has an id: a mark on the page can name it by that. Past the cap only one of an entry the page is
 *  likely about is noted, as for tokens. */
function addItem(
  probe: ProbeState,
  { document, own = false }: WalkTarget,
  path: FieldPath,
  value: unknown,
): void {
  const id = isObject(value) && Object.hasOwn(value, 'id') ? value.id : null;
  if (typeof id !== 'string' && typeof id !== 'number') return;
  if (id !== '' && (!probe.capped || own))
    addTo(probe.items, document, { document, path, id: String(id) });
}

/** Notes the document that a field names. Past the cap only an entry the page is likely about is noted, as for tokens. */
function addReference(
  probe: ProbeState,
  { document, own = false }: WalkTarget,
  path: FieldPath,
  collection: string,
  value: unknown,
): void {
  // The site's schema turns the id it reads into an object.
  const id = isObject(value) ? value.id : value;
  if (typeof id !== 'string' || id === '' || (probe.capped && !own)) return;
  addTo(probe.references, document, {
    document,
    path,
    target: entryKey(collection, id),
  });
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
  /** The page reads the entry by name. */
  named?: boolean;
}

type Obj = Record<string, unknown>;

/** A string that is a URL the probe keeps whole: an absolute URL (a scheme) or
 *  a site-absolute path. The token is appended as a fragment, so `new URL()`
 *  and path checks still work on the probe value. */
const ABSOLUTE_URL = /^[a-z][a-z0-9+.-]*:/i;

function isUrlLike(text: string): boolean {
  return text.startsWith('/') || ABSOLUTE_URL.test(text);
}

/** A value that is one Markdown link and nothing else. */
const MARKDOWN_LINK = /^\[[^\]]*\]\([^()\s]+\)$/;

/** Whether a value is a link as a whole: a URL or a path, or one Markdown link. A sentence that holds a link is not,
 *  and neither is one that only starts like a URL (`Note: …`). */
function isLink(text: string): boolean {
  return MARKDOWN_LINK.test(text) || (isUrlLike(text) && !/\s/.test(text));
}

function isObject(value: unknown): value is Obj {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isImageMetadata(value: unknown): value is ImageMetadata {
  return (
    isObjectOrFunction(value) &&
    typeof (value as { src?: unknown }).src === 'string'
  );
}

/** A tagged copy of an image, whose `src` is `src`. The image itself is shared with the site's pages, so it is never
 *  changed. The copy of a component stays one, with every property of Astro's on it. */
function taggedImage(image: ImageMetadata, src: string): TaggedProbeImage {
  if (typeof image !== 'function')
    return { ...(image as ImageMetadata), src, [PROBE_TAG]: true };
  const component = image as unknown as (...args: unknown[]) => unknown;
  const copy = (...args: unknown[]) => component(...args);
  const toJSON = (image as { toJSON?: () => object }).toJSON;
  Object.defineProperties(copy, {
    ...Object.getOwnPropertyDescriptors(component),
    src: {
      value: src,
      writable: true,
      enumerable: true,
      configurable: true,
    },
    [PROBE_TAG]: { value: true, enumerable: true },
    // An island's props are written through this, which must give the token too.
    ...(toJSON !== undefined && {
      toJSON: {
        value: () => ({
          ...toJSON(),
          src: (copy as unknown as { src: string }).src,
        }),
      },
    }),
  });
  return copy as unknown as TaggedProbeImage;
}

/** The next id and its token, or undefined past the cap (which is then set). An `own` value has a few more. */
function nextToken(
  probe: ProbeState,
  own: boolean,
): { id: number; token: string } | undefined {
  // A probe that records changes nothing on the page, so it has no cap.
  if (
    probe.values === undefined &&
    probe.next -
      probe.after -
      probe.dataTokens -
      probe.ownTokens -
      probe.endTokens >
      PROBE_TOKEN_CAP
  ) {
    if (!own || probe.ownTokens >= PROBE_OWN_TOKEN_CAP) {
      probe.capped = true;
      return undefined;
    }
    probe.ownTokens += 1;
  }
  const id = probe.next;
  probe.next += 1;
  return { id, token: probeToken(id) };
}

/** Allocates one token for a field and records its document, path and kind. */
function allocate(
  probe: ProbeState,
  { document, frontmatter, own = false }: WalkTarget,
  path: FieldPath,
  kind: ProbeKind,
  value: string,
  start: Pick<ProbeToken, 'list' | 'quote'> = {},
): string | undefined {
  if (isExcluded(probe, document, path)) {
    addTo(probe.skipped, document, path);
    return undefined;
  }
  const allocated = nextToken(probe, own);
  if (allocated === undefined) {
    probe.short.add(document);
    return undefined;
  }
  probe.entries.set(allocated.token, {
    document,
    path,
    kind,
    ...start,
    ...(frontmatter && { frontmatter }),
  });
  probe.values?.set(allocated.token, value);
  return allocated.token;
}

/** Block markers a Markdown line may start with; the token goes after them, so
 *  a list, quote or heading keeps its kind (a token before `1. ` would turn it
 *  into a paragraph). */
const TASK_MARKER = /^[-*+][ \t]+\[[ xX]\][ \t]+/;
const HEADING_MARKER = /^#{1,6}[ \t]+/;
const QUOTE_MARKER = /^>[ \t]?/;
const LIST_MARKER = /^(?:[-*+]|\d+[.)])[ \t]+/;
const TABLE_CELL_MARKER = /^\|[ \t]*/;
const IMPORT_EXPORT = /^(?:import|export)\b/;

/** Whether `line` is a table delimiter row (only `|`, `-`, `:`, spaces; at least one `-` and `|`). */
function isTableDelimiterLine(line: string): boolean {
  return line.includes('|') && line.includes('-') && /^[\s|:-]+$/.test(line);
}

/** Whether `line` is skipped when choosing the token's target line: blank,
 *  MDX import/export, a line opening with JSX or HTML, indented code, or a
 *  table delimiter row. */
function isSkippedLine(line: string): boolean {
  const trimmed = line.trim();
  if (trimmed === '') return true;
  if (IMPORT_EXPORT.test(trimmed)) return true;
  if (trimmed.startsWith('<')) return true;
  if (/^(?: {4}|\t)/.test(line)) return true;
  return isTableDelimiterLine(trimmed);
}

interface Fence {
  readonly char: string;
  readonly length: number;
}

function fenceOpener(line: string): Fence | undefined {
  const match = /^\s*(`{3,}|~{3,})/.exec(line);
  if (match === null) return undefined;
  const run = match[1] as string;
  return { char: run[0] as string, length: run.length };
}

function closesFence(line: string, fence: Fence): boolean {
  const trimmed = line.trim();
  return (
    trimmed.length >= fence.length &&
    [...trimmed].every((char) => char === fence.char)
  );
}

/** How many leading characters of `line` are block markers (task box, heading,
 *  quote, list, table cell), consuming nested markers like `> - `. */
function markerLength(line: string): number {
  let at = 0;
  for (;;) {
    const rest = line.slice(at);
    const match =
      TASK_MARKER.exec(rest) ??
      HEADING_MARKER.exec(rest) ??
      QUOTE_MARKER.exec(rest) ??
      LIST_MARKER.exec(rest) ??
      TABLE_CELL_MARKER.exec(rest);
    if (match === null) return at;
    at += match[0].length;
  }
}

/** The first line of `body` that is plain Markdown content (not skipped, not
 *  inside a fence), and its block markers' length; undefined when the body has
 *  no such line (then the body is not mappable). */
function bodyTarget(
  body: string,
): { index: number; markers: number } | undefined {
  const lines = body.split(/\r?\n/);
  let fence: Fence | undefined;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] as string;
    if (fence !== undefined) {
      if (closesFence(line, fence)) fence = undefined;
      continue;
    }
    const opener = fenceOpener(line);
    if (opener !== undefined) {
      fence = opener;
      continue;
    }
    if (isSkippedLine(line)) continue;
    return { index: i, markers: markerLength(line) };
  }
  return undefined;
}

// The patterns below read a line without the quote and list markers it stands in.
const THEMATIC_BREAK = /^([-*_])(?:[ \t]*\1){2,}$/;
const SETEXT_UNDERLINE = /^(?:=+|-+)$/;
const DEFINITION = /^\[[^\]]+\]:/;
const DEFINITION_TITLE = /^["'(].*["')]$/;
/** The elements whose HTML block runs to its closing tag, and not to a blank line. */
const RAW_HTML = /^<(pre|script|style|textarea)\b/i;
const CLOSED_HEADING = /^#{1,6}[ \t].*[ \t]#+$/;
/** A tag, the address of a link or an expression that the line leaves open: text after it would be part of that. Or a
 *  backslash that breaks the line, which text after it would turn into a backslash of the text. */
const LEFT_OPEN = /(?:<[a-z/!][^>]*|\]\([^)]*|\{[^}]*|\\)$/i;

/** A link or a picture as Markdown writes one, or an address by itself. */
const LINK =
  /!?\[(?:[^[\]!]|!(?!\[)|!?\[[^\]]*\](?:\([^)]*\)|(?!\()))*\](?:\((?:[^()]|\([^()]*\))*\)|\[[^\]]*\])?|(?:https?:\/\/|www\.)\S+|[\w.+-]+@[\w-]+\.[\w.-]+/gi;

const QUOTES = /^(?: {0,3}>[ \t]?)*/;
const ITEM = /^(?:[-*+]|\d{1,9}[.)])(?=[ \t]|$)/;
const TASK_BOX = /^\[[ xX]\](?=[ \t])/;

const widthOf = (space: string): number =>
  space.replaceAll('\t', '    ').length;

/** What a line holds inside its quote and list markers. `columns` are where the text of each open list item starts, and
 *  is brought up to date: a line indented four past the last of them that it reaches is code. */
function innerLine(
  line: string,
  columns: number[],
  afterBlank: boolean,
): {
  text: string;
  indent: number;
  item: boolean;
  quoted: boolean;
  code: boolean;
} {
  let rest = line;
  const space = (): string => /^[ \t]*/.exec(rest)?.[0] ?? '';
  const indent = widthOf(space());
  const base = columns.findLast((column) => column <= indent) ?? 0;
  let code = indent - base >= 4;
  let item = false;
  /** A quote that the line opens after the marker of an item. */
  let quoted = false;
  if (afterBlank && rest.trim() !== '')
    while ((columns.at(-1) ?? 0) > indent) columns.pop();
  let at = 0;
  // A row of marks that is a rule or an underline stays whole.
  while (!code) {
    const before = space();
    at += widthOf(before);
    rest = rest.slice(before.length);
    const trimmed = rest.trimEnd();
    if (THEMATIC_BREAK.test(trimmed) || SETEXT_UNDERLINE.test(trimmed)) break;
    const quote = rest.startsWith('>');
    const marker = quote ? '>' : ITEM.exec(rest)?.[0];
    if (marker === undefined) break;
    rest = rest.slice(marker.length);
    at += marker.length;
    const gap = widthOf(space());
    // One space belongs to the marker; past four more, the item or quote holds code.
    code = gap > 4;
    quoted ||= quote;
    if (quote) continue;
    item = true;
    while ((columns.at(-1) ?? 0) >= at) columns.pop();
    columns.push(at + (code ? 1 : gap || 1));
    // What follows a task box is text, also when it looks like a marker.
    const task = TASK_BOX.exec(rest.trimStart())?.[0];
    if (task !== undefined) {
      rest = rest.trimStart().slice(task.length);
      break;
    }
  }
  return { text: rest.trim(), indent, item, quoted, code };
}

const CODE_TOKEN =
  /\/\*|\*\/|\\.|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\/\/.*|`|[{}()[\]]|<(?=[A-Za-z/>])|=>|>/g;

/** Whether a line ends the MDX export, expression or component that the lines given so far start. A blank line does,
 *  once no bracket, tag, comment or template string is open: it can stand inside one. */
function blockEnd(tags: boolean): (text: string) => boolean {
  let brackets = 0;
  let angles = 0;
  let inside: '*/' | '`' | undefined;
  return (text) => {
    for (const [token] of text.matchAll(CODE_TOKEN)) {
      if (inside !== undefined) {
        if (token === inside) inside = undefined;
      } else if (token === '/*') inside = '*/';
      else if (token === '`') inside = '`';
      else if ('{(['.includes(token)) brackets += 1;
      else if ('})]'.includes(token)) brackets -= 1;
      // A comparison inside an expression is no tag.
      else if (tags && brackets <= 0) {
        if (token === '<') angles += 1;
        else if (token === '>' && angles > 0) angles -= 1;
      }
    }
    return text === '' && brackets <= 0 && angles === 0 && inside === undefined;
  };
}

/** The last line of `body` that can take a mark at its end and stay what it is, and whether the body shows something
 *  after the block of that line. Never a line of a definition, of a fence, of HTML, of an MDX import, export or
 *  component, of a table, of links and pictures alone, or the underline of a heading. Undefined when there is no such line. */
function endTarget(body: string): { index: number; more: boolean } | undefined {
  const lines = body.split(/\r?\n/);
  let last = -1;
  /** The one before `last`: a table's header is known to be one only at the line under it. */
  let earlier = -1;
  let more = false;
  /** Footnotes are shown after everything else, wherever they are written. */
  let footnote = false;
  /** Inside something that runs over lines: whether a line, without its quote markers, is its last. */
  let closes: ((text: string) => boolean) | undefined;
  /** How many quotes it stands in: it ends with them, but for a footnote, whose paragraph a line outside goes on. */
  let depth = 0;
  let lazy = false;
  /** Where the line before was plain text of a paragraph, which an underline there makes a heading of. */
  let paragraph: { quotes: number; column: number } | undefined;
  /** The line before was part of a link's definition. */
  let definition = false;
  const columns: number[] = [];
  let previous = { quotes: 0, blank: true };
  for (const [index, line] of lines.entries()) {
    const marks = QUOTES.exec(line)?.[0] ?? '';
    const quotes = marks.split('>').length - 1;
    const rest = line.slice(marks.length);
    const before = previous;
    previous = { quotes, blank: rest.trim() === '' };
    const over = paragraph;
    const inDefinition = definition;
    paragraph = undefined;
    definition = false;
    if (closes !== undefined && (quotes >= depth || (lazy && !before.blank))) {
      const inner = line.replace(
        new RegExp(`^(?: {0,3}>[ \\t]?){0,${depth}}`),
        '',
      );
      if (closes(inner.trim())) closes = undefined;
      continue;
    }
    closes = undefined;
    depth = quotes;
    lazy = false;
    if (quotes !== before.quotes) columns.length = 0;
    const inner = innerLine(rest, columns, before.blank);
    const text = inner.text.slice(markerLength(inner.text)).trim();
    if (inner.text === '') continue;
    if (
      inDefinition &&
      (DEFINITION_TITLE.test(inner.text) ||
        lines[index - 1]?.trimEnd().endsWith(':'))
    )
      continue;
    if (inner.code) {
      // After a footnote, an indented line can be a paragraph of it, which the lines under it go on.
      if (footnote) {
        closes = blockEnd(false);
        closes(text);
        lazy = true;
      }
      more = true;
      continue;
    }
    // An underline, or a line of its own that looks like one: no line for the mark either way.
    if (SETEXT_UNDERLINE.test(inner.text)) {
      // It underlines only a paragraph it stands in: with no marker of its own, and as far in.
      more ||= !(
        over?.quotes === quotes &&
        !inner.item &&
        !inner.quoted &&
        inner.indent >= over.column
      );
      continue;
    }
    if (THEMATIC_BREAK.test(inner.text)) {
      more = true;
      continue;
    }
    // A definition or a comment shows nothing, but an item or a quote that holds it is an element all the same.
    const inContainer = inner.item || quotes > 0;
    const fence = fenceOpener(text);
    if (fence !== undefined) {
      more = true;
      closes = (next) => closesFence(next, fence);
      continue;
    }
    if (text.startsWith('<!--')) {
      more ||= inContainer;
      if (!text.includes('-->')) closes = (next) => next.includes('-->');
      else if (!text.endsWith('-->')) more = true;
      continue;
    }
    if (text.startsWith('<')) {
      more = true;
      const raw = RAW_HTML.exec(text)?.[1]?.toLowerCase();
      if (raw === undefined) {
        closes = blockEnd(true);
        closes(text);
      } else if (!text.toLowerCase().includes(`</${raw}>`))
        closes = (next) => next.toLowerCase().includes(`</${raw}>`);
      continue;
    }
    if (text.startsWith('$$')) {
      more = true;
      if (text.length < 4 || !text.endsWith('$$'))
        closes = (next) => next.endsWith('$$');
      continue;
    }
    // A directive's own lines show nothing, and what it holds is read as any text.
    if (text.startsWith(':::')) continue;
    if (DEFINITION.test(text)) {
      more ||= inContainer;
      if (text.startsWith('[^')) {
        footnote = true;
        // The lines right under it are part of the footnote.
        closes = blockEnd(false);
        closes(text);
        lazy = true;
      } else definition = true;
      continue;
    }
    // A plugin can make something else of a link or a picture that stands alone, and would not with a mark behind it.
    if (text.replace(LINK, '').trim() === '') {
      more = true;
      continue;
    }
    if (IMPORT_EXPORT.test(text) || text.startsWith('{')) {
      more = true;
      closes = blockEnd(false);
      closes(text);
      continue;
    }
    if (isTableDelimiterLine(inner.text)) {
      if (last === index - 1) last = earlier;
      more = true;
      // A block of MDX can follow the rows with no blank line between, so its brackets are counted from here.
      closes = blockEnd(false);
      continue;
    }
    if (
      inner.text.startsWith('|') ||
      CLOSED_HEADING.test(inner.text) ||
      // The line that makes a quote a notice.
      text.startsWith('[!') ||
      LEFT_OPEN.test(text)
    ) {
      more = true;
      continue;
    }
    earlier = last;
    last = index;
    more = false;
    // Not a heading, nor a line that goes on in a quote or a list it does not show: a row of dashes under that is a
    // rule, not an underline.
    if (
      !inner.text.startsWith('#') &&
      (inner.item ||
        before.blank ||
        quotes > before.quotes ||
        over?.quotes === quotes)
    )
      paragraph = { quotes, column: columns.at(-1) ?? 0 };
  }
  return last < 0 ? undefined : { index: last, more: more || footnote };
}

/** `body` with `token` inserted as text at its target line, after the line's
 *  block markers, leaving the element structure of the rendered Markdown. */
function insertToken(
  body: string,
  target: { index: number; markers: number },
  token: string,
): string {
  const newline = body.includes('\r\n') ? '\r\n' : '\n';
  const lines = body.split(/\r?\n/);
  const line = lines[target.index] as string;
  const rest = line.slice(target.markers);
  lines[target.index] =
    line.slice(0, target.markers) + token + (rest === '' ? '' : ` ${rest}`);
  return lines.join(newline);
}

/** A line that opens a list, not one inside a quote. */
const LIST_ITEM = /^\s*(?:[-*+]|\d{1,9}[.)])\s/;

/** A line of a quote. */
const QUOTE_LINE = /^\s*>/;

/** `source` with a token from `allocateToken` inserted at its first content line;
 *  a source with no such line is returned unchanged (and no token is allocated). */
function probedMarkdown(
  source: string,
  allocateToken: (
    start: Pick<ProbeToken, 'list' | 'quote'>,
  ) => string | undefined,
): string {
  const target = bodyTarget(source);
  if (target === undefined) return source;
  const line = source.split(/\r?\n/)[target.index] as string;
  const token = allocateToken({
    ...(LIST_ITEM.test(line) && { list: true }),
    ...(QUOTE_LINE.test(line) && { quote: true }),
  });
  return token === undefined ? source : insertToken(source, target, token);
}

/** The body with its token inserted into the first content line, and the mark
 *  of its end after the last line that can take it (no extra element is added). */
function probedBody(
  probe: ProbeState,
  body: string,
  target: WalkTarget,
): string {
  const probed = probedMarkdown(body, (start) =>
    allocate(probe, target, ['body'], 'markdown', body, start),
  );
  // A probe that records changes nothing on the page, and a body without a token has no use for the mark.
  const end =
    probed === body || probe.values !== undefined ? undefined : endTarget(body);
  if (end === undefined) return probed;
  const id = probe.next;
  probe.next += 1;
  probe.endTokens += 1;
  probe.entries.set(probeToken(id), {
    document: target.document,
    path: ['body'],
    kind: 'markdown',
    end: end.more ? 'more' : 'last',
  });
  const newline = body.includes('\r\n') ? '\r\n' : '\n';
  const lines = probed.split(newline);
  lines[end.index] = `${lines[end.index]} ${probeToken(id)}`;
  return lines.join(newline);
}

/** The document a walk is in, and which of its strings the walk leaves alone (none when absent). */
interface WalkTarget {
  readonly document: string;
  /** The walk is in a Markdown frontmatter. */
  readonly frontmatter?: boolean;
  /** The entry may take tokens past the cap. */
  readonly own?: boolean;
  readonly leaves?: (
    node: FieldNode,
    value: string,
    path: FieldPath,
  ) => boolean;
}

/** Replaces the mappable values of `value`, walking `fields` (a group's own, or
 *  a union branch's). Keys the fields do not name ("Other fields") stay. */
function replaceFields(
  probe: ProbeState,
  fields: readonly FieldNode[],
  value: Obj,
  path: FieldPath,
  target: WalkTarget,
): Obj {
  return Object.fromEntries(
    Object.entries(value).map(([key, child]) => {
      const field = fields.find((node) => node.key === key);
      return field === undefined
        ? [key, child]
        : [key, walk(probe, field, child, [...path, key], target)];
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
  target: WalkTarget,
): unknown {
  if (node.hidden) return value;
  const { document } = target;
  switch (node.kind) {
    case 'string':
    case 'text': {
      if (typeof value !== 'string' || value === '') return value;
      if (target.leaves?.(node, value, path) === true) {
        addTo(probe.skipped, document, path);
        return value;
      }
      const kind: ProbeKind =
        node.kind === 'string' && node.publicImage === true
          ? 'image'
          : isLink(value)
            ? 'link'
            : 'string';
      const token = allocate(probe, target, path, kind, value);
      if (token === undefined) return value;
      if (kind === 'link' && MARKDOWN_LINK.test(value))
        return `${value.slice(0, -1)}#${token})`;
      // An image path takes the fragment also with a space in it, so that it stays a URL for the site's code.
      return kind === 'link' || (kind === 'image' && isUrlLike(value))
        ? `${value}#${token}`
        : `${value} ${token}`;
    }
    case 'markdown': {
      if (typeof value !== 'string') return value;
      return probedMarkdown(value, () =>
        allocate(probe, target, path, 'markdown', value),
      );
    }
    case 'image': {
      if (!isImageMetadata(value)) return value;
      const token = allocate(probe, target, path, 'image', value.src);
      if (token === undefined) return value;
      return taggedImage(value, `${value.src}#${token}`);
    }
    case 'list': {
      if (!Array.isArray(value)) return value;
      return value.map((item, index) => {
        addItem(probe, target, [...path, index], item);
        return walk(probe, node.item, item, [...path, index], target);
      });
    }
    case 'group': {
      if (!isObject(value)) return value;
      return replaceFields(probe, node.fields, value, path, target);
    }
    case 'union': {
      if (!isObject(value)) return value;
      const type = value[node.discriminator];
      const branch = node.branches.find((item) => item.type === type);
      return branch === undefined
        ? value
        : replaceFields(probe, branch.fields, value, path, target);
    }
    case 'reference':
      addReference(probe, target, path, node.collection, value);
      return value;
    case 'number':
    case 'json':
      // The page may show a number or a list of mixed values of a data file, so the field is named.
      if (target.leaves !== undefined) addTo(probe.skipped, document, path);
      return value;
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
  // The tree is built without a value, so a root union has no branch in it: the branch the data names is probed instead.
  const union = rootUnionOf(input.entry);
  const branch = union === undefined ? undefined : branchOf(union, input.data);
  const markdown = input.format === 'md' || input.format === 'mdx';
  // Token paths are draft-value paths: Markdown frontmatter sits under data,
  // while the body is its own path; other formats keep the field path.
  const dataPath: FieldPath = markdown ? ['data'] : [];
  const own = input.named === true || probe.shown(input.document);
  const data = isObject(input.data)
    ? replaceFields(
        probe,
        branch?.fields ?? tree.fields,
        input.data,
        dataPath,
        { document: input.document, frontmatter: markdown, own },
      )
    : input.data;
  const body =
    input.body === undefined
      ? undefined
      : probedBody(probe, input.body, { document: input.document, own });
  return { data, body };
}

/** The value of a JSON data file with its texts replaced, over the fields the form infers: typed by the saved value
 *  `built` and reconciled with the draft `shown`. Values that code computes with stay and are named as skipped. A file
 *  whose root is a list has no fields, so it stays whole. */
export function replaceData(
  probe: ProbeState,
  input: { document: string; built: unknown; shown: unknown },
): unknown {
  const { document, built, shown } = input;
  if (!isObject(shown) || !isObject(built)) return shown;
  const { fields } = fieldTree({
    document: { format: 'json' },
    entry: undefined,
    value: built,
    shown,
  });
  const buildTime = probe.buildTimeFields.get(document) ?? [];
  return replaceFields(probe, fields, shown, [], {
    document,
    leaves: (node, value, path) => {
      // A probe that records changes nothing on the page, so it leaves no text out.
      if (probe.values !== undefined) return false;
      // Named whether it gets a token or not: the page finds a picture by its address, which changes nothing.
      if (value.length <= PICTURE_PATH_CAP && isImagePath(value))
        probe.pictures.push({ document, path, value });
      if (
        !probe.json ||
        // Asked here too, so that an excluded field takes no place in the count of the data tokens.
        isExcluded(probe, document, path) ||
        isStaticSkip(value) ||
        isBuildTimePath(buildTime, node.path) ||
        probe.dataTokens >= PROBE_DATA_TOKEN_CAP
      )
        return true;
      // The walk gives every text it does not leave alone one token.
      probe.dataTokens += 1;
      return false;
    },
  });
}
