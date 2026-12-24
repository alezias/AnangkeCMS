// The JSON codec. Parsing is strict JSON, with the rules of Astro's JSON.parse:
// comments and trailing commas are errors. Writing diffs the old and new values, then edits the
// original text one change at a time, at the positions jsonc-parser reports, and returns the result
// only if it reads back as the new value. Only the changed value, or the added or removed member and
// its comma, is touched, so a one-line list or object stays on one line. Not jsonc-parser's `modify`:
// it formats the whole line around an edit. Keys are read with Object.entries and Map, never assigned
// onto a plain object, so a key such as `__proto__` stays an ordinary key.
import { isDeepStrictEqual } from 'node:util';
import {
  findNodeAtLocation,
  type JSONPath,
  type Node,
  type ParseError,
  parseTree,
  printParseErrorCode,
} from 'jsonc-parser';
import { type Codec, CodecError } from './types.ts';

const FORMAT = 'json';

export const jsonCodec: Codec = { parse: parseJson, write: writeJson };

/** How the file is laid out, read from its own text. `unit` is one indentation level. */
interface Style {
  eol: string;
  unit: string;
  finalNewline: boolean;
}

/** One change to the document: set the node at `path`, or remove it. */
type Op =
  | { kind: 'set'; path: JSONPath; value: unknown }
  | { kind: 'remove'; path: JSONPath };

function parseJson(text: string): unknown {
  const errors: ParseError[] = [];
  parseTree(text, errors, {
    disallowComments: true,
    allowTrailingComma: false,
  });
  const [first] = errors;
  if (first !== undefined) {
    const { line, column } = positionOf(text, first.offset);
    const reason = printParseErrorCode(first.error);
    throw new CodecError(
      `Invalid JSON at line ${line}, column ${column}: ${reason}`,
      {
        format: FORMAT,
        line,
        column,
      },
    );
  }
  return JSON.parse(text);
}

function writeJson(original: string, value: unknown): string {
  if (original.trim() === '')
    return serialize(value, { eol: '\n', unit: '  ', finalNewline: true });
  const style = styleOf(original);
  const before = parseJson(original);
  if (!canDiff(before, value))
    return before === value ? original : serialize(value, style);
  const ops: Op[] = [];
  collect(before, value, [], ops);
  return readingBackAs(value, () =>
    ops.reduce((text, op) => applyOp(text, op, style), original),
  );
}

// The last check before the text leaves the codec: a wrong edit must never reach the disk. It refuses
// the save instead of writing the whole document again, which would reformat the file without saying so.
// It also covers a file that repeats a key: JSON.parse reads the last one, and an edit goes to the first.
function readingBackAs(value: unknown, edit: () => string): string {
  try {
    const text = edit();
    if (isDeepStrictEqual(jsonForm(parseJson(text)), jsonForm(value)))
      return text;
  } catch {
    // Text that does not parse, and an edit that jsonc-parser refuses, end the same way.
  }
  throw new CodecError(
    'Value cannot be written as JSON: the edited file does not read back as given',
    { format: FORMAT },
  );
}

// What a value reads as once it is written: no undefined keys, `null` for NaN, `0` for `-0`.
function jsonForm(value: unknown): unknown {
  return JSON.parse(JSON.stringify(value));
}

// The first line ending decides `eol`. The first indented line decides `unit`, so a file with no
// indented line gets 2 spaces. `finalNewline` says whether the text ends with a line ending.
function styleOf(text: string): Style {
  const eol = /\r?\n/.exec(text)?.[0] ?? '\n';
  const unit = /^([ \t]+)\S/m.exec(text)?.[1] ?? '  ';
  return {
    eol,
    unit: unit.startsWith('\t') ? '\t' : unit,
    finalNewline: text.endsWith('\n'),
  };
}

// A whole document, used for a new file and for a change of the root's type.
function serialize(value: unknown, style: Style): string {
  const json = JSON.stringify(value, null, style.unit);
  if (json === undefined) throw notJson();
  return (
    json.replaceAll('\n', style.eol) + (style.finalNewline ? style.eol : '')
  );
}

