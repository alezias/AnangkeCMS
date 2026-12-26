// @vitest-environment happy-dom
// What the form says of an element before Save: the chip of a row, the limits beside a list's name, the Add button that
// rests at the maximum, and the words under a field the site refused.
import { render } from 'preact';
import { act } from 'preact/test-utils';
import type { FieldError } from 'preview-protocol';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { FetchLike } from '../api/api.ts';
import { createDocumentSession } from '../model/document-session.ts';
import { createDraftStore } from '../model/draft-store.ts';
import { en } from '../strings/en.ts';
import { es } from '../strings/es.ts';
import type { Strings } from '../strings/strings.ts';
import { DocumentForm } from './document-form.tsx';
import type { FieldServices } from './fields/field-props.ts';

const SERVICES: FieldServices = {
  uploadImage: () => Promise.reject(new Error('not used')),
  listPublicImages: () => Promise.reject(new Error('not used')),
  listCollection: () => Promise.reject(new Error('not used')),
};

const WORD = { type: 'string', minLength: 2 };

const SCHEMA = {
  type: 'object',
  properties: {
    cards: {
      type: 'array',
      minItems: 1,
      maxItems: 3,
      items: {
        type: 'object',
        required: ['title', 'text'],
        properties: { title: WORD, text: WORD },
      },
    },
    tags: { type: 'array', maxItems: 1, items: WORD },
    pair: { type: 'array', minItems: 2, maxItems: 2, items: WORD },
    some: { type: 'array', minItems: 1, items: WORD },
    any: { type: 'array', items: WORD },
    size: { type: 'number', exclusiveMinimum: 0 },
  },
};

const VALUE = {
  cards: [{ title: 'Old', text: '' }],
  tags: ['red'],
  pair: ['one', 'two'],
  some: ['one'],
  any: [],
  size: 0,
};

const fetchImpl: FetchLike = async (url) =>
  url === '/api/schema'
    ? Response.json({ collections: [{ name: 'pages', schema: SCHEMA }] })
    : Response.json({
        key: 'pages/one',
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

async function formOf(
  options: {
    readonly strings?: Strings;
    readonly errors?: readonly FieldError[];
  } = {},
) {
  const session = createDocumentSession({
    fetchImpl,
    store: createDraftStore(),
    changed: vi.fn(),
  });
  await session.open('pages/one');
  const root = document.createElement('div');
  document.body.append(root);
  roots.push(root);
  await act(() => {
    render(
      <DocumentForm
        session={session}
        errors={options.errors ?? []}
        previewOrigin={undefined}
        services={SERVICES}
        strings={options.strings ?? en}
      />,
      root,
    );
  });
  return root;
}

function listOf(root: HTMLElement, label: string): HTMLElement {
  const list = [...root.querySelectorAll<HTMLElement>('fieldset')].find(
    (item) =>
      item.querySelector(':scope > legend > span')?.textContent === label,
  );
  if (list === undefined) throw new Error(`no list ${label}`);
  return list;
}

const chipsOf = (list: HTMLElement) =>
  [...list.querySelectorAll('.row-chip')].map((chip) => chip.textContent);

const limitsOf = (list: HTMLElement) =>
  list.querySelector(':scope > legend > .list-limits')?.textContent;

function addOf(list: HTMLElement): HTMLButtonElement {
  return [...list.querySelectorAll<HTMLButtonElement>(':scope > button')].at(
    -1,
  ) as HTMLButtonElement;
}

const press = (button: HTMLButtonElement) =>
  act(() => {
    button.click();
  });

describe('the limits of a list', () => {
  it.each([en, es])(
    'says them beside its name, and the Add button names them as its description',
    async (strings) => {
      const root = await formOf({ strings });
      expect(
        ['Cards', 'Tags', 'Pair', 'Some', 'Any'].map((label) =>
          limitsOf(listOf(root, label)),
        ),
      ).toStrictEqual([
        strings.listRange(1, 3),
        strings.atMost(1),
        strings.exactly(2),
        strings.atLeast(1),
        undefined,
      ]);
      const cards = listOf(root, 'Cards');
      const described = addOf(cards).getAttribute('aria-describedby') as string;
      expect(document.getElementById(described)?.textContent).toBe(
        strings.listRange(1, 3),
      );
      expect(addOf(listOf(root, 'Any')).hasAttribute('aria-describedby')).toBe(
        false,
      );
    },
  );

  it('rests Add at the maximum, and says why on it', async () => {
    const root = await formOf({ strings: es });
    const full = addOf(listOf(root, 'Tags'));
    expect(full.disabled).toBe(true);
    expect(full.dataset.tip).toBe(es.listFull(1));
    const open = addOf(listOf(root, 'Cards'));
    expect(open.disabled).toBe(false);
    expect(open.dataset.tip).toBeUndefined();
  });
});

describe('the chip of a row', () => {
  it('counts what an old row misses, and says nothing of a whole one', async () => {
    const root = await formOf();
    expect(chipsOf(listOf(root, 'Cards'))).toStrictEqual([en.toFillIn(1)]);
    expect(chipsOf(listOf(root, 'Tags'))).toStrictEqual([]);
  });

  it.each([en, es])(
    'counts what an added row misses, then asks to save it',
    async (strings) => {
      const root = await formOf({ strings });
      const cards = listOf(root, 'Cards');
      await press(addOf(cards));
      expect(chipsOf(cards)).toStrictEqual([
        strings.toFillIn(1),
        strings.toFillIn(2),
      ]);
      const inputs = [
        ...cards.querySelectorAll<HTMLInputElement>('.list-row input'),
      ].slice(-2);
      for (const input of inputs)
        await act(() => {
          input.value = 'filled';
          input.dispatchEvent(new Event('input'));
        });
      expect(chipsOf(cards)).toStrictEqual([
        strings.toFillIn(1),
        strings.saveToKeep,
      ]);
    },
  );

  it('gives no chip to a row of one value, which says what it lacks under its field', async () => {
    const root = await formOf();
    const any = listOf(root, 'Any');
    await press(addOf(any));
    expect(chipsOf(any)).toStrictEqual([]);
    expect(any.querySelector('.error')?.textContent).toBe(en.requiredField);
  });
});

describe('what is said under a refused field', () => {
  it("words it from the field's limits", async () => {
    const root = await formOf({
      strings: es,
      errors: [
        {
          key: 'pages/one',
          path: ['size'],
          message: 'Too small: expected number to be >0',
        },
      ],
    });
    expect(
      [...root.querySelectorAll('.error')].map((error) => error.textContent),
    ).toContain(es.moreThan(0));
    expect(root.textContent).not.toContain('Too small');
  });
});
