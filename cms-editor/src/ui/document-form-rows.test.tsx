// @vitest-environment happy-dom
// Lists as rows: one card of rows, each with a header (the item's title, the dot for a change, Move up, Move down and Remove)
// and a body of fields that opens and closes through the form's shared open state.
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
import { RowButtons } from './list-row.tsx';

const SERVICES: FieldServices = {
  uploadImage: () => Promise.reject(new Error('not used')),
  listPublicImages: () => Promise.reject(new Error('not used')),
  listCollection: () => Promise.reject(new Error('not used')),
};

const SCHEMA = {
  type: 'object',
  properties: {
    cards: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          note: { type: 'string' },
          title: { type: 'string' },
        },
      },
    },
    blocks: {
      type: 'array',
      items: {
        oneOf: [
          {
            type: 'object',
            required: ['type', 'heading'],
            properties: {
              type: { const: 'banner' },
              heading: { type: 'string' },
              links: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: { label: { type: 'string' } },
                },
              },
            },
          },
          {
            type: 'object',
            required: ['type'],
            properties: {
              type: { const: 'spacer' },
              size: { type: 'number' },
            },
          },
        ],
        cmsDiscriminator: 'type',
      },
    },
    tags: { type: 'array', items: { type: 'string' } },
    matrix: {
      type: 'array',
      items: {
        type: 'array',
        description: 'Each row holds words',
        items: { type: 'string' },
      },
    },
  },
};

const VALUE = {
  cards: [
    { note: '', title: 'First card' },
    { note: '', title: '' },
    { note: 'only a note\nsecond line', title: 'Third card' },
  ],
  blocks: [
    { type: 'banner', heading: 'Welcome', links: [{ label: 'Docs' }] },
    {
      type: 'banner',
      heading: 'Second',
      links: [{ label: 'One' }, { label: 'Two' }],
    },
    { type: 'spacer', size: 4 },
  ],
  tags: ['red', 'blue'],
  matrix: [['red'], ['green', 'blue']],
};

function pagesFetch(
  readOnly = false,
  schema: unknown = SCHEMA,
  value: unknown = VALUE,
): FetchLike {
  return async (url) => {
    if (url === '/api/schema')
      return Response.json({
        collections: [
          { name: 'pages', schema, ...(readOnly ? { readOnly } : {}) },
        ],
      });
    return Response.json({
      key: 'pages/one',
      file: 'src/content/pages/one.json',
      format: 'json',
      editable: true,
      buildTime: false,
      revision: 'r1',
      value: structuredClone(value),
    });
  };
}

const roots: HTMLElement[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) {
    render(null, root);
    root.remove();
  }
});

/** Lets Preact render what the last change put on the page, and run the effects of that render. */
const settled = () =>
  act(() => new Promise<void>((resolve) => setTimeout(resolve, 0)));

/** A form of the opened document, on the page (a focus needs the element to be in it). */
async function formOf(
  options: {
    readonly errors?: readonly FieldError[];
    readonly strings?: Strings;
    readonly readOnly?: boolean;
    readonly schema?: unknown;
    readonly value?: unknown;
    readonly onAdded?: (document: string, path: unknown) => void;
  } = {},
) {
  const session = createDocumentSession({
    fetchImpl: pagesFetch(options.readOnly, options.schema, options.value),
    store: createDraftStore(),
    changed: vi.fn(),
  });
  await session.open('pages/one');
  const root = document.createElement('div');
  document.body.append(root);
  roots.push(root);
  const show = (errors: readonly FieldError[] = options.errors ?? []) =>
    render(
      <DocumentForm
        session={session}
        errors={errors}
        previewOrigin={undefined}
        services={SERVICES}
        strings={options.strings ?? en}
        {...(options.onAdded && { onAdded: options.onAdded })}
      />,
      root,
    );
  await act(() => {
    show();
  });
  return { root, session, show };
}

/** The list that has this label. */
function listOf(root: HTMLElement, label: string): HTMLElement {
  const list = [...root.querySelectorAll<HTMLElement>('fieldset')].find(
    (item) =>
      item.querySelector(':scope > legend')?.textContent?.startsWith(label),
  );
  if (list === undefined) throw new Error(`no list ${label}`);
  return list;
}

/** The rows that hold fields, directly in a list. */
function rowsOf(list: HTMLElement): HTMLElement[] {
  return [
    ...list.querySelectorAll<HTMLElement>(':scope > .list-rows > .list-row'),
  ];
}

function toggleOf(row: HTMLElement): HTMLButtonElement {
  const toggle = row.querySelector<HTMLButtonElement>(
    ':scope > .row-head > .row-toggle',
  );
  if (toggle === null) throw new Error('no toggle');
  return toggle;
}

function bodyOf(row: HTMLElement): HTMLElement {
  const body = row.querySelector<HTMLElement>(':scope > .row-body');
  if (body === null) throw new Error('no body');
  return body;
}

