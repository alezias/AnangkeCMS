// @vitest-environment happy-dom
import type {
  DocumentListBody,
  DocumentListItem,
  SchemaBody,
} from 'cms-contract';
import { render } from 'preact';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ApiResult } from '../api/api.ts';
import { en } from '../strings/en.ts';
import { ContentTree, type ContentTreeProps } from './content-tree.tsx';

afterEach(() => {
  document.body.replaceChildren();
});

/** Lets the effects run and Preact render what they changed. Preact runs an effect after a frame, so two frames pass first. */
async function flush(): Promise<void> {
  for (let frame = 0; frame < 2; frame += 1) {
    await new Promise<void>((resolve) =>
      requestAnimationFrame(() => resolve()),
    );
  }
  await new Promise<void>((resolve) => setTimeout(resolve, 0));
}

function must<T>(value: T | null | undefined): T {
  if (value === null || value === undefined) throw new Error('not found');
  return value;
}

function item(
  key: string,
  title: string,
  extra: Partial<DocumentListItem> = {},
): DocumentListItem {
  return {
    key,
    revision: 'r1',
    format: 'md',
    editable: true,
    buildTime: false,
    title,
    ...extra,
  };
}

const FAILURE: ApiResult<DocumentListBody> = {
  ok: false,
  failure: { kind: 'network', status: 0, text: 'offline' },
};

/** Fake services: `lists` answers each collection (`'fail'` for a failed read). */
function fakeServices(
  lists: Record<string, readonly DocumentListItem[] | 'fail'>,
) {
  const schema: ApiResult<SchemaBody> = {
    ok: true,
    body: { collections: [{ name: 'blog' }, { name: 'faq' }] },
  };
  const readSchema = vi.fn(async (): Promise<ApiResult<SchemaBody>> => schema);
  const listCollection = vi.fn(
    async (name: string): Promise<ApiResult<DocumentListBody>> => {
      const documents = lists[name];
      if (documents === undefined || documents === 'fail') return FAILURE;
      return { ok: true, body: { documents } };
    },
  );
  return { readSchema, listCollection };
}

function mount(
  overrides: Partial<ContentTreeProps> = {},
  lists: Record<string, readonly DocumentListItem[] | 'fail'> = {},
) {
  const root = document.createElement('div');
  document.body.append(root);
  const services = fakeServices(lists);
  const props: ContentTreeProps = {
    strings: en,
    ...services,
    dirty: [],
    errored: [],
    onOpen: vi.fn(),
    ...overrides,
  };
  render(<ContentTree {...props} />, root);
  return { root, props, ...services };
}

const toggleOf = (root: HTMLElement) =>
  must(root.querySelector<HTMLButtonElement>('.content-tree-toggle'));
const rowOf = (root: HTMLElement, id: string) =>
  root.querySelector<HTMLElement>(`[data-tree-id="${id}"]`);
const searchOf = (root: HTMLElement) =>
  must(root.querySelector<HTMLInputElement>('input[type="search"]'));

function typeIntoSearch(root: HTMLElement, text: string): void {
  const input = searchOf(root);
  input.value = text;
  input.dispatchEvent(new Event('input', { bubbles: true }));
}

