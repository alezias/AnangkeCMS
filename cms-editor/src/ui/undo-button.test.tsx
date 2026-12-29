// @vitest-environment happy-dom
// The Undo button of a changed field or list, through the form, the session and the draft: what each kind of field gets
// back, when a list takes the button from its fields, how long the Redo lasts, and where the focus and the names are.
import { signal } from '@preact/signals';
import type { MediaBody } from 'cms-contract';
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { FetchLike } from '../api/api.ts';
import { createDocumentSession } from '../model/document-session.ts';
import { createDraftStore, type StoredDraft } from '../model/draft-store.ts';
import { REDO_MS } from '../model/undo-button.ts';
import { en } from '../strings/en.ts';
import { DocumentForm } from './document-form.tsx';
import type { FieldServices } from './fields/field-props.ts';
import { Icon } from './icons.tsx';

// The icons are a spy that draws the real ones: a button draws its icon each time it is drawn.
vi.mock('./icons.tsx', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./icons.tsx')>();
  return { ...actual, Icon: vi.fn(actual.Icon) };
});

const HASH = '0123456789abcdef'.repeat(4);
const STAGED = `http://cms.localhost:4400/media/staging/${HASH}.png`;

const SCHEMA = {
  type: 'object',
  properties: {
    title: { type: 'string' },
    about: { type: 'string', ui: { widget: 'textarea' } },
    notes: { type: 'string', ui: { widget: 'markdown' } },
    count: { type: 'number' },
    day: { type: 'string', cms: 'date' },
    kind: { type: 'string', enum: ['a', 'b'] },
    flag: { type: 'boolean' },
    author: { type: 'string', cms: 'reference', collection: 'authors' },
    cover: { type: 'string', cms: 'image' },
    picture: { type: 'string', ui: { widget: 'public-image' } },
    extra: {},
    tags: { type: 'array', items: { type: 'string' } },
    details: {
      type: 'object',
      properties: { name: { type: 'string' }, role: { type: 'string' } },
    },
    seo: {
      anyOf: [
        {
          type: 'object',
          properties: {
            keyword: { type: 'string' },
            social: {
              anyOf: [
                { type: 'object', properties: { handle: { type: 'string' } } },
                { type: 'null' },
              ],
            },
          },
        },
        { type: 'null' },
      ],
    },
    rows: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          heading: { type: 'string' },
          count: { type: 'number' },
          links: { type: 'array', items: { type: 'string' } },
          seo: { type: 'object', properties: { note: { type: 'string' } } },
        },
      },
    },
  },
};

const VALUE = {
  title: 'Hello',
  about: 'About us',
  notes: 'Some *text*',
  count: 2,
  day: '2026-01-02',
  kind: 'a',
  flag: true,
  author: 'ann',
  cover: '../cover.png',
  picture: '/images/a.png',
  extra: { a: 1 },
  tags: ['one', 'two'],
  details: { name: 'Alice', role: 'admin' },
  rows: [
    { heading: 'First', count: 1, links: ['x', 'y'] },
    { heading: 'Second', count: 2, links: [] },
  ],
};

const MEDIA: MediaBody = {
  id: 'abc',
  url: STAGED,
  width: 1,
  height: 1,
  format: 'png',
};

const services: FieldServices = {
  uploadImage: () => Promise.resolve({ ok: true, body: MEDIA }),
  listPublicImages: () => Promise.reject(new Error('not used')),
  listCollection: () =>
    Promise.resolve({
      ok: true,
      body: {
        documents: ['Ann', 'Bob'].map((title) => ({
          key: `authors/${title.toLowerCase()}`,
          title,
          revision: null,
          format: 'md' as const,
          editable: true,
          buildTime: false,
        })),
      },
    }),
};

interface Setup {
  readonly value?: unknown;
  readonly stored?: StoredDraft;
  readonly editable?: boolean;
}

const mounted: HTMLElement[] = [];

