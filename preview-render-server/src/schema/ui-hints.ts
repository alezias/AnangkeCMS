// UI hints from the site config. Each hint is copied as `ui` onto the schema node of the field it
// names. The keys come from the site config, so every lookup uses a Map or Object.hasOwn, and the result is built with
// Object.fromEntries. A Zod cycle is exported as `$ref`. A hint can name a `$ref` field itself, but a path that goes on
// past one is not followed: it matches nothing, and the build warns with the key.
import { type Visibility, visibilityOf, visibilitySchema } from 'cms-contract';
import type { BodyHint, UiHint } from '../types.ts';
import type { CollectionSchema } from './json-schema.ts';

/** A JSON Schema node. Its keywords are unknown until each one is checked. */
type SchemaNode = Readonly<Record<string, unknown>>;

/** One step of a hint path: a property name, or the items of an array (the `[]` after a name). */
type Step =
  | { readonly kind: 'property'; readonly name: string }
  | { readonly kind: 'items' };

/**
 * Copies each hint onto the schema node of the field it names. A key is `<collection>.<path>`: the path is dot separated,
 * and `[]` after a name steps into that array's items (`landing.blocks[].title`). A path goes into a union only where the
 * field tree reads its branches: a `oneOf` with a `cmsDiscriminator`, or a nullable schema. A path through any other
 * union applies to nothing there. `<collection>.body` with a `label`, where the schema has no such field, labels the
 * Markdown body. A key that names no such field is passed to `warn` and not applied, so the build goes
 * on. The collections are not changed; the result is new.
 * @throws {Error} when a collection's schema did not export, so its hints cannot be checked at all.
 */
export function applyUiHints(
  collections: Readonly<Record<string, CollectionSchema>>,
  hints: Readonly<Record<string, UiHint>>,
  warn: (message: string) => void = console.warn,
): Record<string, CollectionSchema> {
  const result = new Map<string, CollectionSchema>(Object.entries(collections));
  for (const [key, hint] of Object.entries(hints)) {
    const parsed = parseKey(key);
    const entry =
      parsed === undefined ? undefined : result.get(parsed.collection);
    if (parsed === undefined || entry === undefined) {
      warn(unmatched(key));
      continue;
    }
    if (entry.schema === undefined && entry.error !== undefined) {
      throw new Error(
        `ui hint "${key}" cannot be checked: the schema of "${parsed.collection}" did not export (${entry.error})`,
      );
    }
    const applied = isNode(entry.schema)
      ? (applyAt(entry.schema, parsed.steps, hint) ??
        labelBody(entry.schema, parsed.steps, hint))
      : undefined;
    if (applied === undefined) {
      warn(unmatched(key));
      continue;
    }
    result.set(parsed.collection, { ...entry, schema: applied });
  }
  return Object.fromEntries(result);
}

/** The message of a hint that names no field, which is not applied. */
function unmatched(key: string): string {
  return `ui hint "${key}" matches no field, so it is not applied`;
}

/** Splits a hint key into its collection and the steps of its path, or undefined when the key is malformed. */
function parseKey(
  key: string,
):
  | { readonly collection: string; readonly steps: readonly Step[] }
  | undefined {
  const dot = key.indexOf('.');
  if (dot <= 0) return undefined;
  const steps: Step[] = [];
  for (const part of key.slice(dot + 1).split('.')) {
    const items = part.endsWith('[]');
    const name = items ? part.slice(0, -2) : part;
    if (name === '') return undefined;
    steps.push({ kind: 'property', name });
    if (items) steps.push({ kind: 'items' });
  }
  return { collection: key.slice(0, dot), steps };
}

/** The schema with the label of a hint for the Markdown body, which is no field of it, as `cmsBodyLabel`; undefined for
 *  any other hint. */
function labelBody(
  schema: SchemaNode,
  steps: readonly Step[],
  hint: UiHint,
): SchemaNode | undefined {
  const [step, ...rest] = steps;
  const body =
    step?.kind === 'property' && step.name === 'body' && rest.length === 0;
  return body && hint.label !== undefined
    ? { ...schema, cmsBodyLabel: hint.label }
    : undefined;
}

/**
 * The node that `steps` reach from `node`, with `hint` copied onto it; undefined when they reach no field. Each union
 * branch is walked with the same steps, and a branch without the field is left as it is.
 */