describe('ContentTree', () => {
  it('is collapsed at first, and reads nothing until it opens', () => {
    const { root, readSchema, listCollection } = mount();
    expect(toggleOf(root).getAttribute('aria-expanded')).toBe('false');
    expect(
      must(root.querySelector('#content-tree-body')).hasAttribute('hidden'),
    ).toBe(true);
    expect(readSchema).not.toHaveBeenCalled();
    expect(listCollection).not.toHaveBeenCalled();
  });

  it('reads the schema when it opens, and a collection when its row opens', async () => {
    const { root, readSchema, listCollection } = mount(
      {},
      {
        blog: [item('blog/a', 'Alpha')],
      },
    );
    toggleOf(root).click();
    await flush();
    expect(toggleOf(root).getAttribute('aria-expanded')).toBe('true');
    expect(readSchema).toHaveBeenCalledTimes(1);
    expect(rowOf(root, 'collection:blog')).not.toBeNull();
    expect(rowOf(root, 'collection:faq')).not.toBeNull();
    expect(listCollection).not.toHaveBeenCalled();

    must(rowOf(root, 'collection:blog')).click();
    await flush();
    expect(listCollection).toHaveBeenCalledTimes(1);
    expect(listCollection).toHaveBeenCalledWith('blog');
    expect(must(rowOf(root, 'document:blog/a')).textContent).toContain('Alpha');
  });

  it('shows the state of each document as a badge', async () => {
    const { root } = mount(
      { dirty: ['blog/a'], errored: ['blog/b'] },
      {
        blog: [
          item('blog/a', 'Alpha', { editable: false, buildTime: true }),
          item('blog/b', 'Bravo', { error: true }),
        ],
      },
    );
    toggleOf(root).click();
    await flush();
    must(rowOf(root, 'collection:blog')).click();
    await flush();
    const alpha = must(rowOf(root, 'document:blog/a'));
    expect(alpha.querySelector('[data-badge="unsaved"]')?.textContent).toBe(
      'Unsaved',
    );
    expect(alpha.querySelector('[data-badge="read-only"]')?.textContent).toBe(
      'Read-only',
    );
    expect(alpha.querySelector('[data-badge="build-time"]')?.textContent).toBe(
      'Build-time',
    );
    expect(alpha.querySelector('[data-badge="error"]')).toBeNull();
    const bravo = must(rowOf(root, 'document:blog/b'));
    expect(bravo.querySelector('[data-badge="error"]')?.textContent).toBe(
      'Error',
    );
    expect(bravo.querySelector('[data-badge="unsaved"]')).toBeNull();
    expect(bravo.querySelector('[data-badge="read-only"]')).toBeNull();
  });

  it('selects the open document, and opens a document from its row', async () => {
    const onOpen = vi.fn();
    const { root } = mount(
      { openKey: 'blog/a', onOpen },
      { blog: [item('blog/a', 'Alpha'), item('blog/b', 'Bravo')] },
    );
    toggleOf(root).click();
    await flush();
    must(rowOf(root, 'collection:blog')).click();
    await flush();
    expect(
      must(rowOf(root, 'document:blog/a')).getAttribute('aria-selected'),
    ).toBe('true');
    must(rowOf(root, 'document:blog/b')).click();
    expect(onOpen).toHaveBeenCalledTimes(1);
    expect(onOpen).toHaveBeenCalledWith('blog/b');
  });

  it('searches every collection, without case or accents, and says how many documents match', async () => {
    const { root, listCollection } = mount(
      {},
      {
        blog: [item('blog/a', 'Ábaco')],
        faq: [item('faq/q', 'Question')],
      },
    );
    toggleOf(root).click();
    await flush();
    typeIntoSearch(root, 'abaco');
    await flush();
    expect(listCollection).toHaveBeenCalledWith('faq');
    expect(rowOf(root, 'document:blog/a')).not.toBeNull();
    expect(rowOf(root, 'document:faq/q')).toBeNull();
    expect(must(root.querySelector('[role="status"]')).textContent).toBe(
      '1 document matches.',
    );
    searchOf(root).dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
    );
    await flush();
    expect(searchOf(root).value).toBe('');
    expect(must(root.querySelector('[role="status"]')).textContent).toBe('');
    expect(rowOf(root, 'document:blog/a')).toBeNull();
  });

  it('says when no document matches the query', async () => {
    const { root } = mount({}, { blog: [item('blog/a', 'Alpha')] });
    toggleOf(root).click();
    await flush();
    typeIntoSearch(root, 'zzz');
    await flush();
    expect(must(root.querySelector('[role="status"]')).textContent).toBe(
      'No documents match "zzz".',
    );
  });

  it('shows a collection that failed to load, and reads it again from Try again', async () => {
    const { root, listCollection } = mount({}, { blog: 'fail' });
    toggleOf(root).click();
    await flush();
    must(rowOf(root, 'collection:blog')).click();
    await flush();
    const alert = must(root.querySelector<HTMLElement>('[role="alert"]'));
    expect(alert.textContent).toBe(
      'Could not load the documents of blog. Try again',
    );
    must(alert.querySelector<HTMLButtonElement>('button')).click();
    await flush();
    expect(listCollection).toHaveBeenCalledTimes(2);
  });

  it('shows the schema failure, and reads the schema again from Try again', async () => {
    const { root, readSchema } = mount();
    readSchema.mockResolvedValueOnce({
      ok: false,
      failure: { kind: 'network', status: 0, text: 'offline' },
    });
    toggleOf(root).click();
    await flush();
    expect(must(root.querySelector('[role="alert"]')).textContent).toBe(
      'Could not load the collections of this site. Try again',
    );
    must(
      root.querySelector<HTMLButtonElement>('[role="alert"] button'),
    ).click();
    await flush();
    expect(readSchema).toHaveBeenCalledTimes(2);
    expect(rowOf(root, 'collection:blog')).not.toBeNull();
  });

  it('says a collection with no documents is empty', async () => {
    const { root } = mount({}, { faq: [] });
    toggleOf(root).click();
    await flush();
    must(rowOf(root, 'collection:faq')).click();
    await flush();
    expect(must(rowOf(root, 'status:faq')).textContent).toBe(
      'No documents in this collection yet.',
    );
  });
});
