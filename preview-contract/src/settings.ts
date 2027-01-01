// A site's optional settings file, anangke.json, beside its package.json. It is data: it is parsed, never run. One table of
// its keys (FILE) gives both the check of a file and the published JSON Schema, so the two cannot drift. The build reads the
// file and writes what it accepts to the bundle's manifest (settings.json), which cms-server and `npm run doctor` read.
//
// A problem in a known key stops the build and names the key. An unknown key, and a newer version, only warn. A key of
// cms.config.ts stops the build: a site can never say where a publish goes or turn a check off.
import { z } from 'zod';

export const SETTINGS_FILE = 'anangke.json';
/** The manifest file the build writes from it. */
export const SETTINGS_MANIFEST = 'settings.json';
const SETTINGS_VERSION = 1;
export const SETTINGS_SCHEMA_URL =
  'https://raw.githubusercontent.com/alezias/AnangkeCMS/main/docs/anangke.schema.json';

/** The keys of cms.config.ts that the file refuses; `collections` is in both. A test in cms-server keeps the list complete. */
export const CONFIG_ONLY_KEYS = [
  'site',
  'remote',
  'branch',
  'siteDir',
  'previewSiteConfig',
  'origins',
  'publish',
  'media',
  'git',
  'syncIntervalSeconds',
] as const;

const LABEL_MAX_LENGTH = 80;

/** A problem that stops the build. The message names the file and the key, never a path of the machine. */
export class SettingsError extends Error {
  constructor(detail: string) {
    super(`${SETTINGS_FILE}: ${detail}`);
    this.name = 'SettingsError';
  }
}

function hasControlCharacter(value: string): boolean {
  return [...value].some(
    (char) => char.charCodeAt(0) < 0x20 || char === '\x7f',
  );
}

/** Why `value` is not the path of a page on the site, or undefined: one `/` at the start, no scheme, host, query,
 *  fragment or `..` segment. */
export function addressProblem(value: string): string | undefined {
  if (!value.startsWith('/') || value.startsWith('//'))
    return 'must start with a single "/"';
  if (value.includes('://') || value.includes('\\'))
    return 'must be a path: no scheme, host or backslash';
  if (hasControlCharacter(value)) return 'must not contain control characters';
  if (value.includes('//'))
    return 'must not contain an empty path segment ("//")';
  if (value.includes('?') || value.includes('#'))
    return 'must not contain "?" or "#"';
  if (value.split('/').includes('..')) return 'must not contain ".."';
  return undefined;
}

/** Why `value` is not a permalink template: an address with `{id}` once, where the document's id goes. */
export function permalinkProblem(value: string): string | undefined {
  const problem = addressProblem(value);
  if (problem !== undefined) return `permalink ${problem}`;
  return value.split('{id}').length === 2
    ? undefined
    : 'permalink must contain exactly one {id}';
}

/** Why `value` is not what a collection can be called: some text, on one line, no longer than 80 characters. */
export function labelProblem(value: string): string | undefined {
  if (value.trim() === '') return 'label must not be empty';
  if (value.length > LABEL_MAX_LENGTH)
    return `label must be at most ${LABEL_MAX_LENGTH} characters`;
  return hasControlCharacter(value)
    ? 'label must be one line of text, with no control characters'
    : undefined;
}

/** The number of single-character edits that make `a` into `b`. */
function editDistance(a: string, b: string): number {
  let previous = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (let row = 1; row <= a.length; row += 1) {
    const current = [row];
    for (let column = 1; column <= b.length; column += 1) {
      const changed = a[row - 1] === b[column - 1] ? 0 : 1;
      current.push(
        Math.min(
          (previous[column] ?? 0) + 1,
          (current[column - 1] ?? 0) + 1,
          (previous[column - 1] ?? 0) + changed,
        ),
      );
    }
    previous = current;
  }
  return previous[b.length] ?? 0;
}

