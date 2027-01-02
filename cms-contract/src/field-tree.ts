// The field tree: a pure function from one collection's schema.json entry, with its `ui` hints,
// and the document's record to the nodes the form renders. The view renders these nodes and never reads JSON Schema.
// The entry is `unknown`, because /api/schema answers it so: every key is checked before it is used, and a shape this
// module does not know becomes a `json` node (the fallback), never an error. Schema types are type-only imports.
import { buildTimeReadPath, buildTimeValueAt } from './build-time-paths.ts';
import { isObject, setSize } from './fixed-set.ts';
import { isRefusedKey } from './refused-keys.ts';

/** The part of a document's record the tree reads: the format, whether the CMS writes it, and its build-time fields. The
 *  shape of preview-contract's DocumentRecord, which this browser-safe leaf does not import. */
interface TreeRecord {
  readonly format: 'json' | 'md' | 'mdx' | 'yaml' | 'toml' | 'other';
  readonly editable?: false;
  readonly buildTimeFields?: readonly string[];
}

/** A note the form shows beside a field: the body of an MDX document, or a value that does not match its node, which is
 *  then edited as json. */
type FieldNote = 'body-preview-after-publish' | 'value-mismatch';

/** The note of a document read at build time: the whole file, or some fields only, as Save detects a change. */
type BuildNote = 'whole' | 'some';

/** Why a whole document is read-only: its collection is listed as read-only, or its format is not written. */
type ReadOnlyReason = 'collection' | 'format';

/** One variant of a union: the constant of its discriminator and the fields of that variant. */
export interface UnionBranch {
  readonly type: string;
  readonly fields: readonly FieldNode[];
  /** The branch schema's own `description`: the site's help text for this type of block. Absent when it has none. */
  readonly description?: string;
  /** The branch schema's own `title`: the name of this type of block, as its add button shows it. Absent when it has none. */
  readonly title?: string;
}

/** One step of a path into a document's value: a key of an object, or the index of a list item. Keys are the
 *  schema's own names, which may hold dots or brackets; a path is never re-read from its dotted text. */
export type FieldSegment = string | number;

/** A path into a document's value, from the root. */
export type FieldSegments = readonly FieldSegment[];

/** The one JSON type a json node's schema names (`null` ignored). A new json field starts at the empty value of its type,
 *  so a required non-nullable one is not null. Absent when the schema names none, or several. */
export type JsonType =
  | 'string'
  | 'number'
  | 'integer'
  | 'boolean'
  | 'object'
  | 'array';

interface FieldBase {
  /** The dotted path (`site.base_url`, `blocks[].title`). `[]` marks a list item, and `''` the whole file. */
  readonly path: string;
  readonly label: string;
  /** The schema's `description`: the site's own help text for the field, shown in full under its label. Absent when the schema
   *  has none or it is blank. */
  readonly description?: string;
  readonly hidden: boolean;
  /** The field's own name in its object, as the schema holds it (`hero.image` for a key with a dot). Absent for the whole
   *  document and for a list item: their value is not read by name. */
  readonly key?: string;
  readonly note?: FieldNote;
  /** The field may hold null: its schema is nullable (an `anyOf` of one schema and null), and clearing it writes null. */
  readonly nullable?: true;
  /** The schema requires the field: the form marks it when it is empty. */
  readonly required?: true;
  /** The schema's `default`: what the site takes when the key is not in the file. Absent when the schema declares none. */
  readonly default?: unknown;
  /** The node was inferred from the document's value, since the document has no schema entry. */
  readonly inferred?: true;
  /** A list's item that the schema labels itself (a `ui.label` hint or a `title`): its label is not the list's own. */
  readonly named?: true;
}

/** What the schema asks of a text: its length, its `format` (`uri`, `email`), and that it has a pattern, whose text is
 *  the site's own business. */
interface TextLimits {
  readonly minLength?: number;
  readonly maxLength?: number;
  readonly format?: string;
  readonly pattern?: true;
}

/** A node of the field tree, by its `kind`. */
export type FieldNode = FieldBase &
  (
    | ({ readonly kind: 'string'; readonly publicImage?: true } & TextLimits)
    | ({ readonly kind: 'text' | 'markdown' } & TextLimits)
    | { readonly kind: 'image' | 'boolean' }
    | {
        readonly kind: 'number';
        /** The schema takes whole numbers only. */
        readonly integer?: true;
        readonly multipleOf?: number;
        readonly minimum?: number;
        readonly maximum?: number;
        readonly exclusiveMinimum?: number;
        readonly exclusiveMaximum?: number;
      }
    | {
        readonly kind: 'json';
        readonly jsonType?: JsonType;
        /** The schema names no single type, and nothing it allows is a free text. */
        readonly textless?: true;
      }
    | { readonly kind: 'date'; readonly dateTime?: true }
    | { readonly kind: 'enum'; readonly options: readonly string[] }
    | { readonly kind: 'reference'; readonly collection: string }
    | {
        readonly kind: 'list';
        readonly item: FieldNode;
        /** The schema allows one length only: items are swapped and reordered, never added or removed. */
        readonly fixedLength?: true;
        readonly minItems?: number;
        readonly maxItems?: number;
      }
    | {
        readonly kind: 'group';
        readonly fields: readonly FieldNode[];
        /** The group looks like a list, and the schema names each part, so its order is the site's. */
        readonly fixedOrder?: true;
      }
    | {
        readonly kind: 'union';
        readonly discriminator: string;
        readonly branches: readonly UnionBranch[];
      }
  );

