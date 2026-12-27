// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import {
  carriedOnly,
  nesting,
  oneAnswer,
  roundTrip,
  unlikeLists,
} from '../../test/page-map/checks.ts';
import { fieldOf, pageOf } from '../../test/page-map/page-of.ts';
import { SHAPES } from '../../test/page-map/shapes.ts';

/** The test DOM has no layout: what a style or a closed `<details>` hides is read from the markup. */
const hidden = (element: Element): boolean =>
  !!element.closest('[style="display:none"]') ||
  !!element.closest('details > :not(summary)');

const asked = (
  keys: Record<string, string> = {},
  ask: (key: string) => string,
): Record<string, string> =>
  Object.fromEntries(Object.keys(keys).map((key) => [key, ask(key)]));

describe('the page map on one page per shape', () => {
  it.each(SHAPES.map((shape) => [shape.name, shape] as const))(
    'answers for %s',
    (_, shape) => {
      const { map, answer, click } = pageOf(shape, hidden);
      expect({
        fields: asked(shape.expect, answer),
        clicks: asked(shape.clicks, click),
      }).toEqual({ fields: shape.expect, clicks: shape.clicks ?? {} });
      const fields = Object.keys(shape.expect).map(fieldOf);
      expect({
        roundTrip: roundTrip(map),
        oneAnswer: oneAnswer(map, fields, hidden),
        carriedOnly: carriedOnly(map),
        outside: nesting(map, shape.own),
        unlike: unlikeLists(map),
      }).toEqual({
        roundTrip: [],
        oneAnswer: [],
        carriedOnly: [],
        outside: shape.outside ?? [],
        unlike: shape.unlike ?? [],
      });
    },
  );
});

describe('an answer', () => {
  const page = (html: string, own?: string) =>
    pageOf({ name: '', html, expect: {}, ...(own && { own }) }, hidden).map;
  const named = (node?: { document: string; path: unknown[] }) =>
    node && `${node.document}#${node.path.join('.')}`;

  it('names what its element stands for', () => {
    const map = page(
      '<main><section><h2>{p/a#blocks.0.title}</h2><p>{p/a#blocks.0.text}</p></section><p>{p/a#blocks.1.title}</p></main>',
      'p/a',
    );
    const own = map.resolve('p/a', ['blocks', 0, 'title']);
    expect([own.step, named(own.node)]).toEqual(['own', 'p/a#blocks.0.title']);
    const near = map.resolve('p/a', ['blocks', 0, 'icon', 'name']);
    expect([near.step, named(near.node)]).toEqual(['near', 'p/a#blocks.0']);
    expect(near).not.toHaveProperty('hidden');
    expect(map.resolve('p/b', ['title'])).toEqual({ step: 'none' });
  });

  it('says that nobody sees its element now', () => {
    const map = page(
      '<main><h1>{p/a#title}</h1><div style="display:none"><div id="a"><b>{p/a#items.0.title}</b><i>{p/a#items.0.text}</i></div><div><b>{p/a#items.1.title}</b></div></div></main>',
      'p/a',
    );
    expect(map.resolve('p/a', ['items', 0, 'title'])).toMatchObject({
      step: 'later',
      hidden: true,
    });
    const near = map.resolve('p/a', ['items', 0, 'icon']);
    expect(near).toMatchObject({ step: 'near', hidden: true });
    expect(near.element?.id).toBe('a');
  });
});