async function formOf({ value = VALUE, stored, editable = true }: Setup = {}) {
  const fetchImpl: FetchLike = async (url) =>
    url === '/api/schema'
      ? Response.json({
          collections: [
            {
              name: 'blog',
              schema: SCHEMA,
              // A new document can be made in the collection.
              loader: { kind: 'glob', pattern: '**/*.json' },
            },
          ],
        })
      : Response.json({
          key: 'blog/a',
          format: 'json',
          editable,
          revision: 'r1',
          buildTime: false,
          value,
        });
  const store = createDraftStore();
  const session = createDocumentSession({
    fetchImpl,
    store,
    changed: vi.fn(),
    storedDraft: () => stored,
  });
  await session.open('blog/a');
  const root = document.createElement('div');
  mounted.push(root);
  document.body.append(root);
  const saving = signal(false);
  const draw = () =>
    render(
      <DocumentForm
        session={session}
        saving={saving.value}
        errors={[]}
        previewOrigin={undefined}
        services={services}
        strings={en}
      />,
      root,
    );
  await act(draw);
  return {
    root,
    session,
    store,
    draft: () => session.value.value as Record<string, unknown>,
    setSaving: async (on: boolean) => {
      saving.value = on;
      await act(draw);
    },
  };
}

afterEach(async () => {
  vi.useRealTimers();
  for (const root of mounted.splice(0)) {
    await act(() => render(null, root));
    root.remove();
  }
});

type Root = HTMLElement;

/** The field row whose label is `label`, the `at`th of them. */
function field(root: Root, label: string, at = 0): HTMLElement {
  const found = [...root.querySelectorAll<HTMLElement>('.field')].filter(
    (item) =>
      item.querySelector('.label')?.firstChild?.textContent?.toLowerCase() ===
      label,
  )[at];
  if (found === undefined) throw new Error(`no field ${label}`);
  return found;
}

const list = (root: Root, path: string): HTMLFieldSetElement => {
  const found = root.querySelector<HTMLFieldSetElement>(
    `fieldset[data-path='${path}']`,
  );
  if (found === null) throw new Error(`no list ${path}`);
  return found;
};

const buttonIn = (element: Element): HTMLButtonElement | null =>
  element.querySelector('button.undo');

const listButton = (root: Root, path: string): HTMLButtonElement | null =>
  list(root, path).querySelector(':scope > legend button.undo');

const undoNames = (root: Root): (string | null)[] =>
  [...root.querySelectorAll('button.undo')].map((button) =>
    button.getAttribute('aria-label'),
  );

async function press(button: HTMLElement | null): Promise<void> {
  if (button === null) throw new Error('no button');
  await act(() => button.click());
}

async function enter(
  control: Element | null,
  text: string,
  event = 'input',
): Promise<void> {
  if (control === null) throw new Error('no control');
  await act(() => {
    (control as HTMLInputElement).value = text;
    control.dispatchEvent(new Event(event, { bubbles: true }));
  });
}

const control = <T extends Element = HTMLInputElement>(
  root: Root,
  label: string,
  at = 0,
): T => {
  const found = field(root, label, at).querySelector<T & Element>(
    'input, textarea, select',
  );
  if (found === null) throw new Error(`no control ${label}`);
  return found as T;
};

/** The buttons of a list row, by their class. */
const rowButton = (root: Root, path: string, row: number, name: string) =>
  list(root, path).querySelectorAll<HTMLButtonElement>(
    `:scope > .list-rows > .list-row .row-${name}`,
  )[row] ?? null;

