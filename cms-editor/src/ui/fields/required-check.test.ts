import type { FieldNode, FieldTree } from 'cms-contract';
import { describe, expect, it } from 'vitest';
import { hasRequiredField } from './required-check.ts';

function text(key: string, required = true, hidden = false): FieldNode {
  return {
    kind: 'string',
    path: key,
    key,
    label: key,
    hidden,
    ...(required ? { required: true as const } : {}),
  };
}

function tree(fields: FieldNode[], body?: FieldNode): FieldTree {
  return body === undefined ? { fields } : { fields, body };
}

describe('hasRequiredField', () => {
  const group = (fields: FieldNode[], required = true): FieldNode => ({
    kind: 'group',
    path: 'g',
    key: 'g',
    label: 'g',
    hidden: false,
    fields,
    ...(required ? { required: true as const } : {}),
  });

  it('is true for a visible required field, and false for none, an optional one or a hidden one', () => {
    expect(hasRequiredField(tree([text('a')]))).toBe(true);
    expect(hasRequiredField(tree([text('a', false)]))).toBe(false);
    expect(hasRequiredField(tree([text('a', true, true)]))).toBe(false);
    expect(hasRequiredField(tree([]))).toBe(false);
  });

  it('is true for a required body, and false for an optional one', () => {
    expect(hasRequiredField(tree([], text('body')))).toBe(true);
    expect(hasRequiredField(tree([], text('body', false)))).toBe(false);
  });

  it('looks inside groups, list items and blocks, and counts none of their own headings', () => {
    expect(hasRequiredField(tree([group([text('a')])]))).toBe(true);
    expect(hasRequiredField(tree([group([text('a', false)])]))).toBe(false);
    expect(
      hasRequiredField(
        tree([
          {
            kind: 'list',
            path: 'l',
            key: 'l',
            label: 'l',
            hidden: false,
            required: true,
            item: text('i'),
          },
        ]),
      ),
    ).toBe(true);
    expect(
      hasRequiredField(
        tree([
          {
            kind: 'list',
            path: 'l',
            key: 'l',
            label: 'l',
            hidden: false,
            required: true,
            item: text('i', false),
          },
        ]),
      ),
    ).toBe(false);
    expect(
      hasRequiredField(
        tree([
          {
            kind: 'union',
            path: 'u',
            key: 'u',
            label: 'u',
            hidden: false,
            required: true,
            discriminator: 'type',
            branches: [
              { type: 'one', fields: [text('a', false)] },
              { type: 'two', fields: [text('b')] },
            ],
          },
        ]),
      ),
    ).toBe(true);
  });
});