/** A union node of the field tree: its discriminator and its branches. */
export type UnionNode = Extract<FieldNode, { readonly kind: 'union' }>;

/** The field tree of one document. */
export interface FieldTree {
  /** The fields in the schema's order. A root that is a discriminated union has the fields of the branch its value names.
   *  A document with no usable schema, or a root union that names no branch, has one `json` node for the whole file. */
  readonly fields: readonly FieldNode[];
  /** The `description` of the branch a root union shows: the help text of that type of document. Absent for any other root. */
  readonly description?: string;
  /** The body of a Markdown or MDX document: one more `markdown` node, outside its data. */
  readonly body?: FieldNode;
  /** What the site says about the body (its config's `body`): the page shows it, or never does. Absent: no hint. */
  readonly bodyHint?: 'shown' | 'hidden';
  /** The note of a document with a field read at build time: the form shows it once, above its fields. */
  readonly note?: BuildNote;
  /** Set when the whole document is read-only: every widget is disabled and the reason is shown. */
  readonly readOnly?: ReadOnlyReason;
  /** Set when the root is a discriminated union and the value names no branch: the form shows the one JSON field, and says
   *  which key names the type. Absent for a root that is not a union, or a union whose branch is chosen. */
  readonly rootFallback?: {
    readonly kind: 'union-root';
    readonly discriminator: string;
  };
}

/** What a field tree is built from. */
interface FieldTreeInput {
  /** The document's record in documents.json: its format, its `editable` flag and its build-time fields. */
  readonly document: Pick<
    TreeRecord,
    'format' | 'editable' | 'buildTimeFields'
  >;
  /** The document's collection in schema.json, as /api/schema answers it; undefined when the collection has none. */
  readonly entry: unknown;
  /** The document's data, when the caller has it. The line-break rule of string fields reads it, and so does the inference of a
   *  document with no schema entry. */
  readonly value?: unknown;
  /** The whole value Save compares, when it is not `value`: a Markdown or MDX document's value is `{ data, body }`, while its
   *  tree is built from `data`. The build-time note reads a listed path here. */
  readonly saveValue?: unknown;
  /** The value the form shows, when it is not the one the tree is inferred from: a document with no schema entry is typed by
   *  its saved `value`, and a field whose shown value is of another kind is edited as json, so the form shows what a save sends */
  readonly shown?: unknown;
  /** The body's label when the site gives none, in the reader's language. `Body` when the caller passes none. */
  readonly bodyLabel?: string;
}

type Obj = Readonly<Record<string, unknown>>;

/** The only `$ref` form that is followed: a name in the root's `$defs`. */
const DEFS = '#/$defs/';
const LINE_BREAK = /[\r\n]/;

/** What the walk shares: the schema root for `$ref`, the build-time fields and the paths whose value holds a line break. */
interface Context {
  readonly root: Obj;
  readonly buildTime: readonly string[];
  readonly multiline: ReadonlySet<string>;
}

/** The field tree of one document. Pure: the same input always gives the same tree. The body's label is the one the site
 *  gives it, else `bodyLabel`. */
export function fieldTree(input: FieldTreeInput): FieldTree {
  const { document: record, entry, value } = input;
  const schema = schemaOf(entry);
  const ctx: Context = {
    root: schema ?? {},
    buildTime: record.buildTimeFields ?? [],
    multiline: multilinePaths(value),
  };
  // The root union is kept before the value check, so that its branch is chosen even when the value is not an object.
  const built =
    schema === undefined
      ? undefined
      : nodeOf(schema, rootSlot(value), ctx, new Set());
  const root =
    built === undefined
      ? shownRoot(inferredRoot(value, ctx), input.shown)
      : fitTo(built, value);
  const union = built?.kind === 'union' ? built : undefined;
  // The branch a root union shows comes from the draft, as the note reads it.
  const branch =
    union === undefined ? undefined : branchOf(union, input.shown ?? value);
  const rootFallback: FieldTree['rootFallback'] =
    union === undefined || branch !== undefined
      ? undefined
      : { kind: 'union-root', discriminator: union.discriminator };
  const siteLabel: unknown = schema?.cmsBodyLabel;
  const body = bodyOf(
    record.format,
    typeof siteLabel === 'string' ? siteLabel : (input.bodyLabel ?? 'Body'),
  );
  const bodyHint = body === undefined ? undefined : bodyHintOf(entry);
  const readOnly = readOnlyOf(record.editable, entry);
  const note = documentNote(
    ctx.buildTime,
    input.saveValue ?? value,
    // The branch a union shows comes from the draft; `shown` and `value` are the data, without Markdown's `data`.
    input.shown ?? value,
    root,
    savePrefixOf(record.format),
    readOnly !== undefined,
  );
  return {
    fields:
      branch?.fields ??
      (root?.kind === 'group' ? root.fields : [jsonNode('', 'Document')]),
    ...descriptionField(branch?.description),
    ...(body === undefined ? {} : { body }),
    ...(bodyHint === undefined ? {} : { bodyHint }),
    ...(note === undefined ? {} : { note }),
    ...(readOnly === undefined ? {} : { readOnly }),
    ...(rootFallback === undefined ? {} : { rootFallback }),
  };
}

/** The union node of a collection's root, built as the root of a document with no value. Undefined when the schema is
 *  missing or its root is not a valid discriminated union. Pure: the branches come from union(), as for a nested union. */
export function rootUnionOf(entry: unknown): UnionNode | undefined {
  const schema = schemaOf(entry);
  if (schema === undefined) return undefined;
  const ctx: Context = {
    root: schema,
    buildTime: [],
    multiline: new Set<string>(),
  };
  const node = nodeOf(schema, rootSlot(undefined), ctx, new Set());
  return node.kind === 'union' ? node : undefined;
}

