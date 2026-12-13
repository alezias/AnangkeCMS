// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest';
import type { RevealRequest } from '../model/expand-state.ts';
import { targetOf } from './reveal-target.ts';

const roots: HTMLElement[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) root.remove();
});

/** A form made of this markup, on the page. */
function formOf(html: string): HTMLElement {
  const root = document.createElement('section');
  root.innerHTML = html;
  document.body.append(root);
  roots.push(root);
  return root;
}

const field = (...path: (string | number)[]): RevealRequest => ({
  kind: 'field',
  path,
});
const BODY: RevealRequest = { kind: 'body' };

/** The element with this id in the root. */
function el(root: HTMLElement, id: string): HTMLElement {
  const found = root.querySelector<HTMLElement>(`[id="${id}"]`);
  if (found === null) throw new Error(`no #${id}`);
  return found;
}

describe('the body', () => {
  it('is its own control, whatever the fields hold', () => {
    const root = formOf(
      '<input id="field-%23body"><textarea id="body-field"></textarea>',
    );
    const target = targetOf(root, BODY);
    expect(target?.scrollTo).toBe(el(root, 'body-field'));
    expect(target?.focusOn).toBe(el(root, 'body-field'));
  });

  it('is nothing when the form has no body', () => {
    expect(targetOf(formOf('<input id="field-x">'), BODY)).toBeUndefined();
  });

  it('is scrolled to but not focused when it is disabled and has no group', () => {
    const root = formOf('<textarea id="body-field" disabled></textarea>');
    const target = targetOf(root, BODY);
    expect(target?.scrollTo).toBe(el(root, 'body-field'));
    expect(target?.focusOn).toBeUndefined();
  });

  it('is looked up in the form it was asked of, not in the page', () => {
    formOf('<textarea id="body-field"></textarea>');
    expect(targetOf(formOf('<p></p>'), BODY)).toBeUndefined();
  });
});

describe('a field with its own control', () => {
  it('is found by the id of its path, in its own form', () => {
    formOf('<input id="field-a-b">');
    const root = formOf('<input id="field-a"><input id="field-a-b">');
    const target = targetOf(root, field('a', 'b'));
    expect(target?.scrollTo).toBe(el(root, 'field-a-b'));
    expect(target?.focusOn).toBe(el(root, 'field-a-b'));
  });

  it('is found with a number in its path as a row', () => {
    const root = formOf('<input id="field-l-2-x">');
    expect(targetOf(root, field('l', 2, 'x'))?.focusOn).toBe(
      el(root, 'field-l-2-x'),
    );
  });

  it('is nothing when no control, container or json text stands for it', () => {
    expect(
      targetOf(formOf('<input id="field-a">'), field('b')),
    ).toBeUndefined();
  });

  it('takes the first control of its group when it is disabled', () => {
    const root = formOf(
      `<details data-path='["g"]' open><summary>G</summary>
        <input id="field-g-a" disabled><input id="field-g-b"><input id="field-g-c"></details>`,
    );
    const target = targetOf(root, field('g', 'a'));
    expect(target?.scrollTo).toBe(el(root, 'field-g-a'));
    expect(target?.focusOn).toBe(el(root, 'field-g-b'));
  });

  it('takes the summary of its group when everything there is disabled', () => {
    const root = formOf(
      `<details data-path='["g"]' open><summary>G</summary><input id="field-g-a" disabled></details>`,
    );
    const target = targetOf(root, field('g', 'a'));
    expect(target?.scrollTo).toBe(el(root, 'field-g-a'));
    expect(target?.focusOn).toBe(root.querySelector('summary'));
  });

  it('is scrolled to but not focused when it is disabled and has no group', () => {
    const root = formOf('<input id="field-a" disabled>');
    const target = targetOf(root, field('a'));
    expect(target?.scrollTo).toBe(el(root, 'field-a'));
    expect(target?.focusOn).toBeUndefined();
  });

  it('counts as disabled inside a disabled fieldset', () => {
    const root = formOf(
      `<fieldset disabled data-path='["l"]'><legend>L</legend><input id="field-l-0"></fieldset>`,
    );
    const target = targetOf(root, field('l', 0));
    expect(target?.scrollTo).toBe(el(root, 'field-l-0'));
    expect(target?.focusOn).toBe(root.querySelector('legend'));
  });

  it('counts as out of reach inside a group that is closed', () => {
    const root = formOf(
      `<details data-path='["g"]'><summary>G</summary><input id="field-g-a"></details>`,
    );
    const target = targetOf(root, field('g', 'a'));
    expect(target?.scrollTo).toBe(el(root, 'field-g-a'));
    expect(target?.focusOn).toBe(root.querySelector('summary'));
  });

  it('is not found by the id of the empty path', () => {
    const root = formOf('<input id="field-">');
    expect(targetOf(root, field())).toBeUndefined();
  });
});

