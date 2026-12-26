// Every "add" of the sample site and of its test-only collections, against the site's own schema. The walk follows the
// field tree the form renders: for each list and each type of block it adds one item as the form does, puts a sample in
// each empty value, and asks the site's Zod schema about that item alone. A new field kind or rule is covered with no new
// test code. The schemas are those of the build's schema pass, which takes any text for an image or a reference.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  type FieldNode,
  type FieldSegments,
  fieldTree,
  rootUnionOf,
} from 'cms-contract';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  findContentConfig,
  loadCmsCollections,
} from '../../../preview-render-server/src/schema/config-bundle.ts';
import { shapeSchemas } from '../../../preview-render-server/src/schema/json-schema.ts';
import { applyUiHints } from '../../../preview-render-server/src/schema/ui-hints.ts';
import { newValueOf } from './document-actions.ts';
import {
  newBlockOf,
  startOf,
  type UnionBranch,
  type UnionNode,
} from './new-block.ts';

const SITE = path.resolve(import.meta.dirname, '../../../sample-site');

/** Why a sample is refused for good: no value can be made up for the rule, so the person must write it. */
const PATTERN = 'no sample satisfies a pattern';
const OWN_RULE = 'no sample satisfies a rule written in the site code';
const DATE = 'z.date() takes no text, and a sample is text';

/** The adds the site refuses, each with its reason. An add that starts to pass is taken off. */
const KNOWN_FAILURES: Readonly<Record<string, string>> = {
  'fixtures-strict.sections+product': PATTERN,
  'fixtures-strict.sections+slogan': OWN_RULE,
  'stats:new': DATE,
};

/** The sample of an empty or missing value of each kind, as the preview fills an unfinished element. An image has none
 *  (the preview shows its own placeholder), a switch stays off, and a json or union field has no one sample. */