/** The title text of a row. */
function titleOf(row: HTMLElement): string | undefined {
  return toggleOf(row).querySelector('.row-title')?.textContent ?? undefined;
}

function typeInto(control: Element, text: string): void {
  (control as HTMLInputElement).value = text;
  control.dispatchEvent(new Event('input'));
}

describe('a list of items with fields', () => {
  it('is one card of rows, each closed, with its title in the header', async () => {
    const { root } = await formOf();
    const cards = listOf(root, 'Cards');
    expect(cards.querySelectorAll(':scope > .list-rows')).toHaveLength(1);
    const rows = rowsOf(cards);
    expect(rows).toHaveLength(3);
    expect(rows.map(titleOf)).toStrictEqual([
      'First card',
      // A row with no text in any field shows its place, and the first text of a row may be in a field that is not the title.
      'Item 2',
      'only a note',
    ]);
    for (const row of rows) {
      expect(toggleOf(row).getAttribute('aria-expanded')).toBe('false');
      expect(bodyOf(row).hidden).toBe(true);
      expect(toggleOf(row).getAttribute('aria-controls')).toBe(bodyOf(row).id);
    }
  });

  it('shows the position of a row that holds no text, and the Spanish word for it in es', async () => {
    const { root } = await formOf({ strings: es });
    expect(titleOf(rowsOf(listOf(root, 'Cards'))[1] as HTMLElement)).toBe(
      'Elemento 2',
    );
  });

  it('opens and closes a row from its toggle, and shows its fields while it is open', async () => {
    const { root, session } = await formOf();
    const row = rowsOf(listOf(root, 'Cards'))[0] as HTMLElement;
    await act(() => {
      toggleOf(row).click();
    });
    expect(toggleOf(row).getAttribute('aria-expanded')).toBe('true');
    expect(bodyOf(row).hidden).toBe(false);
    expect(session.expand.entryOf(['cards', 0]).value.open).toBe(true);
    expect(bodyOf(row).querySelectorAll('input, textarea')).toHaveLength(2);
    await act(() => {
      toggleOf(row).click();
    });
    expect(toggleOf(row).getAttribute('aria-expanded')).toBe('false');
    expect(bodyOf(row).hidden).toBe(true);
    expect(session.expand.entryOf(['cards', 0]).value.open).toBe(false);
  });

  it('keeps the other rows as they are when one opens', async () => {
    const { root } = await formOf();
    const rows = rowsOf(listOf(root, 'Cards'));
    await act(() => {
      toggleOf(rows[1] as HTMLElement).click();
    });
    expect(rows.map((row) => bodyOf(row).hidden)).toStrictEqual([
      true,
      false,
      true,
    ]);
  });

  it('draws the tag of a block after its title, and leaves the tag out where the title reads the same', async () => {
    const { root } = await formOf();
    const rows = rowsOf(listOf(root, 'Blocks'));
    expect(
      rows.map((row) => toggleOf(row).querySelector('.row-block')?.textContent),
    ).toStrictEqual(['Banner', 'Banner', undefined]);
    // A block with no text takes its tag as its name, so the name is the tag's words and not its position.
    expect(rows.map(titleOf)).toStrictEqual(['Welcome', 'Second', 'Spacer']);
    // A row of cards has no type to show.
    expect(
      rowsOf(listOf(root, 'Cards')).every(
        (row) => toggleOf(row).querySelector('.row-block') === null,
      ),
    ).toBe(true);
  });

  it('reads the name of a row before its tag, which is what the button of the row says aloud', async () => {
    const { root } = await formOf();
    const rows = rowsOf(listOf(root, 'Blocks'));
    expect(toggleOf(rows[0] as HTMLElement).textContent).toBe('WelcomeBanner');
    expect(toggleOf(rows[2] as HTMLElement).textContent).toBe('Spacer');
  });

  it('names the buttons of a row by its number, and keeps the Move up of the first row and the Move down of the last disabled', async () => {
    const { root } = await formOf();
    const rows = rowsOf(listOf(root, 'Cards'));
    const names = (row: HTMLElement) =>
      [...row.querySelectorAll(':scope > .row-head .row-actions button')].map(
        (button) => button.getAttribute('aria-label'),
      );
    expect(names(rows[0] as HTMLElement)).toStrictEqual([
      'Move item 1 up',
      'Move item 1 down',
      'Remove item 1',
    ]);
    expect(names(rows[2] as HTMLElement)).toStrictEqual([
      'Move item 3 up',
      'Move item 3 down',
      'Remove item 3',
    ]);
    const disabled = (row: HTMLElement) =>
      [...row.querySelectorAll<HTMLButtonElement>('.row-actions button')].map(
        (button) => button.disabled,
      );
    expect(disabled(rows[0] as HTMLElement)).toStrictEqual([
      true,
      false,
      false,
    ]);
    expect(disabled(rows[1] as HTMLElement)).toStrictEqual([
      false,
      false,
      false,
    ]);
    expect(disabled(rows[2] as HTMLElement)).toStrictEqual([
      false,
      true,
      false,
    ]);
  });
});

