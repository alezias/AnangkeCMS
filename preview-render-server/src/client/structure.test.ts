import { describe, expect, it } from 'vitest';
import { blockSignature, structuralChange } from './structure.ts';

describe('structuralChange', () => {
  it.each([
    ['a title text edit', { title: 'Hello' }, { title: 'Hello world' }, false],
    ['a number edit', { price: 1 }, { price: 2 }, false],
    ['a boolean change', { enabled: false }, { enabled: true }, false],
    ['an enum change', { kind: 'a' }, { kind: 'b' }, false],
    ['an image change', { cover: '/a.png' }, { cover: '/b.png' }, false],
    [
      'a markdown body edit',
      { data: {}, body: 'One.' },
      { data: {}, body: 'Two.' },
      false,
    ],
    [
      'a list item value edit',
      { tags: ['a', 'b'] },
      { tags: ['a', 'c'] },
      false,
    ],
    [
      'a nested field edit',
      { blocks: [{ title: 'A' }] },
      { blocks: [{ title: 'B' }] },
      false,
    ],
    ['a list item added', { tags: ['a'] }, { tags: ['a', 'b'] }, true],
    ['a list item removed', { tags: ['a', 'b'] }, { tags: ['b'] }, true],
    ['a list item moved', { tags: ['a', 'b'] }, { tags: ['b', 'a'] }, true],
    [
      'a union block added',
      { blocks: [{ type: 'text', title: 'A' }] },
      {
        blocks: [
          { type: 'text', title: 'A' },
          { type: 'count', count: 1 },
        ],
      },
      true,
    ],
    [
      'a union block removed',
      {
        blocks: [
          { type: 'text', title: 'A' },
          { type: 'count', count: 1 },
        ],
      },
      { blocks: [{ type: 'count', count: 1 }] },
      true,
    ],
    [
      'a union block moved',
      {
        blocks: [
          { type: 'text', title: 'A' },
          { type: 'count', count: 1 },
        ],
      },
      {
        blocks: [
          { type: 'count', count: 1 },
          { type: 'text', title: 'A' },
        ],
      },
      true,
    ],
    ['a value becoming non-empty', { subtitle: '' }, { subtitle: 'Hi' }, true],
    ['a value becoming empty', { subtitle: 'Hi' }, { subtitle: '' }, true],
    ['a field added with a value', {}, { subtitle: 'Hi' }, true],
    ['a field added with an empty value', {}, { subtitle: '' }, true],
    ['a field removed', { subtitle: 'Hi' }, {}, true],
    [
      'a body edit',
      { data: {}, body: 'Old' },
      { data: {}, body: 'New' },
      false,
    ],
    [
      'a body becoming non-empty',
      { data: {}, body: '' },
      { data: {}, body: 'Hi' },
      true,
    ],
    ['a nullable field cleared', { subtitle: 'Hi' }, { subtitle: null }, true],
  ])('%s', (_label, before, after, expected) => {
    expect(structuralChange(before, after)).toBe(expected);
  });
});

describe('blockSignature', () => {
  it('keeps the signature when typing inside one paragraph', () => {
    expect(blockSignature('A paragraph.')).toBe('paragraph');
    expect(blockSignature('A paragraph with twenty more characters.')).toBe(
      'paragraph',
    );
  });

  it('changes when a paragraph, heading, list or quote is added', () => {
    expect(blockSignature('One.\n\nTwo.')).not.toBe(blockSignature('One.'));
    expect(blockSignature('One.\n\n## Heading')).not.toBe(
      blockSignature('One.'),
    );
    expect(blockSignature('One.\n\n- item')).not.toBe(blockSignature('One.'));
    expect(blockSignature('One.\n\n> quote')).not.toBe(blockSignature('One.'));
  });

  it('keeps the signature across a paragraph edit and changes it for a second paragraph', () => {
    expect(blockSignature('One paragraph.')).toBe('paragraph');
    expect(blockSignature('One paragraph, edited.')).toBe('paragraph');
    expect(blockSignature('One paragraph.\n\nSecond.')).toBe(
      'paragraph|paragraph',
    );
    expect(blockSignature('One paragraph.\n\n# Heading')).toBe(
      'paragraph|heading:1',
    );
  });

  it('distinguishes heading levels and ordered and unordered lists', () => {
    expect(blockSignature('# Title')).toBe('heading:1');
    expect(blockSignature('### Title')).toBe('heading:3');
    expect(blockSignature('1. item')).toBe('ordered-list');
    expect(blockSignature('- item')).toBe('unordered-list');
  });

  it('counts a fence as one block and skips its content', () => {
    const source = 'Before.\n\n```js\n## not a heading\n- not a list\n```';
    expect(blockSignature(source)).toBe('paragraph|fence');
    expect(blockSignature('```js\nconst a = 1;\n```')).toBe('fence');
  });

  it('counts tables, html and JSX lines and skips MDX imports and indented code', () => {
    expect(blockSignature('| a | b |\n| --- | --- |')).toBe('table|table');
    expect(blockSignature('<div>html</div>')).toBe('html');
    expect(blockSignature('<Card />')).toBe('html');
    expect(
      blockSignature("import X from './X'\n\n    indented code\n\nText."),
    ).toBe('paragraph');
  });
});