describe('a container', () => {
  it('is found by its rendered path, not by a prefix of it or another', () => {
    const root = formOf(
      `<details data-path='["g","h"]' open><summary>H</summary><input id="field-g-h-x"></details>
       <details data-path='["g"]' open><summary>G</summary><input id="field-g-y"></details>
       <details data-path='["gg"]' open><summary>GG</summary><input id="field-gg-z"></details>`,
    );
    expect(targetOf(root, field('g'))?.focusOn).toBe(el(root, 'field-g-y'));
    expect(targetOf(root, field('g', 'h'))?.focusOn).toBe(
      el(root, 'field-g-h-x'),
    );
  });

  it.each([
    ['input', '<input id="c">'],
    ['select', '<select id="c"></select>'],
    ['textarea', '<textarea id="c"></textarea>'],
    ['button', '<button id="c" type="button">Add</button>'],
  ])('takes a %s as its first control', (_name, control) => {
    const root = formOf(
      `<fieldset data-path='["l"]'><legend>L</legend>${control}</fieldset>`,
    );
    const target = targetOf(root, field('l'));
    expect(target?.focusOn).toBe(el(root, 'c'));
    expect(target?.scrollTo).toBe(el(root, 'c'));
  });

  it('skips its own summary, a disabled control and a control in a closed group', () => {
    const root = formOf(
      `<details data-path='["g"]' open><summary>G</summary>
        <input id="a" disabled>
        <details><summary>Inner</summary><input id="b"></details>
        <input id="c"></details>`,
    );
    // The summary of the closed inner group is the first control that can take the focus.
    expect(targetOf(root, field('g'))?.focusOn).toBe(
      root.querySelector('details details summary'),
    );
  });

  it('takes the summary of an open inner group, which comes first', () => {
    const root = formOf(
      `<details data-path='["g"]' open><summary>G</summary>
        <details open><summary>Inner</summary><input id="b"></details></details>`,
    );
    expect(targetOf(root, field('g'))?.focusOn).toBe(
      root.querySelector('details details summary'),
    );
  });

  it('skips a control inside a disabled fieldset', () => {
    const root = formOf(
      `<details data-path='["g"]' open><summary>G</summary>
        <fieldset disabled><input id="a"></fieldset><input id="b"></details>`,
    );
    expect(targetOf(root, field('g'))?.focusOn).toBe(el(root, 'b'));
  });

  it('takes its summary, made focusable by script, when no control can take the focus', () => {
    const root = formOf(
      `<details data-path='["g"]' open><summary>G</summary><input id="a" disabled></details>`,
    );
    const summary = root.querySelector('summary');
    const target = targetOf(root, field('g'));
    expect(target?.focusOn).toBe(summary);
    expect(target?.scrollTo).toBe(summary);
    expect(summary?.tabIndex).toBe(-1);
  });

  it('takes its legend, made focusable by script, when it has no summary', () => {
    const root = formOf(
      `<fieldset data-path='["l"]'><legend>L</legend><p>none</p></fieldset>`,
    );
    const legend = root.querySelector('legend');
    expect(targetOf(root, field('l'))?.focusOn).toBe(legend);
    expect(legend?.tabIndex).toBe(-1);
  });

  it('takes the summary of a group that is closed itself, whatever is in it', () => {
    const root = formOf(
      `<details data-path='["g"]'><summary>G</summary><input id="a"></details>`,
    );
    expect(targetOf(root, field('g'))?.focusOn).toBe(
      root.querySelector('summary'),
    );
  });

  it('is not held back by a group above it that is closed', () => {
    const root = formOf(
      `<details><summary>Outer</summary>
        <details data-path='["g"]' open><summary>G</summary><input id="a"></details></details>`,
    );
    expect(targetOf(root, field('g'))?.focusOn).toBe(el(root, 'a'));
  });

  it('is nothing when it has no control, summary or legend', () => {
    const root = formOf(`<div data-path='["g"]'><p>none</p></div>`);
    expect(targetOf(root, field('g'))).toBeUndefined();
  });

  it('wins over a json text above it', () => {
    const root = formOf(
      `<textarea id="field-a" data-json-path='["a"]'></textarea>
       <details data-path='["a","b"]' open><summary>B</summary><input id="field-a-b-c"></details>`,
    );
    expect(targetOf(root, field('a', 'b'))?.focusOn).toBe(
      el(root, 'field-a-b-c'),
    );
  });
});

describe('a json text that stands in for the field', () => {
  it('answers a path below it', () => {
    const root = formOf(
      `<textarea id="field-hero" data-json-path='["hero"]'></textarea>`,
    );
    const target = targetOf(root, field('hero', 'title', 'x'));
    expect(target?.scrollTo).toBe(el(root, 'field-hero'));
    expect(target?.focusOn).toBe(el(root, 'field-hero'));
  });

  it('is the nearest one above the path', () => {
    const root = formOf(
      `<textarea id="outer" data-json-path='[]'></textarea>
       <textarea id="near" data-json-path='["a","b"]'></textarea>
       <textarea id="far" data-json-path='["a"]'></textarea>`,
    );
    expect(targetOf(root, field('a', 'b', 'c'))?.focusOn).toBe(
      el(root, 'near'),
    );
    expect(targetOf(root, field('a', 'x'))?.focusOn).toBe(el(root, 'far'));
    expect(targetOf(root, field('z'))?.focusOn).toBe(el(root, 'outer'));
  });

  it('is the json text of the whole document for the empty path', () => {
    const root = formOf(`<textarea id="w" data-json-path='[]'></textarea>`);
    expect(targetOf(root, field())?.focusOn).toBe(el(root, 'w'));
  });

  it('is not a control that only has the id of a path above', () => {
    const root = formOf(
      `<input id="field-hero"><input id="field-"><textarea id="x" data-json-path='["hero2"]'></textarea>`,
    );
    expect(targetOf(root, field('hero', 'title'))).toBeUndefined();
    expect(targetOf(root, field('missing', 'child'))).toBeUndefined();
  });

  it('takes the first control of its group when it is disabled', () => {
    const root = formOf(
      `<fieldset data-path='["a"]'><legend>A</legend>
        <textarea id="j" data-json-path='["a"]' disabled></textarea><input id="k"></fieldset>`,
    );
    const target = targetOf(root, field('a', 'q'));
    expect(target?.scrollTo).toBe(el(root, 'j'));
    expect(target?.focusOn).toBe(el(root, 'k'));
  });
});