describe('the buttons of a row', () => {
  it('draw an icon each, keep their words hidden, and show the labelled name in a tooltip with no title', async () => {
    const { root } = await formOf();
    const row = rowsOf(listOf(root, 'Cards'))[1] as HTMLElement;
    const buttons = [
      ...row.querySelectorAll<HTMLButtonElement>(
        ':scope > .row-head .row-actions button',
      ),
    ];
    expect(
      buttons.map((button) => [
        button.className,
        button.getAttribute('data-tip'),
        button.getAttribute('aria-label'),
        button.hasAttribute('title'),
        button.querySelector('.visually-hidden')?.textContent,
        button.querySelectorAll('svg').length,
      ]),
    ).toStrictEqual([
      [
        'row-up btn-icon',
        'Move item 2 up',
        'Move item 2 up',
        false,
        'Move up',
        1,
      ],
      [
        'row-down btn-icon',
        'Move item 2 down',
        'Move item 2 down',
        false,
        'Move down',
        1,
      ],
      [
        'row-remove btn-icon-danger',
        'Remove item 2',
        'Remove item 2',
        false,
        'Remove',
        1,
      ],
    ]);
    // An arrow up, an arrow down and a bin: each icon is its own drawing.
    const drawings = buttons.map(
      (button) => button.querySelector('svg')?.innerHTML,
    );
    expect(new Set(drawings).size).toBe(3);
    expect(drawings[0]).toContain('M12 19V5');
    expect(drawings[1]).toContain('M12 5v14');
    expect(drawings[2]).toContain('M4 7h16');
  });

  it('are the same in the Spanish form, with the Spanish name in the tooltip', async () => {
    const { root } = await formOf({ strings: es });
    const row = rowsOf(listOf(root, 'Cards'))[0] as HTMLElement;
    expect(
      [...row.querySelectorAll('.row-actions button')].map((button) =>
        button.getAttribute('data-tip'),
      ),
    ).toStrictEqual([es.moveUpItem(1), es.moveDownItem(1), es.removeItemAt(1)]);
  });

  it('are the same in a row of one value', async () => {
    const { root } = await formOf();
    const inline = root.querySelector('.list-row.inline');
    expect(
      [...(inline?.querySelectorAll('.row-actions button') ?? [])].map(
        (button) => button.className,
      ),
    ).toStrictEqual([
      'row-up btn-icon',
      'row-down btn-icon',
      'row-remove btn-icon-danger',
    ]);
  });
});

describe('the Add buttons of a list', () => {
  it('start with a plus icon, and keep their words as their name', async () => {
    const { root } = await formOf();
    const blocks = listOf(root, 'Blocks');
    const add = [...blocks.querySelectorAll('button')].find(
      (button) => button.textContent === 'Add banner block',
    );
    expect(add?.querySelector('svg')?.innerHTML).toContain('M12 5v14M5 12h14');
    expect(add?.firstElementChild?.tagName).toBe('svg');
    const tags = listOf(root, 'Tags');
    const item = [...tags.querySelectorAll('button')].find(
      (button) => button.textContent === en.addListItem('Tags'),
    );
    expect(item?.querySelector('svg')?.innerHTML).toContain('M12 5v14M5 12h14');
    expect(item?.firstElementChild?.tagName).toBe('svg');
  });
});

describe('the words of a block with no title of its own', () => {
  it('are the same on its Add button, its tag and the label of its help text', async () => {
    const block = {
      oneOf: [
        {
          type: 'object',
          required: ['type'],
          description: 'Numbered steps.',
          properties: {
            type: { const: 'howToOrder' },
            size: { type: 'number' },
          },
        },
      ],
      cmsDiscriminator: 'type',
    };
    const { root } = await formOf({
      schema: {
        type: 'object',
        properties: {
          blocks: { type: 'array', items: block },
          hero: block,
        },
      },
      value: { blocks: [], hero: { type: 'howToOrder' } },
    });
    const add = [...listOf(root, 'Blocks').querySelectorAll('button')].find(
      (button) => button.textContent === en.addBlock('how to order'),
    );
    expect(add).toBeDefined();
    await act(() => {
      add?.click();
    });
    const row = rowsOf(listOf(root, 'Blocks')).at(-1) as HTMLElement;
    expect(row.querySelector('.row-toggle')?.textContent).toContain(
      'How to order',
    );
    // A block that is not a row of a list is headed by its words.
    expect(
      [...root.querySelectorAll('legend')].map((legend) => legend.textContent),
    ).toContain(en.blockType('how to order'));
    expect(root.textContent).not.toContain('howToOrder');
  });
});

