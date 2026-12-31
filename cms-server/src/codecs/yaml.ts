// The YAML codec. Parsing uses the options of Astro's loader (`parseYaml` in
// @astrojs/internal-helpers), so the value is what the site reads: `<<` merge keys are expanded, and
// unquoted dates are Date objects. Writing diffs the new value against `toJS()` of the original, then
// changes only the nodes that differ, through the yaml Document API, so comments, key order and
// quoting survive. The library re-serialises the whole document, so to keep the other lines as they
// are, the layout (indent, indentSeq, line ending, final newline) is read back from the original, and
// each `[…]` or `{…}` that did not change is copied from it, as is the text of a date. The result is returned only if it reads
// back as the new value.
import {
  Document,
  isAlias,
  isCollection,
  isMap,
  isNode,
  isScalar,
  isSeq,
  parseDocument,
  type Scalar,
  type ScalarTag,
  visit,
  type YAMLMap,
  type YAMLSeq,
} from 'yaml';
import { type Codec, CodecError } from './types.ts';

const FORMAT = 'yaml';

export const yamlCodec: Codec = { parse: parseYaml, write: writeYaml };

// The library writes a date in UTC without saying so, and drops a midnight, so that saving a file
// would rewrite every date in it.
const libraryDate = new Document(null, {
  customTags: ['timestamp'],
  schema: 'core',
}).schema.tags.find(
  (tag) => tag.tag === 'tag:yaml.org,2002:timestamp',
) as ScalarTag;

const dateTag: ScalarTag = { ...libraryDate, stringify: writeDate };

// A date that still is the time its text says is written as that text. Another one is a day, or a
// time with its `Z`.
function writeDate(node: Scalar): string {
  const { source, value } = node;
  if (source !== undefined && sameTime(source, value as Date)) return source;
  return (value as Date)
    .toISOString()
    .replace(/T00:00:00\.000Z$/, '')
    .replace('.000Z', 'Z');
}

function sameTime(source: string, value: Date): boolean {
  const read = parseDocument(source, {
    customTags: [dateTag],
    schema: 'core',
  }).toJS();
  return sameValue(read, value);
}

/** How the original is laid out. `indent` and `indentSeq` are the library's serialising options. */
interface Layout {
  eol: string;
  indent: number;
  indentSeq: boolean;
  finalNewline: boolean;
}

function parseYaml(text: string): unknown {
  const value = readDocument(text).toJS();
  if (!isContainer(value)) throw notContainer();
  return value;
}

function writeYaml(original: string, value: unknown): string {
  if (!isContainer(value)) throw notContainer();
  if (original.trim() === '') {
    const doc = new Document(value, {
      customTags: [dateTag],
      schema: 'core',
    });
    return serialize(doc, {
      eol: '\n',
      indent: 2,
      indentSeq: true,
      finalNewline: true,
    });
  }
  if (sameValue(readDocument(original).toJS(), value)) return original;
  // Where a copied list or object would break the text (its later lines no longer indented enough),
  // the second try writes the library's own layout.
  for (const keepFlow of [true, false]) {
    const text = edited(original, value, keepFlow);
    if (text !== undefined && readsAs(text, value)) return text;
  }
  throw new CodecError(
    'Value cannot be written as YAML: it does not read back as given',
    { format: FORMAT },
  );
}

// The original with the changes made, or `undefined` when the library cannot serialise the result
// (an alias that now comes before its anchor).
function edited(
  original: string,
  value: unknown,
  keepFlow: boolean,
): string | undefined {
  const doc = readDocument(original);
  const layout = layoutOf(outsideFlows(doc, original));
  const flows = keepFlow ? flowCollections(doc) : new Map<FlowNode, Flow>();
  doc.contents = patchNode(
    doc,
    doc.contents,
    doc.toJS(),
    value,
  ) as typeof doc.contents;
  const copies = keepFlows(doc, original, flows);
  try {
    // Filled in last, so that a copy keeps its own line endings.
    return copies.reduce(
      (text, [mark, copy]) => text.replace(mark, () => copy),
      serialize(doc, layout),
    );
  } catch {
    return undefined;
  }
}

// The last check before the text leaves the codec: a wrong edit must never reach the disk.
function readsAs(text: string, value: unknown): boolean {
  try {
    return sameValue(readDocument(text).toJS(), value);
  } catch {
    return false;
  }
}