describe('the Undo of a field', () => {
  it('is on no field of a form just opened, and on the one that changed', async () => {
    const { root } = await formOf();
    expect(undoNames(root)).toEqual([]);
    await enter(control(root, 'title'), 'Hello!');
    expect(undoNames(root)).toEqual(['Undo the change in Title']);
    const button = buttonIn(field(root, 'title'));
    expect(button?.getAttribute('data-tip')).toBe('Undo this change');
    // Beside the label, not inside it.
    expect(button?.closest('label')).toBeNull();
    expect(button?.closest('.label-line')).not.toBeNull();
  });

  it.each([
    ['title', 'New', 'input'],
    ['about', 'New', 'input'],
    ['notes', 'New', 'input'],
    ['count', '7', 'input'],
    ['day', '2026-03-04', 'change'],
    ['kind', 'b', 'change'],
    ['author', 'bob', 'change'],
  ])('puts back %s, then gives the edit again', async (name, text, event) => {
    const { root, draft } = await formOf();
    await enter(control(root, name), text, event);
    const edited = draft()[name];
    await press(buttonIn(field(root, name)));
    expect(draft()[name]).toStrictEqual(VALUE[name as keyof typeof VALUE]);
    expect(control(root, name).value).toBe(
      String(VALUE[name as keyof typeof VALUE]),
    );
    expect(buttonIn(field(root, name))?.getAttribute('aria-label')).toBe(
      `Redo: ${name.charAt(0).toUpperCase()}${name.slice(1)}`,
    );
    expect(buttonIn(field(root, name))?.getAttribute('data-tip')).toBe('Redo');
    await press(buttonIn(field(root, name)));
    expect(draft()[name]).toStrictEqual(edited);
    expect(control(root, name).value).toBe(String(edited));
  });

  it('puts back a switch', async () => {
    const { root, draft } = await formOf();
    await act(() => control(root, 'flag').click());
    await press(buttonIn(field(root, 'flag')));
    expect(draft().flag).toBe(true);
    expect(control(root, 'flag').checked).toBe(true);
  });

  it('puts back an uploaded image, and Redo brings the upload back', async () => {
    const { root, draft } = await formOf();
    const picker = field(root, 'cover').querySelector<HTMLInputElement>(
      'input[type="file"]',
    );
    Object.defineProperty(picker, 'files', { value: [new Blob(['x'])] });
    await act(async () => {
      picker?.dispatchEvent(new Event('change'));
    });
    expect(draft().cover).toBe(STAGED);
    await press(buttonIn(field(root, 'cover')));
    expect(draft().cover).toBe('../cover.png');
    await press(buttonIn(field(root, 'cover')));
    expect(draft().cover).toBe(STAGED);
  });

  it('puts back a cleared public image', async () => {
    const { root, draft } = await formOf();
    const clear = [...field(root, 'picture').querySelectorAll('button')].find(
      (button) =>
        (button.getAttribute('aria-label') ?? button.textContent) ===
        en.clearImage,
    );
    await press(clear ?? null);
    await press(buttonIn(field(root, 'picture')));
    expect(draft().picture).toBe('/images/a.png');
  });

  it('puts back a JSON box, also over text that does not parse', async () => {
    const { root, draft } = await formOf();
    await enter(control(root, 'extra'), '{"a": 2}');
    await enter(control(root, 'extra'), '{"a": ');
    await press(buttonIn(field(root, 'extra')));
    expect(draft().extra).toStrictEqual({ a: 1 });
    expect(JSON.parse(control(root, 'extra').value)).toStrictEqual({ a: 1 });
    expect(field(root, 'extra').querySelector('.error')).toBeNull();
    await press(buttonIn(field(root, 'extra')));
    expect(JSON.parse(control(root, 'extra').value)).toStrictEqual({ a: 2 });
  });

  it('shows the number put back over typed text the box had kept', async () => {
    const { root } = await formOf();
    await enter(control(root, 'count'), '7', 'change');
    // Typed and not committed: the form keeps the box's text until its change event.
    await enter(control(root, 'count'), '79');
    await press(buttonIn(field(root, 'count')));
    expect(control(root, 'count').value).toBe('2');
  });

  it('makes a field that was absent absent again, with the group made for it', async () => {
    const { title: _title, details: _details, ...rest } = VALUE;
    const { root, draft, store } = await formOf({ value: rest });
    await enter(control(root, 'title'), 'New');
    await enter(control(root, 'name'), 'Bob');
    await press(buttonIn(field(root, 'title')));
    await press(buttonIn(field(root, 'name')));
    expect(Object.hasOwn(draft(), 'title')).toBe(false);
    expect(Object.hasOwn(draft(), 'details')).toBe(false);
    expect(store.dirtyKeys()).toEqual([]);
    await press(buttonIn(field(root, 'name')));
    expect(draft().details).toStrictEqual({ name: 'Bob' });
  });

  it('takes a group made inside a list row away with its only field', async () => {
    const { root, store } = await formOf();
    await enter(control(root, 'note'), 'n');
    await press(buttonIn(field(root, 'note')));
    expect(store.dirtyKeys()).toEqual([]);
  });

  it.each([
    ['a child of a group saved as null', null, 'keyword', null],
    ['a group inside a group saved as null', null, 'handle', null],
    [
      'a group saved as null inside another group',
      { keyword: 'k', social: null },
      'handle',
      { keyword: 'k', social: null },
    ],
  ])(
    'puts the null back after the only edit of %s, and Redo gives the edit again',
    async (_case, seo, label, saved) => {
      const { root, draft, store } = await formOf({
        value: { ...VALUE, seo },
      });
      await enter(control(root, label), 'typed');
      const edited = draft().seo;
      await press(buttonIn(field(root, label)));
      expect(draft().seo).toStrictEqual(saved);
      expect(store.dirtyKeys()).toEqual([]);
      await press(buttonIn(field(root, label)));
      expect(draft().seo).toStrictEqual(edited);
      expect(control(root, label).value).toBe('typed');
    },
  );

  it('has none on a group, and none in a document never saved', async () => {
    const { root } = await formOf();
    await enter(control(root, 'name'), 'Bob');
    expect(undoNames(root)).toEqual(['Undo the change in Name']);
    const unsaved = await formOf({
      stored: { baseRevision: null, value: { title: 'x' } },
    });
    await act(() => {
      unsaved.store.forget('blog/a');
      unsaved.store.open(
        'blog/a',
        { revision: null, value: undefined },
        { baseRevision: null, value: { title: 'x' } },
      );
      unsaved.session.discarded?.('blog/a');
    });
    expect(undoNames(unsaved.root)).toEqual([]);
  });

  it('is off while the document is read-only', async () => {
    const { root } = await formOf({
      editable: false,
      stored: { baseRevision: 'r1', value: { ...VALUE, title: 'Stored' } },
    });
    expect(buttonIn(field(root, 'title'))?.disabled).toBe(true);
  });

  it('is announced once when pressed', async () => {
    const { root } = await formOf();
    const log = root.querySelector('[role="log"]');
    expect(log?.textContent).toBe('');
    await enter(control(root, 'title'), 'New');
    await press(buttonIn(field(root, 'title')));
    expect(log?.textContent).toBe('Change undone.');
    await press(buttonIn(field(root, 'title')));
    expect(log?.textContent).toBe('Change undone.');
  });
});

