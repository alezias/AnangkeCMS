// @vitest-environment happy-dom
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import {
  branchOf,
  type FieldNode,
  type FieldSegments,
  type FieldTree,
  fieldTree,
  type UnionBranch,
  type UnionNode,
} from 'cms-contract';
import { render } from 'preact';
import { describe, expect, it } from 'vitest';
import type { FetchLike } from '../api/api.ts';
import { createDocumentSession } from '../model/document-session.ts';
import { createDraftStore } from '../model/draft-store.ts';
import { pathKeyOf } from '../model/expand-state.ts';
import { dataOf, isMarkdown } from '../model/field-values.ts';
import { keyOf } from '../model/new-block.ts';
import { en } from '../strings/en.ts';
import { DocumentForm } from './document-form.tsx';
import type { FieldServices } from './fields/field-props.ts';

// The sample bundle and its data folder, in cms-server's fixtures. Read by a relative path: the editor never imports
// another package's files.
const BUNDLE = path.resolve(
  import.meta.dirname,
  '../../../cms-server/test/fixtures/bundle',
);
const DATA = path.resolve(
  import.meta.dirname,
  '../../../cms-server/test/fixtures/data-config',
);

/** A record of documents.json, as the field tree takes it. */
type DocumentRecord = Parameters<typeof fieldTree>[0]['document'] & {
  readonly key: string;
  readonly file: string;
  readonly revision: string;
  readonly buildTime: boolean;
  readonly editable?: boolean;
};

/** An entry of schema.json, as far as these tests read it. */
interface CollectionEntry {
  readonly schema?: unknown;
  readonly readOnly?: boolean;
}

type Obj = Record<string, unknown>;

/** A key the schema does not name. Every schema document is opened with it, and the form must show it as json. */
const UNKNOWN_KEY = 'legacy';
const UNKNOWN_VALUE = 'kept';

/** A node the form draws, at its path in the draft's value. */
interface Shown {
  readonly at: FieldSegments;
  readonly node: FieldNode;
}

const failure = {
  ok: false as const,
  failure: { kind: 'network' as const, status: 0, text: 'no server' },
};
const services: FieldServices = {
  uploadImage: () => Promise.resolve(failure),
  listPublicImages: () => Promise.reject(new Error('not used')),
  listCollection: () => Promise.resolve(failure),
};

/** The form of a document, opened through a session that serves the document and the collections. */
async function formOf(
  doc: DocumentRecord,
  collections: readonly unknown[],
  value: unknown,
): Promise<HTMLElement> {
  const fetchImpl: FetchLike = async (url) =>
    url === '/api/schema'
      ? Response.json({ collections })
      : Response.json({ ...doc, editable: true, value });
  const session = createDocumentSession({
    fetchImpl,
    store: createDraftStore(),
    changed: () => undefined,
  });
  await session.open(doc.key);
  const root = document.createElement('div');
  render(
    <DocumentForm
      session={session}
      errors={[]}
      previewOrigin={undefined}
      services={services}
      strings={en}
    />,
    root,
  );
  return root;
}

/** The value that fills a field: a placeholder of its kind, one row for a list (with one block per branch of a union),
 *  and the first branch of a union that is not in a list. */
function fillOf(node: FieldNode): unknown {
  switch (node.kind) {
    case 'group':
      return fillFields(node.fields);
    case 'list': {
      const item = node.item;
      return item.kind === 'union' ? blocksOf(item) : [fillOf(item)];
    }
    case 'union': {
      const [first] = node.branches;
      if (first === undefined) throw new Error(`${node.path} has no branch`);
      return blockOf(node, first);
    }
    case 'number':
      return 1;
    case 'boolean':
      return true;
    case 'date':
      return node.dateTime === true ? '2026-12-18T09:00:00Z' : '2026-12-18';
    case 'enum':
      return node.options[0] ?? '';
    default:
      return 'sample';
  }
}

