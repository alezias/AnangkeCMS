// @vitest-environment happy-dom
// The rows added since the last save, where their values cannot tell them from saved rows: a row that was removed and one
// that was added can read the same.
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { FetchLike } from '../api/api.ts';
import { addedRowsOf } from '../model/added-rows.ts';
import { createDocumentSession } from '../model/document-session.ts';
import { createDraftStore } from '../model/draft-store.ts';
import { mergeValues } from '../model/merge.ts';
import { savedRowsOf } from '../model/missing.ts';
import { getPath } from '../model/paths.ts';
import { withSamples } from '../model/samples.ts';
import { en } from '../strings/en.ts';
import { DocumentForm } from './document-form.tsx';
import type { FieldServices } from './fields/field-props.ts';

const SERVICES: FieldServices = {
  uploadImage: () => Promise.reject(new Error('not used')),
  listPublicImages: () => Promise.reject(new Error('not used')),
  listCollection: () => Promise.reject(new Error('not used')),
};

const card = {
  type: 'object',
  required: ['name', 'tone'],
  properties: {
    name: { type: 'string' },
    tone: { type: 'string', enum: ['dark', 'light'] },
  },
};

const SCHEMA = {
  type: 'object',
  properties: {
    title: { type: 'string' },
    cards: { type: 'array', items: card },
    groups: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          label: { type: 'string' },
          cards: { type: 'array', items: card },
        },
      },
    },
  },
};

const VALUE = {
  title: 'T',
  cards: [
    { name: 'A', tone: 'dark' },
    { name: 'B', tone: 'dark' },
  ],
  groups: [{ label: 'G', cards: [{ name: 'A', tone: 'dark' }] }],
};

const KEY = 'pages/one';

const fetchImpl: FetchLike = async (url) =>
  url === '/api/schema'
    ? Response.json({ collections: [{ name: 'pages', schema: SCHEMA }] })
    : Response.json({
        key: KEY,
        file: 'src/content/pages/one.json',
        format: 'json',
        editable: true,
        buildTime: false,
        revision: 'r1',
        value: structuredClone(VALUE),
      });

const roots: HTMLElement[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) {
    render(null, root);
    root.remove();
  }
});

const settled = () =>
  act(() => new Promise<void>((resolve) => setTimeout(resolve, 0)));

async function formOf() {
  const store = createDraftStore();
  const session = createDocumentSession({
    fetchImpl,
    store,
    changed: vi.fn(),
  });
  await session.open(KEY);
  const tree = (await session.treeOf(KEY, store.entry(KEY)?.value.value))?.tree;
  if (!tree) throw new Error('no tree');
  const root = document.createElement('div');
  document.body.append(root);
  roots.push(root);
  await act(() => {
    render(
      <DocumentForm
        session={session}
        errors={[]}
        previewOrigin={undefined}
        services={SERVICES}
        strings={en}
      />,
      root,
    );
  });

  const value = () => store.entry(KEY)?.value.value as typeof VALUE;
  const listAt = (path: string) => {
    const list = root.querySelector<HTMLElement>(
      `fieldset[data-path='${path}']`,
    );
    if (!list) throw new Error(`no list ${path}`);
    return list;
  };
  const press = async (button: Element | null | undefined) => {
    if (!button) throw new Error('no button');
    await act(() => {
      (button as HTMLButtonElement).click();
    });
    await settled();
  };
  const rowsIn = (path: string) => [
    ...listAt(path).querySelectorAll(':scope > .list-rows > .list-row'),
  ];

  return {
    store,
    value,
    add: (path: string) => press(listAt(path).querySelector(':scope > button')),
    remove: (path: string, index: number) =>
      press(rowsIn(path)[index]?.querySelector(`[aria-label^='Remove']`)),
    moveUp: (path: string, index: number) =>
      press(rowsIn(path)[index]?.querySelector('.row-up')),
    /** Types in the name of a row, as a person does. */
    type: async (path: string, index: number, text: string) => {
      const input = rowsIn(path)[index]?.querySelector('input');
      if (!input) throw new Error('no input');
      await act(() => {
        input.value = text;
        input.dispatchEvent(new Event('input'));
      });
      await settled();
    },
    /** Puts a whole value in place, as an Undo does. */
    set: async (path: (string | number)[], next: unknown) => {
      await act(() => {
        store.set(KEY, path, next);
      });
      await settled();
    },
    /** Stores a save of `sent`, the draft as it is now unless another is given. */
    save: async (sent: unknown = value()) => {
      await act(() => {
        store.saved(KEY, 'r2', sent);
      });
      await settled();
    },
    chips: (path: string) =>
      rowsIn(path).map(
        (row) =>
          row.querySelector(':scope > .row-head .row-chip')?.textContent ?? '',
      ),
    /** The places of the rows the preview marks. */
    tags: () =>
      addedRowsOf(tree.fields, value(), store.savedValue(KEY).value, []).map(
        (row) => row.at.join('.'),
      ),
    sampled: () =>
      withSamples(
        tree,
        value(),
        store.savedValue(KEY).value,
        () => '',
      ) as typeof VALUE,
  };
}

const LIST = '["cards"]';
const INNER = '["groups",0,"cards"]';
const BLANK = { name: '', tone: 'dark' };
const FRESH = '1 to fill in';