describe('what a keystroke draws', () => {
  const drawn = () =>
    vi.mocked(Icon).mock.calls.filter(([props]) => props.name === 'undo')
      .length;

  it('draws no button again while its answer stays', async () => {
    const { root } = await formOf();
    await enter(control(root, 'title'), 'H');
    await enter(control(root, 'heading'), 'F');
    vi.mocked(Icon).mockClear();
    await enter(control(root, 'title'), 'He');
    await enter(control(root, 'heading'), 'Fi');
    expect(drawn()).toBe(0);
  });
});

describe('the Undo of a list', () => {
  it('leaves each field its own button while rows are only edited', async () => {
    const { root, draft } = await formOf();
    await enter(control(root, 'heading', 1), 'Edited');
    expect(listButton(root, '["rows"]')).toBeNull();
    await press(buttonIn(field(root, 'heading', 1)));
    expect(draft().rows).toStrictEqual(VALUE.rows);
  });

  it('gives each item of a plain list its own button', async () => {
    const { root, draft } = await formOf();
    const second = () =>
      list(root, '["tags"]').querySelectorAll<HTMLElement>('.field')[1];
    await enter(second()?.querySelector('input') ?? null, 'deux');
    await press(second()?.querySelector('button.undo') ?? null);
    expect(draft().tags).toStrictEqual(['one', 'two']);
  });

  it.each([
    ['moved', 'down', 0],
    ['removed', 'remove', 0],
  ])('has the one button once a row is %s', async (_what, name, row) => {
    const { root, draft } = await formOf();
    await enter(control(root, 'heading', 1), 'Edited');
    await press(rowButton(root, '["rows"]', row, name));
    expect(undoNames(root)).toEqual(['Undo all changes in this list: Rows']);
    const after = draft().rows;
    expect(listButton(root, '["rows"]')?.getAttribute('data-tip')).toBe(
      'Undo all changes in this list',
    );
    await press(listButton(root, '["rows"]'));
    expect(draft().rows).toStrictEqual(VALUE.rows);
    expect(control(root, 'heading', 0).value).toBe('First');
    await press(listButton(root, '["rows"]'));
    expect(draft().rows).toStrictEqual(after);
  });

  it('has the one button once a row is added', async () => {
    const { root, draft } = await formOf();
    await press(
      list(root, '["tags"]').querySelector<HTMLButtonElement>(
        ':scope > button',
      ),
    );
    expect(undoNames(root)).toEqual(['Undo all changes in this list: Tags']);
    await press(listButton(root, '["tags"]'));
    expect(draft().tags).toStrictEqual(['one', 'two']);
  });

  it('loses the button once moved rows are put back by hand', async () => {
    const { root } = await formOf();
    await press(rowButton(root, '["rows"]', 0, 'down'));
    await press(rowButton(root, '["rows"]', 1, 'up'));
    expect(undoNames(root)).toEqual([]);
  });

  it('keeps the button from a list inside a rearranged one', async () => {
    const { root } = await formOf();
    const links = '["rows",0,"links"]';
    await press(rowButton(root, links, 0, 'down'));
    expect(undoNames(root)).toEqual(['Undo all changes in this list: Links']);
    await press(rowButton(root, '["rows"]', 0, 'down'));
    expect(undoNames(root)).toEqual(['Undo all changes in this list: Rows']);
    await press(listButton(root, '["rows"]'));
    expect(undoNames(root)).toEqual(['Redo: Rows']);
  });

  it('puts back the text of a JSON box and a number inside its rows', async () => {
    const { root } = await formOf();
    await enter(control(root, 'count', 1), '9', 'change');
    await press(rowButton(root, '["rows"]', 0, 'down'));
    await press(listButton(root, '["rows"]'));
    expect(control(root, 'count', 1).value).toBe('1');
    expect(control(root, 'count', 2).value).toBe('2');
  });

  it('takes a list the document did not have away again', async () => {
    const { tags: _tags, ...rest } = VALUE;
    const { root, draft, store } = await formOf({ value: rest });
    await press(
      list(root, '["tags"]').querySelector<HTMLButtonElement>(
        ':scope > button',
      ),
    );
    await press(listButton(root, '["tags"]'));
    expect(Object.hasOwn(draft(), 'tags')).toBe(false);
    expect(store.dirtyKeys()).toEqual([]);
  });

  it('is found after a reload of a stored draft with moved rows', async () => {
    const { root } = await formOf({
      stored: {
        baseRevision: 'r1',
        value: { ...VALUE, rows: [VALUE.rows[1], VALUE.rows[0]] },
      },
    });
    expect(undoNames(root)).toEqual(['Undo all changes in this list: Rows']);
  });

  it('gives the fields their buttons after a save of moved rows', async () => {
    const { root, store, draft } = await formOf();
    await press(rowButton(root, '["rows"]', 0, 'down'));
    await act(() => {
      store.saved('blog/a', 'r2', draft());
    });
    expect(undoNames(root)).toEqual([]);
    await enter(control(root, 'heading', 0), 'After');
    expect(undoNames(root)).toEqual(['Undo the change in Heading']);
  });
});

