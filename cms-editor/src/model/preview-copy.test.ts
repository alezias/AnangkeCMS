import { fieldTree } from 'cms-contract';
import type { FieldError } from 'preview-protocol';
import { describe, expect, it, vi } from 'vitest';
import { createPreviewCopies } from './preview-copy.ts';

function objectOf(
  properties: Record<string, unknown>,
  optional: readonly string[] = [],
) {
  return {
    type: 'object',
    properties,
    required: Object.keys(properties).filter((key) => !optional.includes(key)),
  };
}

/** A page with a title, cards (one at least), pages it refers to, and blocks, one of them with images. */
function schemaOf() {
  const text = { type: 'string' };
  const url = { ...text, format: 'uri' };
  const publicImage = { ...text, ui: { widget: 'public-image' } };
  const block = (type: string, fields: Record<string, unknown>) =>
    objectOf({ type: { ...text, const: type }, ...fields });
  return objectOf(
    {
      title: text,
      weight: { type: 'number' },
      seo: objectOf({ title: text, url }),
      cards: {
        type: 'array',
        minItems: 1,
        items: objectOf({
          name: text,
          link: url,
          tags: { type: 'array', items: text },
        }),
      },
      authors: {
        type: 'array',
        items: { ...text, cms: 'reference', collection: 'authors' },
      },
      blocks: {
        type: 'array',
        items: {
          cmsDiscriminator: 'type',
          oneOf: [
            block('product', { sku: { ...text, pattern: '^A' } }),
            block('slogan', { slogan: text }),
            block('picture', {
              image: { ...text, cms: 'image' },
              icon: publicImage,
              logo: { ...publicImage, minLength: 1 },
            }),
            objectOf(
              { type: { ...text, const: 'note' }, banner: publicImage },
              ['banner'],
            ),
          ],
        },
      },
    },
    ['weight', 'seo', 'cards', 'authors', 'blocks'],
  );
}

const KEY = 'pages/a';

const refusal = (
  path: FieldError['path'],
  message = 'no',
  key = KEY,
): FieldError => ({ key, path, message });

/** The copies of one document, over a saved value (undefined: a document never saved). */
function copiesOf(saved: unknown, format: 'json' | 'md' = 'json') {
  const state = { unreadable: false, known: true };
  const firstOf = vi.fn(
    async (_collection: string): Promise<string | undefined> => 'ana',
  );
  const copies = createPreviewCopies({
    treeOf: async () =>
      state.known
        ? {
            tree: fieldTree({
              document: { format },
              entry: { schema: schemaOf() },
            }),
            format,
            unreadable: state.unreadable,
          }
        : undefined,
    savedOf: () => saved,
    firstOf,
  });
  /** Makes the copy of a draft and sends it: what the page gets, undefined when the document is left out. */
  const send = async (value: unknown, dirty = true): Promise<unknown> => {
    const made = await copies.make(new Map([[KEY, { value, dirty }]]));
    copies.posted();
    return made?.get(KEY)?.value;
  };
  return { copies, send, state, firstOf };
}