/** The branch a union node names by its discriminator in `value`. Undefined when the value is not an object, has no own
 *  discriminator, or names no branch. Keys come from the site's content, so only an own property counts. */
export function branchOf(
  node: UnionNode,
  value: unknown,
): UnionBranch | undefined {
  if (!isObject(value) || !Object.hasOwn(value, node.discriminator))
    return undefined;
  const type = value[node.discriminator];
  return node.branches.find((branch) => branch.type === type);
}

/**
 * Which top-level fields of a document hold a text a person writes, from its collection's schema entry and its data (which
 * picks the branch of a root union). A field of fixed values (`const`, `enum`), a reference, an image or a date does not.
 * A field the schema does not describe does, as does every field with no schema.
 */
export function writtenFields(
  entry: unknown,
  data: unknown,
): (key: string) => boolean {
  const schema = schemaOf(entry);
  const root = schema === undefined ? undefined : resolve(schema, schema);
  if (schema === undefined || root === undefined) return () => true;
  const properties = rootProperties(root, schema, data);
  return (key) =>
    !Object.hasOwn(properties, key) ||
    !isPicked(properties[key], schema, new Set());
}

/** The properties of a document's root: its own, or those of the branch its value names. */
function rootProperties(root: Obj, schema: Obj, data: unknown): Obj {
  const discriminator: unknown = root.cmsDiscriminator;
  if (typeof discriminator !== 'string' || !Array.isArray(root.oneOf))
    return isObject(root.properties) ? root.properties : {};
  const named = root.oneOf
    .map((branch) =>
      isObject(branch) ? resolve(branch, schema)?.properties : undefined,
    )
    .filter(isObject)
    .find(
      (properties) =>
        isObject(data) &&
        Object.hasOwn(data, discriminator) &&
        constOf(properties, discriminator) === data[discriminator],
    );
  // With no branch named, the key that picks one is still not a name.
  return named ?? { [discriminator]: { enum: [] } };
}

/** Whether a schema takes only what a person picks: fixed values, a reference, an image or a date. */
function isPicked(
  node: unknown,
  root: Obj,
  followed: ReadonlySet<string>,
): boolean {
  if (!isObject(node)) return false;
  const ref = refOf(node);
  if (ref !== undefined && followed.has(ref)) return false;
  const resolved = resolve(node, root);
  if (resolved === undefined) return false;
  const target = nullableInner(resolved, root) ?? resolved;
  if (
    Object.hasOwn(target, 'const') ||
    target.enum !== undefined ||
    PICKED_MARKERS.includes(target.cms) ||
    target.format === 'date' ||
    target.format === 'date-time' ||
    uiOf(resolved, root).widget === 'public-image'
  )
    return true;
  const branches: unknown = target.anyOf ?? target.oneOf;
  const next = ref === undefined ? followed : new Set(followed).add(ref);
  return (
    Array.isArray(branches) &&
    branches.length > 0 &&
    branches.every((branch) => isPicked(branch, root, next))
  );
}

/** The `cms` markers of a value a person picks. */
const PICKED_MARKERS: readonly unknown[] = ['date', 'image', 'reference'];

/** The slot of a document's root: the whole file, with no key and no `required`. */
function rootSlot(at: unknown): Slot {
  return { path: '', label: 'Document', at, required: false };
}

/** The group of a document with no schema entry, inferred from its value. Only an object with keys gives one: any
 *  other value keeps the one json node of the whole file. */
function inferredRoot(value: unknown, ctx: Context): FieldNode | undefined {
  if (!isObject(value)) return undefined;
  const node = inferNode(
    [value],
    { path: '', label: 'Document', key: undefined },
    ctx,
  );
  return node.kind === 'group' ? node : undefined;
}

/** The inferred root, with every field whose shown value is of another kind turned to json. A root that does not fit
 *  gives no tree: the whole file is then one json node. Keys the root lacks are shown under "Other fields". */
function shownRoot(
  root: FieldNode | undefined,
  shown: unknown,
): FieldNode | undefined {
  if (root === undefined || shown === undefined) return root;
  if (root.kind !== 'group' || !isObject(shown)) return undefined;
  return {
    ...root,
    fields: root.fields.map((field) =>
      reconcile(
        field,
        field.key !== undefined && Object.hasOwn(shown, field.key)
          ? shown[field.key]
          : undefined,
      ),
    ),
  };
}

/** The node, or its json fallback when the shown value does not match it, all the way down (a list's every row, a group's every
 *  field): what the form cannot show, it edits as json, so a save sends nothing the user cannot see. */
function reconcile(node: FieldNode, shown: unknown): FieldNode {
  if (matches(node, shown)) return node;
  return {
    ...valueMismatch(node),
    ...(node.key === undefined ? {} : { key: node.key }),
  };
}

/** Whether the shown value is of the node's kind, and so are its fields and its rows. A group of a list's row or of a field
 *  holds no key its node lacks: such a key would be sent and never shown. */
function matches(node: FieldNode, shown: unknown): boolean {
  if (!fits(node, shown)) return false;
  if (node.kind === 'list' && Array.isArray(shown))
    return shown.every((row) => matches(node.item, row));
  if (node.kind === 'group' && isObject(shown)) {
    const known = new Set(node.fields.map((field) => field.key));
    return (
      Object.keys(shown).every((key) => known.has(key)) &&
      node.fields.every(
        (field) =>
          field.key === undefined ||
          !Object.hasOwn(shown, field.key) ||
          matches(field, shown[field.key]),
      )
    );
  }
  return true;
}

