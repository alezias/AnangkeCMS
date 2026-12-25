// The site's hidden field: the top-level boolean that takes a document off the site. By convention it is `draft`; the site
// config can name another one with its sense, turn the convention off, or say a collection's documents are always shown.
// One place decides it, from a collection's schema entry, for the editor, the build and the doctor. Pure. Field names
// come from the site, so every lookup is an own-property one.
import { isRefusedKey } from './refused-keys.ts';
import type { Visibility } from './shapes.ts';

/** The field the convention names, and the value of it that hides a document. */
const CONVENTION = { field: 'draft', hiddenWhen: true } as const;

/** What a document's collection says about showing it on the site. */
export interface VisibilityRule {
  /** The top-level field of the document's data that decides. */
  readonly field: string;
  /** The value of the field that hides the document. */
  readonly hiddenWhen: boolean;
  /** The site cannot hide the document: the field is not written by the switch. */
  readonly always: boolean;
  /** Whether a document with no value for the field is hidden: its schema's default is the hiding value. */
  readonly hiddenIfMissing: boolean;
  /** Whether a new document needs the field written: its schema requires it and gives no default. */
  readonly writeOnCreate: boolean;
}

type Obj = Readonly<Record<string, unknown>>;

/**
 * The visibility rule of a document, from its collection's schema entry (`schema`, `visibility`, `fixed`, `readOnly`), or
 * undefined when the document has no switch: the entry is read-only, the convention is off, or the schema has no such
 * top-level boolean. `visibility` wins over `fixed`; a fixed collection that has the field is always shown, as is one the
 * site config marks `'always'`, with the field or without it. A `draft` that a `ui` hint takes off the form gives no
 * switch, unless the config names the field.
 *
 * `data` is the document's data. It picks the branch of a root union; without it, any branch that has the field counts.
 */
export function visibilityOf(
  entry: unknown,
  data?: unknown,
): VisibilityRule | undefined {
  if (!isObject(entry) || entry.readOnly === true) return undefined;
  const config = entry.visibility as Visibility | undefined;
  if (config === 'none') return undefined;
  const { field, hiddenWhen } = isObject(config) ? config : CONVENTION;
  if (isRefusedKey(field)) return undefined;
  const found = booleanFieldOf(entry.schema, field, data);
  if (found === undefined && config !== 'always') return undefined;
  if (config === undefined && found !== undefined && isOffForm(found.node))
    return undefined;
  const always =
    config === 'always' || (config === undefined && entry.fixed === true);
  const fallback = found?.node.default;
  return {
    field,
    hiddenWhen,
    always,
    hiddenIfMissing: !always && fallback === hiddenWhen,
    writeOnCreate: found?.required === true && fallback === undefined,
  };
}

/** Whether a document is off the site with this data. A value that is not a boolean reads as a missing one. */
export function isHidden(rule: VisibilityRule, data: unknown): boolean {
  if (rule.always) return false;
  const value =
    isObject(data) && Object.hasOwn(data, rule.field)
      ? data[rule.field]
      : undefined;
  return typeof value === 'boolean'
    ? value === rule.hiddenWhen
    : rule.hiddenIfMissing;
}

/** The value of the rule's field that shows a document, or hides it. */
export function visibilityValue(rule: VisibilityRule, shown: boolean): boolean {
  return shown ? !rule.hiddenWhen : rule.hiddenWhen;
}

/** The schema node of a top-level boolean field, and whether its object requires it. */
function booleanFieldOf(
  schema: unknown,
  field: string,
  data: unknown,
): { readonly node: Obj; readonly required: boolean } | undefined {
  for (const root of rootsOf(schema, data)) {
    const properties = root.properties;
    if (!isObject(properties) || !Object.hasOwn(properties, field)) continue;
    const node = properties[field];
    if (!isObject(node) || !isBoolean(node)) continue;
    return {
      node,
      required: Array.isArray(root.required) && root.required.includes(field),
    };
  }
  return undefined;
}

/** The objects a document's top-level fields are declared in: the schema itself, or the branches of a root union. */
function rootsOf(schema: unknown, data: unknown): readonly Obj[] {
  if (!isObject(schema)) return [];
  const { cmsDiscriminator: key, oneOf } = schema;
  if (typeof key !== 'string' || !Array.isArray(oneOf)) return [schema];
  const branches = oneOf.filter(isObject);
  if (data === undefined) return branches;
  const type = isObject(data) && Object.hasOwn(data, key) ? data[key] : null;
  return branches.filter((branch) => {
    const properties = branch.properties;
    if (!isObject(properties) || !Object.hasOwn(properties, key)) return false;
    const discriminator = properties[key];
    return isObject(discriminator) && discriminator.const === type;
  });
}

/** Whether a `ui` hint takes the field off the form. A nullable node may carry its hints on its non-null schema. */
function isOffForm(node: Obj): boolean {
  const inner = Array.isArray(node.anyOf)
    ? node.anyOf.find((branch) => isObject(branch) && branch.type !== 'null')
    : undefined;
  const ui = isObject(node.ui) ? node.ui : (inner as Obj | undefined)?.ui;
  return isObject(ui) && ui.hidden === true;
}

/** A boolean, or a nullable one. A literal (`const`) is no field a switch can write. */
function isBoolean(node: Obj): boolean {
  if (node.type === 'boolean') return node.const === undefined;
  const branches = node.anyOf;
  return (
    Array.isArray(branches) &&
    branches.length === 2 &&
    branches.some((branch) => isObject(branch) && branch.type === 'null') &&
    branches.some(
      (branch) =>
        isObject(branch) &&
        branch.type === 'boolean' &&
        branch.const === undefined,
    )
  );
}

function isObject(value: unknown): value is Obj {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
