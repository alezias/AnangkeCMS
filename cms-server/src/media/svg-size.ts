// The size of an SVG, read from its root tag: `width` and `height`, or the `viewBox`. Only the start of the file is
// read, nothing is decoded as XML, and no reference (an entity, a DTD, another file) is ever followed.

/** How much of an SVG is looked at for its root tag. */
export const SVG_HEAD_BYTES = 64 * 1024;

/** The CSS pixels of one unit of an absolute length. A relative one (`%`, `em`) has none. */
const PIXELS = new Map([
  ['', 1],
  ['px', 1],
  ['pt', 96 / 72],
  ['pc', 16],
  ['mm', 96 / 25.4],
  ['cm', 96 / 2.54],
  ['in', 96],
]);

/** Where the markup after the text that starts at `from` and ends with `end` starts, or -1 when it does not end. */
function after(text: string, from: number, end: string): number {
  const at = text.indexOf(end, from);
  return at === -1 ? -1 : at + end.length;
}

/** Where the declaration that starts at `from` (`<!DOCTYPE ...>`) ends. Its `[...]` subset and its quotes are skipped. */
function declarationEnd(text: string, from: number): number {
  let depth = 0;
  let quote = '';
  for (let at = from; at < text.length; at++) {
    const char = text[at] as string;
    if (quote !== '') quote = char === quote ? '' : quote;
    else if (char === '"' || char === "'") quote = char;
    else if (char === '[') depth++;
    else if (char === ']') depth--;
    else if (char === '>' && depth <= 0) return at + 1;
  }
  return -1;
}

/** The attributes of the root `<svg>` tag, or undefined when the text does not start with one. */
function rootAttributes(text: string): Map<string, string> | undefined {
  let at = 0;
  while (at >= 0) {
    at = text.indexOf('<', at);
    if (at === -1) return undefined;
    if (text.startsWith('<!--', at)) at = after(text, at + 4, '-->');
    else if (text.startsWith('<?', at)) at = after(text, at + 2, '?>');
    else if (text.startsWith('<!', at)) at = declarationEnd(text, at + 2);
    else break;
  }
  const root = /<svg[\s/>]/y;
  // A skip that never ended leaves -1, which reads as 0, where no root tag stands or the loop would have stopped.
  root.lastIndex = at;
  if (!root.test(text)) return undefined;
  const attributes = new Map<string, string>();
  const attribute = /\s*([^\s=/>"']+)\s*=\s*(?:"([^"]*)"|'([^']*)')|\s*(\/?>)/y;
  attribute.lastIndex = at + 4;
  for (;;) {
    const match = attribute.exec(text);
    if (match === null) return undefined;
    if (match[4] !== undefined) return attributes;
    attributes.set(match[1] as string, match[2] ?? (match[3] as string));
  }
}

/** An absolute length in CSS pixels, or undefined. */
function lengthOf(text: string | undefined): number | undefined {
  // The text comes from a file of the site: no part of the pattern may share characters with the next one, or a long
  // attribute makes it backtrack for seconds.
  const match = /^((?:\d+(?:\.\d+)?|\.\d+)(?:e[+-]?\d+)?)\s*([a-z%]*)$/i.exec(
    (text ?? '').trim(),
  );
  if (match === null) return undefined;
  const pixels = PIXELS.get((match[2] as string).toLowerCase());
  return pixels === undefined ? undefined : Number(match[1]) * pixels;
}

/** The width and height of a `viewBox`, or undefined. */
function viewBoxOf(text: string | undefined): [number, number] | undefined {
  const parts = (text ?? '')
    .trim()
    .split(/[\s,]+/)
    .map(Number);
  const [, , width = 0, height = 0] = parts;
  return parts.length === 4 && width > 0 && height > 0
    ? [width, height]
    : undefined;
}

/** A whole number of pixels, at least 1, or undefined for a size that is not a positive number. */
function whole(value: number): number | undefined {
  return Number.isFinite(value) && value > 0
    ? Math.max(1, Math.round(value))
    : undefined;
}

/**
 * The size in pixels of the SVG whose bytes are given: its `width` and `height`; one of them with the ratio of the
 * `viewBox`; or else the `viewBox`. Undefined when the start of the file holds no root tag that gives a size.
 */
export function svgSizeOf(
  bytes: Uint8Array,
): { width: number; height: number } | undefined {
  const text = new TextDecoder().decode(bytes.subarray(0, SVG_HEAD_BYTES));
  const attributes = rootAttributes(text);
  if (attributes === undefined) return undefined;
  let width = lengthOf(attributes.get('width'));
  let height = lengthOf(attributes.get('height'));
  const box = viewBoxOf(attributes.get('viewBox'));
  if (box !== undefined) {
    const [boxWidth, boxHeight] = box;
    if (width === undefined && height === undefined) [width, height] = box;
    else {
      width ??= ((height as number) * boxWidth) / boxHeight;
      height ??= ((width as number) * boxHeight) / boxWidth;
    }
  }
  const size = { width: whole(width ?? 0), height: whole(height ?? 0) };
  return size.width === undefined || size.height === undefined
    ? undefined
    : { width: size.width, height: size.height };
}