/** Where an inferred node sits: its path, its label and, for a field of an object, its key. */
interface InferSlot {
  readonly path: string;
  readonly label: string;
  readonly key: string | undefined;
}

/** The node of the values found at one place of a document that has no schema: the kind the values share, else json.
 *  `samples` is every value there: one for a field, one per item for the field of a list's items. A string is a string (a
 *  text when one holds a line break), a number a number, a boolean a boolean, an object a group of the union of its keys, a
 *  list of one scalar kind or of objects a list. Null, an empty list or object, and mixed kinds stay json. No node is
 *  required, nullable, an enum, an image or a reference: nothing in a value says so. */
function inferNode(
  samples: readonly unknown[],
  slot: InferSlot,
  ctx: Context,
): FieldNode {
  const base: FieldBase = {
    path: slot.path,
    label: slot.label,
    hidden: false,
    ...(slot.key === undefined ? {} : { key: slot.key }),
    inferred: true,
  };
  if (samples.every(isString))
    return {
      ...base,
      kind: samples.some((text) => LINE_BREAK.test(text)) ? 'text' : 'string',
    };
  if (samples.every(isNumber)) return { ...base, kind: 'number' };
  if (samples.every(isBoolean)) return { ...base, kind: 'boolean' };
  if (samples.every(isObject)) {
    const keys = new Set(samples.flatMap((sample) => Object.keys(sample)));
    if (keys.size === 0) return { ...base, kind: 'json' };
    return {
      ...base,
      kind: 'group',
      fields: [...keys].map((key) =>
        inferNode(
          samples.flatMap((sample) =>
            isObject(sample) && Object.hasOwn(sample, key) ? [sample[key]] : [],
          ),
          {
            path: joinPath(slot.path, key),
            label: readableLabel(key),
            key,
          },
          ctx,
        ),
      ),
    };
  }
  if (samples.every(Array.isArray)) {
    const items = samples.flat();
    const item = inferNode(
      items,
      { path: `${slot.path}[]`, label: slot.label, key: undefined },
      ctx,
    );
    return items.length > 0 && LIST_ITEMS.includes(item.kind)
      ? { ...base, kind: 'list', item }
      : { ...base, kind: 'json' };
  }
  return { ...base, kind: 'json' };
}

/** The kinds a list's item may have when inferred: a scalar or an object. A list of lists, of nulls or of mixed kinds is json. */
const LIST_ITEMS: readonly FieldNode['kind'][] = [
  'string',
  'text',
  'number',
  'boolean',
  'group',
];

/** The schema of an entry, when the entry is an object and its `schema` is an object. */
function schemaOf(entry: unknown): Obj | undefined {
  if (!isObject(entry)) return undefined;
  const schema: unknown = entry.schema;
  return isObject(schema) ? schema : undefined;
}

/** The body hint of an entry: its `body` when it is one of the two values, else none (a value of a newer writer is no hint). */
function bodyHintOf(entry: unknown): 'shown' | 'hidden' | undefined {
  if (!isObject(entry)) return undefined;
  const hint: unknown = entry.body;
  return hint === 'shown' || hint === 'hidden' ? hint : undefined;
}

/** Why the document is read-only, if it is: its collection is listed as read-only, else its format is not written. */
function readOnlyOf(
  editable: false | undefined,
  entry: unknown,
): ReadOnlyReason | undefined {
  if (isObject(entry) && entry.readOnly === true) return 'collection';
  return editable === false ? 'format' : undefined;
}

/** The body node of a Markdown or MDX document. The MDX form says its preview comes after a publish. */
function bodyOf(
  format: TreeRecord['format'],
  label: string,
): FieldNode | undefined {
  if (format !== 'md' && format !== 'mdx') return undefined;
  return {
    kind: 'markdown',
    path: 'body',
    label,
    hidden: false,
    ...noteField(format === 'mdx' ? 'body-preview-after-publish' : undefined),
  };
}

/** Where a node sits: its path and label, its value when the caller has one (undefined when there is none), and whether
 *  the schema requires it. */
interface Slot {
  /** The field's own name, for a field of an object (its key); absent for a list item. */
  readonly key?: string;
  readonly path: string;
  readonly label: string;
  readonly at: unknown;
  readonly required: boolean;
}

/** The node of a schema node at a slot. A value that does not fit the node's kind makes the node json, with a note. */
function buildNode(
  node: unknown,
  slot: Slot,
  ctx: Context,
  refs: ReadonlySet<string>,
): FieldNode {
  const fitted = fitTo(nodeOf(node, slot, ctx, refs), slot.at);
  return {
    ...fitted,
    ...(slot.required ? { required: true } : {}),
    ...(slot.key === undefined ? {} : { key: slot.key }),
  };
}

/** The node, or its json fallback when the value does not fit its kind. */
function fitTo(node: FieldNode, value: unknown): FieldNode {
  return fits(node, value) ? node : valueMismatch(node);
}

