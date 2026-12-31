// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest';
import type { RevealRequest } from '../model/expand-state.ts';
import {
  landedControlOf,
  landInBand,
  openedBlockOf,
  revealAboveSaveBar,
  scrollerOf,
  targetOf,
} from './reveal-target.ts';

const roots: HTMLElement[] = [];
afterEach(() => {
  document.documentElement.scrollTop = 0;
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
  origin: 'form',
});
const BODY: RevealRequest = { kind: 'body', origin: 'form' };

/** The element with this id in the root. */
function el(root: HTMLElement, id: string): HTMLElement {
  const found = root.querySelector<HTMLElement>(`[id="${id}"]`);
  if (found === null) throw new Error(`no #${id}`);
  return found;
}

describe('a part', () => {
  const part = (...path: (string | number)[]): RevealRequest => ({
    kind: 'field',
    path,
    origin: 'page',
    part: true,
  });

  it.each([
    [
      'a row',
      `<div data-path='["a"]'><div class="row-head"><button id="head" class="row-toggle">A</button></div><input></div>`,
    ],
    [
      'a group',
      `<details open data-path='["a"]'><summary id="head">A</summary><input></details>`,
    ],
    [
      'a list',
      `<fieldset data-path='["a"]'><legend id="head">A</legend><input></fieldset>`,
    ],
  ])('is answered by the heading row of %s, not by a field', (_, html) => {
    const root = formOf(html);
    const head = el(root, 'head');
    expect(targetOf(root, part('a'))).toStrictEqual({
      scrollTo: head,
      focusOn: head,
    });
  });

  it('that is the document is answered by its heading, when the form has one', () => {
    const root = formOf(
      '<h2 id="head" tabindex="-1" data-document-heading>A</h2><input>',
    );
    const head = el(root, 'head');
    expect(targetOf(root, part())).toStrictEqual({
      scrollTo: head,
      focusOn: head,
    });
    expect(targetOf(formOf('<input>'), part())).toBeUndefined();
  });

  it('with no heading row is answered by the control that stands for it', () => {
    const root = formOf(
      `<textarea id="json" data-json-path='["a"]'></textarea>`,
    );
    expect(targetOf(root, part('a'))?.focusOn).toBe(el(root, 'json'));
  });
});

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
  it('is found by its exact path marker, not by an id another field owns', () => {
    const root = formOf(
      `<div data-field-path='["data","title"]'><input id="field-title"></div>
       <div data-field-path='["data","data","title"]'><input id="field-data-title"></div>`,
    );
    const top = targetOf(root, field('data', 'title'));
    expect(top?.scrollTo).toBe(el(root, 'field-title'));
    expect(top?.focusOn).toBe(el(root, 'field-title'));
    const front = targetOf(root, field('data', 'data', 'title'));
    expect(front?.scrollTo).toBe(el(root, 'field-data-title'));
    expect(front?.focusOn).toBe(el(root, 'field-data-title'));
  });

  it.each(['data-field-path', 'data-path'])(
    'is the control after the field’s Undo, which a press of Enter would use (%s)',
    (marker) => {
      const root = formOf(
        `<div ${marker}='["a"]'><button class="undo"></button><input id="field-a"></div>`,
      );
      expect(targetOf(root, field('a'))?.focusOn).toBe(el(root, 'field-a'));
    },
  );

  it.each([
    ['copy icon', '<button class="btn-icon image-icon"></button>'],
    ['Clear icon', '<button class="btn-icon-danger image-icon"></button>'],
  ])(
    'is the control after an image’s %s, not the icon, which a press of Enter would use',
    (_name, icon) => {
      const root = formOf(
        `<div data-field-path='["a"]'><div class="image-line">${icon}</div><div class="actions"><button id="choose"></button></div></div>`,
      );
      expect(targetOf(root, field('a'))?.focusOn).toBe(el(root, 'choose'));
    },
  );

  it('is nothing when no exact path marker stands for it, even if an id matches', () => {
    const root = formOf(
      `<input id="field-a"><input id="field-a-b">
       <div data-field-path='["a"]'><input id="field-a"></div>`,
    );
    expect(targetOf(root, field('b'))).toBeUndefined();
    expect(targetOf(root, field('a', 'b'))).toBeUndefined();
  });

  it('is found with a number in its path as a row', () => {
    const root = formOf(
      `<div data-field-path='["l",2,"x"]'><input id="row"></div>`,
    );
    expect(targetOf(root, field('l', 2, 'x'))?.focusOn).toBe(el(root, 'row'));
  });

  it('takes the first control of its group when it is disabled', () => {
    const root = formOf(
      `<details data-path='["g"]' open><summary>G</summary>
        <div data-field-path='["g","a"]'><input id="field-g-a" disabled></div>
        <input id="field-g-b"><input id="field-g-c"></details>`,
    );
    const target = targetOf(root, field('g', 'a'));
    expect(target?.scrollTo).toBe(el(root, 'field-g-a'));
    expect(target?.focusOn).toBe(el(root, 'field-g-b'));
  });

  it('takes the summary of its group when everything there is disabled', () => {
    const root = formOf(
      `<details data-path='["g"]' open><summary>G</summary><div data-field-path='["g","a"]'><input id="field-g-a" disabled></div></details>`,
    );
    const target = targetOf(root, field('g', 'a'));
    expect(target?.scrollTo).toBe(el(root, 'field-g-a'));
    expect(target?.focusOn).toBe(root.querySelector('summary'));
  });

  it('is scrolled to but not focused when it is disabled and has no group', () => {
    const root = formOf(
      `<div data-field-path='["a"]'><input id="field-a" disabled></div>`,
    );
    const target = targetOf(root, field('a'));
    expect(target?.scrollTo).toBe(el(root, 'field-a'));
    expect(target?.focusOn).toBeUndefined();
  });

  it('counts as disabled inside a disabled fieldset', () => {
    const root = formOf(
      `<fieldset disabled data-path='["l"]'><legend>L</legend><div data-field-path='["l",0]'><input id="field-l-0"></div></fieldset>`,
    );
    const target = targetOf(root, field('l', 0));
    expect(target?.scrollTo).toBe(el(root, 'field-l-0'));
    expect(target?.focusOn).toBe(root.querySelector('legend'));
  });

  it('counts as out of reach inside a group that is closed', () => {
    const root = formOf(
      `<details data-path='["g"]'><summary>G</summary><div data-field-path='["g","a"]'><input id="field-g-a"></div></details>`,
    );
    const target = targetOf(root, field('g', 'a'));
    expect(target?.scrollTo).toBe(el(root, 'field-g-a'));
    expect(target?.focusOn).toBe(root.querySelector('summary'));
  });

  it('is found by the exact marker of the empty path, not by the empty-key id', () => {
    const root = formOf(
      `<div data-field-path='[]'><textarea id="whole"></textarea></div><input id="field-">`,
    );
    expect(targetOf(root, field())?.focusOn).toBe(el(root, 'whole'));
    expect(targetOf(formOf('<input id="field-">'), field())).toBeUndefined();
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

  const row = (state: 'open' | 'closed', fields: string) =>
    `<div class="list-row" data-field-path='["l",0]' data-path='["l",0]'>
      <div class="row-head"><button class="row-toggle" id="toggle">Row</button>
        <div class="row-actions"><button id="up">Move up</button></div></div>
      <div class="row-body"${state === 'closed' ? ' hidden' : ''}>${fields}</div></div>`;

  it('skips the toggle and the buttons of a row, and takes the first field of its body', () => {
    const root = formOf(row('open', '<input id="first"><input id="second">'));
    expect(targetOf(root, field('l', 0))?.focusOn).toBe(el(root, 'first'));
  });

  it('skips the toggle and the buttons of a row inside the row it asked for', () => {
    const root = formOf(
      `<div data-path='["a"]'>${row('open', '<input id="field">')}</div>`,
    );
    expect(targetOf(root, field('a'))?.focusOn).toBe(el(root, 'field'));
  });

  it('counts a field in a row that is closed as out of reach, and takes the toggle of the row', () => {
    const root = formOf(
      row(
        'closed',
        '<div data-field-path=\'["l",0,"a"]\'><input id="field-l-0-a"></div>',
      ),
    );
    const target = targetOf(root, field('l', 0, 'a'));
    expect(target?.scrollTo).toBe(el(root, 'field-l-0-a'));
    expect(target?.focusOn).toBe(el(root, 'toggle'));
    // The toggle is a button: it keeps its place in the tab order.
    expect(el(root, 'toggle').tabIndex).toBe(0);
  });

  it('takes the toggle of a row with no field in its body', () => {
    const root = formOf(row('open', '<p>none</p>'));
    expect(targetOf(root, field('l', 0))?.focusOn).toBe(el(root, 'toggle'));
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

describe('a field with a long help text, which folds behind its button', () => {
  /** The help text of a field, folded: its button comes before the field's control, as in the form. */
  const folded = (id: string) =>
    `<p class="field-description is-folded"><span>Three lines of help.</span><button type="button" class="field-description-toggle" id="${id}">Show more</button></p>`;

  it('is answered by the control of a simple field, not by its button', () => {
    const root = formOf(
      `<div data-field-path='["a"]' class="field">${folded('a-more')}<input id="field-a"></div>`,
    );
    const target = targetOf(root, field('a'));
    expect(target?.scrollTo).toBe(el(root, 'field-a'));
    expect(target?.focusOn).toBe(el(root, 'field-a'));
  });

  it('is answered by the control of a row of single values, and so is its list', () => {
    const root = formOf(
      `<fieldset data-path='["l"]'><legend>L</legend>
        <div class="list-row inline" data-field-path='["l",0]'>
          <div class="row-control">${folded('l-more')}<input id="field-l-0"></div>
          <div class="row-end"><button class="undo" id="undo">Undo</button></div>
        </div></fieldset>`,
    );
    expect(targetOf(root, field('l', 0))?.focusOn).toBe(el(root, 'field-l-0'));
    expect(targetOf(root, field('l'))?.focusOn).toBe(el(root, 'field-l-0'));
  });

  it('is answered by the first field of a group, not by its button', () => {
    const root = formOf(
      `<details data-path='["g"]' open><summary>G</summary>${folded('g-more')}
        <div data-field-path='["g","a"]'><input id="field-g-a"></div></details>`,
    );
    expect(targetOf(root, field('g'))?.focusOn).toBe(el(root, 'field-g-a'));
  });

  it('is answered by the first field of a list, not by its button', () => {
    const root = formOf(
      `<fieldset data-path='["l"]'><legend>L</legend>${folded('l-more')}
        <div class="list-row" data-field-path='["l",0]' data-path='["l",0]'>
          <div class="row-head"><button class="row-toggle" id="row-toggle">Row</button></div>
          <div class="row-body"><input id="field-l-0-a"></div></div></fieldset>`,
    );
    expect(targetOf(root, field('l'))?.focusOn).toBe(el(root, 'field-l-0-a'));
  });

  it('takes the summary of a group whose only button is the one of its help text', () => {
    const root = formOf(
      `<details data-path='["g"]' open><summary>G</summary>${folded('g-more')}</details>`,
    );
    expect(targetOf(root, field('g'))?.focusOn).toBe(
      root.querySelector('summary'),
    );
  });

  it('takes the legend of a list whose only button is the one of its help text', () => {
    const root = formOf(
      `<fieldset data-path='["l"]'><legend>L</legend>${folded('l-more')}<p>none</p></fieldset>`,
    );
    expect(targetOf(root, field('l'))?.focusOn).toBe(
      root.querySelector('legend'),
    );
  });
});

describe('a json text that stands in for the field', () => {
  it('answers its exact path and the nearest path below it', () => {
    const root = formOf(
      `<textarea id="field-hero" data-json-path='["hero"]'></textarea>`,
    );
    const exact = targetOf(root, field('hero'));
    expect(exact?.scrollTo).toBe(el(root, 'field-hero'));
    expect(exact?.focusOn).toBe(el(root, 'field-hero'));
    const nested = targetOf(root, field('hero', 'title', 'x'));
    expect(nested?.scrollTo).toBe(el(root, 'field-hero'));
    expect(nested?.focusOn).toBe(el(root, 'field-hero'));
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
    expect(targetOf(root, field('a', 'b'))?.focusOn).toBe(el(root, 'near'));
    expect(targetOf(root, field('a'))?.focusOn).toBe(el(root, 'far'));
    expect(targetOf(root, field())?.focusOn).toBe(el(root, 'outer'));
  });

  it('does not fall back to a group or field marker above the path', () => {
    const root = formOf(
      `<fieldset data-path='["hero"]'><legend>Hero</legend>
         <div data-field-path='["hero","title"]'><input id="field-title"></div>
         <div data-field-path='["hero","other"]'><input id="field-other"></div>
       </fieldset>
       <div data-field-path='["plain"]'><input id="plain"></div>`,
    );
    expect(targetOf(root, field('hero', 'title'))?.focusOn).toBe(
      el(root, 'field-title'),
    );
    expect(targetOf(root, field('hero', 'missing'))).toBeUndefined();
    expect(targetOf(root, field('plain', 'child'))).toBeUndefined();
  });

  it('keeps an exact field marker ahead of a json ancestor', () => {
    const root = formOf(
      `<textarea id="hero-json" data-json-path='["hero"]'></textarea>
       <div data-field-path='["hero","title"]'><input id="field-title"></div>`,
    );
    expect(targetOf(root, field('hero', 'title'))?.focusOn).toBe(
      el(root, 'field-title'),
    );
    expect(targetOf(root, field('hero', 'other'))?.focusOn).toBe(
      el(root, 'hero-json'),
    );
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
        <textarea id="j" data-json-path='["a","j"]' disabled></textarea><input id="k"></fieldset>`,
    );
    const target = targetOf(root, field('a', 'j'));
    expect(target?.scrollTo).toBe(el(root, 'j'));
    expect(target?.focusOn).toBe(el(root, 'k'));
  });
});

/** What an element measures: a box at this top and height (a test page has no layout of its own). */
function measured(element: HTMLElement, top: number, height: number): void {
  element.getBoundingClientRect = () =>
    ({ top, bottom: top + height, height }) as DOMRect;
}

describe('landedControlOf', () => {
  const root = formOf(
    '<div id="card"><input id="asked"><button id="add"></button></div><input id="neighbor">',
  );
  const card = el(root, 'card');
  const scrollTo = el(root, 'asked');

  it('takes the control with the focus when the card holds it', () => {
    const focusOn = el(root, 'add');
    expect(landedControlOf({ scrollTo, focusOn }, card)).toBe(focusOn);
  });

  it('takes the field asked for when the focus goes outside its card', () => {
    const focusOn = el(root, 'neighbor');
    expect(landedControlOf({ scrollTo, focusOn }, card)).toBe(scrollTo);
  });

  it('takes the control with the focus when there is no card, and the field asked for when nothing takes the focus', () => {
    const focusOn = el(root, 'neighbor');
    expect(landedControlOf({ scrollTo, focusOn }, null)).toBe(focusOn);
    expect(landedControlOf({ scrollTo, focusOn: undefined }, null)).toBe(
      scrollTo,
    );
  });
});

describe('landInBand', () => {
  /** A pane of this top and height that scrolls its content, with a field in it at this top and height. */
  function pane(
    box: { top: number; height: number },
    at: number,
    high: number,
  ) {
    const root = formOf('<div class="scroll"><input id="x"></div>');
    const scroller = root.querySelector<HTMLElement>('.scroll');
    const input = el(root, 'x');
    if (scroller === null) throw new Error('no scroller');
    scroller.style.overflowY = 'auto';
    Object.defineProperty(scroller, 'scrollHeight', {
      value: 5000,
      configurable: true,
    });
    Object.defineProperty(scroller, 'clientHeight', { value: box.height });
    measured(scroller, box.top, box.height);
    measured(input, at, high);
    return { scroller, input };
  }

  it('scrolls the pane that scrolls, to center a field that is below its band', () => {
    const { scroller, input } = pane({ top: 100, height: 1000 }, 3000, 100);
    landInBand(input);
    // The band is 250 to 850; a field of 100 high is centered with its top at 500.
    expect(scroller.scrollTop).toBe(2500);
  });

  it('starts its band below what covers the top of the pane', () => {
    const { scroller, input } = pane({ top: 100, height: 1000 }, 3000, 100);
    scroller.style.scrollPaddingTop = '200px';
    landInBand(input);
    // The band is 300, where the cover ends, to 850; the field of 100 is centered with its top at 525.
    expect(scroller.scrollTop).toBe(2475);
  });

  it('moves a field that only the cover hides', () => {
    const { scroller, input } = pane({ top: 100, height: 1000 }, 360, 40);
    scroller.scrollTop = 500;
    scroller.style.scrollPaddingTop = '300px';
    landInBand(input);
    expect(scroller.scrollTop).toBeLessThan(500);
  });

  it('leaves a field in the band where it is when the cover ends above the band', () => {
    const { scroller, input } = pane({ top: 100, height: 1000 }, 260, 40);
    scroller.style.scrollPaddingTop = '48px';
    landInBand(input);
    expect(scroller.scrollTop).toBe(0);
  });

  it('leaves a field that is inside the band where it is', () => {
    const { scroller, input } = pane({ top: 100, height: 1000 }, 400, 100);
    landInBand(input);
    expect(scroller.scrollTop).toBe(0);
  });

  it('puts the top of a field taller than the band at its start', () => {
    const { scroller, input } = pane({ top: 100, height: 1000 }, 3000, 900);
    landInBand(input);
    expect(scroller.scrollTop).toBe(2750);
  });

  it('lands the whole card of a field when the card fits the band', () => {
    const { scroller, input } = pane({ top: 100, height: 1000 }, 3300, 40);
    const card = document.createElement('div');
    input.replaceWith(card);
    card.append(input);
    measured(card, 3000, 400);
    landInBand(input, card);
    // The card of 400 high is centered in the band, 250 to 850, with its top at 350.
    expect(scroller.scrollTop).toBe(2650);
  });

  it('lands the field, not its card, in a card taller than the band', () => {
    const { scroller, input } = pane({ top: 100, height: 1000 }, 4500, 100);
    const card = document.createElement('div');
    input.replaceWith(card);
    card.append(input);
    measured(card, 3000, 1800);
    landInBand(input, card);
    expect(scroller.scrollTop).toBe(4000);
  });

  it('lands the field when the card does not hold it', () => {
    const { scroller, input } = pane({ top: 100, height: 1000 }, 3000, 100);
    const card = document.createElement('div');
    input.before(card);
    measured(card, 1000, 40);
    landInBand(input, card);
    expect(scroller.scrollTop).toBe(2500);
  });

  it('scrolls up for a field above the band', () => {
    const { scroller, input } = pane({ top: 100, height: 1000 }, -800, 100);
    scroller.scrollTop = 2000;
    landInBand(input);
    expect(scroller.scrollTop).toBe(2000 - 1300);
  });

  it('scrolls the page where no ancestor scrolls', () => {
    const root = formOf('<input id="x">');
    const input = el(root, 'x');
    measured(input, 5000, 40);
    landInBand(input);
    // A field of 40 high is centered in the band, 15 % to 75 % of the window.
    const landed = 0.15 * innerHeight + (0.6 * innerHeight - 40) / 2;
    expect(document.documentElement.scrollTop).toBeCloseTo(5000 - landed, 1);
  });

  it('skips an ancestor that allows scrolling but has nothing to scroll', () => {
    const { scroller, input } = pane({ top: 100, height: 1000 }, 3000, 100);
    Object.defineProperty(scroller, 'scrollHeight', { value: 1000 });
    landInBand(input);
    expect(scroller.scrollTop).toBe(0);
    expect(document.documentElement.scrollTop).toBeGreaterThan(0);
  });
});

describe('scrollerOf', () => {
  /** The element makes its content scroll: it allows scrolling, and its content is taller than its box. */
  function scrollable(
    element: HTMLElement,
    content: number,
    box: number,
  ): void {
    element.style.overflowY = 'auto';
    Object.defineProperty(element, 'scrollHeight', {
      value: content,
      configurable: true,
    });
    Object.defineProperty(element, 'clientHeight', {
      value: box,
      configurable: true,
    });
  }

  it('returns the nearest ancestor that scrolls and has content to scroll', () => {
    const root = formOf(
      '<div id="outer"><div id="inner"><input id="x"></div></div>',
    );
    scrollable(el(root, 'outer'), 900, 400);
    scrollable(el(root, 'inner'), 900, 400);
    expect(scrollerOf(el(root, 'x'))).toBe(el(root, 'inner'));
  });

  it('skips an ancestor that allows scrolling but has nothing to scroll', () => {
    const root = formOf(
      '<div id="outer"><div id="inner"><input id="x"></div></div>',
    );
    scrollable(el(root, 'outer'), 900, 400);
    scrollable(el(root, 'inner'), 400, 400);
    expect(scrollerOf(el(root, 'x'))).toBe(el(root, 'outer'));
  });

  it('returns the document element where no ancestor scrolls, so the page does', () => {
    const root = formOf('<div id="inner"><input id="x"></div>');
    expect(scrollerOf(el(root, 'x'))).toBe(document.documentElement);
  });

  it('returns the document element where the only ancestor that scrolls has nothing to scroll', () => {
    const root = formOf('<div id="inner"><input id="x"></div>');
    scrollable(el(root, 'inner'), 400, 400);
    expect(scrollerOf(el(root, 'x'))).toBe(document.documentElement);
  });
});

describe('openedBlockOf', () => {
  it('is the outermost row or group that holds the control', () => {
    const root = formOf(
      '<details id="group"><div class="list-row" id="row"><div class="list-row" id="inner"><input id="x"></div></div></details>',
    );
    expect(openedBlockOf(el(root, 'x'), root)).toBe(el(root, 'group'));
  });

  it('is the row that holds the control when no group does', () => {
    const root = formOf('<div class="list-row" id="row"><input id="x"></div>');
    expect(openedBlockOf(el(root, 'x'), root)).toBe(el(root, 'row'));
  });

  it('is undefined when no row or group holds the control', () => {
    const root = formOf('<fieldset><input id="x"></fieldset>');
    expect(openedBlockOf(el(root, 'x'), root)).toBeUndefined();
  });

  it('does not look above the form for a row or group', () => {
    const group = document.createElement('details');
    const root = document.createElement('section');
    root.innerHTML = '<input id="x">';
    group.append(root);
    document.body.append(group);
    roots.push(group);
    expect(openedBlockOf(el(root, 'x'), root)).toBeUndefined();
  });
});

describe('revealAboveSaveBar', () => {
  /** A question in a scroller, and the save bar, at the places given. */
  const placed = (bottom: number, barTop: number | undefined) => {
    document.body.innerHTML = `<div id="scroller" style="overflow-y: auto"><div id="question"></div></div>${
      barTop === undefined ? '' : '<section class="save-bar"></section>'
    }`;
    const scroller = document.querySelector('#scroller') as HTMLElement;
    Object.defineProperty(scroller, 'scrollHeight', { value: 900 });
    Object.defineProperty(scroller, 'clientHeight', { value: 400 });
    const question = document.querySelector('#question') as HTMLElement;
    const calls: unknown[] = [];
    question.scrollIntoView = (options) => void calls.push(options);
    question.getBoundingClientRect = () => ({ bottom }) as DOMRect;
    const bar = document.querySelector('section.save-bar');
    if (bar !== null)
      bar.getBoundingClientRect = () => ({ top: barTop }) as DOMRect;
    scroller.scrollTop = 100;
    revealAboveSaveBar(question);
    return { calls, scrolled: scroller.scrollTop };
  };

  it.each<[string, number, number | undefined, number]>([
    ['the bar lies over its end', 500, 440, 160],
    ['a part of a pixel is covered', 440.4, 440, 101],
    ['it ends where the bar begins', 440, 440, 100],
    ['it ends above the bar', 300, 440, 100],
    ['there is no bar', 500, undefined, 100],
  ])(
    'brings the block into view when %s',
    (_name, bottom, barTop, scrolled) => {
      expect(placed(bottom, barTop)).toEqual({
        calls: [{ block: 'nearest' }],
        scrolled,
      });
    },
  );
});

describe('revealAboveSaveBar: the room above the bar', () => {
  it.each<[string, number, number]>([
    ['ends under the bar', 500, 168],
    ['ends at the bar', 440, 108],
    ['ends with the room it keeps', 432, 100],
  ])(
    'keeps the margin the stylesheet gives when the block %s',
    (_name, bottom, scrolled) => {
      document.body.innerHTML =
        '<div id="scroller" style="overflow-y: auto"><div id="question" style="scroll-margin-bottom: 8px"></div></div><section class="save-bar"></section>';
      const scroller = document.querySelector('#scroller') as HTMLElement;
      Object.defineProperty(scroller, 'scrollHeight', { value: 900 });
      Object.defineProperty(scroller, 'clientHeight', { value: 400 });
      const question = document.querySelector('#question') as HTMLElement;
      question.scrollIntoView = () => undefined;
      question.getBoundingClientRect = () => ({ bottom }) as DOMRect;
      const bar = document.querySelector('section.save-bar') as HTMLElement;
      bar.getBoundingClientRect = () => ({ top: 440 }) as DOMRect;
      scroller.scrollTop = 100;
      revealAboveSaveBar(question);
      expect(scroller.scrollTop).toBe(scrolled);
    },
  );
});