describe('the Redo', () => {
  const title = (root: Root) => buttonIn(field(root, 'title'));

  async function undone() {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const form = await formOf();
    await enter(control(form.root, 'title'), 'New');
    await press(title(form.root));
    return form;
  }

  const wait = async (ms: number) => {
    await act(() => {
      vi.advanceTimersByTime(ms);
    });
  };

  it('goes after 5 seconds', async () => {
    const { root } = await undone();
    await wait(REDO_MS - 1);
    expect(title(root)).not.toBeNull();
    await wait(1);
    expect(title(root)).toBeNull();
  });

  it('stays while the focus is on it, and goes when the focus leaves', async () => {
    const { root } = await undone();
    title(root)?.focus();
    await wait(REDO_MS * 2);
    expect(title(root)).not.toBeNull();
    await act(() => title(root)?.blur());
    expect(title(root)).toBeNull();
  });

  it('keeps the focus on the button as it turns', async () => {
    const { root } = await formOf();
    await enter(control(root, 'title'), 'New');
    const button = title(root);
    button?.focus();
    await press(button);
    expect(title(root)).toBe(button);
    expect(document.activeElement).toBe(button);
  });

  it('is not pressed by the second press of a double click', async () => {
    const { root } = await undone();
    await act(() => {
      title(root)?.dispatchEvent(
        new MouseEvent('click', { bubbles: true, detail: 2 }),
      );
    });
    expect(undoNames(root)).toEqual(['Redo: Title']);
  });

  it('ends at the next edit of the field, also one taken back', async () => {
    const { root } = await undone();
    await enter(control(root, 'title'), 'Helloo');
    await enter(control(root, 'title'), 'Hello');
    expect(title(root)).toBeNull();
  });

  it('is offered for one field at a time', async () => {
    const { root } = await undone();
    await enter(control(root, 'about'), 'New');
    await press(buttonIn(field(root, 'about')));
    expect(undoNames(root)).toEqual(['Redo: About']);
  });

  it('ends at a save of the document', async () => {
    const { root, store, draft } = await undone();
    await act(() => {
      store.saved('blog/a', 'r2', draft());
    });
    expect(title(root)).toBeNull();
  });

  it('ends when a Save starts, and gives the focus to the field', async () => {
    const { root, setSaving } = await undone();
    title(root)?.focus();
    await setSaving(true);
    expect(title(root)).toBeNull();
    expect(document.activeElement).toBe(control(root, 'title'));
  });

  it('ends at a discard and at another open of the document', async () => {
    const { root, session } = await undone();
    await act(() => {
      session.discarded?.('blog/a');
    });
    expect(title(root)).toBeNull();
    await enter(control(root, 'title'), 'Again');
    await press(title(root));
    await act(() => session.open('blog/a'));
    expect(title(root)).toBeNull();
  });
});

