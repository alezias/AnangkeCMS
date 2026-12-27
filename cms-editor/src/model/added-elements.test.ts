// Every "add" of the sample site and of its test-only collections, against the site's own schema. The walk follows the
// field tree the form renders: for each list and each type of block it adds one item as the form does, makes the
// copy the preview is sent, and asks the site's Zod schema about that item alone. A new field kind or rule is covered with no new
// test code. The schemas are those of the build's schema pass, which takes any text for an image or a reference.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  type FieldNode,
  type FieldSegments,
  type FieldTree,
  fieldTree,
  rootUnionOf,
} from 'cms-contract';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { reviveDates } from '../../../preview-render-server/src/overlay/dates.ts';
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
import { createPreviewCopies } from './preview-copy.ts';

const SITE = path.resolve(import.meta.dirname, '../../../sample-site');

/** Why the preview holds an add back: no value can be made up for the rule, so the person must write it. */
const PATTERN = 'no sample satisfies a pattern';
const OWN_RULE = 'no sample satisfies a rule written in the site code';

/** The adds the preview holds back, each with its reason. An add that starts to pass is taken off. */
const HELD_BACK: Readonly<Record<string, string>> = {
  'fixtures-sections.sections+': PATTERN,
  'fixtures-sections:new': PATTERN,
  'fixtures-strict.sections+product': PATTERN,
  'fixtures-strict.sections+slogan': OWN_RULE,
};

/** One "add" of the form: its name, a document that holds only the path to the added item, the same document before the
 *  add (undefined for a new one), and where the item is. */
interface Add {
  readonly id: string;
  readonly document: unknown;
  readonly saved: unknown;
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
      document: wrap([row]),
      saved: wrap([]),
      at: [...at, 0],
    })),
    ...addsOf(item, (value) => wrap([value]), [...at, 0], `${id}[]`),
  ];
}

type Schema = { safeParse(value: unknown): unknown };

/** What the site refuses of one added item in this copy: the schema's issues at or under it. A date's text is read as the
 *  render reads it. */
function refusalsOf(schema: Schema, copy: unknown, at: FieldSegments) {
  const issuesOf = (value: unknown) =>
    (
      schema.safeParse(value) as {
        readonly error?: {
          readonly issues: readonly {
            readonly code: string;
            readonly expected?: string;
            readonly path: (string | number)[];
            readonly message: string;
          }[];
        };
      }
    ).error?.issues ?? [];
  const first = issuesOf(copy);
  const revived = reviveDates(copy, first);
  return (revived === undefined ? first : issuesOf(revived)).filter((issue) =>
    at.every((step, i) => issue.path[i] === step),
  );
}

/** How the preview takes an add, as the editor sends it: `shown` with its samples, `held` back, or what the site still
 *  refuses after the two corrections one change may take. */
async function takenAs(
  schema: Schema,
  tree: FieldTree,
  { document, saved, at }: Add,
): Promise<string> {
  const copies = createPreviewCopies({
    treeOf: async () => ({ tree, format: 'json', unreadable: false }),
    savedOf: () => saved,
    firstOf: async () => 'sample',
  });
  for (let corrections = 0; ; corrections += 1) {
    const sent = await copies.make(
      new Map([['x', { value: document, dirty: true }]]),
    );
    copies.posted();
    const copy = sent?.get('x')?.value;
    const refused = copy === undefined ? [] : refusalsOf(schema, copy, at);
    if (refused.length === 0) return corrections === 0 ? 'shown' : 'held';
    if (corrections === 2) return JSON.stringify(refused);
    copies.refused(
      refused.map(({ path: where, message }) => ({
        key: 'x',
        path: where,
        message,
      })),
    );
  }
}

/** Every add of every collection of the sample site, built with its test-only collections, and how the
 *  preview takes each. */
async function walkSampleSite(outDir: string): Promise<Map<string, string>> {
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
  const taken = new Map<string, string>();
  for (const [name, { schema }] of Object.entries(collections)) {
    const entry = entries[name];
    if (schema === undefined || entry === undefined) continue;
    const union = rootUnionOf(entry);
    const treeOf = (value?: unknown) =>
      fieldTree({ document: { format: 'json' }, entry, value });
    const tree = treeOf();
    const adds =
      union === undefined
        ? addsOfFields(tree.fields, (record) => record, [], name)
        : union.branches.flatMap((branch) =>
            addsOfBranch(union, branch, (value) => value, [], name),
          );
    for (const add of adds)
      taken.set(add.id, await takenAs(schema, treeOf(add.document), add));
    // And one new document, of the first type of a root that is a union.
    const branch = union?.branches[0];
    const made = newValueOf(
      'json',
      'New page',
      entry.schema as Record<string, unknown>,
      branch?.type,
    );
    taken.set(
      `${name}:new`,
      await takenAs(schema, treeOf(made), {
        id: name,
        document: made,
        saved: undefined,
        at: [],
      }),
    );
  }
  return taken;
}

describe('adding an element to the sample site', () => {
  let outDir = '';

  afterEach(() => {
    vi.unstubAllEnvs();
    fs.rmSync(outDir, { recursive: true, force: true });
  });

  it('is accepted by the schema with its samples, or held back for a known reason', async () => {
    outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'added-elements-'));
    const taken = await walkSampleSite(outDir);

    // The walk reaches lists at every depth and each type of block: without this, an empty walk would pass.
    expect([...taken.keys()]).toEqual(
      expect.arrayContaining([
        'landing.blocks+features',
        'landing.blocks[](features).items+',
        'fixtures-strict:new',
        'fixtures-strict.sections+steps',
        'fixtures-strict.sections[](steps).steps+',
        'fixtures-strict.sections[](steps).steps[].notes+',
      ]),
    );
    expect(
      Object.fromEntries([...taken].filter(([, how]) => how !== 'shown')),
    ).toEqual(
      Object.fromEntries(Object.keys(HELD_BACK).map((id) => [id, 'held'])),
    );
  });
});
