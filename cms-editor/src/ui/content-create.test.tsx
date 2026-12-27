// @vitest-environment happy-dom
import type { DocumentListBody, DocumentListItem } from 'cms-contract';
import { render } from 'preact';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ApiResult } from '../api/api.ts';
import { existsText } from '../api/messages.ts';
import { en } from '../strings/en.ts';
import { ContentCreate, type ContentCreateProps } from './content-create.tsx';

afterEach(() => {
  document.body.replaceChildren();
});

function must<T>(value: T | null | undefined): T {
  if (value === null || value === undefined) throw new Error('not found');
  return value;
}

/** Lets the answer of the collection's read, and the render it causes, happen. */
async function settle(): Promise<void> {
  for (let turn = 0; turn < 3; turn += 1) {
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
  }
}

function documentOf(key: string): DocumentListItem {
  return {
    key,
    revision: 'r1',
    format: 'md',
    editable: true,
    buildTime: false,
    title: key,
  };
}

function mount(
  overrides: Partial<ContentCreateProps> = {},
  documents: readonly DocumentListItem[] = [],
) {
  const root = document.createElement('div');
  document.body.append(root);
  const listCollection = vi.fn(
    async (): Promise<ApiResult<DocumentListBody>> => ({
      ok: true,
      body: { documents },
    }),
  );
  const onCreate = vi.fn();
  const onCancel = vi.fn();
  const props: ContentCreateProps = {
    strings: en,
    collections: ['blog', 'pricing'],
    listCollection,
    onCreate,
    onCancel,
    ...overrides,
  };
  render(<ContentCreate {...props} />, root);
  return { root, listCollection, onCreate, onCancel };
}

function titleInput(root: HTMLElement): HTMLInputElement {
  return must(root.querySelector<HTMLInputElement>('input[type="text"]'));
}

async function typeTitle(root: HTMLElement, text: string): Promise<void> {
  const input = titleInput(root);
  input.value = text;
  input.dispatchEvent(new Event('input'));
  await settle();
}

function submit(root: HTMLElement): void {
  must(root.querySelector<HTMLFormElement>('form')).dispatchEvent(
    new Event('submit', { cancelable: true }),
  );
}

function alertText(root: HTMLElement): string | null | undefined {
  return root.querySelector('[role="alert"]')?.textContent;
}

describe('ContentCreate: collection names', () => {
  it('names each collection as the tree does: its label, else its readable name, with the code name as the value', () => {
    const { root } = mount({
      collections: ['articles', 'guides'],
      labels: new Map([['articles', 'Journal']]),
    });
    const options = [
      ...root.querySelectorAll<HTMLOptionElement>('select option'),
    ];
    expect(options.map((o) => o.textContent)).toStrictEqual([
      'Journal',
      'Guides',
    ]);
    expect(options.map((o) => o.value)).toStrictEqual(['articles', 'guides']);
  });

  it('names the fixed collections as not offered by their labels, apart from the choices', () => {
    const { root } = mount({
      collections: ['articles'],
      fixed: ['pages', 'settings'],
      labels: new Map([['pages', 'Static pages']]),
    });
    expect(root.querySelector('.content-create-fixed')?.textContent).toBe(
      en.newDocumentFixed('Static pages, Settings'),
    );
    expect(
      [...root.querySelectorAll('select option')].map((o) => o.textContent),
    ).toStrictEqual(['Articles']);
  });

  it('shows no such line when no collection is fixed', () => {
    const { root } = mount();
    expect(root.querySelector('.content-create-fixed')).toBeNull();
  });
});

