// @vitest-environment happy-dom
import { type FieldNode, fieldTree } from 'cms-contract';
import { describe, expect, it } from 'vitest';
import {
  fieldCrumbsOf,
  focusedPathOf,
  hiddenDepthOf,
  stepLabelsOf,
} from './breadcrumbs.ts';

const item = {
  item: (position: number) => `Item ${position}`,
  emptyName: '(empty name)',
};

describe('fieldCrumbsOf', () => {
  it('has no step for no path', () => {
    expect(fieldCrumbsOf([], item)).toStrictEqual([]);
  });

  it('labels a key as itself and a list position as a 1-based item, each with its path so far', () => {
    expect(fieldCrumbsOf(['blocks', 0, 'meta', 'title'], item)).toStrictEqual([
      { label: 'blocks', path: ['blocks'] },
      { label: 'Item 1', path: ['blocks', 0] },
      { label: 'meta', path: ['blocks', 0, 'meta'] },
      { label: 'title', path: ['blocks', 0, 'meta', 'title'] },
    ]);
  });

  it('gives a field whose key is the empty text a name', () => {
    expect(
      fieldCrumbsOf(['', 'a'], item).map((crumb) => crumb.label),
    ).toStrictEqual(['(empty name)', 'a']);
  });

  it('keeps keys that look like numbers, or like prototype members, as keys', () => {
    expect(
      fieldCrumbsOf(['0', '__proto__', 'constructor'], item).map(
        (crumb) => crumb.label,
      ),
    ).toStrictEqual(['0', '__proto__', 'constructor']);
  });
});

describe('fieldCrumbsOf with hidden steps', () => {
  it('leaves out the first segments it is told to hide, and keeps the whole path in each step', () => {
    expect(fieldCrumbsOf(['data', 'hero', 'title'], item, 1)).toStrictEqual([
      { label: 'hero', path: ['data', 'hero'] },
      { label: 'title', path: ['data', 'hero', 'title'] },
    ]);
  });

  it('has no step when the path is only the hidden part', () => {
    expect(fieldCrumbsOf(['data'], item, 1)).toStrictEqual([]);
  });

  it('hides nothing by default', () => {
    expect(fieldCrumbsOf(['data', 'a'], item)).toHaveLength(2);
  });
});

describe('hiddenDepthOf', () => {
  it.each([
    ['md', ['data', 'title'], 1],
    ['mdx', ['data'], 1],
    ['md', ['title'], 0],
    ['md', [], 0],
    ['json', ['data', 'title'], 0],
    ['yaml', ['data'], 0],
  ] as const)(
    'for a %s document at %j hides %i step(s)',
    (format, path, expected) => {
      expect(hiddenDepthOf(format, path)).toBe(expected);
    },
  );
});

describe('focusedPathOf', () => {
  function markup(html: string): Element {
    const root = document.createElement('div');
    root.innerHTML = html;
    const target = root.querySelector('#target');
    if (target === null) throw new Error('no target');
    return target;
  }

  it('reads the path of the field around the control', () => {
    const target = markup(
      '<div data-path=\'["a"]\'><div data-field-path=\'["a",1,"b"]\'><input id="target"></div></div>',
    );
    expect(focusedPathOf(target)).toStrictEqual(['a', 1, 'b']);
  });

  it('reads the container around a button of a list or a summary of a group', () => {
    expect(
      focusedPathOf(
        markup(
          '<fieldset data-path=\'["list"]\'><button id="target"></button></fieldset>',
        ),
      ),
    ).toStrictEqual(['list']);
  });

  it('reads the path of a json stand-in', () => {
    expect(
      focusedPathOf(
        markup(
          '<div data-json-path=\'["x","y"]\'><textarea id="target"></textarea></div>',
        ),
      ),
    ).toStrictEqual(['x', 'y']);
  });

  it('gives the empty path to a control in no field, and to a marker that is not a path', () => {
    expect(
      focusedPathOf(markup('<textarea id="target"></textarea>')),
    ).toStrictEqual([]);
    for (const bad of ['nope', '{"a":1}', '[true]', '[["a"]]'])
      expect(
        focusedPathOf(
          markup(`<div data-field-path='${bad}'><input id="target"></div>`),
        ),
      ).toStrictEqual([]);
  });

  it.each([
    ['a button', '<button id="target"></button>'],
    [
      'a button with an icon in it',
      '<button><span id="target"></span></button>',
    ],
    ['a link', '<a id="target" href="#">x</a>'],
    ['a summary', '<details><summary id="target">x</summary></details>'],
  ])(
    'gives no path to %s in no field: the line keeps the path it had',
    (_name, html) => {
      expect(focusedPathOf(markup(html))).toBeUndefined();
    },
  );

  it('still reads a marked path for a button inside a field, and the empty path for a text control in no field', () => {
    expect(
      focusedPathOf(
        markup(
          '<div data-field-path=\'["a"]\'><button id="target"></button></div>',
        ),
      ),
    ).toStrictEqual(['a']);
    expect(focusedPathOf(markup('<input id="target">'))).toStrictEqual([]);
  });
});

