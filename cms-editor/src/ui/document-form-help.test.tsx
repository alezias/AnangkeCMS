// @vitest-environment happy-dom
// The help text of the site's schema in the form: a muted note under a field's label, a group's, a list's or a block's
// heading, and under the form for the type of a root union. Each control names its note in aria-describedby; a field with no
// description has neither the note nor the attribute. A title in the schema is the label.
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { describe, expect, it, vi } from 'vitest';
import type { FetchLike } from '../api/api.ts';
import {
  createDocumentSession,
  type DocumentSession,
} from '../model/document-session.ts';
import { createDraftStore, type DraftStore } from '../model/draft-store.ts';
import { en } from '../strings/en.ts';
import { DocumentForm } from './document-form.tsx';
import type { FieldServices } from './fields/field-props.ts';

const hero = {
  type: 'object',
  description: 'A large banner.',
  properties: {
    type: { type: 'string', const: 'hero' },
    buttonLabel: {
      type: 'string',
      title: 'Hero button',
      description: 'The text on the banner button.',
    },
  },
  required: ['type'],
};
const cta = {
  type: 'object',
  description: 'A closing call to action.',
  properties: {
    type: { type: 'string', const: 'cta' },
    buttonLabel: {
      type: 'string',
      title: 'Closing button',
      description: 'The text on the last button.',
    },
  },
  required: ['type'],
};
const union = { oneOf: [hero, cta], cmsDiscriminator: 'type' };

const SCHEMA = {
  type: 'object',
  properties: {
    greetingTemplate: {
      type: 'string',
      description: 'Keep {store} and {qty} as they are.',
    },
    headline: { type: 'string', title: 'Main heading' },
    summary: {
      type: 'string',
      ui: { widget: 'textarea' },
      description: 'Summary note',
    },
    kind: { type: 'string', enum: ['a', 'b'], description: 'Kind note' },
    count: { type: 'number', description: 'Count note' },
    flag: { type: 'boolean', description: 'Flag note' },
    nickname: {
      anyOf: [
        { type: 'string', description: 'Nickname note' },
        { type: 'null' },
      ],
    },
    seo: {
      type: 'object',
      description: 'Search note',
      properties: {
        slug: { type: 'string', description: 'Slug note' },
      },
    },
    tags: {
      type: 'array',
      description: 'Tags note',
      items: { type: 'string', description: 'Tag note' },
    },
    links: {
      type: 'array',
      description: 'Links note',
      items: {
        type: 'object',
        description: 'Link note',
        properties: { href: { type: 'string' } },
      },
    },
    blocks: { type: 'array', items: union },
    banner: { ...union, description: 'Banner field note' },
  },
};

const ROOT_UNION = { ...union, description: 'Ignored: the root' };

const DOCUMENTS: Record<string, unknown> = {
  'pages/home': {
    key: 'pages/home',
    format: 'json',
    editable: true,
    revision: 'r1',
    buildTime: false,
    value: {
      greetingTemplate: 'Hi',
      headline: 'Welcome',
      summary: 'Short',
      kind: 'a',
      count: 2,
      flag: true,
      nickname: null,
      seo: { slug: 'home' },
      tags: ['one'],
      links: [{ href: '/a' }],
      blocks: [
        { type: 'hero', buttonLabel: 'Shop' },
        { type: 'cta', buttonLabel: 'Join' },
      ],
      banner: { type: 'cta', buttonLabel: 'Now' },
    },
  },
  'pages/many': {
    key: 'pages/many',
    format: 'json',
    editable: true,
    revision: 'r4',
    buildTime: false,
    value: { headline: 'Welcome', tags: ['one', 'two', 'three'] },
  },
  'landing/hero': {
    key: 'landing/hero',
    format: 'json',
    editable: true,
    revision: 'r2',
    buildTime: false,
    value: { type: 'hero', buttonLabel: 'Shop' },
  },
  'landing/cta': {
    key: 'landing/cta',
    format: 'json',
    editable: true,
    revision: 'r3',
    buildTime: false,
    value: { type: 'cta', buttonLabel: 'Join' },
  },
  // The codes of its help text: `store` reads a field of another document (its saved value, as the answer gives it), and
  // `qty` a field that the answer gives no text for.
  // The same, with the code read from a field of this document: the draft of the field is what the code draws.
  'pages/self': {
    key: 'pages/self',
    format: 'json',
    editable: true,
    revision: 'r6',
    buildTime: false,
    value: { greetingTemplate: 'Hi', headline: 'Welcome' },
    placeholders: {
      store: { from: 'pages/self#headline', text: 'Welcome' },
      qty: { from: 'shop/info#count' },
    },
  },
  // The codes of its help text read the headline of pages/home: the draft of that headline, when this session has one, is
  // what the code draws.
  'pages/shelf': {
    key: 'pages/shelf',
    format: 'json',
    editable: true,
    revision: 'r7',
    buildTime: false,
    value: { greetingTemplate: 'Hi', headline: 'Shelf' },
    placeholders: {
      store: { from: 'pages/home#headline', text: 'Welcome' },
      qty: { from: 'shop/info#count' },
    },
  },
  'pages/codes': {
    key: 'pages/codes',
    format: 'json',
    editable: true,
    revision: 'r5',
    buildTime: false,
    value: { greetingTemplate: 'Hi', headline: 'Welcome' },
    placeholders: {
      store: { from: 'shop/info#name', text: 'Shop' },
      qty: { from: 'shop/info#count' },
    },
  },
};