describe('the copies of the drafts', () => {
  it('keeps the file a draft names, which the preview is told', async () => {
    const { copies } = copiesOf({ title: 'A' });
    const file = 'src/content/pages/a/index.md';
    const made = await copies.make(
      new Map([[KEY, { value: { title: 'B' }, dirty: true, file }]]),
    );
    expect(made?.get(KEY)).toMatchObject({ file });
    expect(made?.get(KEY)?.value).not.toBeUndefined();
  });

  it('fills what is new, and sends a clean document and one it cannot read as they are', async () => {
    const { send, state } = copiesOf({ title: 'A' });
    const draft = { title: 'A', cards: [{ name: 'N', link: '', tags: [] }] };
    expect(await send(draft)).toStrictEqual({
      title: 'A',
      cards: [{ name: 'N', link: 'https://example.com', tags: [] }],
    });
    expect(await send(draft, false)).toBe(draft);
    state.unreadable = true;
    expect(await send(draft)).toBe(draft);
    state.unreadable = false;
    state.known = false;
    expect(await send(draft)).toBe(draft);
  });

  it('fills the fields of a Markdown document, and leaves its body', async () => {
    const { send } = copiesOf(undefined, 'md');
    expect(await send({ data: { title: '' }, body: '' })).toStrictEqual({
      data: { title: 'Title' },
      body: '',
    });
  });

  it('drops the copies that a later call has made old', async () => {
    const { copies } = copiesOf({ title: 'A' });
    const drafts = (title: string) =>
      new Map([[KEY, { value: { title }, dirty: true }]]);
    const first = copies.make(drafts('B'));
    const second = copies.make(drafts('C'));
    expect(await first).toBeUndefined();
    expect((await second)?.get(KEY)?.value).toStrictEqual({ title: 'C' });
  });

  it('asks once for the first document of a collection, and again only while it has none', async () => {
    const { send, firstOf } = copiesOf({ title: 'A' });
    firstOf.mockResolvedValueOnce(undefined);
    const draft = { title: 'A', authors: ['', ''] };
    expect(await send(draft)).toStrictEqual(draft);
    expect(await send(draft)).toStrictEqual({
      title: 'A',
      authors: ['ana', 'ana'],
    });
    await send(draft);
    expect(firstOf.mock.calls).toStrictEqual([['authors'], ['authors']]);
  });
});

/** The copies of several documents, all of one schema and saved with the title "Saved". */
function copiesOfMany() {
  const tree = fieldTree({
    document: { format: 'json' },
    entry: { schema: schemaOf() },
  });
  const saved = { title: 'Saved' };
  const state: { saved: unknown } = { saved };
  const treeOf = vi.fn(async (_key: string, _value: unknown) => ({
    tree,
    format: 'json',
    unreadable: false,
  }));
  const firstOf = vi.fn(async (): Promise<string | undefined> => 'ana');
  const copies = createPreviewCopies({
    treeOf,
    savedOf: () => state.saved,
    firstOf,
  });
  const send = async (drafts: Record<string, unknown>) => {
    const made = await copies.make(
      new Map(
        Object.entries(drafts).map(([key, value]) => [
          key,
          { value, dirty: true },
        ]),
      ),
    );
    copies.posted();
    return Object.fromEntries(
      [...(made ?? [])].map(([key, entry]) => [key, entry.value]),
    );
  };
  return { copies, send, treeOf, firstOf, state };
}

describe('the copies of several drafts', () => {
  it('makes again only the copy of a draft that changed, or whose saved value did', async () => {
    const { send, treeOf, state } = copiesOfMany();
    const a = { title: 'A' };
    const b = { title: 'B' };
    const sent = await send({ a, b });
    expect(await send({ a, b })).toStrictEqual(sent);
    expect(treeOf.mock.calls.map(([key]) => key)).toStrictEqual(['a', 'b']);
    await send({ a: { title: 'A2' }, b });
    expect(treeOf.mock.calls.map(([key]) => key).slice(2)).toStrictEqual(['a']);
    state.saved = { title: 'Other' };
    await send({ b });
    expect(treeOf.mock.calls.map(([key]) => key).slice(3)).toStrictEqual(['b']);
  });

  it('forgets a document that is no longer there, also when the page answers late', async () => {
    const { copies, send } = copiesOfMany();
    await send({ a: { title: 'Old' } });
    copies.accepted(['a']);
    await send({ a: { title: 'x' } });
    copies.refused([refusal(['title'], 'no', 'a')]);
    expect(copies.holding()).toBe(true);
    await copies.make(new Map());
    expect(copies.holding()).toBe(false);
    // The page answers about the copies before.
    copies.accepted(['a']);
    copies.posted();
    expect(await send({ a: { title: 'x' } })).toStrictEqual({
      a: { title: 'x' },
    });
    copies.refused([refusal(['title'], 'no', 'a')]);
    expect(await send({ a: { title: 'x' } })).toStrictEqual({
      a: { title: 'Saved' },
    });
  });

  it('sends a draft as it is when its copy cannot be made, and the others as copies', async () => {
    const { send, treeOf, firstOf } = copiesOfMany();
    const card = { name: '', link: 'https://a.example', tags: [] };
    const a = { title: 'A', cards: [card] };
    const filled = { title: 'A', cards: [{ ...card, name: 'Name' }] };
    treeOf.mockRejectedValueOnce(new Error('offline'));
    expect(await send({ a, b: a })).toStrictEqual({ a, b: filled });
    firstOf.mockRejectedValueOnce(new Error('offline'));
    const c = { ...a, authors: [''] };
    expect(await send({ a, c })).toStrictEqual({ a: filled, c });
  });
});