/** The name closest to `name`, or undefined when none is close: at most two edits, or a third of a long name. */
export function nearestName(
  name: string,
  names: Iterable<string>,
): string | undefined {
  const limit = Math.max(2, Math.floor(name.length / 3));
  let best: string | undefined;
  let bestDistance = limit + 1;
  for (const candidate of names) {
    const distance = editDistance(name.toLowerCase(), candidate.toLowerCase());
    if (distance < bestDistance) {
      best = candidate;
      bestDistance = distance;
    }
  }
  return best;
}

/** A warning about the file, with the nearest of `names` to `name` when one is close. */
export function settingsWarning(
  detail: string,
  name?: string,
  names: Iterable<string> = [],
): string {
  const nearest = name === undefined ? undefined : nearestName(name, names);
  const hint = nearest === undefined ? '' : `; the nearest is "${nearest}"`;
  return `${SETTINGS_FILE}: ${detail}${hint}`;
}

type JsonSchema = Readonly<Record<string, unknown>>;

/** A value that is checked as a whole. `check` gives the reason it is wrong. */
interface Leaf {
  readonly kind: 'leaf';
  readonly check: (value: unknown) => string | undefined;
  readonly json: JsonSchema;
}

/** An object with known keys. `short` is the other form the value may take, such as a name in place of its parts. */
interface Shape {
  readonly kind: 'object';
  readonly fields: Readonly<Record<string, Node>>;
  readonly short?: Leaf;
  /** An empty object is refused: the value must say something. */
  readonly filled?: boolean;
}

/** An object whose keys are names. */
interface Table {
  readonly kind: 'table';
  readonly value: Node;
  readonly key?: (name: string) => string | undefined;
  /** The schema of the names, when `key` checks them. */
  readonly propertyNames?: JsonSchema;
}

interface List {
  readonly kind: 'list';
  readonly item: Leaf;
  readonly filled?: boolean;
}

type Node = Leaf | Shape | Table | List;

const leaf = (check: Leaf['check'], json: JsonSchema): Leaf => ({
  kind: 'leaf',
  check,
  json,
});

const flag = leaf(
  (value) => (typeof value === 'boolean' ? undefined : 'must be true or false'),
  { type: 'boolean' },
);

const text = leaf(
  (value) =>
    typeof value === 'string' && value !== ''
      ? undefined
      : 'must be a non-empty string',
  { type: 'string', minLength: 1 },
);

function oneOf(values: readonly string[]): Leaf {
  const quoted = values.map((value) => `"${value}"`);
  const last = quoted.pop();
  return leaf(
    (value) =>
      values.includes(value as string)
        ? undefined
        : `must be ${quoted.join(', ')} or ${last}`,
    { enum: values },
  );
}

const labelText = leaf(
  (value) =>
    typeof value === 'string' ? labelProblem(value) : 'label must be a string',
  { type: 'string', minLength: 1, maxLength: LABEL_MAX_LENGTH },
);

const label: Shape = {
  kind: 'object',
  fields: { one: labelText, many: labelText, new: labelText },
  short: leaf(
    (value) =>
      typeof value === 'string'
        ? labelProblem(value)
        : 'must be a name or { one, many, new }',
    labelText.json,
  ),
};

const DECIMAL_SIGNS = ['.', ','] as const;

/** The page of an address: the key of its document, or that and the page's own name, either part alone. */
const page: Shape = {
  kind: 'object',
  fields: { document: text, label: labelText },
  filled: true,
  short: leaf(
    (value) =>
      typeof value === 'string' && value !== ''
        ? undefined
        : 'must be a document or { document, label }',
    { type: 'string', minLength: 1 },
  ),
};

const permalink = leaf(
  (value) => {
    if (value === false) return undefined;
    return typeof value === 'string'
      ? permalinkProblem(value)
      : 'permalink must be a string or false';
  },
  {
    anyOf: [{ type: 'string', pattern: '^/(?!/).*\\{id\\}' }, { const: false }],
  },
);

