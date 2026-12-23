// @vitest-environment happy-dom
// The amber dots of the form: on a changed field's label and on each container above it, gone when the value is typed back, and
// drawn again only by their own signal. A keystroke draws the marks whose answer flips and no other; a mark never draws the form
// or a field's control.
import type { ReadonlySignal } from '@preact/signals';
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FetchLike } from '../api/api.ts';
import {
  createDocumentSession,
  type DocumentSession,
} from '../model/document-session.ts';
import { createDraftStore } from '../model/draft-store.ts';
import { en } from '../strings/en.ts';
import { DocumentForm } from './document-form.tsx';
import type { FieldServices } from './fields/field-props.ts';
import { NumberField, TextLineField } from './fields/scalar-fields.tsx';

// The text and number widgets are spies that run the real widget, so a test counts how often a field's control is drawn.
vi.mock('./fields/scalar-fields.tsx', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('./fields/scalar-fields.tsx')>();
  return {
    ...actual,
    TextLineField: vi.fn(actual.TextLineField),
    NumberField: vi.fn(actual.NumberField),
  };
});

const SCHEMA = {
  type: 'object',
  properties: {
    title: { type: 'string' },
    count: { type: 'number' },
    details: {
      type: 'object',
      properties: { name: { type: 'string' }, role: { type: 'string' } },
    },
    items: { type: 'array', items: { type: 'string' } },
    nested: {
      type: 'object',
      properties: {
        inner: { type: 'object', properties: { deep: { type: 'string' } } },
      },
    },
    blocks: {
      type: 'array',
      items: {
        oneOf: [
          {
            type: 'object',
            properties: { type: { const: 'text' }, text: { type: 'string' } },
            required: ['type', 'text'],
          },
        ],
        cmsDiscriminator: 'type',
      },
    },
  },
};

const VALUE = {
  title: 'Hello',
  count: 2,
  details: { name: 'Alice', role: 'admin' },
  items: ['first', 'second'],
  nested: { inner: { deep: 'x' } },
  blocks: [{ type: 'text', text: 'hi' }],
};

const fakeFetch: FetchLike = async (url) => {
  if (url === '/api/schema')
    return Response.json({ collections: [{ name: 'blog', schema: SCHEMA }] });
  return Response.json({
    key: 'blog/a',
    format: 'json',
    editable: true,
    revision: 'r1',
    buildTime: false,
    value: VALUE,
  });
};

function servicesStub(): FieldServices {
  const failure = {
    ok: false as const,
    failure: { kind: 'network' as const, status: 0, text: 'no server' },
  };
  return {
    uploadImage: () => Promise.resolve(failure),
    listPublicImages: () => Promise.reject(new Error('not used')),
    listCollection: () => Promise.resolve(failure),
  };
}

const mounted: HTMLElement[] = [];

/** A signal that counts how often it is read. A component reads it once each time it is drawn, so the count is its draws. */
function counted<T>(
  source: ReadonlySignal<T>,
  onRead: () => void,
): ReadonlySignal<T> {
  return Object.create(source, {
    value: {
      get() {
        onRead();
        return source.value;
      },
    },
  }) as ReadonlySignal<T>;
}

/** A form of the opened document, rendered and attached, with the store it reads. `draws` counts how often the form and each
 *  mark are drawn: the form reads the draft value once per draw, and a mark reads its signal once per draw. */
async function formOf() {
  const store = createDraftStore();
  const real = createDocumentSession({
    fetchImpl: fakeFetch,
    store,
    changed: vi.fn(),
  });
  await real.open('blog/a');
  const draws = { form: 0, marks: 0 };
  const session: DocumentSession = {
    ...real,
    value: counted(real.value, () => {
      draws.form += 1;
    }),
    changedAt: (key, path) =>
      counted(real.changedAt(key, path), () => {
        draws.marks += 1;
      }),
  };
  const root = document.createElement('div');
  mounted.push(root);
  document.body.append(root);
  await act(() => {
    render(
      <DocumentForm
        session={session}
        errors={[]}
        previewOrigin={undefined}
        services={servicesStub()}
        strings={en}
      />,
      root,
    );
  });
  return { root, session, store, draws };
}