describe('what is held back, lifted', () => {
  /** Copies with the title "x" refused and held back. */
  async function heldTitle() {
    const many = copiesOfMany();
    await many.send({ a: { title: 'x' } });
    many.copies.refused([refusal(['title'], 'no', 'a')]);
    expect(await many.send({ a: { title: 'x' } })).toStrictEqual({
      a: { title: 'Saved' },
    });
    return many;
  }

  it('is sent as it is, and forgotten once the site takes it', async () => {
    const { copies, send } = await heldTitle();
    copies.lift();
    // An answer about the copies before says nothing of it.
    copies.accepted(['a']);
    expect(await send({ a: { title: 'x' } })).toStrictEqual({
      a: { title: 'x' },
    });
    copies.accepted(['a']);
    expect(copies.marks()).toStrictEqual([]);
    expect(copies.restore()).toBe(false);
    expect(copies.holding()).toBe(false);
  });

  it('is held back again when the site does not take it', async () => {
    const { copies, send } = await heldTitle();
    copies.lift();
    copies.accepted(['a']);
    await send({ a: { title: 'x' } });
    expect(copies.restore()).toBe(true);
    expect(copies.restore()).toBe(false);
    expect(await send({ a: { title: 'x' } })).toStrictEqual({
      a: { title: 'Saved' },
    });
    expect(copies.marks()).toStrictEqual([refusal(['title'], 'no', 'a')]);
  });
});