/** The node of a schema node at a slot, before the value is checked. */
function nodeOf(
  node: unknown,
  slot: Slot,
  ctx: Context,
  refs: ReadonlySet<string>,
): FieldNode {
  if (!isObject(node)) return jsonNode(slot.path, slot.label);
  const ref = refOf(node);
  // A `$ref` already followed on this path is a cycle: the recursive part is the json fallback.
  const target =
    ref !== undefined && refs.has(ref) ? undefined : resolve(node, ctx.root);
  if (target === undefined) return jsonNode(slot.path, slot.label);
  const ui = uiOf(target, ctx.root);
  // The label: the `ui` hint, else the schema's `title` (the JSON Schema keyword, not a property named title), else the slot's.
  const base: FieldBase = {
    path: slot.path,
    label:
      typeof ui.label === 'string'
        ? ui.label
        : (keywordOf(target, ctx.root, 'title') ?? slot.label),
    ...descriptionField(keywordOf(target, ctx.root, 'description')),
    ...(Object.hasOwn(target, 'default') ? { default: target.default } : {}),
    hidden: ui.hidden === true,
  };
  const built = shape(
    target,
    base,
    slot.at,
    ctx,
    ref === undefined ? refs : new Set(refs).add(ref),
  );
  return built.kind === 'json' &&
    built.jsonType === undefined &&
    !mayTakeText(target, ctx.root, new Set())
    ? { ...built, textless: true }
    : built;
}

/** Whether a free text is among what a schema allows: a branch or a type list that holds one, or a schema that says nothing
 *  of the type (`{}`). */
function mayTakeText(
  node: unknown,
  root: Obj,
  seen: ReadonlySet<Obj>,
): boolean {
  if (!isObject(node)) return node !== false;
  const target = resolve(node, root);
  // A cycle or a reference that leads nowhere says nothing.
  if (target === undefined || seen.has(target)) return true;
  const next = new Set(seen).add(target);
  const branches: unknown = target.anyOf ?? target.oneOf;
  if (Array.isArray(branches))
    return branches.some((branch) => mayTakeText(branch, root, next));
  if (Array.isArray(target.allOf))
    return target.allOf.every((part) => mayTakeText(part, root, next));
  if (target.enum !== undefined || target.const !== undefined) return false;
  if (target.type !== undefined) return [target.type].flat().includes('string');
  return target.properties === undefined && target.items === undefined;
}

/** A list's item node, marked when its own schema labels it: with none, it takes the list's label. */
function namedBy(schema: unknown, root: Obj, item: FieldNode): FieldNode {
  const target = isObject(schema) ? resolve(schema, root) : undefined;
  if (target === undefined) return item;
  const hint: unknown = uiOf(target, root).label;
  const named =
    typeof hint === 'string' || keywordOf(target, root, 'title') !== undefined;
  return named ? { ...item, named: true } : item;
}

/** The node of a resolved schema node. A nullable schema is its non-null schema, with `nullable`. */
function shape(
  target: Obj,
  base: FieldBase,
  at: unknown,
  ctx: Context,
  refs: ReadonlySet<string>,
): FieldNode {
  const inner = nullableInner(target, ctx.root);
  if (inner === undefined) return shapeOfType(target, base, at, ctx, refs);
  // The hints of a nullable field sit on its wrapper (applyUiHints puts them there). The inner schema takes them, as
  // uiOf reads them, so its kind sees the same widget: a hinted image is a public image whether or not it is nullable.
  const hinted = isObject(target.ui)
    ? {
        ...inner,
        ui: { ...(isObject(inner.ui) ? inner.ui : {}), ...target.ui },
      }
    : inner;
  return { ...shapeOfType(hinted, base, at, ctx, refs), nullable: true };
}

/** The node of a schema node that is not nullable, by its shape. Any shape the table does not name is json. */
function shapeOfType(
  target: Obj,
  base: FieldBase,
  at: unknown,
  ctx: Context,
  refs: ReadonlySet<string>,
): FieldNode {
  if (target.oneOf !== undefined || target.anyOf !== undefined)
    return union(target, base, at, ctx, refs);
  const type = singleType(target.type);
  // A marker (`cms`) or an enum belongs to a string only; on any other type it makes the field json.
  if (
    (target.cms !== undefined || target.enum !== undefined) &&
    type !== 'string'
  )
    return jsonOf(base, target);
  switch (type) {
    case 'string':
      return stringNode(target, base, ctx);
    case 'boolean':
      return { ...base, kind: 'boolean' };
    case 'number':
    case 'integer':
      return {
        ...base,
        kind: 'number',
        ...(type === 'integer' ? { integer: true } : {}),
        ...limitsOf(target, [
          'multipleOf',
          'minimum',
          'maximum',
          'exclusiveMinimum',
          'exclusiveMaximum',
        ]),
      };
    case 'array':
      return isObject(target.items)
        ? {
            ...base,
            kind: 'list',
            ...(typeof target.minItems === 'number' &&
            target.minItems === target.maxItems
              ? { fixedLength: true }
              : {}),
            ...limitsOf(target, ['minItems', 'maxItems']),
            // The items are not checked one by one: a list's value is checked as an array, the items are not.
            item: namedBy(
              target.items,
              ctx.root,
              buildNode(
                target.items,
                {
                  path: `${base.path}[]`,
                  label: base.label,
                  at: undefined,
                  required: false,
                },
                ctx,
                refs,
              ),
            ),
          }
        : jsonOf(base, target);
    case 'object':
      return isObject(target.properties)
        ? {
            ...base,
            kind: 'group',
            fields: fieldsOf(
              target.properties,
              base.path,
              ctx,
              refs,
              at,
              requiredOf(target),
            ),
            // The root of a document is not a set, as in the site's report.
            ...(base.path !== '' &&
            setSize(target, (node) => resolve(node, ctx.root) ?? node) !==
              undefined
              ? { fixedOrder: true }
              : {}),
          }
        : jsonOf(base, target);
    default:
      return jsonOf(base, target);
  }
}