function fakeFetch(): FetchLike {
  return async (url) => {
    if (url === '/api/schema')
      return Response.json({
        collections: [
          { name: 'pages', schema: SCHEMA },
          { name: 'landing', schema: ROOT_UNION },
        ],
      });
    const doc = DOCUMENTS[decodeURIComponent(url.split('key=')[1] ?? '')];
    return doc === undefined
      ? Response.json(
          { error: 'unknown-document', message: 'No' },
          { status: 404 },
        )
      : Response.json(doc);
  };
}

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

async function sessionAndForm(
  key: string,
  nameOf?: (key: string) => string | undefined,
  beforeOpen?: (session: DocumentSession) => Promise<void>,
): Promise<{
  root: HTMLElement;
  session: DocumentSession;
  store: DraftStore;
}> {
  const store = createDraftStore();
  const session = createDocumentSession({
    fetchImpl: fakeFetch(),
    store,
    changed: vi.fn(),
  });
  await beforeOpen?.(session);
  await session.open(key);
  const root = document.createElement('div');
  render(
    <DocumentForm
      session={session}
      errors={[]}
      previewOrigin={undefined}
      services={servicesStub()}
      strings={en}
      nameOf={nameOf}
    />,
    root,
  );
  return { root, session, store };
}

async function formOf(
  key: string,
  nameOf?: (key: string) => string | undefined,
): Promise<HTMLElement> {
  return (await sessionAndForm(key, nameOf)).root;
}

/** The text of the notes an element names in `aria-describedby`, in that order. */
function describedBy(root: HTMLElement, element: Element | null): string[] {
  const ids = element?.getAttribute('aria-describedby')?.split(' ') ?? [];
  return ids.map(
    (id) => root.querySelector(`[id="${id}"]`)?.textContent ?? `missing ${id}`,
  );
}

/** The control with this key, which the form gives an id that ends with the key. */
function control(root: HTMLElement, key: string): Element | null {
  return root.querySelector(
    `input[id$="-${key}"], textarea[id$="-${key}"], select[id$="-${key}"]`,
  );
}

describe('DocumentForm: the help text of a field', () => {
  it('shows the description under the label and ties the input to it', async () => {
    const root = await formOf('pages/home');
    const field = control(root, 'greetingTemplate');
    expect(field?.tagName).toBe('INPUT');
    expect(describedBy(root, field)).toStrictEqual([
      'Keep {store} and {qty} as they are.',
    ]);
    const row = field?.closest('.field');
    const children = [...(row?.children ?? [])].map(
      (child) => child.className || child.tagName,
    );
    expect(children).toStrictEqual([
      'label-line',
      'field-description',
      'INPUT',
    ]);
    expect(row?.querySelector('.field-description')?.tagName).toBe('P');
  });

  it('ties every kind of control to its own note', async () => {
    const root = await formOf('pages/home');
    expect(
      ['summary', 'kind', 'count', 'flag', 'nickname', 'slug'].map((key) => [
        control(root, key)?.tagName,
        describedBy(root, control(root, key)),
      ]),
    ).toStrictEqual([
      ['TEXTAREA', ['Summary note']],
      ['SELECT', ['Kind note']],
      ['INPUT', ['Count note']],
      ['INPUT', ['Flag note']],
      ['INPUT', ['Nickname note']],
      ['INPUT', ['Slug note']],
    ]);
  });

  it('shows no note and no attribute for a field with no description, and uses its schema title as the label', async () => {
    const root = await formOf('pages/home');
    const headline = control(root, 'headline');
    expect(headline?.hasAttribute('aria-describedby')).toBe(false);
    expect(
      headline?.closest('.field')?.querySelector('.field-description'),
    ).toBe(null);
    expect(
      headline?.closest('.field')?.querySelector('.label')?.textContent,
    ).toBe('Main heading');
  });

  it('labels a field with only a description by its key made readable', async () => {
    const root = await formOf('pages/home');
    const label = control(root, 'greetingTemplate')
      ?.closest('.field')
      ?.querySelector('.label');
    expect(label?.firstChild?.textContent).toBe('Greeting template');
  });
});