describe('a field that the site refuses in a saved document', () => {
  it('keeps its last good value until it changes, and is marked', async () => {
    const { copies, send } = copiesOf({ title: 'Saved' });
    expect(await send({ title: 'Good' })).toStrictEqual({ title: 'Good' });
    copies.accepted([KEY]);
    await send({ title: 'x' });
    const error = refusal(['title'], 'Too short');
    expect(copies.refused([error])).toStrictEqual({
      again: true,
      errors: [error],
    });
    // Nothing is marked before the corrected copy goes out.
    expect(copies.marks()).toStrictEqual([]);
    expect(await send({ title: 'x', weight: 2 })).toStrictEqual({
      title: 'Good',
      weight: 2,
    });
    expect(copies.marks()).toStrictEqual([error]);
    expect(await send({ title: 'xy' })).toStrictEqual({ title: 'xy' });
    expect(copies.marks()).toStrictEqual([]);
  });

  it('keeps the saved value when the page never read the document', async () => {
    const { copies, send } = copiesOf({ title: 'Saved' });
    await send({ title: 'Other' });
    copies.accepted(['pages/b']);
    await send({ title: 'x' });
    copies.refused([refusal(['title'])]);
    expect(await send({ title: 'x' })).toStrictEqual({ title: 'Saved' });
  });

  it('forgets what was good and what was held once the draft is gone', async () => {
    const { copies, send } = copiesOf({ title: 'Saved' });
    await send({ title: 'Good' });
    copies.accepted([KEY]);
    await send({ title: 'x' });
    copies.refused([refusal(['title'])]);
    await send({ title: 'Saved' }, false);
    expect(await send({ title: 'x' })).toStrictEqual({ title: 'x' });
    copies.refused([refusal(['title'])]);
    expect(await send({ title: 'x' })).toStrictEqual({ title: 'Saved' });
  });

  it('takes a new optional field, or the new group around it, out', async () => {
    const { copies, send } = copiesOf({ title: 'A' });
    const draft = { title: 'A', weight: -1, seo: { title: 'S' } };
    await send(draft);
    copies.refused([refusal(['weight']), refusal(['seo', 'url'])]);
    expect(await send(draft)).toStrictEqual({ title: 'A' });
  });

  it('finds the good row of a moved one, and gives a list under its minimum its rows back', async () => {
    const a = { name: 'A', link: 'https://a.example', tags: [] };
    const b = { name: 'B', link: 'https://b.example', tags: [] };
    const { copies, send } = copiesOf({ title: 'T', cards: [a, b] });
    const moved = { title: 'T', cards: [b, { ...a, link: 'htt' }] };
    await send(moved);
    copies.refused([refusal(['cards', 1, 'link'])]);
    expect(await send(moved)).toStrictEqual({ title: 'T', cards: [b, a] });
    await send({ title: 'T', cards: [] });
    copies.refused([refusal(['cards'])]);
    expect(await send({ title: 'T', cards: [] })).toStrictEqual({
      title: 'T',
      cards: [a, b],
    });
  });

  it('takes the good row at the same place when a row shares no value with one, but not of another type', async () => {
    const good = { title: 'T', blocks: [{ type: 'slogan', slogan: 'Old!' }] };
    const { copies, send } = copiesOf(good);
    const draft = { title: 'T', blocks: [{ type: 'slogan', slogan: 'x' }] };
    await send(draft);
    copies.refused([refusal(['blocks', 0, 'slogan'])]);
    expect(await send(draft)).toStrictEqual(good);
    const other = { title: 'T', blocks: [{ type: 'product', sku: 'x' }] };
    await send(other);
    copies.refused([refusal(['blocks', 0, 'sku'])]);
    expect(await send(other)).toStrictEqual({ title: 'T', blocks: [] });
  });

  it('holds nothing back for a refusal that names no field, a document with no draft, or a value that is as it was', async () => {
    const { copies, send } = copiesOf({ title: 'T' });
    await send({ title: 'T' });
    const errors = [
      refusal([]),
      refusal(['title'], 'no', 'pages/b'),
      refusal(['title']),
    ];
    expect(copies.refused(errors)).toStrictEqual({ again: false, errors });
    await send({ title: 'U' });
    expect(copies.refused([refusal([])]).again).toBe(false);
    expect(await send({ title: 'U' })).toStrictEqual({ title: 'U' });
  });

  it('names the field of a Markdown document as the site does', async () => {
    const saved = { data: { title: 'Saved' }, body: 'b' };
    const { copies, send } = copiesOf(saved, 'md');
    const draft = { data: { title: 'x' }, body: 'c' };
    await send(draft);
    const error = refusal(['title']);
    expect(copies.refused([error]).errors).toStrictEqual([error]);
    expect(await send(draft)).toStrictEqual({
      data: { title: 'Saved' },
      body: 'c',
    });
  });
});

/** A saved page with one block. */
const savedPage = () => ({
  title: 'T',
  blocks: [{ type: 'slogan', slogan: 'Old!' }],
});
const PRODUCT = { type: 'product', sku: '' };