beforeEach(() => {
  vi.mocked(TextLineField).mockClear();
  vi.mocked(NumberField).mockClear();
});

afterEach(async () => {
  for (const root of mounted.splice(0)) {
    await act(() => {
      render(null, root);
    });
    root.remove();
  }
});

const dotsIn = (element: Element | null | undefined): Element[] =>
  element === null || element === undefined
    ? []
    : [...element.querySelectorAll('.draft-dot')];

/** The row of the field whose label starts with this text. */
function fieldOf(root: HTMLElement, label: string): HTMLElement {
  const field = [...root.querySelectorAll<HTMLElement>('.field')].find(
    (item) => item.querySelector('.label')?.firstChild?.textContent === label,
  );
  if (field === undefined) throw new Error(`no field ${label}`);
  return field;
}

function groupOf(root: HTMLElement, label: string): HTMLDetailsElement {
  const group = [...root.querySelectorAll('details')].find((item) =>
    item.querySelector('summary')?.textContent?.startsWith(label),
  );
  if (group === undefined) throw new Error(`no group ${label}`);
  return group;
}

function listOf(root: HTMLElement, label: string): HTMLFieldSetElement {
  const list = [...root.querySelectorAll('fieldset')].find((field) =>
    field.querySelector('legend')?.textContent?.startsWith(label),
  );
  if (list === undefined) throw new Error(`no list ${label}`);
  return list;
}

/** Types into a control the way the browser does: its value, then an input event (a number field commits on change), and lets
 *  Preact draw. */
async function typeInto(
  control: Element | null,
  text: string,
  event = 'input',
): Promise<void> {
  if (control === null) throw new Error('no control');
  await act(() => {
    (control as HTMLInputElement).value = text;
    control.dispatchEvent(new Event(event));
  });
}

describe('the mark of a changed field', () => {
  it('shows no dot on a form that was just opened', async () => {
    const { root } = await formOf();
    expect(dotsIn(root)).toHaveLength(0);
  });

  it('puts the dot, named changed, on the label of the field that changed and on no other', async () => {
    const { root } = await formOf();
    await typeInto(fieldOf(root, 'Title').querySelector('input'), 'Hello!');
    const dots = dotsIn(fieldOf(root, 'Title').querySelector('label'));
    expect(dots).toHaveLength(1);
    expect(dots[0]?.getAttribute('role')).toBe('img');
    expect(dots[0]?.getAttribute('aria-label')).toBe('unsaved changes');
    expect(dotsIn(fieldOf(root, 'Count'))).toHaveLength(0);
    expect(dotsIn(root)).toHaveLength(1);
  });

  it('leaves the label text as it was, so the field keeps its name', async () => {
    const { root } = await formOf();
    await typeInto(fieldOf(root, 'Title').querySelector('input'), 'Hello!');
    expect(fieldOf(root, 'Title').querySelector('.label')?.textContent).toBe(
      'Title',
    );
  });

  it('takes the dot away when the value is typed back, character by character', async () => {
    const { root } = await formOf();
    const input = () => fieldOf(root, 'Title').querySelector('input');
    await typeInto(input(), 'Hello!');
    expect(dotsIn(fieldOf(root, 'Title'))).toHaveLength(1);
    await typeInto(input(), 'Hello');
    expect(dotsIn(fieldOf(root, 'Title'))).toHaveLength(0);
    expect(dotsIn(root)).toHaveLength(0);
  });

  it('keeps the dot of another changed field when one is typed back', async () => {
    const { root } = await formOf();
    await typeInto(fieldOf(root, 'Title').querySelector('input'), 'Hello!');
    await typeInto(
      fieldOf(root, 'Count').querySelector('input'),
      '3',
      'change',
    );
    await typeInto(fieldOf(root, 'Title').querySelector('input'), 'Hello');
    expect(dotsIn(fieldOf(root, 'Title'))).toHaveLength(0);
    expect(dotsIn(fieldOf(root, 'Count'))).toHaveLength(1);
  });

  it('marks a field that is changed to a value another field already holds', async () => {
    const { root } = await formOf();
    await typeInto(fieldOf(root, 'Title').querySelector('input'), '2');
    expect(dotsIn(fieldOf(root, 'Title'))).toHaveLength(1);
    expect(dotsIn(fieldOf(root, 'Count'))).toHaveLength(0);
  });
});