function fillFields(fields: readonly FieldNode[]): Obj {
  return Object.fromEntries(
    fields.map((field) => [keyOf(field), fillOf(field)]),
  );
}

function blocksOf(union: UnionNode): unknown[] {
  return union.branches.map((branch) => blockOf(union, branch));
}

function blockOf(union: UnionNode, branch: UnionBranch): Obj {
  return { ...fillFields(branch.fields), [union.discriminator]: branch.type };
}

/** The value a schema document opens with: every field filled, and the unknown key beside them. A Markdown document
 *  keeps its fields under `data`, and its body beside them. */
function sampleValueOf(tree: FieldTree, markdown: boolean): Obj {
  const data: Obj = {
    ...fillFields(tree.fields),
    [UNKNOWN_KEY]: UNKNOWN_VALUE,
  };
  if (!markdown) return data;
  return tree.body === undefined ? { data } : { data, body: 'sample body' };
}

function valueAt(value: unknown, key: string): unknown {
  return typeof value === 'object' && value !== null
    ? (value as Obj)[key]
    : undefined;
}

/** The nodes a form draws under these fields, with the value each holds: a hidden field is not drawn. */
function shownFields(
  nodes: readonly FieldNode[],
  at: FieldSegments,
  value: unknown,
): Shown[] {
  return nodes
    .filter((child) => !child.hidden)
    .flatMap((child) =>
      shownOf(child, [...at, keyOf(child)], valueAt(value, keyOf(child))),
    );
}

function shownOf(node: FieldNode, at: FieldSegments, value: unknown): Shown[] {
  const here: Shown = { at, node };
  switch (node.kind) {
    case 'group':
      return [here, ...shownFields(node.fields, at, value)];
    case 'list': {
      const rows = Array.isArray(value) ? value : [];
      return [
        here,
        ...rows.flatMap((row, index) =>
          shownOf(node.item, [...at, index], row),
        ),
      ];
    }
    case 'union': {
      const branch = branchOf(node, value);
      return branch === undefined
        ? [here]
        : [here, ...shownFields(branch.fields, at, value)];
    }
    default:
      return [here];
  }
}

/** The control a leaf is drawn with. Each selector matches only its widget; the json fallback is a text area of class json. */
function controlOf(node: FieldNode): string {
  switch (node.kind) {
    case 'string':
      return node.publicImage === true
        ? `.actions button[aria-label="${en.chooseImage}"]`
        : 'input[type="text"], textarea.grow';
    case 'text':
    case 'markdown':
      return 'textarea:not(.json)';
    case 'enum':
    case 'reference':
      return 'select';
    case 'number':
      return 'input[inputmode="decimal"], input[inputmode="numeric"]';
    case 'boolean':
      return 'input[type="checkbox"]';
    case 'date':
      return 'input[type="date"], input[type="datetime-local"]';
    case 'image':
      return `.actions button[aria-label="${en.uploadImage}"]`;
    case 'json':
      return 'textarea.json';
    default:
      throw new Error(`${node.kind} is not a leaf`);
  }
}

/** The shown nodes the form does not draw: a container without its element, or a leaf without its control. */
function problemsOf(
  root: HTMLElement,
  shown: readonly Shown[],
  docKey: string,
): string[] {
  const containers = new Map<string, Element>();
  for (const el of root.querySelectorAll('[data-path]'))
    containers.set(el.getAttribute('data-path') ?? '', el);
  const fields = new Map<string, Element>();
  // The top-level `draft` is drawn as the heading's switch, not as a field of the form.
  for (const el of root.querySelectorAll(
    '.field[data-field-path], .visibility[data-field-path]',
  ))
    fields.set(el.getAttribute('data-field-path') ?? '', el);
  const problems: string[] = [];
  for (const { at, node } of shown) {
    const key = pathKeyOf(at);
    if (
      node.kind === 'group' ||
      node.kind === 'list' ||
      node.kind === 'union'
    ) {
      const tag = node.kind === 'group' ? 'DETAILS' : 'FIELDSET';
      const container = containers.get(key);
      // A group or a block in a list is a row; every other container is a group or a list, as before.
      const isRow = typeof at.at(-1) === 'number' && node.kind !== 'list';
      const drawn = isRow
        ? container?.classList.contains('list-row') === true
        : container?.tagName === tag;
      if (!drawn) problems.push(`${docKey} ${key}: no ${node.kind}`);
    } else {
      const isSwitch =
        key === pathKeyOf(['draft']) || key === pathKeyOf(['data', 'draft']);
      const control = fields
        .get(key)
        ?.querySelector(isSwitch ? 'button[role="switch"]' : controlOf(node));
      if (control === undefined || control === null)
        problems.push(`${docKey} ${key}: no ${node.kind} control`);
    }
  }
  return problems;
}