describe('the title of a row', () => {
  it('follows what is typed, and draws the title text only', async () => {
    const { root, session } = await formOf();
    const row = rowsOf(listOf(root, 'Cards'))[0] as HTMLElement;
    await act(() => {
      toggleOf(row).click();
    });
    const input = bodyOf(row).querySelector<HTMLInputElement>(
      '#field-cards-0-title',
    ) as HTMLInputElement;
    const title = toggleOf(row).querySelector('.row-title');
    const toggle = toggleOf(row);
    input.focus();
    await act(() => {
      typeInto(input, 'Renamed');
    });
    expect(titleOf(row)).toBe('Renamed');
    expect(
      (session.value.value as { cards: { title: string }[] }).cards[0]?.title,
    ).toBe('Renamed');
    // The control, the toggle and the title element are the same ones: typing resets nothing.
    expect(bodyOf(row).querySelector('#field-cards-0-title')).toBe(input);
    expect(document.activeElement).toBe(input);
    expect(toggleOf(row)).toBe(toggle);
    expect(toggleOf(row).querySelector('.row-title')).toBe(title);
    await act(() => {
      typeInto(input, '');
    });
    expect(titleOf(row)).toBe('Item 1');
  });

  it('draws the title of the typed row only: no other row, and nothing else of the form, changes on a page that is drawn again', async () => {
    const { root } = await formOf();
    const cards = listOf(root, 'Cards');
    const rows = rowsOf(cards);
    const row = rows[0] as HTMLElement;
    await act(() => {
      toggleOf(row).click();
    });
    const input = bodyOf(row).querySelector(
      '#field-cards-0-title',
    ) as HTMLInputElement;
    input.focus();
    // The first keystroke flips the dots of the row and of the list above it. Later keystrokes flip nothing.
    await act(() => {
      typeInto(input, 'First card!');
    });
    const text = (element: HTMLElement) =>
      toggleOf(element).querySelector('.row-title')?.firstChild;
    const others = rows.slice(1).map(text);
    const records: MutationRecord[] = [];
    const watcher = new MutationObserver((seen) => records.push(...seen));
    watcher.observe(root, {
      subtree: true,
      childList: true,
      characterData: true,
      attributes: true,
    });
    await act(() => {
      typeInto(input, 'First card!!');
    });
    await act(() => {
      typeInto(input, 'First card!!!');
    });
    records.push(...watcher.takeRecords());
    watcher.disconnect();
    const title = toggleOf(row).querySelector('.row-title') as HTMLElement;
    // Every change is in the text of the typed row's title, but for the typed field's own outline tag, which follows
    // its value.
    expect(records.length).toBeGreaterThan(0);
    for (const record of records)
      if (record.attributeName === 'data-preview-tag')
        expect(record.target).toBe(input.closest('.field'));
      else expect(title.contains(record.target)).toBe(true);
    expect(title.textContent).toBe('First card!!!');
    // The other titles keep their text nodes, and the control keeps the focus.
    expect(rows.slice(1).map(text)).toStrictEqual(others);
    for (const [at, node] of others.entries())
      expect(text(rows[at + 1] as HTMLElement)).toBe(node);
    expect(document.activeElement).toBe(input);
  });

  it('follows the row when it moves', async () => {
    const { root } = await formOf();
    const list = listOf(root, 'Cards');
    await act(() => {
      list
        .querySelector<HTMLButtonElement>('button[aria-label="Move item 3 up"]')
        ?.click();
    });
    expect(rowsOf(list).map(titleOf)).toStrictEqual([
      'First card',
      'only a note',
      'Item 3',
    ]);
  });
});

describe('the button that moved a row', () => {
  it('keeps the focus, and gives it to the other one at an end of the list', async () => {
    const { root } = await formOf();
    const list = listOf(root, 'Cards');
    document.body.append(root);
    const button = (name: string): HTMLButtonElement =>
      list.querySelector(`button[aria-label="${name}"]`) as HTMLButtonElement;
    try {
      await act(() => {
        button('Move item 1 down').click();
      });
      expect(document.activeElement).toBe(button('Move item 2 down'));
      await act(() => {
        button('Move item 2 down').click();
      });
      expect(document.activeElement).toBe(button('Move item 3 up'));
    } finally {
      root.remove();
    }
  });
});

describe('a move that wrote nothing', () => {
  it('takes neither the focus nor the scroll when the row moves later', async () => {
    const root = document.createElement('div');
    document.body.append(root);
    const row = (index: number) => (
      <RowButtons
        strings={en}
        index={index}
        count={4}
        disabled={false}
        onMove={() => false}
        onRemove={() => {}}
      />
    );
    try {
      await act(() => render(row(1), root));
      await act(() => {
        root.querySelector<HTMLButtonElement>('.row-down')?.click();
      });
      await act(() => render(row(2), root));
      expect(document.activeElement).toBe(document.body);
    } finally {
      render(null, root);
      root.remove();
    }
  });
});