describe('the mark of a container', () => {
  it('puts a dot on each container above a changed field, and on no other', async () => {
    const { root } = await formOf();
    const name = fieldOf(root, 'Name').querySelector('input');
    await typeInto(name, 'Alicia');
    expect(
      dotsIn(groupOf(root, 'Details').querySelector('summary')),
    ).toHaveLength(1);
    expect(dotsIn(fieldOf(root, 'Name'))).toHaveLength(1);
    expect(dotsIn(fieldOf(root, 'Role'))).toHaveLength(0);
    expect(
      dotsIn(groupOf(root, 'Nested').querySelector('summary')),
    ).toHaveLength(0);
    expect(dotsIn(listOf(root, 'Items').querySelector('legend'))).toHaveLength(
      0,
    );
  });

  it('puts a dot on every collapsed container of a deep change, and not on the others', async () => {
    const { root } = await formOf();
    await typeInto(fieldOf(root, 'Deep').querySelector('input'), 'y');
    const nested = groupOf(root, 'Nested');
    const inner = groupOf(root, 'Inner');
    expect(dotsIn(nested.querySelector(':scope > summary'))).toHaveLength(1);
    expect(dotsIn(inner.querySelector(':scope > summary'))).toHaveLength(1);
    expect(dotsIn(fieldOf(root, 'Deep'))).toHaveLength(1);
    expect(
      dotsIn(groupOf(root, 'Details').querySelector('summary')),
    ).toHaveLength(0);
  });

  it('puts the dot on a list whose item changed, and on the item', async () => {
    const { root } = await formOf();
    const list = listOf(root, 'Items');
    await typeInto(list.querySelectorAll('input')[1] ?? null, 'changed');
    expect(dotsIn(list.querySelector('legend'))).toHaveLength(1);
    expect(dotsIn(list)).toHaveLength(2);
    await typeInto(list.querySelectorAll('input')[1] ?? null, 'second');
    expect(dotsIn(list)).toHaveLength(0);
  });

  it('puts the dot on the block of a union whose field changed, and on its list', async () => {
    const { root } = await formOf();
    const block = [...root.querySelectorAll<HTMLElement>('.list-row')].find(
      (row) =>
        row.querySelector(':scope > .row-head .row-block')?.textContent ===
        'text',
    );
    if (block === undefined) throw new Error('no block text');
    await typeInto(fieldOf(root, 'Text').querySelector('input'), 'hi!');
    expect(dotsIn(block.querySelector(':scope > .row-head'))).toHaveLength(1);
    expect(
      dotsIn(listOf(root, 'Blocks').querySelector(':scope > legend')),
    ).toHaveLength(1);
    await typeInto(fieldOf(root, 'Text').querySelector('input'), 'hi');
    expect(dotsIn(block)).toHaveLength(0);
  });

  it('puts the dot on a list that gained or lost a row', async () => {
    const { root } = await formOf();
    const list = listOf(root, 'Items');
    const add = [...list.querySelectorAll('button')].find(
      (button) => button.textContent === 'Add to Items',
    );
    await act(() => {
      add?.click();
    });
    expect(dotsIn(list.querySelector('legend'))).toHaveLength(1);
    const remove = [...list.querySelectorAll('button')].find(
      (button) => button.getAttribute('aria-label') === 'Remove item 3',
    );
    await act(() => {
      remove?.click();
    });
    expect(dotsIn(list)).toHaveLength(0);
  });

  it('keeps the dot of a container in its summary whether it is open or collapsed (the stylesheet hides it while open)', async () => {
    const { root } = await formOf();
    await typeInto(fieldOf(root, 'Name').querySelector('input'), 'Alicia');
    const details = groupOf(root, 'Details');
    details.open = true;
    expect(details.querySelector(':scope > summary .draft-dot')).not.toBeNull();
    details.open = false;
    expect(details.querySelector(':scope > summary .draft-dot')).not.toBeNull();
  });
});

