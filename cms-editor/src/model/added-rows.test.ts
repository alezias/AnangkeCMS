import { fieldTree } from 'cms-contract';
import { describe, expect, it } from 'vitest';
import { addedRowsOf } from './added-rows.ts';

function treeOf() {
  const text = { type: 'string' };
  const part = {
    type: 'object',
    properties: {
      name: text,
      notes: { type: 'array', items: text },
      parts: {
        type: 'array',
        items: {
          type: 'object',
          properties: { label: text },
          required: ['label'],
        },
      },
    },
    required: ['name'],
  };
  const block = {
    type: 'object',
    properties: {
      type: { type: 'string', const: 'steps' },
      steps: { type: 'array', minItems: 2, items: part },
    },
    required: ['type', 'steps'],
  };
  return fieldTree({
    document: { format: 'json' },
    entry: {
      schema: {
        type: 'object',
        properties: {
          title: text,
          seo: {
            type: 'object',
            properties: { links: { type: 'array', items: part } },
          },
          words: { type: 'array', items: text },
          grid: { type: 'array', items: { type: 'array', items: part } },
          blocks: {
            type: 'array',
            items: { cmsDiscriminator: 'type', oneOf: [block] },
          },
        },
        required: ['title'],
      },
    },
  });
}

/** Each row as its path, its place, what it misses and whether it has no tag. */
function rowsOf(value: unknown, saved: unknown) {
  return addedRowsOf(treeOf().fields, value, saved, []).map((row) => [
    row.at.join('.'),
    row.position,
    row.missing,
    row.plain,
  ]);
}

describe('the rows added since the last save', () => {
  it('are the ones the saved lists lack, each with what it still misses', () => {
    const old = { name: 'Old' };
    expect(
      rowsOf(
        {
          seo: { links: [old, { name: '' }, { name: 'New' }] },
          words: ['a', ''],
        },
        { seo: { links: [old] }, words: ['a'] },
      ),
    ).toStrictEqual([
      ['seo.links.1', 2, 1, false],
      ['seo.links.2', 3, 0, false],
      // A row of one value has no tag of its own.
      ['words.1', 2, 0, true],
    ]);
  });

  it('are found at any depth, and marked as inside an added one', () => {
    const step = { name: 'One', parts: [] };
    const saved = { blocks: [{ type: 'steps', steps: [step] }] };
    expect(
      rowsOf(
        {
          blocks: [
            {
              type: 'steps',
              steps: [{ name: 'One', parts: [{ label: '' }] }],
            },
            { type: 'steps', steps: [{ name: '', parts: [{ label: '' }] }] },
          ],
        },
        saved,
      ),
    ).toStrictEqual([
      ['blocks.0.steps.0.parts.0', 1, 1, false],
      // Its steps list is one short, and each step's two fields.
      ['blocks.1', 2, 3, false],
      ['blocks.1.steps.0', 1, 2, true],
      ['blocks.1.steps.0.parts.0', 1, 1, true],
    ]);
  });

  it('are found in a list of lists', () => {
    expect(rowsOf({ grid: [[{ name: 'N' }]] }, { grid: [[]] })).toStrictEqual([
      ['grid.0.0', 1, 0, false],
    ]);
  });

  it('are all inside something added in a new document', () => {
    expect(rowsOf({ seo: { links: [{ name: '' }] } }, undefined)).toStrictEqual(
      [['seo.links.0', 1, 1, true]],
    );
  });

  it('keeps the path it is given in front', () => {
    expect(
      addedRowsOf(treeOf().fields, { seo: { links: [{ name: 'N' }] } }, {}, [
        'data',
      ]).map((row) => row.at),
    ).toStrictEqual([['data', 'seo', 'links', 0]]);
  });
});

describe('a row added after one was removed', () => {
  it('is added, with what it misses and its tag, though it starts with the value the removed one had', () => {
    const text = { type: 'string' };
    const card = {
      type: 'object',
      properties: {
        name: text,
        tone: { ...text, enum: ['dark', 'light'] },
      },
      required: ['name', 'tone'],
    };
    const { fields } = fieldTree({
      document: { format: 'json' },
      entry: {
        schema: {
          type: 'object',
          properties: { cards: { type: 'array', items: card } },
        },
      },
    });
    const saved = {
      cards: [
        { name: 'A', tone: 'dark' },
        { name: 'B', tone: 'dark' },
      ],
    };
    const value = { cards: [saved.cards[1], { name: '', tone: 'dark' }] };
    expect(addedRowsOf(fields, value, saved, [])).toMatchObject([
      { at: ['cards', 1], missing: 1, plain: false },
    ]);
  });
});

describe('a document edited as one json field', () => {
  it('has no added rows, though the whole file is a list', () => {
    const { fields } = fieldTree({
      document: { format: 'json' },
      entry: { schema: { type: 'array', items: { type: 'string' } } },
      value: ['a', 'b'],
    });
    expect(fields.map((field) => field.key)).toStrictEqual([undefined]);
    expect(addedRowsOf(fields, ['a', 'b'], ['a'], [])).toStrictEqual([]);
  });
});