/** Whether the unknown key is drawn under "Other fields", as json, with its value. */
function unknownProblemsOf(
  root: HTMLElement,
  key: string,
  docKey: string,
): string[] {
  const others = [...root.querySelectorAll('fieldset')].find(
    (fieldset) =>
      fieldset.querySelector('legend')?.textContent === en.otherFields,
  );
  const field = [...root.querySelectorAll('.field[data-field-path]')].find(
    (el) => el.getAttribute('data-field-path') === key,
  );
  const text =
    others !== undefined && field !== undefined && others.contains(field)
      ? field.querySelector<HTMLTextAreaElement>('textarea.json')?.value
      : undefined;
  return text === JSON.stringify(UNKNOWN_VALUE)
    ? []
    : [`${docKey} ${key}: not under Other fields as json`];
}

describe('DocumentForm: every field of the sample documents', () => {
  it('draws a control, or the json fallback, for every field of every editable document, and opens the data documents typed', async () => {
    const documents = JSON.parse(
      await readFile(path.join(BUNDLE, 'documents.json'), 'utf8'),
    ) as DocumentRecord[];
    const schemas = JSON.parse(
      await readFile(path.join(BUNDLE, 'schema.json'), 'utf8'),
    ) as Record<string, CollectionEntry>;
    const collections = Object.entries(schemas).map(([name, entry]) => ({
      name,
      schema: entry.schema,
      readOnly: entry.readOnly,
    }));
    const problems: string[] = [];
    const kinds = new Set<string>();
    for (const doc of documents) {
      if (doc.editable === false) continue;
      const collection = doc.key.split('/')[0] ?? '';
      const entry = Object.hasOwn(schemas, collection)
        ? schemas[collection]
        : undefined;
      const isSchemaDocument = entry?.schema !== undefined;
      const markdown = isMarkdown(doc.format);
      const value: unknown = isSchemaDocument
        ? sampleValueOf(fieldTree({ document: doc, entry }), markdown)
        : JSON.parse(
            await readFile(path.join(DATA, path.basename(doc.file)), 'utf8'),
          );
      const data = dataOf(markdown, value);
      const tree = fieldTree({ document: doc, entry, value: data });
      const base: FieldSegments = markdown ? ['data'] : [];
      const shown: Shown[] = [
        ...shownFields(tree.fields, base, data),
        ...(tree.body === undefined ? [] : [{ at: ['body'], node: tree.body }]),
      ];
      for (const { node } of shown) kinds.add(node.kind);
      const root = await formOf(doc, collections, value);
      problems.push(...problemsOf(root, shown, doc.key));
      if (isSchemaDocument)
        problems.push(
          ...unknownProblemsOf(
            root,
            pathKeyOf([...base, UNKNOWN_KEY]),
            doc.key,
          ),
        );
      else if (root.querySelector('textarea.json') !== null)
        problems.push(`${doc.key}: a data document opens in the json fallback`);
    }
    expect(problems).toStrictEqual([]);
    expect([...kinds].sort()).toStrictEqual([
      'boolean',
      'date',
      'group',
      'image',
      'list',
      'markdown',
      'number',
      'reference',
      'string',
      'text',
      'union',
    ]);
  });
});
