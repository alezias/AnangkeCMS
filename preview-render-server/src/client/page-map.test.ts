// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import {
  carriedOnly,
  nesting,
  oneAnswer,
  roundTrip,
  unlikeLists,
} from '../../test/page-map/checks.ts';
import {
  addressOf,
  bothWays,
  fieldOf,
  pageOf,
  textsOf,
} from '../../test/page-map/page-of.ts';
import { SHAPES } from '../../test/page-map/shapes.ts';
import type { Hit } from './page-hits.ts';
import { type Answer, buildPageMap } from './page-map.ts';
import type { Field, MapNode } from './page-nodes.ts';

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
      const { map, input, answer, click } = pageOf(shape, hidden);
      expect({
        fields: asked(shape.expect, answer),
        clicks: asked(shape.clicks, click),
      }).toEqual({ fields: shape.expect, clicks: shape.clicks ?? {} });
      const fields = [...Object.keys(shape.expect), ...textsOf(shape)].map(
        fieldOf,
      );
      expect({
        roundTrip: roundTrip(map, input.evidence),
        oneAnswer: oneAnswer(map, fields, hidden),
        carriedOnly: carriedOnly(map, input.evidence),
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

describe('the checks find a map that', () => {
  const HTML =
    '<main><div id="c" data-id="{p/a#code}"><h1 id="t">{p/a#title}</h1><p id="x">{p/a#lead}</p></div><ul><li id="a"><b>{p/a#days.0.title}</b><i>{p/a#days.0.text}</i></li><li><b>{p/a#days.1.title}</b><i>{p/a#days.1.text}</i></li></ul><p>{s/x#name}</p></main>';
  const page = () =>
    pageOf({ name: '', own: 'p/a', html: HTML, expect: {} }, hidden);
  const at = (id: string) => document.getElementById(id) as Element;
  const isAt = (node: Field, address: string) => addressOf(node) === address;

  it('has no fault', () => {
    const { map, input } = page();
    const fields = textsOf({ name: '', html: HTML, expect: {} }).map(fieldOf);
    expect([
      ...carriedOnly(map, input.evidence),
      ...roundTrip(map, input.evidence),
      ...oneAnswer(map, fields, hidden),
      ...nesting(map, 'p/a'),
      ...unlikeLists(map),
    ]).toEqual([]);
  });

  it('gives a place to a field that an attribute only carries', () => {
    const { input } = page();
    const map = buildPageMap({
      ...input,
      evidence: input.evidence.map((one) => ({ ...one, presence: 'text' })),
    });
    expect(carriedOnly(map, input.evidence)).toEqual(['p/a#code']);
  });

  it('has no place for a field that the page shows, or gives its click to another', () => {
    const { map, input } = page();
    const lost = {
      ...map,
      placesOf: (node: MapNode) =>
        isAt(node, 'p/a#title') ? [] : map.placesOf(node),
    };
    expect(roundTrip(lost, input.evidence)).toEqual(['p/a#title -> nothing']);
    const other = map.at(at('x')) as Hit;
    const wrong = {
      ...map,
      at: (element: Element) =>
        element === at('t') ? { ...other, element } : map.at(element),
    };
    expect(roundTrip(wrong, input.evidence)).toEqual(['p/a#title -> p/a#lead']);
  });

  it('answers with an element that does not go with the step, or with the body of any page', () => {
    const { map } = page();
    const fields = [fieldOf('p/a#title')];
    const broken = (answer: Answer) =>
      oneAnswer({ ...map, resolve: () => answer }, fields, hidden);
    const other = new DOMParser().parseFromString('<p>x</p>', 'text/html');
    expect(broken({ step: 'own', element: at('t') })).toEqual([]);
    expect(broken({ step: 'own', element: other.body })).toHaveLength(1);
    expect(broken({ step: 'own' })).toHaveLength(1);
    expect(broken({ step: 'near' })).toHaveLength(1);
    expect(broken({ step: 'later', element: at('t') })).toHaveLength(1);
    expect(broken({ step: 'page', element: at('t') })).toHaveLength(1);
    expect(broken({ step: 'none', element: at('t') })).toHaveLength(1);
  });

  it('sends the editor lists that leave out a field with a place, or name one without', () => {
    const { map } = page();
    const fields = [fieldOf('p/a#title')];
    const none = { own: [], parts: [], unsure: [] };
    expect(
      oneAnswer({ ...map, fieldsOf: () => none }, fields, hidden),
    ).toHaveLength(1);
    const absent = { ...map, resolve: (): Answer => ({ step: 'page' }) };
    expect(oneAnswer(absent, fields, hidden)).toHaveLength(1);
    expect(
      oneAnswer({ ...absent, fieldsOf: () => none }, fields, hidden),
    ).toEqual([]);
  });

  it('puts a field outside the part it is in, or the items of a list in unlike elements', () => {
    const { map } = page();
    const moved = (address: string, to: string) => ({
      ...map,
      placesOf: (node: MapNode) =>
        isAt(node, address) ? [at(to)] : map.placesOf(node),
    });
    expect(nesting(moved('p/a#days.0.title', 't'), 'p/a')).toEqual([
      'p/a#days.0.title at <h1 id="t"> is not in p/a#days.0',
    ]);
    expect(unlikeLists(moved('p/a#days.0', 'x'))).toEqual(['p/a#days']);
  });

  it('puts a field of a card outside the card', () => {
    const { map } = pageOf(
      {
        name: '',
        html: '<main><ul><li><h2>{c/x#title}</h2><p>{c/x#lead}</p></li><li><h2>{c/y#title}</h2><p>{c/y#lead}</p></li></ul><p id="o">4</p></main>',
        expect: {},
      },
      hidden,
    );
    const moved = {
      ...map,
      placesOf: (node: MapNode) =>
        isAt(node, 'c/x#lead') ? [at('o')] : map.placesOf(node),
    };
    expect(nesting(map, undefined)).toEqual([]);
    expect(nesting(moved, undefined)).toEqual([
      'c/x#lead at <p id="o"> is not in c/x#',
    ]);
  });
});

describe('the answers for a document', () => {
  it('say for each of its fields what the answer for that field says', () => {
    const { map } = pageOf(
      {
        name: '',
        own: 'p/a',
        html: '<main><h1>{p/a#title}</h1><section><h2>{p/a#blocks.0.title}</h2><p>{p/a#blocks.0.text}</p></section><p>{p/a#blocks.1.title}</p></main>',
        expect: {},
      },
      hidden,
    );
    const { own, parts, unsure } = map.fieldsOf('p/a');
    expect(own).toEqual([
      [],
      ['title'],
      ['blocks'],
      ['blocks', 0],
      ['blocks', 0, 'title'],
      ['blocks', 0, 'text'],
      ['blocks', 1],
      ['blocks', 1, 'title'],
    ]);
    expect(parts).toContainEqual(['blocks', 0]);
    // The whole page stands for no field.
    expect(parts).not.toContainEqual([]);
    expect(unsure).toEqual([]);
    expect(map.fieldsOf('p/b')).toEqual({ own: [], parts: [], unsure: [] });
  });
});

describe('a place found by searching for it', () => {
  /** The map of a page on which the text of the element `lost` was found by searching for it. */
  const searched = (html: string, own?: string) => {
    const { input } = pageOf(
      { name: '', html, expect: {}, ...(own && { own }) },
      hidden,
    );
    return bothWays({
      ...input,
      evidence: input.evidence.map((one) =>
        one.element.id === 'lost' ? { ...one, searched: true } : one,
      ),
    });
  };
  const placeOf = (html: string, own?: string) =>
    searched(html, own).resolve('p/a', ['title']).element?.id;

  it('comes after one that holds, for another document than that of the page', () => {
    const map = searched(
      '<main><p id="lost">{p/a#title}</p><p id="held">{p/a#title}</p></main>',
    );
    const place = map.resolve('p/a', ['title']).element as Element;
    expect(place.id).toBe('held');
    expect(map.at(place)?.node.path).toEqual(['title']);
  });

  it.each([
    [
      'a mention in the main part',
      '<main><h1 id="lost">{p/a#title}</h1><p id="held">{p/a#title}</p></main>',
    ],
    [
      'a copy in a menu',
      '<nav><a id="held">{p/a#title}</a></nav><main><h1 id="lost">{p/a#title}</h1></main>',
    ],
  ])('keeps its turn for the document of the page, before %s', (_, html) => {
    expect(placeOf(html, 'p/a')).toBe('lost');
  });

  it('comes before a label, and before a text in the card of another document', () => {
    expect(
      placeOf(
        '<main><img alt="{p/a#title}" src="/a.png" id="held"><p id="lost">{p/a#title}</p></main>',
      ),
    ).toBe('lost');
    expect(
      placeOf(
        '<main><ul><li><h2>{c/x#title}</h2><p>{c/x#lead}</p></li><li><h2>{c/y#title}</h2><p>{c/y#lead}</p><b id="held">{p/a#title}</b></li></ul><p id="lost">{p/a#title}</p></main>',
      ),
    ).toBe('lost');
  });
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

  it('is the first element in the page, in whatever order the evidence comes', () => {
    const { input } = pageOf(
      {
        name: '',
        html: '<main><p id="a">{p/a#title}</p><p>{p/a#title}</p><p>{p/a#title}</p></main>',
        expect: {},
      },
      hidden,
    );
    const map = buildPageMap({
      ...input,
      evidence: [...input.evidence].reverse(),
    });
    expect(map.resolve('p/a', ['title']).element?.id).toBe('a');
  });

  it('takes a picture that is not in use for one that nobody sees now', () => {
    // At this width the first file is in use.
    const map = page(
      '<main><h1>{p/a#title}</h1><picture><source media="(min-width: 1px)" srcset="{p/a#wide:image}"><img id="i" src="{p/a#small:image}"></picture><img id="again" src="{p/a#both:image}"></main>',
      'p/a',
    );
    expect(map.resolve('p/a', ['wide'])).toMatchObject({ step: 'own' });
    expect(map.resolve('p/a', ['small'])).toMatchObject({
      step: 'later',
      hidden: true,
    });
    // One that also stands in use elsewhere is seen there.
    const again = page(
      '<main><h1>{p/a#title}</h1><picture><source media="(min-width: 1px)" srcset="/x.png"><img src="{p/a#small:image}"></picture><img id="again" src="{p/a#small:image}"></main>',
      'p/a',
    ).resolve('p/a', ['small']);
    expect([again.step, again.element?.id]).toEqual(['own', 'again']);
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
