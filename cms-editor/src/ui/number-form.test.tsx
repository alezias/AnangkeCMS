// @vitest-environment happy-dom
// Numbers as they are typed, and cleared optional fields, through the form and the draft.
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, describe, expect, it } from 'vitest';
import type { FetchLike } from '../api/api.ts';
import { createDocumentSession } from '../model/document-session.ts';
import { createDraftStore } from '../model/draft-store.ts';
import { en } from '../strings/en.ts';
import { DocumentForm } from './document-form.tsx';
import type { FieldServices } from './fields/field-props.ts';

const KEY = 'blog/a';
const mounted: HTMLElement[] = [];

const failure = {
  ok: false as const,
  failure: { kind: 'network' as const, status: 0, text: 'no server' },
};
const services: FieldServices = {
  uploadImage: () => Promise.resolve(failure),
  listPublicImages: () => Promise.resolve(failure),
  listCollection: () => Promise.resolve(failure),
};

/** The form of one JSON document with these fields. */
async function formOf(
  value: Record<string, unknown>,
  properties: Record<string, unknown>,
  required: readonly string[] = [],
) {
  const fetchImpl: FetchLike = async (url) =>
    url === '/api/schema'
      ? Response.json({
          collections: [
            { name: 'blog', schema: { type: 'object', required, properties } },
          ],
        })
      : Response.json({
          key: KEY,
          format: 'json',
          editable: true,
          revision: 'r1',
          buildTime: false,
          value,
        });
  const store = createDraftStore();
  const session = createDocumentSession({
    fetchImpl,
    store,
    changed: () => undefined,
  });
  await session.open(KEY);
  const root = document.createElement('div');
  mounted.push(root);
  document.body.append(root);
  await act(() => {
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
  });
  const draft = () => session.value.value as Record<string, unknown>;
  return { root, store, draft };
}

function boxesOf(root: HTMLElement): HTMLInputElement[] {
  return [
    ...root.querySelectorAll<HTMLInputElement>('input:not([type=checkbox])'),
  ];
}

function boxOf(root: HTMLElement, index = 0): HTMLInputElement {
  const box = boxesOf(root)[index];
  if (box === undefined) throw new Error(`no box ${index}`);
  return box;
}

async function type(box: HTMLInputElement, text: string): Promise<void> {
  await act(() => {
    box.value = text;
    box.dispatchEvent(new Event('input'));
  });
}

afterEach(async () => {
  for (const root of mounted.splice(0)) {
    await act(() => {
      render(null, root);
    });
    root.remove();
  }
});

describe('a cleared field', () => {
  it.each<[string, Record<string, unknown>]>([
    ['a number', { type: 'number' }],
    ['a number with a default', { type: 'number', default: 3 }],
    ['a text', { type: 'string' }],
    ['a link with a default', { type: 'string', format: 'uri', default: '' }],
  ])('takes the key of %s out', async (_name, schema) => {
    const value = { x: schema.type === 'string' ? 'a' : 5, y: 1 };
    const { root, draft } = await formOf(value, { x: schema });
    await type(boxOf(root), '');
    expect(Object.hasOwn(draft(), 'x')).toBe(false);
  });

  it.each<[string, Record<string, unknown>, readonly string[], unknown]>([
    ['a required number', { type: 'number' }, ['x'], ''],
    ['a text with a default', { type: 'string', default: 'a' }, [], ''],
    [
      'a nullable number',
      { anyOf: [{ type: 'number' }, { type: 'null' }] },
      [],
      null,
    ],
  ])('keeps the key of %s', async (_name, schema, required, written) => {
    const { root, draft } = await formOf({}, { x: schema }, required);
    await type(boxOf(root), '1');
    await type(boxOf(root), '');
    expect(draft().x).toBe(written);
  });

  it('leaves a document that was saved with the empty text unchanged', async () => {
    const { root, store, draft } = await formOf(
      { x: '' },
      { x: { type: 'string' } },
    );
    await type(boxOf(root), 'a');
    await type(boxOf(root), '');
    expect(draft()).toStrictEqual({ x: '' });
    expect(store.dirtyKeys()).toEqual([]);
  });

  it('takes out a group the edit created when its only field is cleared', async () => {
    const { root, store, draft } = await formOf(
      {},
      { g: { type: 'object', properties: { x: { type: 'number' } } } },
    );
    await type(boxOf(root), '4');
    await type(boxOf(root), '');
    expect(draft()).toStrictEqual({});
    expect(store.dirtyKeys()).toEqual([]);
  });

  it('keeps the place of a list item', async () => {
    const { root, draft } = await formOf(
      { x: [1, 2] },
      { x: { type: 'array', items: { type: 'number' } } },
    );
    await type(boxOf(root), '');
    expect(draft().x).toStrictEqual(['', 2]);
  });
});

describe('a number held in the form', () => {
  const LIST = { x: { type: 'array', items: { type: 'number' } } };

  it('is kept by the draft store until a choice is made, with the draft unchanged', async () => {
    const { root, store, draft } = await formOf(
      { x: 5 },
      { x: { type: 'number' } },
    );
    await type(boxOf(root), '1.250');
    expect(draft().x).toBe(5);
    expect(store.heldTexts(KEY)).toEqual([{ path: ['x'], text: '1.250' }]);
    await act(() => {
      root.querySelector<HTMLButtonElement>('button.number-choice')?.click();
    });
    expect(draft().x).toBe(1250);
    expect(boxOf(root).value).toBe('1250');
    expect(store.heldTexts(KEY)).toEqual([]);
  });

  it('stops an arrow key at the maximum of the schema, and lets typing pass it', async () => {
    const { root, draft } = await formOf(
      { x: 9 },
      { x: { type: 'number', maximum: 10 } },
    );
    const press = () =>
      act(() => {
        boxOf(root).dispatchEvent(
          new KeyboardEvent('keydown', { key: 'ArrowUp' }),
        );
      });
    await press();
    await press();
    expect(draft().x).toBe(10);
    await type(boxOf(root), '12');
    expect(draft().x).toBe(12);
  });

  it('asks nothing of a whole number', async () => {
    const { root, draft } = await formOf({ x: 5 }, { x: { type: 'integer' } });
    await type(boxOf(root), '1.250');
    expect(draft().x).toBe(1250);
  });

  it('moves with its row, and is still held at the new place', async () => {
    const { root, store } = await formOf({ x: [1, 2] }, LIST);
    await type(boxOf(root), 'abc');
    await act(() => {
      root
        .querySelector<HTMLButtonElement>(
          'button[aria-label="Move item 1 down"]',
        )
        ?.click();
    });
    expect(boxesOf(root).map((box) => box.value)).toEqual(['2', 'abc']);
    expect(store.heldTexts(KEY)).toEqual([{ path: ['x', 1], text: 'abc' }]);
  });
});