/** A string: its `cms` marker or its enum decides the kind; `ui.widget` or a line break picks the text widget. */
function stringNode(target: Obj, base: FieldBase, ctx: Context): FieldNode {
  if (target.cms !== undefined) return cmsNode(target, base);
  if (target.enum !== undefined) {
    const options = stringsOf(target.enum);
    return options === undefined
      ? jsonOf(base, target)
      : { ...base, kind: 'enum', options };
  }
  const ui: unknown = target.ui;
  const widget = isObject(ui) ? ui.widget : undefined;
  const text = {
    ...base,
    ...limitsOf(target, ['minLength', 'maxLength']),
    ...(typeof target.format === 'string' ? { format: target.format } : {}),
    ...(typeof target.pattern === 'string' ? { pattern: true as const } : {}),
  };
  if (widget === 'markdown') return { ...text, kind: 'markdown' };
  if (widget === 'public-image')
    return { ...text, kind: 'string', publicImage: true };
  if (widget === 'textarea' || ctx.multiline.has(base.path))
    return { ...text, kind: 'text' };
  return { ...text, kind: 'string' };
}

/** The keywords of `keys` that hold a number. Zod writes the range of safe integers for any integer: that is no limit of
 *  the site's. */
function limitsOf<Key extends string>(
  target: Obj,
  keys: readonly Key[],
): Partial<Record<Key, number>> {
  return Object.fromEntries(
    keys.flatMap((key) => {
      const limit = target[key];
      return typeof limit === 'number' &&
        Math.abs(limit) !== Number.MAX_SAFE_INTEGER
        ? [[key, limit]]
        : [];
    }),
  ) as Partial<Record<Key, number>>;
}

/** The `cms` marker of a string: a date, an image, or a reference to a collection. Any other marker is json. */
function cmsNode(target: Obj, base: FieldBase): FieldNode {
  if (target.cms === 'date')
    return target.format === 'date-time'
      ? { ...base, kind: 'date', dateTime: true }
      : { ...base, kind: 'date' };
  if (target.cms === 'image') return { ...base, kind: 'image' };
  if (target.cms === 'reference' && typeof target.collection === 'string') {
    return { ...base, kind: 'reference', collection: target.collection };
  }
  return jsonOf(base, target);
}

/** A `oneOf` with a `cmsDiscriminator`: each branch is an object whose discriminator is a string constant. */
function union(
  target: Obj,
  base: FieldBase,
  at: unknown,
  ctx: Context,
  refs: ReadonlySet<string>,
): FieldNode {
  const discriminator: unknown = target.cmsDiscriminator;
  const branches: unknown = target.oneOf;
  if (
    typeof discriminator !== 'string' ||
    !Array.isArray(branches) ||
    branches.length === 0
  ) {
    return jsonOf(base, target);
  }
  const variants: UnionBranch[] = [];
  for (const branch of branches) {
    if (!isObject(branch) || !isObject(branch.properties))
      return jsonOf(base, target);
    const type = constOf(branch.properties, discriminator);
    if (type === undefined) return jsonOf(base, target);
    // The discriminator stays in the branch but hidden: a change of type is not offered, and hidden keeps the value.
    const discriminatorPath = joinPath(base.path, discriminator);
    const title = textKeyword(branch, 'title');
    variants.push({
      type,
      ...descriptionField(textKeyword(branch, 'description')),
      ...(title === undefined ? {} : { title }),
      fields: fieldsOf(
        branch.properties,
        base.path,
        ctx,
        refs,
        at,
        requiredOf(branch),
      ).map((node) =>
        node.path === discriminatorPath ? { ...node, hidden: true } : node,
      ),
    });
  }
  return { ...base, kind: 'union', discriminator, branches: variants };
}

/** The fields of an object's properties, in their order. A property whose schema is not an object is a json field. */
function fieldsOf(
  properties: Obj,
  prefix: string,
  ctx: Context,
  refs: ReadonlySet<string>,
  at: unknown,
  required: readonly string[],
): FieldNode[] {
  return Object.entries(properties).map(([key, child]) =>
    buildNode(
      child,
      {
        path: joinPath(prefix, key),
        label: readableLabel(key),
        at: isObject(at) && Object.hasOwn(at, key) ? at[key] : undefined,
        required: required.includes(key),
        key,
      },
      ctx,
      refs,
    ),
  );
}

/** A `$ref` followed into the root's `$defs`. The node's own keywords (a `ui`, say) win over the target's. */
function resolve(node: Obj, root: Obj): Obj | undefined {
  const { $ref: ref, ...own } = node;
  if (ref === undefined) return node;
  if (typeof ref !== 'string' || !ref.startsWith(DEFS)) return undefined;
  const name = ref.slice(DEFS.length);
  const defs: unknown = root.$defs;
  if (!isObject(defs) || !Object.hasOwn(defs, name)) return undefined;
  const target: unknown = defs[name];
  if (!isObject(target)) return undefined;
  // The referencing node's keywords win, but its ui merges with the target's: a widget in $defs survives a node that sets
  // only other hints. The node's keys win on conflict.
  if (isObject(own.ui) && isObject(target.ui))
    return { ...target, ...own, ui: { ...target.ui, ...own.ui } };
  return { ...target, ...own };
}

/** The one JSON type a node names, ignoring `null` (a nullable field). Undefined when there is none or several. */
function singleType(type: unknown): string | undefined {
  const names: unknown[] = Array.isArray(type) ? type : [type];
  const others = names.filter((name) => name !== 'null');
  const [only] = others;
  return others.length === 1 && typeof only === 'string' ? only : undefined;
}

