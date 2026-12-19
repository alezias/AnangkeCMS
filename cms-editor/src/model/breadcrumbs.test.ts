// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { fieldCrumbsOf, focusedPathOf, hiddenDepthOf } from './breadcrumbs.ts';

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
