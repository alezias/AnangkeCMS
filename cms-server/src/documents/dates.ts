// The form of the dates in a value that is written into a YAML or Markdown file. The editor's value comes as JSON, so its
// dates are ISO text, while an unquoted date in the file reads as a Date. A site's plain `z.date()` refuses the text, so
// writing it would break the site's build. JSON has no dates: there the text stays. Pure.
import type { DocumentRecord } from 'preview-contract';
import { type SchemaNode, walkMarkers } from '../schema/walk.ts';
import { dateOf, inFormOf } from './join.ts';
import { fieldsOf } from './paths.ts';

/**
 * The value with its dates as the file is to hold them. A part that the file holds too keeps the file's form, whatever
 * the schema says. A new or changed date text becomes a Date, which the codec writes unquoted, in a field that `schema`
 * marks as a date or where the file holds a Date. Any other text stays text. `current` reads the file's value, and
 * gives undefined for a new document.
 */
export function withDates(
  value: unknown,
  format: DocumentRecord['format'],
  schema: SchemaNode | undefined,
  current: () => unknown,
): unknown {
  if (format === 'json') return value;
  const marked = datePathsOf(schema, fieldsOf(value, format));
  const prefix = format === 'yaml' ? [] : ['data'];
  const dates = new Set(marked.map((path) => nameOf([...prefix, ...path])));
  return inFormOf(value, current(), (changed, held, path) => {
    // A file that holds a date there accepts one, whether or not the schema can be seen to say so.
    if (!(held instanceof Date) && !dates.has(nameOf(path))) return changed;
    const date = dateOf(changed);
    if (date === undefined) return changed;
    return date.getTime() === dateOf(held)?.getTime() ? held : date;
  });
}

// The paths of the fields that the schema marks as dates. A schema that cannot be walked marks none.
function datePathsOf(
  schema: SchemaNode | undefined,
  fields: unknown,
): (readonly (string | number)[])[] {
  const paths: (readonly (string | number)[])[] = [];
  if (schema === undefined) return paths;
  try {
    walkMarkers(schema, fields, (hit) => {
      if (hit.marker === 'date') paths.push(hit.path);
    });
  } catch {
    return [];
  }
  return paths;
}

function nameOf(path: readonly (string | number)[]): string {
  return JSON.stringify(path);
}