type FlowNode = YAMLMap | YAMLSeq;

// The text with each `[…]` and `{…}` emptied, so that the indent of its later lines is not read as
// the indent of the file.
function outsideFlows(doc: Document, source: string): string {
  const ranges: [number, number][] = [];
  visit(doc, {
    Collection: (_, node) => {
      if (!node.flow) return undefined;
      const [start, end] = node.range as [number, number, number];
      ranges.push([start, end]);
      return visit.SKIP;
    },
  });
  return ranges.reduceRight(
    (text, [start, end]) => `${text.slice(0, start)}[]${text.slice(end)}`,
    source,
  );
}

/** A `[…]` or `{…}` before the changes: what it read as, and whether it stood inside another one. */
interface Flow {
  value: unknown;
  nested: boolean;
}

// Every `[…]` and `{…}` of the document.
function flowCollections(doc: Document): Map<FlowNode, Flow> {
  const flows = new Map<FlowNode, Flow>();
  visit(doc, {
    Collection: (_, node, path) => {
      if (!node.flow) return;
      // A `k: v` item of a list is a map without braces. Its range ends at its value, so a copy would
      // drop its comment: the library writes it.
      const [first] = node.items as { key?: { range?: number[] } }[];
      if (isMap(node) && first?.key?.range?.[0] === node.range?.[0]) return;
      const nested = path.some((parent) => isCollection(parent) && parent.flow);
      flows.set(node, { value: node.toJS(doc), nested });
    },
  });
  return flows;
}

// The library has one spacing for every `[…]` and `{…}`, and writes each on one line. So a collection
// that reads as before is written as a mark, to be replaced by its original text, and a changed one
// gets the space inside its brackets that it had. Returns each mark with its text.
function keepFlows(
  doc: Document,
  source: string,
  flows: Map<FlowNode, Flow>,
): [string, string][] {
  const copies: [string, string][] = [];
  for (const [node, before] of flows) {
    const [start, end, after] = node.range as [number, number, number];
    const write = node.toString.bind(node);
    if (!sameValue(before.value, node.toJS(doc))) {
      const pad = source[start + 1] === ' ' ? ' ' : '';
      node.toString = (ctx, ...rest) =>
        write(ctx && { ...ctx, flowCollectionPadding: pad }, ...rest);
      continue;
    }
    // The comments after the closing bracket are copied too, so that they stay on their lines. Not
    // inside another `[…]` or `{…}`, where a comma follows that the comment would hide.
    const copy = source.slice(start, before.nested ? end : after).trimEnd();
    // NUL never comes out of the library as it is, so the mark is in no other text. It opens with the
    // bracket, by which the library places an anchor on the same line.
    const mark = `${copy.charAt(0)}\0${copies.length}\0`;
    copies.push([mark, copy]);
    // The library must not write a comment that the copy already has. Outside another `[…]` or `{…}`,
    // that is the node's whole comment. Inside one, it is the first part, read from the copy alone,
    // and the rest, from after the comma, stays.
    const copied = before.nested && parseDocument(copy).contents?.comment;
    if (!before.nested) node.comment = null;
    else if (copied)
      node.comment = node.comment?.slice(copied.length + 1) || null;
    node.toString = (ctx) => {
      // An alias further on may name an anchor inside the copy.
      visit(node, {
        Node: (_, inner) => {
          if (inner.anchor) ctx?.anchors.add(inner.anchor);
        },
      });
      return mark;
    };
  }
  return copies;
}

// Parses with Astro's options. Any parse error (duplicate keys included) is a CodecError at its line.
function readDocument(text: string): Document.Parsed {
  const doc = parseDocument(text, {
    customTags: [dateTag],
    merge: true,
    schema: 'core',
  });
  const [error] = doc.errors;
  if (error !== undefined) {
    // The library sets linePos on every parse error; the fallback only keeps the types total.
    const start = error.linePos?.[0];
    const line = start?.line ?? 1;
    const column = start?.col ?? 1;
    throw new CodecError(
      `Invalid YAML at line ${line}, column ${column}: ${error.code}`,
      {
        format: FORMAT,
        line,
        column,
      },
    );
  }
  return doc;
}