describe('fieldCrumbsOf with the labels of the fields', () => {
  it('shows the label of a step that has one, and keeps the position and the empty name as they are', () => {
    expect(
      fieldCrumbsOf(['a', 0, '', 'b'], item, 0, [
        'Alpha',
        undefined,
        undefined,
        'Beta',
      ]),
    ).toStrictEqual([
      { label: 'Alpha', path: ['a'] },
      { label: 'Item 1', path: ['a', 0] },
      { label: '(empty name)', path: ['a', 0, ''] },
      { label: 'Beta', path: ['a', 0, '', 'b'] },
    ]);
  });

  it('shows the key of a step that has no label, and counts the hidden steps out of the labels', () => {
    expect(
      fieldCrumbsOf(['data', 'title', 'x'], item, 1, ['Title']),
    ).toStrictEqual([
      { label: 'Title', path: ['data', 'title'] },
      { label: 'x', path: ['data', 'title', 'x'] },
    ]);
  });
});

const SCHEMA = {
  type: 'object',
  properties: {
    title: { type: 'string' },
    metadata: {
      type: 'object',
      properties: {
        openGraph: {
          type: 'object',
          properties: { image: { type: 'string', title: 'Picture' } },
        },
      },
    },
    variants: {
      type: 'array',
      items: {
        oneOf: [
          {
            type: 'object',
            required: ['type'],
            properties: {
              type: { const: 'feature' },
              price: {
                type: 'object',
                properties: { amount: { type: 'number' } },
              },
            },
          },
        ],
        cmsDiscriminator: 'type',
      },
    },
  },
};

/** The fields of the tree of a JSON document with `SCHEMA` and this value. */
function fieldsOf(value: unknown): readonly FieldNode[] {
  return fieldTree({
    document: { format: 'json' },
    entry: { schema: SCHEMA },
    value,
  }).fields;
}

const VALUE = {
  title: 'T',
  metadata: { openGraph: { image: 'i' } },
  variants: [{ type: 'feature', price: { amount: 3 } }],
};

describe('stepLabelsOf', () => {
  it('has no label for no path', () => {
    expect(stepLabelsOf(fieldsOf(VALUE), [], VALUE)).toStrictEqual([]);
  });

  it('labels each key with its field label, a list position with none, and reads a block fields from its own branch', () => {
    expect(
      stepLabelsOf(fieldsOf(VALUE), ['metadata', 'openGraph', 'image'], VALUE),
    ).toStrictEqual(['Metadata', 'Open graph', 'Picture']);
    expect(
      stepLabelsOf(fieldsOf(VALUE), ['variants', 0, 'price', 'amount'], VALUE),
    ).toStrictEqual(['Variants', undefined, 'Price', 'Amount']);
  });

  it('gives no label to a key the tree does not hold, nor to any step after it', () => {
    expect(
      stepLabelsOf(fieldsOf(VALUE), ['missing', 'title'], VALUE),
    ).toStrictEqual([undefined, undefined]);
    expect(
      stepLabelsOf(fieldsOf(VALUE), ['title', 'x', 'y'], VALUE),
    ).toStrictEqual(['Title', undefined, undefined]);
  });

  it('gives no label to a position that the path does not name a list for', () => {
    expect(stepLabelsOf(fieldsOf(VALUE), ['title', 0], VALUE)).toStrictEqual([
      'Title',
      undefined,
    ]);
  });

  it('labels a key that two block types share with the label of the block at that position', () => {
    const block = (type: string, title: string) => ({
      type: 'object',
      required: ['type'],
      properties: {
        type: { const: type },
        title: { type: 'string', title },
      },
    });
    const data = {
      blocks: [{ type: 'faq' }, { type: 'hero' }, { type: 'gone' }],
    };
    const { fields } = fieldTree({
      document: { format: 'json' },
      entry: {
        schema: {
          type: 'object',
          properties: {
            blocks: {
              type: 'array',
              items: {
                oneOf: [block('hero', 'Heading'), block('faq', 'Question')],
                cmsDiscriminator: 'type',
              },
            },
          },
        },
      },
      value: data,
    });
    const labelAt = (position: number) =>
      stepLabelsOf(fields, ['blocks', position, 'title'], data)[2];
    expect([labelAt(0), labelAt(1), labelAt(2)]).toStrictEqual([
      'Question',
      'Heading',
      undefined,
    ]);
  });
});