function sampleOf(node: FieldNode): unknown {
  switch (node.kind) {
    case 'string':
      if (node.publicImage === true) return '';
      if (node.format === 'uri') return 'https://example.com';
      return node.label.slice(0, node.maxLength);
    case 'text':
    case 'markdown':
      return node.label.slice(0, node.maxLength);
    case 'number':
      return node.minimum ?? Math.min(1, node.maximum ?? 1);
    case 'enum':
      return node.options[0];
    case 'date':
      return node.dateTime === true ? '2026-01-31T12:00:00Z' : '2026-01-31';
    case 'reference':
      return 'sample';
    default:
      return undefined;
  }
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** `value` with a sample in each empty value it holds. Nothing is added: what the form's add left out stays out. */
function filled(node: FieldNode, value: unknown): unknown {
  if (node.kind === 'list')
    return Array.isArray(value)
      ? value.map((item) => filled(node.item, item))
      : value;
  if (node.kind === 'group') return filledFields(node.fields, value);
  if (node.kind === 'union')
    return isRecord(value)
      ? filledFields(
          node.branches.find((b) => b.type === value[node.discriminator])
            ?.fields ?? [],
          value,
        )
      : value;
  const empty = value === '' || (node.kind === 'number' && value === 0);
  return empty ? (sampleOf(node) ?? value) : value;
}

function filledFields(fields: readonly FieldNode[], value: unknown): unknown {
  if (!isRecord(value)) return value;
  return Object.fromEntries(
    Object.entries(value).map(([key, held]) => {
      const node = fields.find((field) => field.key === key);
      return [key, node === undefined ? held : filled(node, held)];
    }),
  );
}

/** One "add" of the form: its name, a document that holds only the path to the added item, and where the item is. */
interface Add {
  readonly id: string;
  readonly document: unknown;
  readonly at: FieldSegments;
}

type Wrap = (value: unknown) => unknown;

/** Every add under these fields. `wrap` builds the document around the object that holds them. */
function addsOfFields(
  fields: readonly FieldNode[],
  wrap: (record: Record<string, unknown>) => unknown,
  at: FieldSegments,
  id: string,
): Add[] {
  return fields.flatMap((field) => {
    const key = field.key ?? '';
    return addsOf(
      field,
      (value) => wrap({ [key]: value }),
      [...at, key],
      `${id}.${key}`,
    );
  });
}

function addsOfBranch(
  node: UnionNode,
  branch: UnionBranch,
  wrap: Wrap,
  at: FieldSegments,
  id: string,
): Add[] {
  return addsOfFields(
    branch.fields.filter((field) => field.key !== node.discriminator),
    (record) => wrap({ [node.discriminator]: branch.type, ...record }),
    at,
    `${id}(${branch.type})`,
  );
}

function addsOf(
  node: FieldNode,
  wrap: Wrap,
  at: FieldSegments,
  id: string,
): Add[] {
  if (node.kind === 'group') return addsOfFields(node.fields, wrap, at, id);
  if (node.kind === 'union')
    return node.branches.flatMap((branch) =>
      addsOfBranch(node, branch, wrap, at, id),
    );
  if (node.kind !== 'list') return [];
  const item = node.item;
  const rows: [string, unknown][] =
    item.kind === 'union'
      ? item.branches.map((branch) => [
          `+${branch.type}`,
          newBlockOf(item, branch),
        ])
      : [['+', startOf(item)]];
  return [
    ...rows.map(([name, row]) => ({
      id: `${id}${name}`,
      document: wrap([filled(item, row)]),
      at: [...at, 0],
    })),
    ...addsOf(item, (value) => wrap([value]), [...at, 0], `${id}[]`),
  ];
}

/** What a list of blocks or items refuses of one added item: the schema's issues at or under it. */
function refusalsOf(
  schema: { safeParse(value: unknown): unknown },
  add: Add,
): string[] {
  const result = schema.safeParse(add.document) as {
    readonly error?: {
      readonly issues: readonly {
        readonly path: readonly PropertyKey[];
        readonly message: string;
      }[];
    };
  };
  return (result.error?.issues ?? [])
    .filter((issue) => add.at.every((step, i) => issue.path[i] === step))
    .map((issue) => `${issue.path.join('.')}: ${issue.message}`);
}

/** Every add of every collection of the sample site, built with its test-only collections, and the refusals of each. */
async function walkSampleSite(outDir: string): Promise<Map<string, string[]>> {
  vi.stubEnv('SAMPLE_SITE_FIXTURES', '1');
  const config = findContentConfig(SITE);
  if (config === undefined) throw new Error('no content config');
  const collections = await loadCmsCollections(
    SITE,
    config,
    path.join(outDir, 'collections.mjs'),
  );
  const { default: site } = await import(
    '../../../preview-render-server/sites/sample-site.config.ts'
  );
  const entries = applyUiHints(shapeSchemas(collections), site.uiHints);
  const refused = new Map<string, string[]>();
  for (const [name, { schema }] of Object.entries(collections)) {
    const entry = entries[name];
    if (schema === undefined || entry === undefined) continue;
    const union = rootUnionOf(entry);
    const tree = fieldTree({ document: { format: 'json' }, entry });
    const adds =
      union === undefined
        ? addsOfFields(tree.fields, (record) => record, [], name)
        : union.branches.flatMap((branch) =>
            addsOfBranch(union, branch, (value) => value, [], name),
          );
    for (const add of adds) refused.set(add.id, refusalsOf(schema, add));
    // And one new document, of the first type of a root that is a union.
    const branch = union?.branches[0];
    const made = newValueOf(
      'json',
      'New page',
      entry.schema as Record<string, unknown>,
      branch?.type,
    );
    refused.set(
      `${name}:new`,
      refusalsOf(schema, {
        id: name,
        document: filledFields(branch?.fields ?? tree.fields, made),
        at: [],
      }),
    );
  }
  return refused;
}

describe('adding an element to the sample site', () => {
  let outDir = '';

  afterEach(() => {
    vi.unstubAllEnvs();
    fs.rmSync(outDir, { recursive: true, force: true });
  });

  it('is accepted by the schema, apart from the known failures', async () => {
    outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'added-elements-'));
    const refused = await walkSampleSite(outDir);

    // The walk reaches lists at every depth and each type of block: without this, an empty walk would pass.
    expect([...refused.keys()]).toEqual(
      expect.arrayContaining([
        'landing.blocks+features',
        'landing.blocks[](features).items+',
        'fixtures-strict:new',
        'fixtures-strict.sections+steps',
        'fixtures-strict.sections[](steps).steps+',
        'fixtures-strict.sections[](steps).steps[].notes+',
      ]),
    );
    const failing = [...refused].filter(([, issues]) => issues.length > 0);
    // Shown when the lists differ: what the schema said of each refused add.
    expect(Object.fromEntries(failing)).toEqual(
      Object.fromEntries(
        Object.keys(KNOWN_FAILURES).map((id) => [id, expect.any(Array)]),
      ),
    );
  });
});