describe('ContentCreate', () => {
  it('draws Create as the filled call to action, and Cancel beside it at the same size', () => {
    const { root } = mount();
    const buttons = [...root.querySelectorAll('button')];
    expect(
      buttons.map((button) => [button.textContent, button.className]),
    ).toStrictEqual([
      [en.createDocument, 'btn-cta btn-filled'],
      [en.cancel, 'btn-cta'],
    ]);
    expect(buttons[0]?.getAttribute('type')).toBe('submit');
  });

  it('shows the id the typed title gives', async () => {
    const { root } = mount();
    await typeTitle(root, 'Spring Notes');
    expect(root.querySelector('.content-create-id')?.textContent).toBe(
      'Id: spring-notes',
    );
  });

  it('refuses a title that gives no id, and reads no collection', async () => {
    const { root, listCollection, onCreate } = mount();
    await typeTitle(root, '!!! ???');
    submit(root);
    await settle();
    expect(alertText(root)).toBe(en.newDocumentNoId);
    expect(listCollection).not.toHaveBeenCalled();
    expect(onCreate).not.toHaveBeenCalled();
  });

  it('refuses an id that a document of the collection already has, with the text a save gives', async () => {
    const { root, listCollection, onCreate } = mount({}, [
      { ...documentOf('blog/blog-1'), title: 'First post' },
    ]);
    await typeTitle(root, 'Blog 1');
    submit(root);
    await settle();
    expect(listCollection).toHaveBeenCalledWith('blog');
    // The document that is there is named as its form names it, not by its id.
    expect(alertText(root)).toBe(existsText('First post'));
    expect(onCreate).not.toHaveBeenCalled();
  });

  it('asks for the type of a root-union collection before the title, and opens the document with the chosen type', async () => {
    const rootTypes = new Map([['pages', ['text', 'count']]]);
    const { root, onCreate, listCollection } = mount({
      collections: ['pages', 'blog'],
      rootTypes,
    });
    const typeSelect = () =>
      must(
        [...root.querySelectorAll('label')]
          .find((label) => label.textContent?.startsWith(en.documentType))
          ?.querySelector<HTMLSelectElement>('select'),
      );
    expect(
      [...typeSelect().querySelectorAll('option')].map(
        (option) => option.textContent,
      ),
    ).toStrictEqual(['text', 'count']);
    expect(typeSelect().value).toBe('text');
    typeSelect().value = 'count';
    typeSelect().dispatchEvent(new Event('change'));
    await settle();
    expect(typeSelect().value).toBe('count');
    await typeTitle(root, 'Hi');
    submit(root);
    await settle();
    expect(listCollection).toHaveBeenCalledWith('pages');
    expect(onCreate).toHaveBeenCalledWith('pages/hi', 'Hi', 'count');
  });

  it('offers no type for a collection that is not a root union, and changes the types with the collection', async () => {
    const { root, onCreate } = mount({
      collections: ['pages', 'blog'],
      rootTypes: new Map([['pages', ['text']]]),
    });
    expect(root.querySelectorAll('select')).toHaveLength(2);
    const select = must(root.querySelector<HTMLSelectElement>('select'));
    select.value = 'blog';
    select.dispatchEvent(new Event('change'));
    await settle();
    expect(root.querySelectorAll('select')).toHaveLength(1);
    await typeTitle(root, 'Notes');
    submit(root);
    await settle();
    expect(onCreate).toHaveBeenCalledWith('blog/notes', 'Notes', undefined);
  });

  it('opens the new document in the chosen collection, with the title trimmed', async () => {
    const { root, onCreate } = mount();
    const select = must(root.querySelector<HTMLSelectElement>('select'));
    select.value = 'pricing';
    select.dispatchEvent(new Event('change'));
    await typeTitle(root, '  Plans  ');
    submit(root);
    await settle();
    expect(onCreate).toHaveBeenCalledWith('pricing/plans', 'Plans', undefined);
  });

  it('shows the failure when the collection cannot be read, and opens nothing', async () => {
    const { root, onCreate } = mount({
      listCollection: async () => ({
        ok: false,
        failure: { kind: 'network', status: 0, text: 'offline' },
      }),
    });
    await typeTitle(root, 'Notes');
    submit(root);
    await settle();
    expect(alertText(root)).toBe(en.contentLoadFailed('blog'));
    expect(onCreate).not.toHaveBeenCalled();
  });

  it('clears a refusal when the title changes', async () => {
    const { root } = mount();
    await typeTitle(root, '!!!');
    submit(root);
    await settle();
    expect(alertText(root)).toBe(en.newDocumentNoId);
    await typeTitle(root, 'Notes');
    expect(root.querySelector('[role="alert"]')).toBeNull();
  });

  it('starts with an empty title and shows no id line, also when the title gives no id', async () => {
    const { root } = mount();
    expect(titleInput(root).value).toBe('');
    expect(root.querySelector('.content-create-id')).toBeNull();
    await typeTitle(root, '!!! ???');
    expect(root.querySelector('.content-create-id')).toBeNull();
  });

  it('prevents the browser from submitting the form itself', () => {
    const { root } = mount();
    const event = new Event('submit', { cancelable: true });
    must(root.querySelector<HTMLFormElement>('form')).dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
  });

  it('reads the collection once while a read is pending, and marks the form busy until it answers', async () => {
    let answer!: (result: ApiResult<DocumentListBody>) => void;
    const listCollection = vi.fn(
      () =>
        new Promise<ApiResult<DocumentListBody>>((resolve) => {
          answer = resolve;
        }),
    );
    const { root, onCreate } = mount({ listCollection });
    const button = must(root.querySelector('button[type="submit"]'));
    await typeTitle(root, 'Notes');
    submit(root);
    await settle();
    expect(button.getAttribute('aria-busy')).toBe('true');
    submit(root);
    await settle();
    expect(listCollection).toHaveBeenCalledOnce();
    answer({ ok: true, body: { documents: [] } });
    await settle();
    expect(onCreate).toHaveBeenCalledWith('blog/notes', 'Notes', undefined);
    expect(button.getAttribute('aria-busy')).toBeNull();
  });

  it('clears the refusal of an earlier submit as soon as it is submitted again', async () => {
    let answer!: (result: ApiResult<DocumentListBody>) => void;
    const listCollection = vi.fn(
      () =>
        new Promise<ApiResult<DocumentListBody>>((resolve) => {
          answer = resolve;
        }),
    );
    const { root } = mount({ listCollection });
    await typeTitle(root, 'Blog 1');
    submit(root);
    answer({ ok: true, body: { documents: [documentOf('blog/blog-1')] } });
    await settle();
    expect(alertText(root)).toBe(existsText('blog/blog-1'));
    submit(root);
    await settle();
    expect(root.querySelector('[role="alert"]')).toBeNull();
    answer({ ok: true, body: { documents: [] } });
  });

  it('opens a new id when the collection has other documents', async () => {
    const { root, onCreate } = mount({}, [documentOf('blog/other')]);
    await typeTitle(root, 'Notes');
    submit(root);
    await settle();
    expect(root.querySelector('[role="alert"]')).toBeNull();
    expect(onCreate).toHaveBeenCalledWith('blog/notes', 'Notes', undefined);
  });

  it('closes without a document when cancelled', () => {
    const { root, onCancel, onCreate } = mount();
    const buttons = root.querySelectorAll<HTMLButtonElement>('button');
    must(buttons[1]).click();
    expect(onCancel).toHaveBeenCalledOnce();
    expect(onCreate).not.toHaveBeenCalled();
  });
});