describe('the dot on a row', () => {
  it('shows on a closed row with a change inside it, and on no other', async () => {
    const { root } = await formOf();
    const rows = rowsOf(listOf(root, 'Cards'));
    await act(() => {
      toggleOf(rows[2] as HTMLElement).click();
    });
    await act(() => {
      typeInto(
        bodyOf(rows[2] as HTMLElement).querySelector(
          '#field-cards-2-title',
        ) as Element,
        'Changed',
      );
    });
    await act(() => {
      toggleOf(rows[2] as HTMLElement).click();
    });
    expect(bodyOf(rows[2] as HTMLElement).hidden).toBe(true);
    const dots = rows.map(
      (row) => toggleOf(row).querySelectorAll('.draft-dot').length,
    );
    expect(dots).toStrictEqual([0, 0, 1]);
    expect(
      toggleOf(rows[2] as HTMLElement)
        .querySelector('.draft-dot')
        ?.getAttribute('aria-label'),
    ).toBe(en.changedMark);
  });

  it('goes when the change is undone', async () => {
    const { root } = await formOf();
    const row = rowsOf(listOf(root, 'Cards'))[0] as HTMLElement;
    await act(() => {
      toggleOf(row).click();
    });
    const input = bodyOf(row).querySelector('#field-cards-0-title') as Element;
    await act(() => {
      typeInto(input, 'x');
    });
    expect(toggleOf(row).querySelectorAll('.draft-dot')).toHaveLength(1);
    await act(() => {
      typeInto(input, 'First card');
    });
    expect(toggleOf(row).querySelectorAll('.draft-dot')).toHaveLength(0);
  });
});

describe('adding, moving and removing rows', () => {
  it('opens the row that is added, and focuses its first empty required field', async () => {
    const { root, session } = await formOf();
    const blocks = listOf(root, 'Blocks');
    const add = [...blocks.querySelectorAll('button')].find(
      (button) => button.textContent === 'Add banner block',
    );
    await act(() => {
      add?.click();
    });
    await settled();
    const rows = rowsOf(blocks);
    expect(rows).toHaveLength(4);
    const added = rows[3] as HTMLElement;
    expect(toggleOf(added).getAttribute('aria-expanded')).toBe('true');
    expect(bodyOf(added).hidden).toBe(false);
    expect(document.activeElement?.id).toBe('field-blocks-3-heading');
    expect(session.expand.entryOf(['blocks', 3]).value.open).toBe(true);
    // The rows that were there are closed still.
    expect(rows.slice(0, 3).map((row) => bodyOf(row).hidden)).toStrictEqual([
      true,
      true,
      true,
    ]);
  });

  it('opens a row added to a list that asks for no focus', async () => {
    const { root } = await formOf();
    const cards = listOf(root, 'Cards');
    const add = [...cards.querySelectorAll(':scope > button')].find(
      (button) => button.textContent === 'Add to Cards',
    ) as HTMLButtonElement;
    await act(() => {
      add.click();
    });
    const rows = rowsOf(cards);
    expect(rows).toHaveLength(4);
    expect(bodyOf(rows[3] as HTMLElement).hidden).toBe(false);
    expect(titleOf(rows[3] as HTMLElement)).toBe('Item 4');
  });

  it('keeps each row open or closed with the row when it moves, and drops the state of a removed row', async () => {
    const { root, session } = await formOf();
    const cards = listOf(root, 'Cards');
    await act(() => {
      toggleOf(rowsOf(cards)[2] as HTMLElement).click();
    });
    await act(() => {
      cards
        .querySelector<HTMLButtonElement>('button[aria-label="Move item 3 up"]')
        ?.click();
    });
    expect(rowsOf(cards).map((row) => bodyOf(row).hidden)).toStrictEqual([
      true,
      false,
      true,
    ]);
    expect(session.expand.entryOf(['cards', 1]).value.open).toBe(true);
    await act(() => {
      cards
        .querySelector<HTMLButtonElement>('button[aria-label="Remove item 2"]')
        ?.click();
    });
    expect(rowsOf(cards)).toHaveLength(2);
    expect(rowsOf(cards).map((row) => bodyOf(row).hidden)).toStrictEqual([
      true,
      true,
    ]);
  });

  it('disables the buttons of a list of a read-only document, and leaves its rows to open and read', async () => {
    const { root } = await formOf({ readOnly: true });
    const cards = listOf(root, 'Cards');
    const buttons = [
      ...cards.querySelectorAll<HTMLButtonElement>('button:not(.row-toggle)'),
    ];
    expect(buttons.length).toBeGreaterThan(0);
    expect(buttons.every((button) => button.disabled)).toBe(true);
    const row = rowsOf(cards)[0] as HTMLElement;
    expect(toggleOf(row).disabled).toBe(false);
    await act(() => {
      toggleOf(row).click();
    });
    expect(bodyOf(row).hidden).toBe(false);
    expect(
      [...bodyOf(row).querySelectorAll('input')].every(
        (input) => input.disabled,
      ),
    ).toBe(true);
  });
});