describe('what is held back when the rows of a list change', () => {
  const block = (sku: string, note = 'same') => ({
    type: 'product',
    sku,
    note,
  });
  const page = (...blocks: unknown[]) => ({ title: 'T', blocks });
  const at = (row: number) => refusal(['blocks', row, 'sku']);
  const last = block('A3');

  /** Three shown rows that share a value; two are then given the same refused one, and hold their last good ones. */
  async function twoHeld() {
    const { copies, send } = copiesOf(page());
    const [a, b] = [block('A1'), block('A2')];
    const [x, y] = [block('x'), block('x')];
    /** The copy of a draft once the site has refused these rows of it. */
    const corrected = async (draft: unknown, ...rows: number[]) => {
      await send(draft);
      copies.refused(rows.map(at));
      const sent = await send(draft);
      copies.accepted([KEY]);
      return sent;
    };
    await send(page(a, b, last));
    copies.accepted([KEY]);
    expect(await corrected(page(x, b, last), 0)).toStrictEqual(
      page(a, b, last),
    );
    expect(await corrected(page(x, y, last), 1)).toStrictEqual(
      page(a, b, last),
    );
    return { copies, send, corrected, a, b, x, y };
  }

  it('is worked out again for rows of one refused value that change places', async () => {
    const { copies, send, corrected, a, b, x, y } = await twoHeld();
    expect(await send(page(y, x, last))).toStrictEqual(page(y, x, last));
    expect(copies.holding()).toBe(false);
    expect(await corrected(page(y, x, last), 0, 1)).toStrictEqual(
      page(b, a, last),
    );
    expect(copies.marks()).toStrictEqual([at(0), at(1)]);
    expect(await corrected(page(last, y, x), 1, 2)).toStrictEqual(
      page(last, b, a),
    );
  });

  it('is worked out again when a row above it is removed or added', async () => {
    const { copies, corrected, b, y } = await twoHeld();
    expect(await corrected(page(y, last), 0)).toStrictEqual(page(b, last));
    expect(copies.marks()).toStrictEqual([at(0)]);
    const added = block('A9');
    expect(await corrected(page(added, y, last), 1)).toStrictEqual(
      page(added, b, last),
    );
    expect(copies.marks()).toStrictEqual([at(1)]);
  });

  it('stays when only a row after it, or another field, changes', async () => {
    const { send, a, b, x, y } = await twoHeld();
    expect(await send(page(x, y))).toStrictEqual(page(a, b));
    expect(await send({ ...page(x, y, last), title: 'U' })).toStrictEqual({
      ...page(a, b, last),
      title: 'U',
    });
    const noted = { ...x, note: 'new' };
    expect(await send(page(noted, y, last))).toStrictEqual(
      page({ ...a, note: 'new' }, b, last),
    );
  });

  it('does not leave out a row that takes the place of one of the same value', async () => {
    const { copies, send } = copiesOf(page());
    const [refused, other] = [block('', 'new'), block('', 'other')];
    await send(page(refused, other));
    copies.refused([at(0)]);
    const sent = page({ ...other, sku: 'Sku' });
    expect(await send(page(refused, other))).toStrictEqual(sent);
    expect(await send(page(other))).toStrictEqual(sent);
    expect(copies.holding()).toBe(false);
  });

  it('is worked out again when the refusal comes after the rows changed', async () => {
    const { copies, send } = copiesOf(page());
    const [a, b, x] = [block('A1'), block('A2'), block('x')];
    await send(page(a, b));
    copies.accepted([KEY]);
    await send(page(x, b));
    const moved = new Map([[KEY, { value: page(b, x), dirty: true }]]);
    await copies.make(moved);
    copies.refused([at(0)]);
    expect(await send(page(b, x))).toStrictEqual(page(b, x));
    copies.refused([at(1)]);
    expect(await send(page(b, x))).toStrictEqual(page(b, a));
  });

  it('does not take two changed rows for one when another row is equal to the row before of one of them', async () => {
    const { copies, send } = copiesOf(page());
    const [first, second, copy] = [
      block('A1', 'a'),
      block('A2', 'b'),
      block('A2', 'b'),
    ];
    await send(page(first, second, copy));
    copies.accepted([KEY]);
    const draft = page({ ...first, sku: 'x' }, { ...second, sku: 'y' }, copy);
    await send(draft);
    copies.refused([at(0), at(1)]);
    // Which row each one was is not known, so neither is shown with a value of the other.
    expect(await send(draft)).toStrictEqual(page(copy));
  });

  it('finds the row before of a changed row beside equal ones, but not among equal texts', async () => {
    const { copies, send } = copiesOf(page());
    const [a, b, same] = [block('A1'), block('A2'), block('A2')];
    await send(page(a, b, same));
    copies.accepted([KEY]);
    const moved = page(b, same, { ...a, sku: 'x' });
    await send(moved);
    copies.refused([at(2)]);
    expect(await send(moved)).toStrictEqual(page(b, same, a));

    const tags = (...texts: string[]) => ({
      title: 'T',
      cards: [{ name: 'N', link: 'https://a.example', tags: texts }],
    });
    const list = copiesOf(tags('a', 'a', 'c'));
    for (const texts of [
      ['x', 'a', 'y'],
      ['c', 'a', 'x'],
    ]) {
      const draft = tags(...texts);
      await list.send(draft);
      const row = texts.indexOf('x');
      list.copies.refused([refusal(['cards', 0, 'tags', row])]);
      expect(await list.send(draft)).toStrictEqual(
        tags(...texts.filter((text) => text !== 'x')),
      );
    }
  });

  it('leaves out the rows whose last good value cannot be told', async () => {
    const tags = (...texts: string[]) => ({
      title: 'T',
      cards: [{ name: 'N', link: 'https://a.example', tags: texts }],
    });
    const tag = (row: number) => refusal(['cards', 0, 'tags', row]);
    const { copies, send } = copiesOf(tags('a', 'b', 'c'));
    // Two rows changed since the saved value: either can be either.
    const draft = tags('x', 'x', 'c');
    await send(draft);
    copies.refused([tag(0), tag(1)]);
    expect(await send(draft)).toStrictEqual(tags('c'));
    copies.accepted([KEY]);
    // The same texts in another order.
    const moved = tags('c', 'x', 'x');
    await send(moved);
    copies.refused([tag(1), tag(2)]);
    expect(await send(moved)).toStrictEqual(tags('c'));
  });
});