function applyAt(
  node: SchemaNode,
  steps: readonly Step[],
  hint: UiHint,
): SchemaNode | undefined {
  const [step, ...rest] = steps;
  if (step === undefined) return { ...node, ui: { ...hint } };
  let next: SchemaNode = node;
  let matched = false;
  if (step.kind === 'property') {
    const properties: unknown = node.properties;
    if (isNode(properties) && Object.hasOwn(properties, step.name)) {
      const child: unknown = properties[step.name];
      const applied = isNode(child) ? applyAt(child, rest, hint) : undefined;
      if (applied !== undefined) {
        next = { ...next, properties: { ...properties, [step.name]: applied } };
        matched = true;
      }
    }
  } else if (step.kind === 'items' && isNode(node.items)) {
    const applied = applyAt(node.items, rest, hint);
    if (applied !== undefined) {
      next = { ...next, items: applied };
      matched = true;
    }
  }
  // The list keywords a union uses. A path continues into each branch the field tree reads.
  for (const keyword of ['oneOf', 'anyOf'] as const) {
    const branches: unknown = node[keyword];
    if (!Array.isArray(branches) || !readsBranches(node, keyword, branches))
      continue;
    const applied = branches.map((branch: unknown): unknown => {
      if (!isNode(branch)) return branch;
      const target = applyAt(branch, steps, hint);
      if (target === undefined) return branch;
      matched = true;
      return target;
    });
    next = { ...next, [keyword]: applied };
  }
  return matched ? next : undefined;
}

/** Whether the field tree (cms-contract) reads a node's branches: a `oneOf` with a cmsDiscriminator, or the one schema of a
 *  nullable node (two branches, one of them null). Any other union is json there, so a hint inside it is not reached. */
function readsBranches(
  node: SchemaNode,
  keyword: 'oneOf' | 'anyOf',
  branches: readonly unknown[],
): boolean {
  if (keyword === 'oneOf' && node.cmsDiscriminator !== undefined) return true;
  return branches.length === 2 && branches.filter(isNullNode).length === 1;
}

function isNullNode(value: unknown): boolean {
  return isNode(value) && value.type === 'null';
}

/** Whether a value is a plain JSON object (not null, not an array). */
function isNode(value: unknown): value is SchemaNode {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Copies each collection's body hint onto its schema entry as `body`. A name that is no collection of the build is passed to
 * `warn` and not applied, so the build goes on. The collections are not changed; the result is new. The names come from the site
 * config, so the lookup uses a Map and the result is built with Object.fromEntries.
 */
export function applyBodyHints(
  collections: Readonly<Record<string, CollectionSchema>>,
  hints: Readonly<Record<string, BodyHint>>,
  warn: (message: string) => void = console.warn,
): Record<string, CollectionSchema> {
  const result = new Map<string, CollectionSchema>(Object.entries(collections));
  for (const [name, hint] of Object.entries(hints)) {
    const entry = result.get(name);
    if (entry === undefined) {
      warn(`body hint "${name}" matches no collection, so it is not applied`);
      continue;
    }
    result.set(name, { ...entry, body: hint });
  }
  return Object.fromEntries(result);
}

/**
 * Copies each collection's `visibility` entry onto its schema entry. A name that is no collection, a value of the wrong
 * shape, or a field that is not a top-level boolean is passed to `warn` and not applied, so the build goes on. The
 * collections are not changed; the result is new.
 */
export function applyVisibility(
  collections: Readonly<Record<string, CollectionSchema>>,
  config: Readonly<Record<string, Visibility>>,
  warn: (message: string) => void = console.warn,
): Record<string, CollectionSchema> {
  const result = new Map<string, CollectionSchema>(Object.entries(collections));
  for (const [name, value] of Object.entries(config)) {
    const skip = (why: string): void =>
      warn(`visibility "${name}" ${why}, so it is not applied`);
    const entry = result.get(name);
    if (entry === undefined) {
      skip('matches no collection');
      continue;
    }
    const parsed = visibilitySchema.safeParse(value);
    if (!parsed.success) {
      skip("is not 'always', 'none' or { field, hiddenWhen }");
      continue;
    }
    const visibility = parsed.data;
    if (
      typeof visibility === 'object' &&
      visibilityOf({ schema: entry.schema, visibility }) === undefined
    ) {
      skip(
        `names "${visibility.field}", which is not a top-level boolean field`,
      );
      continue;
    }
    result.set(name, { ...entry, visibility });
  }
  return Object.fromEntries(result);
}
