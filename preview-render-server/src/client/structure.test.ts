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
      'a field added to a non-empty object',
      { title: 'A' },
      { title: 'A', subtitle: 'B' },
      true,
    ],
    [
      'a field removed from a non-empty object',
      { title: 'A', subtitle: 'B' },
      { title: 'A' },
      true,
    ],
    ['a boolean to an empty value', { a: false }, { a: '' }, true],
    ['a number to an empty value', { a: 1 }, { a: '' }, true],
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
    ['identical arrays', ['a', 'b'], ['a', 'b'], false],
    ['identical empty arrays', [], [], false],
    ['moved array from unsorted to sorted', ['b', 'a'], ['a', 'b'], true],
    [
      'moved array with one item in place',
      ['a', 'b', 'c'],
      ['a', 'c', 'b'],
      true,
    ],
    ['moved arrays of arrays', [['a'], ['b']], [['b'], ['a']], true],
    [
      'moved nested arrays with object key order changed',
      [[{ a: 1, b: 2 }], [{ c: 3 }]],
      [[{ c: 3 }], [{ b: 2, a: 1 }]],
      true,
    ],
    [
      'moved nested arrays with value edits and object key order changed',
      [[{ a: 1, b: 2 }], [{ a: 2, b: 3 }]],
      [[{ b: 3, a: 2 }], [{ b: 2, a: 1 }]],
      true,
    ],
    [
      'moved arrays with same-length numbers that join alike',
      [
        [1, 23],
        [12, 3],
      ],
      [
        [12, 3],
        [1, 23],
      ],
      true,
    ],
    [
      'moved primitives including null',
      [null, false, true],
      [false, true, null],
      true,
    ],
    [
      'swapped undefined and null list items',
      [undefined, null],
      [null, undefined],
      false,
    ],
    [
      'reordered objects with different key order',
      [{ a: 1, b: 2 }, { c: 3 }],
      [{ b: 2, a: 1 }, { c: 3 }],
      false,
    ],
    [
      'moved objects with key order changed',
      [
        { a: '1', b: 'x' },
        { a: '2', b: 'y' },
      ],
      [
        { b: 'y', a: '2' },
        { b: 'x', a: '1' },
      ],
      true,
    ],
    [
      'nested structural change inside a same-length list',
      [{ tags: [] }],
      [{ tags: ['x'] }],
      true,
    ],
    [
      'one item value edit and one item structural change',
      [{ title: 'A', tags: [] }],
      [{ title: 'B', tags: ['x'] }],
      true,
    ],
    [
      'a non-structural first item and a structural second item',
      [
        { title: 'A', tags: [] },
        { title: 'B', tags: [] },
      ],
      [
        { title: 'C', tags: [] },
        { title: 'B', tags: ['x'] },
      ],
      true,
    ],
    ['empty array to empty object', [], {}, false],
    ['empty array to non-empty string', [], 'x', true],
    ['non-empty array to empty string', ['a'], '', true],
    ['empty array to object value', { a: [] }, { a: {} }, false],
    ['empty array to non-empty value', { a: [] }, { a: 'x' }, true],
    ['non-empty array to empty string', { a: ['a'] }, { a: '' }, true],
    ['null to empty string', { a: null }, { a: '' }, false],
    ['empty object to array', { a: {} }, { a: [] }, false],
    ['empty object to non-empty object', { a: {} }, { a: { b: 1 } }, true],
    ['non-empty object to empty object', { a: { b: 1 } }, { a: {} }, true],
    ['boolean value edit', { a: true }, { a: false }, false],
    ['enum value edit', { a: 'a' }, { a: 'b' }, false],
    ['image path edit', { a: '/a.png' }, { a: '/b.png' }, false],
  ])('%s', (_label, before, after, expected) => {
    expect(structuralChange(before, after)).toBe(expected);
  });

  it('keeps canonical equality independent of object pair separators', () => {
    const first = { 'a,b': 'x"y', z: [1, 2] };
    const second = { z: [1, 2], 'a,b': 'x"y' };
    expect(structuralChange([first], [second])).toBe(false);
    expect(
      structuralChange(
        [{ 'a,b': '1' }, { z: '2' }],
        [{ z: '2' }, { 'a,b': '1' }],
      ),
    ).toBe(true);
    expect(
      structuralChange(
        [{ 'a,b': '1' }, { z: '2' }],
        [{ 'a,b': '1' }, { y: '2' }],
      ),
    ).toBe(true);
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

  it.each([
    ['plain text', 'Plain text.', 'paragraph'],
    ['a paragraph containing a dash', 'Word - item', 'paragraph'],
    [
      'a paragraph containing an inline heading',
      'Text ## Heading',
      'paragraph',
    ],
    ['a heading without a space', '#Heading', 'paragraph'],
    ['a paragraph containing an inline list', 'text - item', 'paragraph'],
    ['a line with brackets that is not a task', 'a [ ] not task', 'paragraph'],
    ['an inline task marker is not a task', 'text - [ ] task', 'paragraph'],
    [
      'a task-like line without a space after the bullet',
      '-x[ ] not a task',
      'paragraph',
    ],
    ['a word with a period is not an ordered list', 'word. item', 'paragraph'],
    ['digits and a letter are not an ordered list', '1x item', 'paragraph'],
    ['a trailing-pipe paragraph that is not a table', 'a | b |', 'paragraph'],
    ['a line ending with a quote mark', 'quote >', 'paragraph'],
    ['an important word is not an import', 'important words', 'paragraph'],
    ['an inline import is not skipped', 'text import here', 'paragraph'],
    [
      'paragraphs around a fence without blank lines',
      'Before\n```\ncode\n```\nAfter',
      'paragraph|fence|paragraph',
    ],
    [
      'paragraphs around an html line',
      'Before\n<div>x</div>\nAfter',
      'paragraph|html|paragraph',
    ],
    [
      'paragraphs around a table',
      'Before\n| a |\nAfter',
      'paragraph|table|paragraph',
    ],
    [
      'paragraphs around indented code',
      'Before\n    code\nAfter',
      'paragraph|paragraph',
    ],
    [
      'paragraphs around tab-indented code',
      'Before\n\tcode\nAfter',
      'paragraph|paragraph',
    ],
    [
      'paragraphs around a heading',
      'Before\n# Heading\nAfter',
      'paragraph|heading:1|paragraph',
    ],
    [
      'paragraphs around a quote',
      'Before\n> quote\nAfter',
      'paragraph|quote|paragraph',
    ],
    [
      'paragraphs around a list',
      'Before\n- item\nAfter',
      'paragraph|unordered-list|paragraph',
    ],
    ['indented heading', '  ## Heading', 'heading:2'],
    ['indented quote', '  > quote', 'quote'],
    ['indented table', '  | a |', 'table'],
    [
      'whitespace-only line splits paragraphs',
      'One.\n   \nTwo.',
      'paragraph|paragraph',
    ],
    ['mid-paragraph spaces are not indented code', 'a    b', 'paragraph'],
    ['one leading space is not indented code', ' One space', 'paragraph'],
    [
      'heading levels',
      '# One\n## Two\n### Three',
      'heading:1|heading:2|heading:3',
    ],
    [
      'ordered lists with dot and paren',
      '1. one\n2) two\n10. ten',
      'ordered-list|ordered-list|ordered-list',
    ],
    [
      'unordered lists with dash, star and plus',
      '- one\n* two\n+ three',
      'unordered-list|unordered-list|unordered-list',
    ],
    [
      'task lines are unordered lists',
      '- [ ] one\n* [x] two\n+ [X] three',
      'unordered-list|unordered-list|unordered-list',
    ],
    ['tilde fence', '~~~\ncode\n~~~', 'fence'],
    ['indented fence', '  ```\ncode\n  ```', 'fence'],
    [
      'indented fence followed by text',
      '  ```\ncode\n  ```\nAfter',
      'fence|paragraph',
    ],
    ['fence markers mid-text', 'Text ``` here', 'paragraph'],
    ['single backtick is not a fence', '` code', 'paragraph'],
    ['single tilde is not a fence', '~ note', 'paragraph'],
    [
      'an ordered marker inside a bullet stays unordered',
      '- 1. item',
      'unordered-list',
    ],
    ['multiple spaces in an unordered list', '-  item', 'unordered-list'],
    ['multiple spaces in an ordered list', '1.  item', 'ordered-list'],
    ['four-backtick fence', '````\ncode\n````', 'fence'],
    [
      'shorter closing fence stays open',
      '````\ncode\n```\nstill\n````\nAfter',
      'fence|paragraph',
    ],
    [
      'different closing fence stays open',
      '```\ncode\n~~~\nstill\n```\nAfter',
      'fence|paragraph',
    ],
    [
      'fence content with a backtick does not close',
      '```\ncode ` here\nmore\n```\nAfter',
      'fence|paragraph',
    ],
    [
      'closing fence with surrounding whitespace',
      '```\ncode\n  ```  \nAfter',
      'fence|paragraph',
    ],
    [
      'unclosed fence skips following content',
      '```\ncode\n# not a heading',
      'fence',
    ],
    ['export line is skipped', 'export const x = 1', ''],
  ])('block signature of %s', (_label, source, expected) => {
    expect(blockSignature(source)).toBe(expected);
  });
});