// Only two containers of the same kind are diffed in place. Anything else is replaced whole.
function canDiff(before: unknown, after: unknown): boolean {
  return (
    (Array.isArray(before) && Array.isArray(after)) ||
    (isRecord(before) && isRecord(after))
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function collect(
  before: unknown,
  after: unknown,
  path: JSONPath,
  ops: Op[],
): void {
  if (Array.isArray(before) && Array.isArray(after))
    collectArray(before, after, path, ops);
  else if (isRecord(before) && isRecord(after))
    collectRecord(before, after, path, ops);
  else if (before !== after) ops.push(setOp(path, after));
}

// Object key order is not an edit: existing keys keep their place, and new keys go last.
function collectRecord(
  before: Record<string, unknown>,
  after: Record<string, unknown>,
  path: JSONPath,
  ops: Op[],
): void {
  // An undefined value counts as an absent key, as in JSON.stringify.
  const next = new Map(
    Object.entries(after).filter(([, value]) => value !== undefined),
  );
  const removed: Op[] = [];
  for (const [key, previous] of Object.entries(before)) {
    if (next.has(key)) collect(previous, next.get(key), [...path, key], ops);
    else removed.push({ kind: 'remove', path: [...path, key] });
  }
  for (const [key, value] of next) {
    if (!Object.hasOwn(before, key)) ops.push(setOp([...path, key], value));
  }
  // Added keys go in before others come out, so an object is never empty between two edits and so
  // does not lose its layout.
  ops.push(...removed);
}

// Arrays are diffed by index. Shrinking removes the tail, last item first, so the indexes still hold.
function collectArray(
  before: readonly unknown[],
  after: readonly unknown[],
  path: JSONPath,
  ops: Op[],
): void {
  const shared = Math.min(before.length, after.length);
  for (let index = 0; index < shared; index++) {
    collect(before[index], after[index], [...path, index], ops);
  }
  for (let index = before.length - 1; index >= after.length; index--) {
    ops.push({ kind: 'remove', path: [...path, index] });
  }
  for (let index = before.length; index < after.length; index++) {
    ops.push(setOp([...path, index], after[index]));
  }
}

function setOp(path: JSONPath, value: unknown): Op {
  if (value === undefined || !isJsonValue(value)) throw notJson();
  return { kind: 'set', path, value };
}

// Functions, symbols and bigints have no JSON form. jsonc-parser writes a nested one as an empty value
// and a top-level one as invalid text, or throws a TypeError, so they are refused at any depth here.
function isJsonValue(value: unknown): boolean {
  if (
    typeof value === 'function' ||
    typeof value === 'symbol' ||
    typeof value === 'bigint'
  )
    return false;
  if (Array.isArray(value)) return value.every(isJsonValue);
  if (isRecord(value)) return Object.values(value).every(isJsonValue);
  return true;
}

function applyOp(text: string, op: Op, style: Style): string {
  const root = parseTree(text) as Node;
  const node = findNodeAtLocation(root, op.path);
  if (node !== undefined) {
    return op.kind === 'set'
      ? replaceValue(text, node, op.value, style)
      : removeMember(text, memberOf(node));
  }
  const container = findNodeAtLocation(root, op.path.slice(0, -1));
  // Only a repeated key leads to a missing node, and the read-back check refuses it.
  if (op.kind === 'remove' || container === undefined) return text;
  return addMember(text, container, op.path.at(-1), op.value, style);
}

// The whole member that holds a value: a property with its key, or an array item itself.
function memberOf(node: Node): Node {
  return node.parent?.type === 'property' ? node.parent : node;
}

// A container written on one line, which an edit keeps on one line. An empty one shows no layout of
// its own, so it follows the container around it.
function isOneLine(text: string, node: Node): boolean {
  if (node.type !== 'object' && node.type !== 'array') return false;
  if (/[\r\n]/.test(text.slice(node.offset, node.offset + node.length)))
    return false;
  if (node.children?.length) return true;
  const parent = node.parent && memberOf(node).parent;
  return parent !== undefined && isOneLine(text, parent);
}

function replaceValue(
  text: string,
  node: Node,
  value: unknown,
  style: Style,
): string {
  const parent = memberOf(node).parent;
  const oneLine =
    isOneLine(text, node) || (parent !== undefined && isOneLine(text, parent));
  const written = render(
    text,
    value,
    oneLine,
    indentAt(text, node.offset),
    style,
  );
  return splice(text, node.offset, node.offset + node.length, written);
}

// Removes a member with one comma and the space that goes with it, and no other byte.
function removeMember(text: string, member: Node): string {
  const container = member.parent as Node;
  const members = container.children as Node[];
  const at = members.indexOf(member);
  const previous = members[at - 1];
  const next = members[at + 1];
  // The only member goes with all the space between the brackets.
  if (previous === undefined && next === undefined)
    return splice(
      text,
      container.offset + 1,
      container.offset + container.length - 1,
      '',
    );
  if (next !== undefined) return splice(text, member.offset, next.offset, '');
  return splice(text, endOf(previous as Node), endOf(member), '');
}

// Adds a member last: a key of an object, or an item of an array. It is set off from the one before
// it as the other members are.
function addMember(
  text: string,
  container: Node,
  key: string | number | undefined,
  value: unknown,
  style: Style,
): string {
  const oneLine = isOneLine(text, container);
  const members = container.children ?? [];
  const last = members.at(-1);
  // What stands between the member before and the new one, or between the bracket and it.
  const gap =
    last === undefined
      ? oneLine
        ? ''
        : style.eol + indentAt(text, container.offset) + style.unit
      : separator(text, container, members, style);
  const lineBreak = gap.lastIndexOf('\n');
  const indent =
    lineBreak === -1
      ? indentAt(text, last?.offset ?? container.offset)
      : (/^[ \t]*/.exec(gap.slice(lineBreak + 1))?.[0] ?? '');
  const written = render(text, value, oneLine, indent, style);
  const member =
    typeof key === 'string'
      ? `${JSON.stringify(key)}${colonOf(text, last)}${written}`
      : written;
  if (last !== undefined)
    return splice(text, endOf(last), endOf(last), `${gap}${member}`);
  const close = oneLine ? '' : style.eol + indentAt(text, container.offset);
  return splice(
    text,
    container.offset + 1,
    container.offset + container.length - 1,
    `${gap}${member}${close}`,
  );
}

// The comma and the space around it that go before a new member. With two members or more it is what
// stands between the last two. A single member has no comma to read: its line is taken, or one space
// on one line.
function separator(
  text: string,
  container: Node,
  members: readonly Node[],
  style: Style,
): string {
  const last = members.at(-1) as Node;
  const previous = members.at(-2);
  if (previous !== undefined)
    return text
      .slice(endOf(previous), last.offset)
      .replace(/\r?\n/g, style.eol);
  if (!isOneLine(text, container))
    return `,${style.eol}${indentAt(text, last.offset)}`;
  return isCompact(text) ? ',' : ', ';
}

// The colon of a new key, with the space the object's last key has around it.
function colonOf(text: string, sibling: Node | undefined): string {
  const [key, value] = sibling?.children ?? [];
  if (key === undefined || value === undefined)
    return isCompact(text) ? ':' : ': ';
  return text.slice(endOf(key), value.offset);
}

// A file with a value right after a key's colon, as minified JSON has, takes no space inside one
// line. What stands before the closing quote keeps a string that starts with a colon from counting.
function isCompact(text: string): boolean {
  return /[^\\:,[{\s]":(?=\S)/.test(text);
}

// The text of a new value. `indent` is the indentation of the line it starts on.
function render(
  text: string,
  value: unknown,
  oneLine: boolean,
  indent: string,
  style: Style,
): string {
  if (oneLine) return renderOneLine(text, jsonForm(value));
  return JSON.stringify(value, null, style.unit).replaceAll(
    '\n',
    style.eol + indent,
  );
}

// JSON on one line, spaced as the file is: `{ "a": 1 }` where its objects are padded.
function renderOneLine(text: string, value: unknown): string {
  if (typeof value !== 'object' || value === null) return JSON.stringify(value);
  const comma = isCompact(text) ? ',' : ', ';
  if (Array.isArray(value))
    return `[${value.map((item) => renderOneLine(text, item)).join(comma)}]`;
  const colon = isCompact(text) ? ':' : ': ';
  const members = Object.entries(value).map(
    ([key, item]) =>
      `${JSON.stringify(key)}${colon}${renderOneLine(text, item)}`,
  );
  const pad = members.length > 0 && /\{[ \t]+"/.test(text) ? ' ' : '';
  return `{${pad}${members.join(comma)}${pad}}`;
}

// The leading space of the line that `offset` is on.
function indentAt(text: string, offset: number): string {
  const start = text.lastIndexOf('\n', offset - 1) + 1;
  return /^[ \t]*/.exec(text.slice(start, offset))?.[0] ?? '';
}

function endOf(node: Node): number {
  return node.offset + node.length;
}

function splice(
  text: string,
  from: number,
  to: number,
  insert: string,
): string {
  return text.slice(0, from) + insert + text.slice(to);
}

function notJson(): CodecError {
  return new CodecError('Value cannot be written as JSON', { format: FORMAT });
}

// 1-based line and column of `offset`. Without a line break before it, the column is offset + 1.
function positionOf(
  text: string,
  offset: number,
): { line: number; column: number } {
  const before = text.slice(0, offset);
  return {
    line: before.split('\n').length,
    column: offset - before.lastIndexOf('\n'),
  };
}