describe('DocumentForm: the help text of a group, a list and a block', () => {
  it('shows a group`s note under its heading, in full, and names it on the group', async () => {
    const root = await formOf('pages/home');
    const group = root.querySelector('details[data-path]');
    expect(group?.querySelector('summary')?.textContent).toBe('Seo');
    expect(describedBy(root, group)).toStrictEqual(['Search note']);
    expect(group?.children[1]?.className).toBe('field-description');
  });

  it('shows a list`s note under its legend, and the note of a text item on its input', async () => {
    const root = await formOf('pages/home');
    const lists = [...root.querySelectorAll('fieldset[data-path]')];
    const tags = lists.find(
      (list) => list.querySelector('legend')?.textContent === 'Tags',
    );
    expect(describedBy(root, tags ?? null)).toStrictEqual(['Tags note']);
    expect(tags?.children[1]?.className).toBe('field-description');
    expect(
      describedBy(root, tags?.querySelector('input') ?? null),
    ).toStrictEqual(['Tag note']);
  });

  it('shows the note of a list of groups under each row, and names it on the row body', async () => {
    const root = await formOf('pages/home');
    const links = [...root.querySelectorAll('fieldset[data-path]')].find(
      (list) => list.querySelector('legend')?.textContent === 'Links',
    );
    expect(describedBy(root, links ?? null)).toStrictEqual(['Links note']);
    const body = links?.querySelector('.row-body');
    expect(describedBy(root, body ?? null)).toStrictEqual(['Link note']);
  });

  it('gives each row of a list of blocks the note of its own type, and the fields of its type their own text', async () => {
    const root = await formOf('pages/home');
    const blocks = [...root.querySelectorAll('fieldset[data-path]')].find(
      (list) => list.querySelector('legend')?.textContent === 'Blocks',
    );
    const rows = [...(blocks?.querySelectorAll('.row-body') ?? [])];
    expect(rows.map((row) => describedBy(root, row))).toStrictEqual([
      ['A large banner.'],
      ['A closing call to action.'],
    ]);
    expect(
      rows.map((row) => [
        row.querySelector('.label')?.firstChild?.textContent,
        describedBy(root, row.querySelector('input')),
      ]),
    ).toStrictEqual([
      ['Hero button', ['The text on the banner button.']],
      ['Closing button', ['The text on the last button.']],
    ]);
  });

  it('shows a union field`s note and its block`s note under the block heading, and names both', async () => {
    const root = await formOf('pages/home');
    const banner = [...root.querySelectorAll('fieldset[data-path]')].find(
      (set) =>
        set.querySelector(':scope > legend')?.textContent === 'Block: cta',
    );
    expect(describedBy(root, banner ?? null)).toStrictEqual([
      'Banner field note',
      'A closing call to action.',
    ]);
    expect(
      [...(banner?.children ?? [])].map(
        (child) => child.className || child.tagName,
      ),
    ).toStrictEqual([
      'LEGEND',
      'field-description',
      'field-description',
      'field',
    ]);
  });

  it('shows the note of the type a root union names, above the fields, and no other', async () => {
    const hero$ = await formOf('landing/hero');
    expect(
      [...hero$.querySelectorAll('.field-description')].map(
        (note) => note.textContent,
      ),
    ).toStrictEqual(['A large banner.', 'The text on the banner button.']);
    expect(
      hero$.querySelector('.form > div:not(.doc-title) > :first-child')
        ?.className,
    ).toBe('field-description');
    const cta$ = await formOf('landing/cta');
    expect(
      [...cta$.querySelectorAll('.field-description')].map(
        (note) => note.textContent,
      ),
    ).toStrictEqual([
      'A closing call to action.',
      'The text on the last button.',
    ]);
  });

  it("names the form's own note's button with the document's readable name, and folds a long note", async () => {
    // Lines of 18 px and a note of 54 px: three lines, which fold behind their button.
    vi.stubGlobal('getComputedStyle', () => ({ lineHeight: '18px' }));
    vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockReturnValue(54);
    try {
      const hero$ = await formOf('landing/hero', (key) =>
        key === 'landing/hero' ? 'Hero page' : undefined,
      );
      const note = hero$.querySelector('#form-help');
      expect(note?.parentElement?.classList.contains('is-folded')).toBe(true);
      expect(
        note?.parentElement
          ?.querySelector('button')
          ?.getAttribute('aria-label'),
      ).toBe('Show more: Hero page');
    } finally {
      vi.restoreAllMocks();
      vi.unstubAllGlobals();
    }
  });
});