describe('a list of one value', () => {
  it('keeps its control in the row, between no header and the buttons, and has nothing to open', async () => {
    const { root } = await formOf();
    const tags = listOf(root, 'Tags');
    const rows = [
      ...tags.querySelectorAll<HTMLElement>(':scope > .list-rows > .list-row'),
    ];
    expect(rows).toHaveLength(2);
    for (const row of rows) {
      expect(row.classList.contains('inline')).toBe(true);
      expect(row.querySelector('.row-toggle')).toBeNull();
      expect(row.querySelector('.row-body')).toBeNull();
      expect(row.querySelector('input')?.hidden).toBe(false);
    }
    expect(rows.map((row) => row.querySelector('input')?.value)).toStrictEqual([
      'red',
      'blue',
    ]);
  });
});

describe('reveal in a list of rows', () => {
  it('opens every row on the way to a field in a nested list, then focuses it', async () => {
    const { root, session } = await formOf();
    const outer = rowsOf(listOf(root, 'Blocks'))[1] as HTMLElement;
    expect(bodyOf(outer).hidden).toBe(true);
    session.expand.reveal(['blocks', 1, 'links', 1, 'label'], 'form');
    await settled();
    expect(bodyOf(outer).hidden).toBe(false);
    const inner = rowsOf(listOf(outer, 'Links'))[1] as HTMLElement;
    expect(bodyOf(inner).hidden).toBe(false);
    expect(toggleOf(inner).getAttribute('aria-expanded')).toBe('true');
    expect(document.activeElement?.id).toBe('field-blocks-1-links-1-label');
    // The other rows stay as they were.
    expect(
      bodyOf(rowsOf(listOf(root, 'Blocks'))[0] as HTMLElement).hidden,
    ).toBe(true);
    expect(
      bodyOf(rowsOf(listOf(outer, 'Links'))[0] as HTMLElement).hidden,
    ).toBe(true);
  });

  it('opens the row it is asked to reveal, and focuses its first field', async () => {
    const { root, session } = await formOf();
    session.expand.reveal(['cards', 2], 'form');
    await settled();
    const row = rowsOf(listOf(root, 'Cards'))[2] as HTMLElement;
    expect(bodyOf(row).hidden).toBe(false);
    expect(document.activeElement?.id).toBe('field-cards-2-note');
  });

  it('focuses the first field of a block row it is asked to reveal', async () => {
    const { root, session } = await formOf();
    session.expand.reveal(['blocks', 2], 'form');
    await settled();
    const row = rowsOf(listOf(root, 'Blocks'))[2] as HTMLElement;
    expect(bodyOf(row).hidden).toBe(false);
    expect(document.activeElement?.id).toBe('field-blocks-2-size');
  });

  it('opens a closed row when a message of the last refused draft names a field inside it', async () => {
    const errors: FieldError[] = [
      {
        key: 'pages/one',
        path: ['cards', 2, 'title'],
        message: 'Too long',
      },
    ];
    const { root } = await formOf({ errors });
    const rows = rowsOf(listOf(root, 'Cards'));
    expect(rows.map((row) => bodyOf(row).hidden)).toStrictEqual([
      true,
      true,
      false,
    ]);
    expect(
      bodyOf(rows[2] as HTMLElement).querySelector('.error')?.textContent,
    ).toBe('Too long');
  });

  it('pulses the card of the field it brings the user to, and no other', async () => {
    const { root, session } = await formOf();
    session.expand.reveal(['cards', 0, 'title'], 'form');
    await settled();
    const field = root.querySelector('#field-cards-0-title')?.closest('.field');
    expect(field?.hasAttribute('data-arrival')).toBe(true);
    expect(root.querySelectorAll('[data-arrival]')).toHaveLength(1);
    expect(document.activeElement?.id).toBe('field-cards-0-title');
  });
});

describe('a list of lists', () => {
  it('keeps the arrows and Remove of each row, and they move and remove it', async () => {
    const { root } = await formOf();
    const buttonOf = (row: HTMLElement, name: string) =>
      row.querySelector<HTMLButtonElement>(`:scope > .row-actions > .${name}`);
    const rows = rowsOf(listOf(root, 'Matrix'));
    expect(rows).toHaveLength(2);
    expect(buttonOf(rows[0] as HTMLElement, 'row-up')?.disabled).toBe(true);
    expect(buttonOf(rows[0] as HTMLElement, 'row-down')?.disabled).toBe(false);
    expect(buttonOf(rows[1] as HTMLElement, 'row-down')?.disabled).toBe(true);
    expect(buttonOf(rows[1] as HTMLElement, 'row-remove')?.disabled).toBe(
      false,
    );
    const valuesOf = (row: HTMLElement | undefined) =>
      [...(row?.querySelectorAll<HTMLInputElement>('input') ?? [])].map(
        (input) => input.value,
      );
    await act(() => {
      buttonOf(rows[0] as HTMLElement, 'row-down')?.click();
    });
    expect(valuesOf(rowsOf(listOf(root, 'Matrix'))[0])).toStrictEqual([
      'green',
      'blue',
    ]);
    await act(() => {
      buttonOf(
        rowsOf(listOf(root, 'Matrix'))[0] as HTMLElement,
        'row-remove',
      )?.click();
    });
    expect(rowsOf(listOf(root, 'Matrix')).map(valuesOf)).toStrictEqual([
      ['red'],
    ]);
  });

  it('draws the help text of its items once in each row, and not under the list', async () => {
    const { root } = await formOf();
    const list = listOf(root, 'Matrix');
    const noteIn = (element: Element) =>
      element.textContent?.split('Each row holds words').length ?? 1;
    expect(
      [...list.querySelectorAll(':scope > .field-description')].map(noteIn),
    ).toStrictEqual([]);
    expect(rowsOf(list).map(noteIn)).toStrictEqual([2, 2]);
  });
});

