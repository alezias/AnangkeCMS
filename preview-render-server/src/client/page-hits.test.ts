// @vitest-environment happy-dom
// What a click is for on whole pages is in the shapes of page-map.test.ts. Here is what a shape cannot ask.
import { describe, expect, it } from 'vitest';
import { addressOf, pageOf } from '../../test/page-map/page-of.ts';

const page = (html: string) =>
  pageOf({ name: '', own: 'p/a', html, expect: {} }, () => false).map;
const byId = (id: string) => document.getElementById(id) as Element;

describe('what an element is for', () => {
  it('is nothing for the body, also when the page shows one text', () => {
    const map = page('<main><p id="p">{p/a#title}</p></main>');
    expect(map.at(document.body)).toBeUndefined();
    expect(map.at(byId('p'))?.element).toBe(byId('p'));
  });

  it('says what a mark on the element hides', () => {
    const map = page(
      '<main><h1>{p/a#title}</h1><p id="p" data-cms="p/a#price">{p/a#lead}</p><p id="q" data-cms="p/a#seats">4</p></main>',
    );
    const at = (id: string) => {
      const hit = map.at(byId(id));
      return [hit?.node, hit?.behind].map((node) => node && addressOf(node));
    };
    expect(at('p')).toEqual(['p/a#price', 'p/a#lead']);
    expect(at('q')).toEqual(['p/a#seats', undefined]);
  });

  it.each([
    [
      'a field that stands in it twice',
      '<main><h1>{p/a#title}</h1><div id="x"><b>{p/a#lead}</b><i>{p/a#lead}</i></div></main>',
      'p/a#lead',
    ],
    [
      'the one text beside a body in it',
      '<main><h1>{p/a#data.title}</h1><div id="x"><p>{p/a#body:markdown}</p><b>{p/a#data.lead}</b></div></main>',
      'p/a#data.lead',
    ],
    [
      'neither of two texts in it',
      '<main><h1>{p/a#title}</h1><div id="x"><b>{p/a#lead}</b><i>{p/a#price}</i></div></main>',
      undefined,
    ],
  ])('is, for an element that is no part, %s', (_, html, address) => {
    const hit = page(html).at(byId('x'));
    expect(hit && addressOf(hit.node)).toBe(address);
  });
});
