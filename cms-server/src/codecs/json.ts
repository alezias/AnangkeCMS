// The JSON codec. Parsing is strict JSON, with the rules of Astro's JSON.parse:
// comments and trailing commas are errors. Writing diffs the old and new values, then edits the
// original text one change at a time, with jsonc-parser's `modify` (array items are removed here, see
// `removeLastItem`), and returns the result only if it reads back as the new value. Keys are read with Object.entries and Map, never assigned onto a plain object, so
// a key such as `__proto__` stays an ordinary key.
import { isDeepStrictEqual } from 'node:util';
import {
  applyEdits,
  findNodeAtLocation,
  type JSONPath,
  type ModificationOptions,
  modify,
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
  for (const [key, previous] of Object.entries(before)) {
    if (next.has(key)) collect(previous, next.get(key), [...path, key], ops);
    else ops.push({ kind: 'remove', path: [...path, key] });
  }
  for (const [key, value] of next) {
    if (!Object.hasOwn(before, key)) ops.push(setOp([...path, key], value));
  }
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
  if (op.kind === 'remove' && typeof op.path.at(-1) === 'number')
    return removeLastItem(text, op.path.slice(0, -1));
  const options: ModificationOptions = {
    formattingOptions: {
      insertSpaces: style.unit !== '\t',
      tabSize: style.unit.length,
      eol: style.eol,
    },
  };
  const value = op.kind === 'set' ? op.value : undefined;
  return applyEdits(text, modify(text, op.path, value, options));
}

// Removes the last item of the array at `path` with the comma before it, and no other byte, so a
// one-line array stays on one line. Not `modify`: it takes the text before `]` to be one line break,
// and so leaves part of the item behind (`[1, 2]` became `[12]`).
function removeLastItem(text: string, path: JSONPath): string {
  const array = findNodeAtLocation(parseTree(text) as Node, path);
  const [last, previous] = array?.children?.toReversed() ?? [];
  // Only a repeated key leads here, and the read-back check refuses it.
  if (array === undefined || last === undefined) return text;
  // The only item goes with all the space between the brackets.
  const from =
    previous === undefined
      ? array.offset + 1
      : previous.offset + previous.length;
  const to =
    previous === undefined
      ? array.offset + array.length - 1
      : last.offset + last.length;
  return text.slice(0, from) + text.slice(to);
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