describe('a row of one value', () => {
  it('names its control as changed while the value differs from the saved one', async () => {
    const { root } = await formOf();
    const row = rowsOf(listOf(root, 'Tags'))[1] as HTMLElement;
    expect(row.querySelector('label.row-mark')?.textContent).toBe('Tags 2');
    await act(() => {
      typeInto(row.querySelector('input') as Element, 'green');
    });
    // The name is the label's text and its dot: the dot's own name is the changed word, so the control reads "Tags 2 …".
    expect(
      row
        .querySelector('label.row-mark .draft-dot')
        ?.getAttribute('aria-label'),
    ).toBe(en.changedMark);
    expect(row.querySelector('label.row-mark')?.textContent).toBe('Tags 2');
  });

  it('draws no label, names its control with its position, and ends with the mark, Undo, the icon, the arrows and remove', async () => {
    const { root } = await formOf();
    const row = rowsOf(listOf(root, 'Tags'))[1] as HTMLElement;
    expect(row.querySelector('.label-line, .label')).toBeNull();
    const name = row.querySelector('label.row-mark');
    expect(name?.textContent).toBe('Tags 2');
    expect(name?.getAttribute('for')).toBe(row.querySelector('input')?.id);
    expect(
      [...(row.querySelector('.row-end')?.children ?? [])].map(
        (child) => child.className,
      ),
    ).toStrictEqual(['row-mark', 'undo-slot', 'row-actions']);
  });
});

describe('a list of one length', () => {
  const pair = { type: 'array', minItems: 2, maxItems: 2 };
  const card = { type: 'object', properties: { label: { type: 'string' } } };
  const schema = {
    type: 'object',
    properties: {
      sides: { ...pair, items: card },
      words: { ...pair, items: { type: 'string' } },
      types: {
        ...pair,
        items: {
          oneOf: [
            {
              type: 'object',
              required: ['type'],
              properties: { type: { const: 'spacer' } },
            },
          ],
          cmsDiscriminator: 'type',
        },
      },
    },
  };
  const sidesOf = (count: number) => ({
    sides: Array.from({ length: count }, (_, i) => ({ label: `${i}` })),
    words: Array.from({ length: count }, (_, i) => `${i}`),
    types: Array.from({ length: count }, () => ({ type: 'spacer' })),
  });

  /** What each list offers: its Add button, and the Remove buttons of its rows. */
  const offers = (root: HTMLElement) =>
    ['Sides', 'Words', 'Types'].map((label) => {
      const list = listOf(root, label);
      return [
        list.querySelectorAll(':scope > button').length,
        list.querySelectorAll('.row-remove').length,
      ];
    });

  it.each([
    ['shorter than its length is added to, not removed from', 1, [1, 0]],
    ['at its length is neither', 2, [0, 0]],
    ['longer is removed from, not added to', 3, [0, 3]],
  ])('%s', async (_, count, [add, remove]) => {
    const { root } = await formOf({ schema, value: sidesOf(count) });
    expect(offers(root)).toStrictEqual([
      [add, remove],
      [add, remove],
      [add, remove],
    ]);
  });
});

describe('an add', () => {
  it('tells the path of the new item', async () => {
    const onAdded = vi.fn();
    const { root } = await formOf({ onAdded });
    for (const label of ['Cards', 'Tags']) {
      const add = listOf(root, label).querySelector<HTMLButtonElement>(
        ':scope > button',
      );
      await act(() => add?.click());
    }
    expect(onAdded.mock.calls).toStrictEqual([
      ['pages/one', ['cards', 3]],
      ['pages/one', ['tags', 2]],
    ]);
  });
});