/** A collection read the test answers when it chooses. */
function heldList(): {
  readonly listCollection: () => Promise<ApiResult<DocumentListBody>>;
  readonly answer: (documents: readonly DocumentListItem[]) => void;
} {
  let answer: (result: ApiResult<DocumentListBody>) => void = () => undefined;
  const listing = new Promise<ApiResult<DocumentListBody>>((done) => {
    answer = done;
  });
  return {
    listCollection: () => listing,
    answer: (documents) => answer({ ok: true, body: { documents } }),
  };
}

describe('ContentCreate: a list read that answers after the form is gone', () => {
  it('opens nothing when the form was cancelled while the list was read', async () => {
    const held = heldList();
    const { root, onCreate, onCancel } = mount({
      listCollection: held.listCollection,
    });
    await typeTitle(root, 'Notes');
    submit(root);
    must(root.querySelectorAll<HTMLButtonElement>('button')[1]).click();
    expect(onCancel).toHaveBeenCalledOnce();
    held.answer([]);
    await settle();
    expect(onCreate).not.toHaveBeenCalled();
  });

  it('opens nothing when the form was unmounted while the list was read', async () => {
    const held = heldList();
    const { root, onCreate } = mount({ listCollection: held.listCollection });
    await typeTitle(root, 'Notes');
    submit(root);
    render(null, root);
    held.answer([]);
    await settle();
    expect(onCreate).not.toHaveBeenCalled();
  });

  it('still opens the document when the form was neither cancelled nor unmounted', async () => {
    const held = heldList();
    const { root, onCreate } = mount({ listCollection: held.listCollection });
    await typeTitle(root, 'Notes');
    submit(root);
    held.answer([]);
    await settle();
    expect(onCreate).toHaveBeenCalledWith('blog/notes', 'Notes', undefined);
  });
});

describe('ContentCreate: a document opened while the list is read', () => {
  it('drops the submission, leaves the button idle, and submits again', async () => {
    let opens = 0;
    const held = heldList();
    const { root, onCreate } = mount({
      listCollection: held.listCollection,
      openCount: () => opens,
    });
    await typeTitle(root, 'Notes');
    submit(root);
    opens += 1;
    held.answer([]);
    await settle();
    expect(onCreate).not.toHaveBeenCalled();
    expect(
      must(root.querySelector('button[type="submit"]')).hasAttribute(
        'aria-busy',
      ),
    ).toBe(false);
    submit(root);
    await settle();
    expect(onCreate).toHaveBeenCalledWith('blog/notes', 'Notes', undefined);
  });
});

describe('ContentCreate: a cancelled submission', () => {
  it('stays dropped when a later submission is pending, and the later one still opens its document', async () => {
    const first = heldList();
    const second = heldList();
    let reads = 0;
    const { root, onCreate } = mount({
      listCollection: () => {
        reads += 1;
        return reads === 1 ? first.listCollection() : second.listCollection();
      },
    });
    await typeTitle(root, 'Notes');
    submit(root);
    must(root.querySelectorAll<HTMLButtonElement>('button')[1]).click();
    await typeTitle(root, 'Plans');
    submit(root);
    first.answer([]);
    await settle();
    expect(onCreate).not.toHaveBeenCalled();
    second.answer([]);
    await settle();
    expect(onCreate).toHaveBeenCalledOnce();
    expect(onCreate).toHaveBeenCalledWith('blog/plans', 'Plans', undefined);
  });

  it('leaves the button idle', async () => {
    const held = heldList();
    const { root } = mount({ listCollection: held.listCollection });
    await typeTitle(root, 'Notes');
    submit(root);
    await settle();
    const create = must(root.querySelector('button[type="submit"]'));
    expect(create.hasAttribute('aria-busy')).toBe(true);
    must(root.querySelectorAll<HTMLButtonElement>('button')[1]).click();
    await settle();
    expect(create.hasAttribute('aria-busy')).toBe(false);
    held.answer([]);
    await settle();
  });
});