describe('an element that the site refuses', () => {
  it('is left out while its refused value stays, with no mark for a sample', async () => {
    const { copies, send } = copiesOf(savedPage());
    const [old] = savedPage().blocks;
    const draft = { title: 'T', blocks: [PRODUCT, old] };
    expect(await send(draft)).toStrictEqual({
      title: 'T',
      blocks: [{ type: 'product', sku: 'Sku' }, old],
    });
    expect(copies.refused([refusal(['blocks', 0, 'sku'])])).toStrictEqual({
      again: true,
      errors: [],
    });
    expect(await send(draft)).toStrictEqual(savedPage());
    expect(await send({ ...draft, title: 'U' })).toStrictEqual({
      title: 'U',
      blocks: [old],
    });
    expect(copies.marks()).toStrictEqual([]);
    const written = {
      title: 'T',
      blocks: [{ type: 'product', sku: 'A2' }, old],
    };
    expect(await send(written)).toStrictEqual(written);
  });

  it('keeps the last good value of a field once the element was shown', async () => {
    const { copies, send } = copiesOf(savedPage());
    const [old] = savedPage().blocks;
    const good = { title: 'T', blocks: [old, { type: 'product', sku: 'A2' }] };
    await send(good);
    copies.accepted([KEY]);
    const draft = { title: 'T', blocks: [old, { type: 'product', sku: 'b' }] };
    await send(draft);
    copies.refused([refusal(['blocks', 1, 'sku'])]);
    expect(await send(draft)).toStrictEqual(good);
  });

  it('leaves out several rows, each by its own place, and maps the paths of the others both ways', async () => {
    const { copies, send } = copiesOf(savedPage());
    const [old] = savedPage().blocks;
    const draft = { title: 'T', blocks: [PRODUCT, old, PRODUCT, old] };
    await send(draft);
    copies.refused([
      refusal(['blocks', 2, 'sku']),
      refusal(['blocks', 0, 'sku']),
    ]);
    const made = await copies.make(
      new Map([[KEY, { value: draft, dirty: true }]]),
    );
    expect(made?.get(KEY)?.value).toStrictEqual({
      title: 'T',
      blocks: [old, old],
    });
    // The page still has the copy before.
    expect(copies.toPage(KEY, ['blocks', 3])).toStrictEqual(['blocks', 3]);
    expect(copies.toPage(KEY, ['blocks', 3], true)).toStrictEqual([
      'blocks',
      1,
    ]);
    copies.posted();
    expect(copies.toPage(KEY, ['blocks', 0, 'sku'])).toBeUndefined();
    expect(copies.toPage(KEY, ['blocks', 1, 'slogan'])).toStrictEqual([
      'blocks',
      0,
      'slogan',
    ]);
    expect(copies.toPage(KEY, ['cards', 3])).toStrictEqual(['cards', 3]);
    expect(copies.toPage(KEY, ['blocks'])).toStrictEqual(['blocks']);
    expect(copies.toPage('pages/b', ['blocks', 3])).toStrictEqual([
      'blocks',
      3,
    ]);
    expect(copies.toDraft(KEY, ['blocks', 0, 'slogan'])).toStrictEqual([
      'blocks',
      1,
      'slogan',
    ]);
    expect(copies.toDraft(KEY, ['blocks', 1])).toStrictEqual(['blocks', 3]);
    expect(copies.toDraft(KEY, ['cards', 1])).toStrictEqual(['cards', 1]);
    expect(copies.toDraft('pages/b', ['blocks', 1])).toStrictEqual([
      'blocks',
      1,
    ]);
    // A refusal of a later row names the row of the draft.
    expect(
      copies.refused([refusal(['blocks', 1, 'slogan'])]).errors,
    ).toStrictEqual([refusal(['blocks', 3, 'slogan'])]);
  });

  it('is left out of a list inside a row, which stays', async () => {
    const card = (tags: string[]) => ({
      name: 'N',
      link: 'https://a.example',
      tags,
    });
    const { copies, send } = copiesOf({ title: 'T', cards: [card(['a'])] });
    const draft = { title: 'T', cards: [card(['a', 'b'])] };
    await send(draft);
    copies.refused([refusal(['cards', 0, 'tags', 1])]);
    expect(await send(draft)).toStrictEqual({
      title: 'T',
      cards: [card(['a'])],
    });
    const inRow = (row: number, tag: number) => ['cards', row, 'tags', tag];
    expect(copies.toDraft(KEY, inRow(0, 1))).toStrictEqual(inRow(0, 2));
    expect(copies.toDraft(KEY, inRow(1, 1))).toStrictEqual(inRow(1, 1));
    expect(copies.toPage(KEY, inRow(0, 2))).toStrictEqual(inRow(0, 1));
    expect(copies.toPage(KEY, inRow(1, 2))).toStrictEqual(inRow(1, 2));
  });

  it('takes the new document around it out when its list would be too short', async () => {
    const { copies, send } = copiesOf(undefined);
    const card = (link: string) => ({ name: 'N', link, tags: [] });
    const two = { title: 'T', cards: [card('htt'), card('https://b.example')] };
    await send(two);
    copies.refused([refusal(['cards', 0, 'link'])]);
    expect(await send(two)).toStrictEqual({
      title: 'T',
      cards: [card('https://b.example')],
    });
    const one = { title: 'T', cards: [card('ht')] };
    await send(one);
    copies.refused([refusal(['cards', 0, 'link'])]);
    expect(await send(one)).toBeUndefined();
    // It has no place in the page, and no value to keep as good.
    expect(copies.toPage(KEY, ['title'])).toBeUndefined();
    copies.accepted([KEY]);
    const fixed = { title: 'T', cards: [card('https://c.example')] };
    expect(await send(fixed)).toStrictEqual(fixed);
  });

  it('is a new document when the refusal names no field of it', async () => {
    const { copies, send } = copiesOf(undefined);
    await send({ title: 'T' });
    copies.refused([refusal([])]);
    expect(await send({ title: 'T' })).toBeUndefined();
  });

  it('is not held for an empty image, which a render draws, unless the image has a rule of its own', async () => {
    const { copies, send } = copiesOf({ title: 'T' });
    const picture = (image: string, icon: string, logo: string) => ({
      title: 'T',
      blocks: [{ type: 'picture', image, icon, logo }],
    });
    expect(await send(picture('', '', ''))).toStrictEqual(picture('', '', ''));
    const at = (field: string) => [refusal(['blocks', 0, field])];
    expect(copies.refused([...at('image'), ...at('icon')]).again).toBe(false);
    expect(copies.refused(at('logo')).again).toBe(true);
    await send(picture('x', '/x', '/y'));
    expect(copies.refused(at('image')).again).toBe(true);
  });

  it('holds back an empty optional public image that the site refuses, since the check does not name it', async () => {
    const { copies, send } = copiesOf({ title: 'T' });
    await send({ title: 'T', blocks: [{ type: 'note', banner: '' }] });
    const at = [refusal(['blocks', 0, 'banner'])];
    expect(copies.refused(at).again).toBe(true);
  });

  it('gives way to a correction of the whole list around it', async () => {
    const { copies, send } = copiesOf(savedPage());
    const [old] = savedPage().blocks;
    const draft = { title: 'T', blocks: [PRODUCT, old, old] };
    await send(draft);
    copies.refused([refusal(['blocks', 0, 'sku']), refusal(['blocks'])]);
    expect(await send(draft)).toStrictEqual(savedPage());
    expect(copies.toDraft(KEY, ['blocks', 0])).toStrictEqual(['blocks', 0]);
  });
});