describe('a row added after one was removed', () => {
  it('says what it misses, though it starts with the value the removed one had', async () => {
    const text = { type: 'string' };
    const card = {
      type: 'object',
      properties: { name: text, tone: { ...text, enum: ['dark', 'light'] } },
      required: ['name', 'tone'],
    };
    const { root } = await formOf({
      schema: {
        type: 'object',
        properties: { cards: { type: 'array', items: card } },
      },
      value: {
        cards: [
          { name: 'A', tone: 'dark' },
          { name: 'B', tone: 'dark' },
        ],
      },
    });
    const cards = listOf(root, 'Cards');
    const remove = [
      ...cards.querySelectorAll<HTMLButtonElement>('.row-remove'),
    ];
    await act(() => remove[0]?.click());
    await act(() =>
      cards.querySelector<HTMLButtonElement>(':scope > button')?.click(),
    );
    expect(cards.textContent).toContain(en.toFillIn(1));
  });
});

describe('a closed row with a refused value', () => {
  const TOO_LONG: FieldError[] = [
    { key: 'pages/one', path: ['cards', 2, 'title'], message: 'Too long' },
  ];
  const lineOf = (row: HTMLElement) =>
    row.querySelector<HTMLElement>(':scope > .row-refusal');

  it('says it under its heading while closed, and describes the toggle with it', async () => {
    const { root, show } = await formOf({ errors: TOO_LONG });
    const [first, , third] = rowsOf(listOf(root, 'Cards')) as HTMLElement[];
    // The refusal opens the row: the message is at its field.
    expect(lineOf(third as HTMLElement)).toBeNull();
    expect(
      toggleOf(third as HTMLElement).hasAttribute('aria-describedby'),
    ).toBe(false);
    await act(() => toggleOf(third as HTMLElement).click());
    const line = lineOf(third as HTMLElement);
    expect(line?.textContent).toBe('Title: Too long');
    expect(line?.id).not.toBe('');
    expect(
      toggleOf(third as HTMLElement).getAttribute('aria-describedby'),
    ).toBe(line?.id);
    expect(lineOf(first as HTMLElement)).toBeNull();
    await act(() => show([]));
    expect(lineOf(third as HTMLElement)).toBeNull();
  });

  it('stays closed when the click that draws the form says so', async () => {
    const { root, session, show } = await formOf();
    await act(() => {
      session.expand.revealPart(['cards', 2], 'page', true);
      show(TOO_LONG);
    });
    await settled();
    const third = rowsOf(listOf(root, 'Cards'))[2] as HTMLElement;
    expect(bodyOf(third).hidden).toBe(true);
    expect(lineOf(third)?.textContent).toBe('Title: Too long');
  });
});

describe('a row that a click on the page shows closed', () => {
  const tintedOf = (root: HTMLElement) =>
    [...root.querySelectorAll('.list-row.is-tinted')].map((row) =>
      row.getAttribute('data-path'),
    );
  const shut = async () => {
    const made = await formOf();
    const outside = document.createElement('button');
    document.body.append(outside);
    roots.push(outside);
    await act(() => made.session.expand.revealPart(['cards', 1], 'page', true));
    await settled();
    const row = () => rowsOf(listOf(made.root, 'Cards'))[1] as HTMLElement;
    return { ...made, row, outside };
  };

  it('is closed and tinted, with the focus on its heading and no passing wash', async () => {
    const { root, row } = await shut();
    expect(bodyOf(row()).hidden).toBe(true);
    expect(tintedOf(root)).toStrictEqual(['["cards",1]']);
    expect(document.activeElement).toBe(toggleOf(row()));
    expect(root.querySelector('[data-arrival]')).toBeNull();
    await act(() => toggleOf(row()).click());
    expect(bodyOf(row()).hidden).toBe(false);
    expect(tintedOf(root)).toStrictEqual(['["cards",1]']);
  });

  it('keeps the tint on the row that its arrow moves', async () => {
    const { root, row } = await shut();
    const up = row().querySelector<HTMLButtonElement>(
      ':scope > .row-head .row-up',
    );
    await act(() => {
      up?.focus();
      up?.click();
    });
    await settled();
    expect(tintedOf(root)).toStrictEqual(['["cards",0]']);
  });

  it.each([
    [
      'the focus of another row',
      (made: Awaited<ReturnType<typeof shut>>) =>
        toggleOf(rowsOf(listOf(made.root, 'Cards'))[0] as HTMLElement).focus(),
    ],
    [
      'the focus leaving the form',
      (made: Awaited<ReturnType<typeof shut>>) => made.outside.focus(),
    ],
    [
      'a press elsewhere in the form',
      (made: Awaited<ReturnType<typeof shut>>) =>
        made.root
          .querySelector('[data-document-heading]')
          ?.dispatchEvent(new Event('pointerdown', { bubbles: true })),
    ],
  ])('loses the tint at %s', async (_, choose) => {
    const made = await shut();
    await act(() => {
      choose(made);
    });
    expect(tintedOf(made.root)).toStrictEqual([]);
  });

  it('keeps the tint at a press on its own heading', async () => {
    const { root, row } = await shut();
    await act(() => {
      toggleOf(row()).dispatchEvent(
        new Event('pointerdown', { bubbles: true }),
      );
    });
    expect(tintedOf(root)).toStrictEqual(['["cards",1]']);
  });
});