describe('what draws a mark', () => {
  it('draws only the marks of the edited field and its containers when its first keystroke flips them', async () => {
    const { root, draws } = await formOf();
    draws.marks = 0;
    await typeInto(fieldOf(root, 'Name').querySelector('input'), 'A');
    // Name's own mark and the mark of Details above it. Title, Count and the other containers are not drawn again.
    expect(draws.marks).toBe(2);
  });

  it('draws no mark again on the keystrokes after the first, while the field stays changed', async () => {
    const { root, draws } = await formOf();
    const name = () => fieldOf(root, 'Name').querySelector('input');
    await typeInto(name(), 'A');
    draws.marks = 0;
    await typeInto(name(), 'Al');
    await typeInto(name(), 'Ali');
    await typeInto(name(), 'Alic');
    expect(draws.marks).toBe(0);
  });

  it('draws the marks again when the value is typed back, and only those that flip', async () => {
    const { root, draws } = await formOf();
    const name = () => fieldOf(root, 'Name').querySelector('input');
    await typeInto(name(), 'A');
    await typeInto(fieldOf(root, 'Title').querySelector('input'), 'T');
    draws.marks = 0;
    await typeInto(name(), 'Alice');
    expect(draws.marks).toBe(2);
    expect(dotsIn(fieldOf(root, 'Title'))).toHaveLength(1);
  });

  it('does not draw a mark whose answer the edit did not change', async () => {
    const { root, draws } = await formOf();
    await typeInto(fieldOf(root, 'Title').querySelector('input'), 'T');
    draws.marks = 0;
    await typeInto(
      fieldOf(root, 'Count').querySelector('input'),
      '5',
      'change',
    );
    // Count's own mark flips. Title's and every container's answer is the same.
    expect(draws.marks).toBe(1);
  });

  it('draws neither the form nor a field control when only a mark changes', async () => {
    const { root, store, draws } = await formOf();
    await typeInto(fieldOf(root, 'Title').querySelector('input'), 'Hello!');
    draws.marks = 0;
    draws.form = 0;
    vi.mocked(TextLineField).mockClear();
    vi.mocked(NumberField).mockClear();
    // A save moves the saved value to the draft: the mark goes, and the value the form shows stays.
    await act(() => {
      store.saved('blog/a', 'r2', { ...VALUE, title: 'Hello!' });
    });
    expect(dotsIn(root)).toHaveLength(0);
    expect(draws.marks).toBe(1);
    expect(draws.form).toBe(0);
    expect(TextLineField).not.toHaveBeenCalled();
    expect(NumberField).not.toHaveBeenCalled();
  });

  it('draws the form no more often for a keystroke that flips marks than for one that does not', async () => {
    const { root, draws } = await formOf();
    const name = () => fieldOf(root, 'Name').querySelector('input');
    draws.form = 0;
    await typeInto(name(), 'A');
    const withFlip = draws.form;
    draws.form = 0;
    await typeInto(name(), 'Al');
    expect(withFlip).toBeGreaterThan(0);
    expect(draws.form).toBe(withFlip);
  });

  it('keeps the same input element while marks come and go', async () => {
    const { root } = await formOf();
    const input = fieldOf(root, 'Title').querySelector('input');
    await typeInto(input, 'Hello!');
    expect(fieldOf(root, 'Title').querySelector('input')).toBe(input);
    await typeInto(input, 'Hello');
    expect(fieldOf(root, 'Title').querySelector('input')).toBe(input);
  });
});

describe('the mark of a document that is not open', () => {
  it('is never changed, and does not throw', () => {
    const session = createDocumentSession({
      fetchImpl: fakeFetch,
      store: createDraftStore(),
      changed: vi.fn(),
    });
    expect(session.changedAt('blog/a', ['title']).value).toBe(false);
  });
});
