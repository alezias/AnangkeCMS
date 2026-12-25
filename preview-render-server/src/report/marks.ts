// The `data-cms` marks of the rendered pages that name nothing in the site: no document, or no field of one. The bundle
// holds no document's values, so a list item is not checked, only that the list is there.
import {
  type FieldTree,
  fieldTree,
  MARK_NONE,
  markPathOf,
  parseMark,
  rootUnionOf,
} from 'cms-contract';
import type { BundleFacts } from './bundle.ts';

const COMMENT_OR_CODE =
  /<!--[\s\S]*?-->|(<(script|style|textarea)\b(?:"[^"]*"|'[^']*'|[^'">])*>)[\s\S]*?<\/\2\s*>/gi;
const TAG = /<[a-z](?:"[^"]*"|'[^']*'|[^'"<>])*>/gi;
const ATTRIBUTE =
  /\s([^\s=/>"']+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g;

const ENTITIES = new Map([
  ['amp', '&'],
  ['lt', '<'],
  ['gt', '>'],
  ['quot', '"'],
  ['#34', '"'],
  ['#39', "'"],
  ['#x27', "'"],
]);

/** An attribute's value as the page reads it: the entities that a renderer writes in one. */
const decoded = (value: string): string =>
  value.replace(
    /&(amp|lt|gt|quot|#34|#39|#x27);/g,
    (entity, name: string) => ENTITIES.get(name) ?? entity,
  );

/** The marks written in a page's HTML, each once. A mark a script adds is not seen. */
export function marksOf(html: string): string[] {
  const marks = new Set<string>();
  // The opening tag of a script or a style stays: it can be marked too.
  for (const [tag] of html.replace(COMMENT_OR_CODE, '$1').matchAll(TAG))
    for (const [, name, double, single, bare] of tag.matchAll(ATTRIBUTE))
      if (name?.toLowerCase() === 'data-cms')
        marks.add(decoded(double ?? single ?? bare ?? ''));
  return [...marks];
}

/** Whether marks name something in the bundle. */
function namedIn(facts: BundleFacts): (mark: string) => boolean {
  const documents = new Map(
    facts.documents.map((record) => [record.key, record]),
  );
  const trees = new Map<string, readonly FieldTree[]>();
  return (mark) => {
    if (mark === MARK_NONE) return true;
    const parsed = parseMark(mark);
    const record = parsed && documents.get(parsed.document);
    if (!parsed || !record) return false;
    let possible = trees.get(record.key);
    if (possible === undefined) {
      const collection = record.key.split('/')[0] ?? '';
      const entry = Object.hasOwn(facts.collections, collection)
        ? facts.collections[collection]
        : undefined;
      const tree = fieldTree({ document: record, entry });
      // With no value, a root of several types is one field of unknown shape: each type is looked at instead.
      possible = rootUnionOf(entry)?.branches.map((branch) => ({
        ...tree,
        fields: branch.fields,
      })) ?? [tree];
      trees.set(record.key, possible);
    }
    return possible.some(
      (tree) => markPathOf(parsed.steps, tree, undefined, false) !== undefined,
    );
  };
}

/** Each mark that names nothing, with the first page it was found on. */
export function unnamedMarks(
  facts: BundleFacts,
  pages: ReadonlyMap<string, { readonly marks: readonly string[] }>,
): { path: string; mark: string }[] {
  const named = namedIn(facts);
  const found = new Map<string, string>();
  for (const [path, { marks }] of pages)
    for (const mark of marks)
      if (!found.has(mark) && !named(mark)) found.set(mark, path);
  return [...found].map(([mark, path]) => ({ path, mark }));
}
