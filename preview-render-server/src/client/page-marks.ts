// The field that a `data-cms` mark names, by what the probe says of the page's documents.
import { parseMark } from 'cms-contract/mark';
import type { FieldPath, ListItemId, ProbeToken } from 'preview-protocol';
import { samePath } from './locate.ts';
import type { Field } from './page-nodes.ts';

/** The documents whose fields are the frontmatter of a Markdown file. */
const markdownOf = (tokens: Record<string, ProbeToken> = {}): Set<string> =>
  new Set(
    Object.values(tokens).flatMap(({ document, frontmatter }) =>
      frontmatter ? [document] : [],
    ),
  );

/** The field that a mark names. The probe says which list item has an id. */
export function fieldOfMark(
  mark: string,
  tokens: Record<string, ProbeToken> | undefined,
  items: readonly ListItemId[],
): Field | undefined {
  const named = parseMark(mark);
  if (!named) return undefined;
  const { document, steps } = named;
  const path: FieldPath =
    markdownOf(tokens).has(document) && steps.length && steps[0] !== 'body'
      ? ['data']
      : [];
  for (const step of steps) {
    const key =
      typeof step === 'object'
        ? items
            .find(
              (item) =>
                item.document === document &&
                item.id === step.id &&
                samePath(item.path.slice(0, -1), path),
            )
            ?.path.at(-1)
        : step;
    if (key === undefined) return undefined;
    path.push(key);
  }
  return { document, path };
}