describe('the added rows of the copies', () => {
  const card = (name: string, link = 'https://a.example') => ({
    name,
    link,
    tags: [],
  });

  /** Each added row as its place on the page, whether it is left out, and what it misses. */
  const rows = (copies: ReturnType<typeof copiesOf>['copies']) =>
    copies.added().map((row) => [row.document, row.path, row.out, row.missing]);

  it('are placed where the page has them', async () => {
    const { copies, send } = copiesOf({ title: 'T', cards: [card('Old')] });
    await send({ title: 'T', cards: [card('Old'), card('', '')] });
    expect(rows(copies)).toStrictEqual([[KEY, ['cards', 1], false, 2]]);
  });

  it('that are left out are placed where they would be', async () => {
    const saved = { title: 'T', cards: [card('Old')] };
    const { copies, send } = copiesOf(saved);
    const draft = {
      title: 'T',
      cards: [card('A', 'ht'), card('Old'), card('B', 'ht'), card('C')],
    };
    await send(draft);
    copies.refused([
      refusal(['cards', 0, 'link']),
      refusal(['cards', 2, 'link']),
    ]);
    await send(draft);
    expect(rows(copies)).toStrictEqual([
      [KEY, ['cards', 0], true, 0],
      [KEY, ['cards', 1], true, 0],
      [KEY, ['cards', 1], false, 0],
    ]);
  });

  it('are none inside a new document that is left out', async () => {
    const { copies, send } = copiesOf(undefined);
    const draft = { title: 'T', cards: [card('N', 'ht')] };
    await send(draft);
    copies.refused([refusal(['cards', 0, 'link'])]);
    expect(await send(draft)).toBeUndefined();
    expect(copies.added()).toStrictEqual([]);
  });
});