/** The name of a code in a help text, `{name}`: letters, digits, `_` or `-`. */
const CODE_NAME = /^[\w-]+$/;
/** The `from` of a code: a document key, a `#`, then the field's dotted path. */
const CODE_FROM = /^[^#]+#[^#]+$/;

/** A code of the help texts: the document and field its value is read from, and an optional label for the buttons that insert it. */
const placeholder = leaf(
  (value) => {
    if (!isObject(value)) return 'must be an object with from';
    if (typeof value.from !== 'string' || !CODE_FROM.test(value.from))
      return 'from must be "collection/name#field"';
    return value.label === undefined ? undefined : labelText.check(value.label);
  },
  {
    type: 'object',
    required: ['from'],
    properties: {
      from: { type: 'string', pattern: CODE_FROM.source },
      label: labelText.json,
    },
  },
);

const visibilityValue = z.union([
  z.literal('always'),
  z.literal('none'),
  z.strictObject({ field: z.string(), hiddenWhen: z.boolean() }),
]);

const visibility = leaf(
  (value) =>
    visibilityValue.safeParse(value).success
      ? undefined
      : 'must be "always", "none" or { field, hiddenWhen }',
  {
    anyOf: [
      { enum: ['always', 'none'] },
      {
        type: 'object',
        required: ['field', 'hiddenWhen'],
        additionalProperties: false,
        properties: {
          field: { type: 'string' },
          hiddenWhen: { type: 'boolean' },
        },
      },
    ],
  },
);

const BODY = ['shown', 'hidden'] as const;
const FORMATS = ['json', 'md', 'mdx', 'yaml'] as const;
const WIDGETS = ['text', 'textarea', 'markdown', 'public-image'] as const;

const address = leaf(
  (value) => {
    const problem =
      typeof value === 'string' ? addressProblem(value) : 'must be a string';
    return problem === undefined ? undefined : `address ${problem}`;
  },
  { type: 'string', pattern: '^/(?!/)' },
);

const collection: Shape = {
  kind: 'object',
  fields: {
    label,
    permalink,
    shared: flag,
    fixed: flag,
    readOnly: flag,
    hidden: flag,
    visibility,
    body: oneOf(BODY),
    newEntryFormat: oneOf(FORMATS),
  },
};

const FILE: Shape = {
  kind: 'object',
  fields: {
    $schema: leaf(
      (value) => (typeof value === 'string' ? undefined : 'must be a string'),
      { type: 'string' },
    ),
    version: leaf(
      (value) =>
        Number.isInteger(value) && (value as number) >= 1
          ? undefined
          : `must be a whole number, ${SETTINGS_VERSION} or more`,
      { type: 'integer', minimum: SETTINGS_VERSION },
    ),
    collections: { kind: 'table', value: collection },
    documents: {
      kind: 'table',
      value: { kind: 'object', fields: { label: labelText, hidden: flag } },
    },
    pages: {
      kind: 'table',
      value: page,
      key: (name) => address.check(name),
      propertyNames: address.json,
    },
    reload: { kind: 'list', item: address },
    buildTimeFields: {
      kind: 'table',
      value: { kind: 'list', item: text, filled: true },
    },
    uiHints: {
      kind: 'table',
      value: {
        kind: 'object',
        fields: { label: text, widget: oneOf(WIDGETS), hidden: flag },
      },
    },
    extraLanguages: { kind: 'list', item: text },
    decimalSign: oneOf(DECIMAL_SIGNS),
    placeholders: {
      kind: 'table',
      value: placeholder,
      key: (name) =>
        CODE_NAME.test(name)
          ? undefined
          : 'must be letters, digits, "_" or "-"',
      propertyNames: { pattern: CODE_NAME.source },
    },
  },
};

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const PLAIN_KEY = /^[A-Za-z0-9_$-]+$/;

/** The key `name` below `path`, as a message writes it. */
function below(path: string, name: string): string {
  if (!PLAIN_KEY.test(name)) return `${path}[${JSON.stringify(name)}]`;
  return path === '' ? name : `${path}.${name}`;
}

/** The value of `node` at `path`, without its unknown keys. */
function walk(
  node: Node,
  value: unknown,
  path: string,
  warnings: string[],
): unknown {
  const fail = (reason: string): never => {
    throw new SettingsError(path === '' ? reason : `${path} ${reason}`);
  };
  if (node.kind === 'leaf') {
    const reason = node.check(value);
    return reason === undefined ? value : fail(reason);
  }
  if (node.kind === 'list') {
    if (!Array.isArray(value)) return fail('must be a list');
    if (node.filled === true && value.length === 0)
      return fail('must not be an empty list');
    return value.map((item: unknown, index) =>
      walk(node.item, item, `${path}[${index}]`, warnings),
    );
  }
  if (node.kind === 'object' && node.short !== undefined && !isObject(value))
    return walk(node.short, value, path, warnings);
  if (!isObject(value)) return fail('must be an object');
  if (node.kind === 'object' && node.filled === true)
    if (Object.keys(value).length === 0) return fail('must not be empty');
  const entries: Array<[string, unknown]> = [];
  for (const [name, item] of Object.entries(value)) {
    const at = below(path, name);
    let next: Node;
    if (node.kind === 'table') {
      const reason = node.key?.(name);
      if (reason !== undefined) throw new SettingsError(`${at} ${reason}`);
      next = node.value;
    } else {
      const known = Object.hasOwn(node.fields, name)
        ? node.fields[name]
        : undefined;
      if (known === undefined) {
        warnings.push(
          settingsWarning(`unknown key ${at}`, name, Object.keys(node.fields)),
        );
        continue;
      }
      next = known;
    }
    entries.push([name, walk(next, item, at, warnings)]);
  }
  return Object.fromEntries(entries);
}

const labelSchema = z.union([
  z.string(),
  z.object({
    one: z.string().optional(),
    many: z.string().optional(),
    new: z.string().optional(),
  }),
]);

/** The settings as the build writes them, without `$schema`, `version` and unknown keys. */
const siteSettingsSchema = z.object({
  collections: z
    .record(
      z.string(),
      z.object({
        label: labelSchema.optional(),
        permalink: z.union([z.string(), z.literal(false)]).optional(),
        shared: z.boolean().optional(),
        fixed: z.boolean().optional(),
        readOnly: z.boolean().optional(),
        hidden: z.boolean().optional(),
        visibility: visibilityValue.optional(),
        body: z.enum(BODY).optional(),
        newEntryFormat: z.enum(FORMATS).optional(),
      }),
    )
    .optional(),
  documents: z
    .record(
      z.string(),
      z.object({
        label: z.string().optional(),
        hidden: z.boolean().optional(),
      }),
    )
    .optional(),
  pages: z
    .record(
      z.string(),
      z.union([
        z.string(),
        z.object({
          document: z.string().optional(),
          label: z.string().optional(),
        }),
      ]),
    )
    .optional(),
  reload: z.array(z.string()).optional(),
  buildTimeFields: z.record(z.string(), z.array(z.string())).optional(),
  uiHints: z
    .record(
      z.string(),
      z.object({
        label: z.string().optional(),
        widget: z.enum(WIDGETS).optional(),
        hidden: z.boolean().optional(),
      }),
    )
    .optional(),
  extraLanguages: z.array(z.string()).optional(),
  decimalSign: z.enum(DECIMAL_SIGNS).optional(),
  placeholders: z
    .record(
      z.string(),
      z.object({ from: z.string(), label: z.string().optional() }),
    )
    .optional(),
});

export type SiteSettings = z.infer<typeof siteSettingsSchema>;

/** What `pages` says about each address: its document, its own name, or both. */
export function pageEntriesOf(
  settings: Pick<SiteSettings, 'pages'> | undefined,
): Array<[string, { document?: string; label?: string }]> {
  return Object.entries(settings?.pages ?? {}).map(([address, value]) => [
    address,
    typeof value === 'string' ? { document: value } : value,
  ]) as Array<[string, { document?: string; label?: string }]>;
}

/** The collections, folders of data files and documents the file keeps out of the editor. */
export function hiddenBySettings(
  settings: Pick<SiteSettings, 'collections' | 'documents'> | undefined,
): { collections: string[]; documents: string[] } {
  const hidden = (
    table: Record<string, { hidden?: boolean | undefined }> | undefined,
  ): string[] =>
    Object.entries(table ?? {})
      .filter(([, entry]) => entry.hidden === true)
      .map(([name]) => name);
  return {
    collections: hidden(settings?.collections),
    documents: hidden(settings?.documents),
  };
}

/** settings.json of a bundle: the file's settings, and what the build had to say about them. */
export const settingsManifestSchema = z.object({
  settings: siteSettingsSchema,
  warnings: z.array(z.string()),
});

export type SettingsManifest = z.infer<typeof settingsManifestSchema>;

/** Parses the text of a settings file. Throws a SettingsError for what stops the build. */
export function parseSettings(source: string): SettingsManifest {
  let value: unknown;
  try {
    value = JSON.parse(source.replace(/^﻿/, ''));
  } catch (error) {
    const reason = (error as Error).message.replace(/\s+/g, ' ');
    throw new SettingsError(`is not valid JSON (${reason})`);
  }
  if (!isObject(value)) throw new SettingsError('must be an object');
  const refused = CONFIG_ONLY_KEYS.find((key) => Object.hasOwn(value, key));
  if (refused !== undefined)
    throw new SettingsError(
      `${refused} belongs in cms.config.ts; a settings file of a site cannot set it`,
    );
  if (!Object.hasOwn(value, 'version'))
    throw new SettingsError(
      `version is required (this CMS knows version ${SETTINGS_VERSION})`,
    );
  const warnings: string[] = [];
  const version = value.version;
  if (typeof version === 'number' && version > SETTINGS_VERSION)
    warnings.push(
      settingsWarning(
        `version ${version} is newer than this CMS knows (${SETTINGS_VERSION}); the keys it knows still work`,
      ),
    );
  const {
    $schema: _schema,
    version: _version,
    ...settings
  } = walk(FILE, value, '', warnings) as Record<string, unknown>;
  return { settings: settings as SiteSettings, warnings };
}

function jsonOf(node: Node): JsonSchema {
  if (node.kind === 'leaf') return node.json;
  if (node.kind === 'list')
    return {
      type: 'array',
      items: node.item.json,
      ...(node.filled === true ? { minItems: 1 } : {}),
    };
  if (node.kind === 'table')
    return {
      type: 'object',
      ...(node.propertyNames === undefined
        ? {}
        : { propertyNames: node.propertyNames }),
      additionalProperties: jsonOf(node.value),
    };
  const object = {
    type: 'object',
    properties: Object.fromEntries(
      Object.entries(node.fields).map(([name, field]) => [name, jsonOf(field)]),
    ),
  };
  const sized = node.filled === true ? { ...object, minProperties: 1 } : object;
  return node.short === undefined ? sized : { anyOf: [node.short.json, sized] };
}

/** The published JSON Schema of the file (docs/anangke.schema.json), for a site's editor. Unknown keys are left open, as
 *  the build only warns about them; the keys of cms.config.ts are `false`, so an editor marks them. */
export function settingsJsonSchema() {
  const file = jsonOf(FILE) as { properties: Record<string, unknown> };
  return {
    $schema: 'https://json-schema.org/draft/2020-12/schema',
    $id: SETTINGS_SCHEMA_URL,
    title: `AnangkeCMS site settings (${SETTINGS_FILE})`,
    type: 'object',
    required: ['version'],
    properties: {
      ...file.properties,
      ...Object.fromEntries(CONFIG_ONLY_KEYS.map((key) => [key, false])),
    } as Record<string, unknown>,
  };
}