/** The form after "remove the last, add one". */
async function replaced() {
  const form = await formOf();
  await form.remove(LIST, 1);
  await form.add(LIST);
  return form;
}

describe('a row added where a removed one stood', () => {
  it('is new, with its chip, its tag and its samples', async () => {
    const form = await replaced();
    expect(form.value().cards[1]).toStrictEqual(BLANK);
    expect(form.chips(LIST)).toStrictEqual(['', FRESH]);
    expect(form.tags()).toStrictEqual(['cards.1']);
    expect(form.sampled().cards[1]).toStrictEqual({
      name: 'Name',
      tone: 'dark',
    });
  });

  it('stays new when it is filled in, moved, and another is removed', async () => {
    const form = await replaced();
    await form.type(LIST, 1, 'N');
    await form.moveUp(LIST, 1);
    expect(form.chips(LIST)).toStrictEqual(['Save to keep', '']);
    await form.remove(LIST, 1);
    expect(form.chips(LIST)).toStrictEqual(['Save to keep']);
    expect(form.tags()).toStrictEqual(['cards.0']);
  });

  it('is saved once a save stores it, though another field then changes elsewhere', async () => {
    const form = await replaced();
    await form.type(LIST, 1, 'N');
    await form.save();
    expect(form.tags()).toStrictEqual([]);
    const sent = form.value();
    // The row is edited again, not saved. Then another field changed elsewhere: the server's JSON holds no numbers.
    await form.type(LIST, 1, 'M');
    const theirs = { ...structuredClone(sent), title: 'Elsewhere' };
    const merged = mergeValues(sent, form.value(), theirs).value;
    await act(() => {
      form.store.rebase(KEY, 'r3', theirs, merged);
    });
    await settled();
    expect(form.tags()).toStrictEqual([]);
    expect(form.chips(LIST)).toStrictEqual(['', '']);
  });

  it('is saved after an edit made while the save ran', async () => {
    const form = await replaced();
    const sent = form.value();
    await form.moveUp(LIST, 1);
    await form.save(sent);
    expect(form.tags()).toStrictEqual([]);
    expect(form.chips(LIST)).toStrictEqual([FRESH, '']);
  });

  it('keeps a row added while the save ran as new', async () => {
    const form = await replaced();
    const sent = form.value();
    await form.add(LIST);
    await form.save(sent);
    expect(form.tags()).toStrictEqual(['cards.2']);
  });

  it('is saved when an Undo brings back the list from before the save', async () => {
    const form = await replaced();
    const before = form.value().cards;
    await form.moveUp(LIST, 1);
    await form.save();
    await form.set(['cards'], before);
    expect(form.tags()).toStrictEqual([]);
    expect(form.chips(LIST)).toStrictEqual(['', FRESH]);
  });

  it('stays saved when it is cleared', async () => {
    const form = await replaced();
    await form.type(LIST, 1, 'N');
    await form.save();
    await form.type(LIST, 1, '');
    expect(form.value().cards[1]?.name ?? '').toBe('');
    expect(form.chips(LIST)).toStrictEqual(['', FRESH]);
    expect(form.tags()).toStrictEqual([]);
  });

  it('is not new when the whole list is the saved one again', async () => {
    const form = await replaced();
    await form.type(LIST, 1, 'B');
    expect(form.chips(LIST)).toStrictEqual(['', '']);
    expect(form.tags()).toStrictEqual([]);
  });

  it('is new again when a discard is undone', async () => {
    const form = await replaced();
    let discarded: ReturnType<typeof form.store.discard> | undefined;
    await act(() => {
      discarded = form.store.discard(KEY);
    });
    await settled();
    expect(form.chips(LIST)).toStrictEqual(['', '']);
    expect(form.tags()).toStrictEqual([]);
    await act(() => {
      if (discarded) form.store.reinstate(discarded);
    });
    await settled();
    expect(form.chips(LIST)).toStrictEqual(['', FRESH]);
    expect(form.tags()).toStrictEqual(['cards.1']);
  });

  it('stays new after a join where only this side changed the list', async () => {
    const form = await replaced();
    const theirs = { ...structuredClone(VALUE), title: 'Elsewhere' };
    const merged = mergeValues(VALUE, form.value(), theirs).value;
    await act(() => {
      form.store.rebase(KEY, 'r3', theirs, merged);
    });
    await settled();
    expect(form.chips(LIST)).toStrictEqual(['', FRESH]);
    expect(form.tags()).toStrictEqual(['cards.1']);
  });
});

describe('a list inside a list item', () => {
  it('tells its added row, through edits of the item around it, until a save', async () => {
    const form = await formOf();
    await form.remove(INNER, 0);
    await form.add(INNER);
    await form.add('["groups"]');
    await form.moveUp('["groups"]', 1);
    const inner = '["groups",1,"cards"]';
    expect(form.chips(inner)).toStrictEqual([FRESH]);
    expect(form.tags()).toStrictEqual(['groups.0', 'groups.1.cards.0']);
    await form.save();
    expect(form.tags()).toStrictEqual([]);
    const { groups } = form.value();
    expect(
      savedRowsOf(
        groups[1]?.cards ?? [],
        getPath(form.store.savedValue(KEY).value, ['groups', 1, 'cards']),
      ),
    ).toStrictEqual(groups[1]?.cards);
  });
});