/** The `$ref` a node follows: its own, or the one of its non-null branch when the node is nullable, so that a cycle
 *  through a nullable field is cut too. */
function refOf(node: Obj): string | undefined {
  if (typeof node.$ref === 'string') return node.$ref;
  const branches: unknown = node.anyOf ?? node.oneOf;
  if (!Array.isArray(branches) || branches.length !== 2) return undefined;
  const [first, second] = branches;
  const other = isNullSchema(first)
    ? second
    : isNullSchema(second)
      ? first
      : undefined;
  return isObject(other) && typeof other.$ref === 'string'
    ? other.$ref
    : undefined;
}

/** The non-null schema of a nullable one: an `anyOf` or `oneOf` of one schema and `{type: "null"}`
 *  (Zod 4's `.nullable()`), or a `type` list that holds "null". Undefined when the schema is not nullable. */
function nullableInner(target: Obj, root: Obj): Obj | undefined {
  const types: unknown = target.type;
  if (Array.isArray(types) && types.includes('null'))
    return { ...target, type: types.filter((name) => name !== 'null') };
  const branches: unknown = target.anyOf ?? target.oneOf;
  if (!Array.isArray(branches) || branches.length !== 2) return undefined;
  const [first, second] = branches;
  const other = isNullSchema(first)
    ? second
    : isNullSchema(second)
      ? first
      : undefined;
  if (!isObject(other) || isNullSchema(other)) return undefined;
  return resolve(other, root) ?? {};
}

/** The `ui` hints of a schema node. A nullable node may carry them on its non-null schema instead. */
function uiOf(target: Obj, root: Obj): Obj {
  if (isObject(target.ui)) return target.ui;
  const inner = nullableInner(target, root);
  return inner !== undefined && isObject(inner.ui) ? inner.ui : {};
}

function isNullSchema(value: unknown): boolean {
  return isObject(value) && value.type === 'null';
}

/** The names a schema lists as required. A missing or odd `required` lists none. */
function requiredOf(target: Obj): readonly string[] {
  return Array.isArray(target.required) ? target.required.filter(isString) : [];
}

/** Whether a value fits a node's kind. An absent value fits any node; a null fits a nullable one (and a json node). The empty
 *  text is a number not written yet, unless the number is one only by the value it had. */
function fits(node: FieldNode, value: unknown): boolean {
  if (value === undefined || node.kind === 'json') return true;
  if (value === null) return node.nullable === true;
  switch (node.kind) {
    case 'enum':
      return typeof value === 'string' && node.options.includes(value);
    case 'number':
      return (
        typeof value === 'number' || (value === '' && node.inferred !== true)
      );
    case 'boolean':
      return typeof value === 'boolean';
    case 'list':
      return Array.isArray(value);
    case 'group':
    case 'union':
      return isObject(value);
    default:
      return typeof value === 'string';
  }
}

/** The json node of a field whose value does not fit its kind: edited as json, with the note that says why. */
function valueMismatch(node: FieldNode): FieldNode {
  return {
    kind: 'json',
    path: node.path,
    label: node.label,
    ...descriptionField(node.description),
    hidden: node.hidden,
    note: 'value-mismatch',
  };
}

/** The strings of an enum, or undefined when it is empty or holds a value that is not a string. */
function stringsOf(value: unknown): string[] | undefined {
  if (!Array.isArray(value) || value.length === 0) return undefined;
  const strings = value.filter(isString);
  return strings.length === value.length ? strings : undefined;
}

/** The constant of a discriminator, when the object has that property as its own and the property is a string constant. */
function constOf(properties: Obj, key: string): string | undefined {
  if (!Object.hasOwn(properties, key)) return undefined;
  const property: unknown = properties[key];
  return isObject(property) && typeof property.const === 'string'
    ? property.const
    : undefined;
}

/** Where a key is split into words besides `_` and `-`: a lowercase letter or digit before a capital (`greetingTemplate`,
 *  `S3Bucket`), and the last capital of a run before a capitalised word (`URLPath`). A letter and a digit are never split
 *  (`sha256`, `h1`). */
const WORD_BOUNDARY =
  /(?<=[\p{Ll}\p{N}])(?=\p{Lu})|(?<=\p{Lu})(?=\p{Lu}\p{Ll})/u;

/** A key made readable: `meta_title` becomes "Meta title", `greetingTemplate` "Greeting template", `pageURL` "Page URL" and
 *  `item2Name` "Item2 name". The first word is capitalised; a word cut out of camel case is lowercase, and a run of capitals
 *  stays as written. The words around `_` and `-` keep their case. */
