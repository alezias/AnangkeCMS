// The text fallback of click-to-field: the string fields of the page's documents whose value equals the clicked text or
// contains it. Whitespace is folded and case ignored so the browser's collapsed element text finds a value written across
// lines. Pure, apart from reading the paths through the safe lookup.
import type { FieldNode, FieldSegment, FieldTree } from 'cms-contract';
import { dataOf, fieldPathOf, isMarkdown } from './field-values.ts';
import { getPath } from './paths.ts';

/** One document as the text search reads it: its current value, format and field tree. */
export interface SearchableDocument {
  readonly key: string;
  readonly format: string;
  readonly value: unknown;
  readonly tree: FieldTree;
}

/** One string field whose value matches the clicked text. `body` is a Markdown or MDX body, which has its own reveal. */
export interface TextFieldMatch {
  readonly document: string;
  readonly path: readonly FieldSegment[];
  readonly body: boolean;
}

/** Folds the whitespace and case of a text for comparison. */
function fold(value: string): string {
  return value.replace(/\s+/g, ' ').trim().toLowerCase();
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function branchOf(node: FieldNode, value: unknown): readonly FieldNode[] {
  if (node.kind !== 'union' || !isRecord(value)) return [];
  if (!Object.hasOwn(value, node.discriminator)) return [];
  const type = value[node.discriminator];
  return node.branches.find((branch) => branch.type === type)?.fields ?? [];
}

function walk(
  node: FieldNode,
  value: unknown,
  path: readonly FieldSegment[],
  document: string,
  needle: string,
  matches: TextFieldMatch[],
): void {
  if (node.hidden) return;
  switch (node.kind) {
    case 'string':
    case 'text':
    case 'markdown':
      if (typeof value === 'string' && fold(value).includes(needle))
        matches.push({ document, path, body: false });
      return;
    case 'list':
      if (!Array.isArray(value)) return;
      for (let index = 0; index < value.length; index += 1)
        walk(
          node.item,
          value[index],
          [...path, index],
          document,
          needle,
          matches,
        );
      return;
    case 'group':
      for (const child of node.fields) {
        if (child.key === undefined) continue;
        walk(
          child,
          getPath(value, [child.key]),
          [...path, child.key],
          document,
          needle,
          matches,
        );
      }
      return;
    case 'union':
      for (const child of branchOf(node, value)) {
        if (child.key === undefined) continue;
        walk(
          child,
          getPath(value, [child.key]),
          [...path, child.key],
          document,
          needle,
          matches,
        );
      }
      return;
    default:
      return;
  }
}

/** The string fields of `documents` whose value equals `text` or contains it, in document and field order. */
export function textMatchesOf(
  documents: readonly SearchableDocument[],
  text: string,
): readonly TextFieldMatch[] {
  const needle = fold(text);
  if (needle === '') return [];
  const matches: TextFieldMatch[] = [];
  for (const document of documents) {
    const markdown = isMarkdown(document.format);
    const data = dataOf(markdown, document.value);
    for (const field of document.tree.fields) {
      const key = field.key === undefined ? [] : [field.key];
      walk(
        field,
        getPath(data, key),
        fieldPathOf(markdown, field.key),
        document.key,
        needle,
        matches,
      );
    }
    if (document.tree.body !== undefined) {
      const body = getPath(document.value, ['body']);
      if (typeof body === 'string' && fold(body).includes(needle))
        matches.push({ document: document.key, path: ['body'], body: true });
    }
  }
  return matches;
}