describe('DocumentForm: the help text of a list of simple values', () => {
  it("draws the note of the items once, under the list's own, and names it on every item", async () => {
    const root = await formOf('pages/many');
    const rows = [...root.querySelectorAll('.list-row.inline')];
    expect(rows.length).toBe(3);
    // Each row keeps its note hidden, for its control to name; the list draws the note once, under its heading.
    expect(
      rows.map((row) =>
        row.querySelector('.field-description')?.hasAttribute('hidden'),
      ),
    ).toStrictEqual([true, true, true]);
    expect(
      rows.map((row) => describedBy(root, row.querySelector('input'))),
    ).toStrictEqual([['Tag note'], ['Tag note'], ['Tag note']]);
    const list = rows[0]?.closest('fieldset');
    expect(
      [...(list?.querySelectorAll(':scope > .field-description') ?? [])].map(
        (note) => [note.textContent, note.hasAttribute('hidden')],
      ),
    ).toStrictEqual([
      ['Tags note', false],
      ['Tag note', false],
    ]);
  });
});

describe('DocumentForm: the codes of a help text', () => {
  it('draws a code with the saved value its document gave when the form opened, and a code with none as written', async () => {
    const root = await formOf('pages/codes');
    expect(describedBy(root, control(root, 'greetingTemplate'))).toStrictEqual([
      'Keep {store} Shop and {qty} as they are.',
    ]);
  });

  it('draws a code with the unsaved draft of the document it reads from, when that document is not the open one', async () => {
    const { root } = await sessionAndForm(
      'pages/shelf',
      undefined,
      async (session) => {
        await session.open('pages/home');
        await act(() => {
          session.write(['headline'], 'Hello');
        });
      },
    );
    expect(describedBy(root, control(root, 'greetingTemplate'))).toStrictEqual([
      'Keep {store} Hello and {qty} as they are.',
    ]);
  });

  it('draws a code with the value its document holds after a save and after a discard, not the value the form opened with', async () => {
    const { root, session, store } = await sessionAndForm('pages/shelf');
    await act(async () => {
      await session.open('pages/home');
    });
    await act(() => {
      session.write(['headline'], 'Hello');
    });
    // What a save leaves: the saved value is the held one, and the draft is clean.
    store.saved('pages/home', 'r2', session.value.value);
    await act(async () => {
      await session.open('pages/shelf');
    });
    expect(describedBy(root, control(root, 'greetingTemplate'))).toStrictEqual([
      'Keep {store} Hello and {qty} as they are.',
    ]);
    await act(async () => {
      await session.open('pages/home');
    });
    await act(() => {
      session.write(['headline'], 'Bye');
    });
    store.discard('pages/home');
    await act(async () => {
      await session.open('pages/shelf');
    });
    expect(describedBy(root, control(root, 'greetingTemplate'))).toStrictEqual([
      'Keep {store} Hello and {qty} as they are.',
    ]);
  });

  it('draws a code of the open document with its draft value, as the form changes it', async () => {
    const { root, session } = await sessionAndForm('pages/self');
    expect(describedBy(root, control(root, 'greetingTemplate'))).toStrictEqual([
      'Keep {store} Welcome and {qty} as they are.',
    ]);
    await act(() => {
      session.write(['headline'], 'Hello');
    });
    expect(describedBy(root, control(root, 'greetingTemplate'))).toStrictEqual([
      'Keep {store} Hello and {qty} as they are.',
    ]);
  });
});