describe('where the focus goes', () => {
  async function savingStarts(
    button: () => HTMLButtonElement | null,
    setSaving: (on: boolean) => Promise<void>,
  ) {
    button()?.focus();
    await setSaving(true);
    expect(button()).toBeNull();
  }

  it('stays where it is when a button it is not on goes', async () => {
    const { root } = await formOf();
    await enter(control(root, 'title'), 'New');
    control(root, 'about').focus();
    await enter(control(root, 'title'), 'Hello');
    expect(buttonIn(field(root, 'title'))).toBeNull();
    expect(document.activeElement).toBe(control(root, 'about'));
  });

  it("goes to a list's first control when the list's button goes", async () => {
    const { root, setSaving } = await formOf();
    await press(rowButton(root, '["tags"]', 0, 'down'));
    await press(listButton(root, '["tags"]'));
    await savingStarts(() => listButton(root, '["tags"]'), setSaving);
    expect(document.activeElement).toBe(
      list(root, '["tags"]').querySelector('input'),
    );
  });

  // A value that does not fit its field is shown as json; putting the saved number back draws a number field instead.
  const unfit = { baseRevision: 'r1', value: { ...VALUE, count: 'two' } };

  it('stays on the button of a field that is drawn anew', async () => {
    const { root } = await formOf({ stored: unfit });
    const before = buttonIn(field(root, 'count'));
    before?.focus();
    await press(before);
    expect(control(root, 'count').inputMode).toBe('decimal');
    const after = buttonIn(field(root, 'count'));
    expect(after).not.toBe(before);
    expect(after?.getAttribute('aria-label')).toBe('Redo: Count');
    expect(document.activeElement).toBe(after);
  });

  it('is not taken by a field that is drawn anew if its button did not have it', async () => {
    const { root } = await formOf({ stored: unfit });
    // Nothing has the focus, as after a press that does not take it.
    (document.activeElement as HTMLElement | null)?.blur();
    await press(buttonIn(field(root, 'count')));
    expect(buttonIn(field(root, 'count'))?.getAttribute('aria-label')).toBe(
      'Redo: Count',
    );
    expect(document.activeElement).toBe(document.body);
  });
});