// Changes `node` (the node at one position of the document) so that it reads back as `after`, and
// returns the node to keep in that position. `before` is what `node` reads as now.
function patchNode(
  doc: Document,
  node: unknown,
  before: unknown,
  after: unknown,
): unknown {
  if (sameValue(before, after)) return node;
  if (canDiff(before, after)) {
    if (isAlias(node)) {
      throw new CodecError(
        'A change inside an alias cannot be written as YAML',
        { format: FORMAT },
      );
    }
    if (isMap(node) && isRecord(before) && isRecord(after)) {
      patchMap(doc, node, before, after);
      return node;
    }
    if (isSeq(node) && Array.isArray(before) && Array.isArray(after)) {
      patchSeq(doc, node, before, after);
      return node;
    }
  }
  // A changed string keeps its quote style. Anything else becomes a new node. An inline comment moves
  // to it only when it is a scalar too: a map or list would print the comment inside itself, so it
  // is dropped.
  if (
    isScalar(node) &&
    typeof before === 'string' &&
    typeof after === 'string'
  ) {
    node.value = after;
    return node;
  }
  const next = newNode(doc, after);
  if (isScalar(node) && isScalar(next)) {
    next.comment = node.comment ?? null;
    next.commentBefore = node.commentBefore ?? null;
  }
  return next;
}

// Keys come from `before` and `after` through Map and Object.entries, never assigned onto a plain
// object. A key that came in through `<<` is not an own pair: a change to it is written as an own pair,
// which overrides the merged one.
function patchMap(
  doc: Document,
  map: YAMLMap,
  before: Record<string, unknown>,
  after: Record<string, unknown>,
): void {
  const next = definedEntries(after);
  for (const [key, previous] of Object.entries(before)) {
    const value = next.get(key);
    const pair = map.items.find((item) => keyText(item.key) === key);
    if (value === undefined) {
      if (pair === undefined) {
        throw new CodecError(
          `Key "${key}" comes from a merge and cannot be removed`,
          {
            format: FORMAT,
          },
        );
      }
      map.items.splice(map.items.indexOf(pair), 1);
    } else if (pair === undefined) {
      if (!sameValue(previous, value))
        map.items.push(doc.createPair(key, value));
    } else {
      pair.value = patchNode(doc, pair.value, previous, value);
    }
  }
  for (const [key, value] of next) {
    if (!Object.hasOwn(before, key)) map.items.push(doc.createPair(key, value));
  }
}

// Items are matched first by longest common subsequence, so a removed or reordered item keeps its node
// and its comments. An unmatched new item that equals an unmatched old one takes that node (a move).
// The rest are paired in order: a pair is patched in place, an extra new item is created, and an extra
// old item is dropped.
function patchSeq(
  doc: Document,
  seq: YAMLSeq,
  before: unknown[],
  after: unknown[],
): void {
  const nodes = new Array<unknown>(after.length);
  const usedOld = new Set<number>();
  for (const [oldIndex, newIndex] of matchItems(before, after)) {
    nodes[newIndex] = seq.items[oldIndex];
    usedOld.add(oldIndex);
  }
  for (let newIndex = 0; newIndex < after.length; newIndex++) {
    if (nodes[newIndex] !== undefined) continue;
    const oldIndex = before.findIndex(
      (item, index) => !usedOld.has(index) && sameValue(item, after[newIndex]),
    );
    if (oldIndex === -1) continue;
    nodes[newIndex] = seq.items[oldIndex];
    usedOld.add(oldIndex);
  }
  const leftoverOld = before
    .map((_, index) => index)
    .filter((index) => !usedOld.has(index));
  const leftoverNew = after
    .map((_, index) => index)
    .filter((index) => nodes[index] === undefined);
  leftoverNew.forEach((newIndex, k) => {
    const oldIndex = leftoverOld[k];
    nodes[newIndex] =
      oldIndex === undefined
        ? newNode(doc, after[newIndex])
        : patchNode(
            doc,
            seq.items[oldIndex],
            before[oldIndex],
            after[newIndex],
          );
  });
  moveLeadingComment(seq.items[0], nodes[0]);
  seq.items = nodes;
}

// The comment above a list's first item reads as the list's header. When another item takes the first
// place, the comment moves to it, so the header stays on top.
function moveLeadingComment(from: unknown, to: unknown): void {
  if (from === to || !isNode(from) || !isNode(to) || !from.commentBefore)
    return;
  to.commentBefore = to.commentBefore
    ? `${from.commentBefore}\n${to.commentBefore}`
    : from.commentBefore;
  from.commentBefore = null;
}

