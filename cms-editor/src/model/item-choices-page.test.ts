// @vitest-environment happy-dom
// The whole way from a page to the menu: what the preview says stands around a click, and the places the editor offers.
import { fieldTree } from 'cms-contract';
import { describe, expect, it } from 'vitest';
import { cluesOf } from '../../../preview-render-server/src/client/page-clues.ts';
import { buildPageMap } from '../../../preview-render-server/src/client/page-map.ts';
import { en } from '../strings/en.ts';
import { nearTargetsOf } from './click-to-edit.ts';
import { itemChoicesOf, type ListedDocument } from './item-choices.ts';

describe('a click on a person that a hero and a featured quote both hold', () => {
  const HOME = 'pages/home';
  const ADA = 'people/ada';
  const person = { type: 'string', cms: 'reference', collection: 'people' };

  function doc(key: string, data: Record<string, string>): ListedDocument {
    const properties = Object.fromEntries(
      Object.keys(data).map((name) => [name, person]),
    );
    return {
      key,
      format: 'json',
      value: data,
      tree: fieldTree({
        document: { format: 'json' },
        entry: {
          schema: { type: 'object', properties },
          readOnly: false,
        },
        value: data,
      }),
    };
  }

  it('offers the place the click is in, also when the page writes in the cards it names', async () => {
    const card = (id: string, role = '') =>
      `<li><blockquote id="${id}">q</blockquote>${role}<a id="${id}-more">Read more</a></li>`;
    document.body.innerHTML = `<main><section><h1 id="heading">Harbour</h1><p id="name">Ada</p></section><ul>${card('tide', '<p id="role">Pilot</p>')}${card('reef')}</ul></main>`;
    const at = (id: string) => document.getElementById(id) as Element;
    const page = {
      body: document.body,
      evidence: (
        [
          [HOME, 'title', 'heading'],
          [HOME, 'more', 'tide-more'],
          [HOME, 'more', 'reef-more'],
          [ADA, 'name', 'name'],
          [ADA, 'role', 'role'],
          ['quotes/tide', 'quote', 'tide'],
          ['quotes/reef', 'quote', 'reef'],
        ] as const
      ).map(([key, field, id]) => ({
        document: key,
        path: [field],
        element: at(id),
        presence: 'text' as const,
        source: 'marker' as const,
      })),
      references: ['quotes/tide', 'quotes/reef'].map((target, index) => ({
        document: HOME,
        path: ['featured', index],
        target,
      })),
      own: HOME,
    };
    const map = buildPageMap({ ...page, doubted: [], hidden: () => false });
    const documents = [
      doc(HOME, { hero: 'ada' }),
      doc('quotes/tide', { person: 'ada' }),
      doc('quotes/reef', { person: 'bo' }),
    ];
    const offered = async (id: string) => {
      const { near = [] } = cluesOf(page, map, at(id), ADA);
      const choices = itemChoicesOf({
        item: ADA,
        own: HOME,
        documents,
        strings: en,
        near: await nearTargetsOf(near, async () => undefined),
      });
      return (
        choices.kind === 'ask' &&
        choices.places.map(({ holder }) => holder.document)
      );
    };

    expect(await offered('role')).toStrictEqual(['quotes/tide']);
    expect(await offered('name')).toStrictEqual([HOME]);
  });
});