describe('the states of the button', () => {
  it('marks Redo, and only Redo', async () => {
    const { root } = await formOf();
    const button = () => buttonIn(field(root, 'title'));
    await enter(control(root, 'title'), 'New');
    expect(button()?.hasAttribute('data-redo')).toBe(false);
    await press(button());
    expect(button()?.getAttribute('data-redo')).toBe('true');
    await press(button());
    expect(button()?.hasAttribute('data-redo')).toBe(false);
  });

  it('takes the first press of a mouse', async () => {
    const { root, draft } = await formOf();
    await enter(control(root, 'title'), 'New');
    await act(() => {
      buttonIn(field(root, 'title'))?.dispatchEvent(
        new MouseEvent('click', { bubbles: true, detail: 1 }),
      );
    });
    expect(draft().title).toBe('Hello');
  });

  it('keeps Redo while the pointer is on it, and ends it when the pointer leaves', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const { root } = await formOf();
    const button = () => buttonIn(field(root, 'title'));
    await enter(control(root, 'title'), 'New');
    await press(button());
    // happy-dom has no pointer, so the lookup for a held Redo is answered for it.
    const hovered = vi
      .spyOn(document, 'querySelector')
      .mockReturnValue(button());
    await act(() => {
      vi.advanceTimersByTime(REDO_MS * 2);
    });
    expect(button()).not.toBeNull();
    hovered.mockRestore();
    await act(() => {
      button()?.dispatchEvent(new PointerEvent('pointerleave'));
    });
    expect(button()).toBeNull();
  });

  it('ends a Redo for good when a list above is rearranged', async () => {
    const { root, draft } = await formOf();
    await enter(control(root, 'heading'), 'New');
    await press(buttonIn(field(root, 'heading')));
    await press(
      list(root, '["rows"]').querySelector<HTMLButtonElement>(
        ':scope > button',
      ),
    );
    expect(buttonIn(field(root, 'heading'))).toBeNull();
    const added = list(root, '["rows"]').querySelectorAll(
      ':scope > .list-rows > .list-row',
    )[2];
    await press(added?.querySelector<HTMLButtonElement>('.row-remove') ?? null);
    expect(draft().rows).toStrictEqual(VALUE.rows);
    expect(buttonIn(field(root, 'heading'))).toBeNull();
  });

  it('offers no Redo and says nothing when the write is not taken', async () => {
    const { root, session, draft } = await formOf();
    await enter(control(root, 'title'), 'New');
    vi.spyOn(session, 'write').mockReturnValue(false);
    await press(buttonIn(field(root, 'title')));
    expect(draft().title).toBe('New');
    expect(undoNames(root)).toEqual(['Undo the change in Title']);
    expect(root.querySelector('[role="log"]')?.textContent).toBe('');
  });

  it('is on no field of a new document', async () => {
    const { root, session } = await formOf();
    await act(() => session.create('blog/new', 'Fresh'));
    expect(control(root, 'title').value).toBe('Fresh');
    await enter(control(root, 'title'), 'Fresher');
    expect(undoNames(root)).toEqual([]);
  });
});