// Pairs of indexes (old, new) of a longest common subsequence under sameValue, in order.
function matchItems(before: unknown[], after: unknown[]): [number, number][] {
  const length = (i: number, j: number): number => table[i]?.[j] ?? 0;
  const table: number[][] = Array.from({ length: before.length + 1 }, () =>
    new Array<number>(after.length + 1).fill(0),
  );
  for (let i = before.length - 1; i >= 0; i--) {
    for (let j = after.length - 1; j >= 0; j--) {
      const row = table[i];
      if (row === undefined) continue;
      row[j] = sameValue(before[i], after[j])
        ? length(i + 1, j + 1) + 1
        : Math.max(length(i + 1, j), length(i, j + 1));
    }
  }
  const pairs: [number, number][] = [];
  let i = 0;
  let j = 0;
  while (i < before.length && j < after.length) {
    if (
      sameValue(before[i], after[j]) &&
      length(i, j) === length(i + 1, j + 1) + 1
    ) {
      pairs.push([i, j]);
      i++;
      j++;
    } else if (length(i + 1, j) >= length(i, j + 1)) {
      i++;
    } else {
      j++;
    }
  }
  return pairs;
}

// Reads the layout back from the original text, so the library writes the same indent, sequence
// indentation, line ending and final newline. Defaults: 2 spaces, indented sequences, LF.
function layoutOf(text: string): Layout {
  const eol = /\r?\n/.exec(text)?.[0] ?? '\n';
  const indent = (/^( +)[^\s#]/m.exec(text)?.[1] ?? '  ').length;
  const seq = /^( *)[^\s#-][^\n]*:[ \t]*(?:#[^\n]*)?\r?\n( *)- /m.exec(text);
  const indentSeq =
    seq === null ? true : (seq[2]?.length ?? 0) > (seq[1]?.length ?? 0);
  return { eol, indent, indentSeq, finalNewline: text.endsWith('\n') };
}

function serialize(doc: Document, layout: Layout): string {
  const text = doc.toString({
    indent: layout.indent,
    indentSeq: layout.indentSeq,
    lineWidth: 0,
  });
  const withEol = layout.eol === '\r\n' ? text.replaceAll('\n', '\r\n') : text;
  return layout.finalNewline ? withEol : withEol.slice(0, -layout.eol.length);
}

function newNode(doc: Document, value: unknown): unknown {
  if (value === undefined)
    throw new CodecError('Value cannot be written as YAML', { format: FORMAT });
  return doc.createNode(value);
}

function notContainer(): CodecError {
  return new CodecError('YAML document must be a map or a sequence', {
    format: FORMAT,
  });
}

// The text of a pair's key, for matching it against a key of toJS(): 1 and '1' are the same key there.
function keyText(key: unknown): string {
  return String(isScalar(key) ? key.value : key);
}

function definedEntries(value: Record<string, unknown>): Map<string, unknown> {
  return new Map(
    Object.entries(value).filter(([, item]) => item !== undefined),
  );
}

function isContainer(value: unknown): boolean {
  return Array.isArray(value) || isRecord(value);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return (
    typeof value === 'object' &&
    value !== null &&
    !Array.isArray(value) &&
    !(value instanceof Date)
  );
}

// Only two containers of the same kind are diffed in place.
function canDiff(before: unknown, after: unknown): boolean {
  return (
    (Array.isArray(before) && Array.isArray(after)) ||
    (isRecord(before) && isRecord(after))
  );
}

// Deep equality. Dates compare by time, objects ignore key order and undefined values, and NaN equals
// NaN.
function sameValue(a: unknown, b: unknown): boolean {
  if (a instanceof Date || b instanceof Date) {
    return (
      a instanceof Date && b instanceof Date && a.getTime() === b.getTime()
    );
  }
  if (Array.isArray(a) || Array.isArray(b)) {
    return (
      Array.isArray(a) &&
      Array.isArray(b) &&
      a.length === b.length &&
      a.every((item, index) => sameValue(item, b[index]))
    );
  }
  if (isRecord(a) && isRecord(b)) {
    const left = definedEntries(a);
    const right = definedEntries(b);
    return (
      left.size === right.size &&
      [...left].every(
        ([key, item]) => right.has(key) && sameValue(item, right.get(key)),
      )
    );
  }
  return Object.is(a, b);
}