export function readableLabel(key: string): string {
  const words = key
    .split(WORD_BOUNDARY)
    .map((word, index) =>
      index > 0 && /^\p{Lu}\p{Ll}/u.test(word)
        ? word.charAt(0).toLowerCase() + word.slice(1)
        : word,
    )
    .join(' ')
    .replace(/[_-]+/g, ' ')
    .trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** The text of a string keyword of a schema (`title`, `description`); blank text is none. */
function textKeyword(
  schema: Obj,
  keyword: 'title' | 'description',
): string | undefined {
  const text: unknown = schema[keyword];
  return typeof text === 'string' && text.trim() !== '' ? text : undefined;
}

/** The text of a keyword of a node: its own, else its non-null schema's, since a nullable field may carry it on either. */
function keywordOf(
  target: Obj,
  root: Obj,
  keyword: 'title' | 'description',
): string | undefined {
  const own = textKeyword(target, keyword);
  if (own !== undefined) return own;
  const inner = nullableInner(target, root);
  return inner === undefined ? undefined : textKeyword(inner, keyword);
}

/** The description as an optional property, so that a node with none has no `description` key at all. */
function descriptionField(description: string | undefined): {
  readonly description?: string;
} {
  return description === undefined ? {} : { description };
}

/** The paths, in the schema's notation, of every string in `value` that holds a line break. */
function multilinePaths(value: unknown): ReadonlySet<string> {
  const paths = new Set<string>();
  const visit = (node: unknown, path: string): void => {
    if (typeof node === 'string') {
      if (LINE_BREAK.test(node)) paths.add(path);
    } else if (Array.isArray(node)) {
      for (const item of node) visit(item, `${path}[]`);
    } else if (isObject(node)) {
      for (const [key, child] of Object.entries(node))
        visit(child, joinPath(path, key));
    }
  };
  visit(value, '');
  return paths;
}

/** A json node of a schema node the form does not understand. Its JSON type is kept when the schema names one. */
function jsonOf(base: FieldBase, target: Obj): FieldNode {
  const jsonType = jsonTypeOf(target);
  return jsonType === undefined
    ? { ...base, kind: 'json' }
    : { ...base, kind: 'json', jsonType };
}

/** The JSON type of a schema node, when it names one of the types a json node starts from. */
function jsonTypeOf(target: Obj): JsonType | undefined {
  const type = singleType(target.type);
  return JSON_TYPES.find((name) => name === type);
}

const JSON_TYPES: readonly JsonType[] = [
  'string',
  'number',
  'integer',
  'boolean',
  'object',
  'array',
];

/** The node of a field that is not understood: a json editor for that field alone. */
function jsonNode(path: string, label: string): FieldNode {
  return { kind: 'json', path, label, hidden: false };
}

/** The note of a document with a field Save could report a change at: the whole file, or some fields only. The note
 *  appears when the document already holds a listed value (read from `saveValue`, the saved baseline), or the listed field
 *  is an editable field reached through plain groups and the active branch of a union (read from `branchValue`, the draft
 *  the form shows). A path inside a list is read at its list, so a change anywhere in the list counts. Adding a listed key
 *  inside a JSON control, an unknown object under "Other fields" or the whole-file JSON fallback may start an update
 *  without showing this note; the note is advisory, and the save still starts the update. */
function documentNote(
  buildTime: readonly string[],
  saveValue: unknown,
  branchValue: unknown,
  root: FieldNode | undefined,
  prefix: string,
  readOnly: boolean,
): BuildNote | undefined {
  if (buildTime.includes('*')) return 'whole';
  const fires = buildTime.some((path) => {
    // An item path is read at its list, which a save compares as a whole.
    if (buildTimeValueAt(saveValue, path) !== undefined) return true;
    const read = buildTimeReadPath(path);
    return (
      !read.whole && editableAt(read.path, branchValue, root, prefix, readOnly)
    );
  });
  return fires ? 'some' : undefined;
}

/** Whether the form can edit the field a listed path names: the path walks the fields the form shows (a plain group's own,
 *  or the branch of a union its shown value names), and each is shown and writable: not hidden (through hidden ancestors
 *  too), no key the editor refuses, and not a read-only document. It does not model the json controls: adding a listed key
 *  inside a JSON field, an unknown object under "Other fields" or the whole-file JSON fallback may start an update without
 *  showing the note. The form creates the containers a field needs, so a parent that has no value is no obstacle. */
function editableAt(
  path: string,
  branchValue: unknown,
  root: FieldNode | undefined,
  prefix: string,
  readOnly: boolean,
): boolean {
  if (readOnly) return false;
  // A Markdown document's data sits under `data` in the value Save compares; the tree's own paths start below it.
  if (!path.startsWith(prefix)) return false;
  let node: FieldNode | undefined = root;
  // The value at the node: the walk carries it down, so a root union (whose path is empty) is read like any other union.
  let value: unknown = branchValue;
  for (const key of path.slice(prefix.length).split('.')) {
    const fields = fieldsNamed(node, value);
    if (fields === undefined) return false;
    const child = fields.find((field) => field.key === key);
    if (child === undefined || child.hidden || isRefusedKey(key)) return false;
    node = child;
    value =
      isObject(value) && Object.hasOwn(value, key) ? value[key] : undefined;
  }
  return true;
}

/** The fields a listed path may name at this node, given the value at it: a group's own, or those of the union branch the
 *  value names. A union whose value names no branch is edited as json, so it names no field. */
function fieldsNamed(
  node: FieldNode | undefined,
  value: unknown,
): readonly FieldNode[] | undefined {
  if (node?.kind === 'group') return node.fields;
  if (node?.kind !== 'union') return undefined;
  const branch = branchOf(node, value);
  return branch?.fields;
}

/** The prefix of the tree's paths in the value Save compares: a Markdown or MDX document's data sits under `data`. */
function savePrefixOf(format: TreeRecord['format']): string {
  return format === 'md' || format === 'mdx' ? 'data.' : '';
}

/** The note as an optional property, so that a field with no note has no `note` key at all. */
function noteField(note: FieldNote | undefined): { readonly note?: FieldNote } {
  return note === undefined ? {} : { note };
}

function joinPath(prefix: string, key: string): string {
  return prefix === '' ? key : `${prefix}.${key}`;
}

function isString(value: unknown): value is string {
  return typeof value === 'string';
}

function isNumber(value: unknown): value is number {
  return typeof value === 'number';
}

function isBoolean(value: unknown): value is boolean {
  return typeof value === 'boolean';
}
