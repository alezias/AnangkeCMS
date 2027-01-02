// @vitest-environment happy-dom
import type {
  DocumentListBody,
  DocumentListItem,
  SchemaBody,
} from 'cms-contract';
import { render } from 'preact';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ApiResult } from '../api/api.ts';
import { createDocumentNames } from '../model/document-names.ts';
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
  overrides: Partial<Omit<ContentTreeProps, 'active'>> = {},
  lists: Record<string, readonly DocumentListItem[] | 'fail'> = {},
) {
  const root = document.createElement('div');
  document.body.append(root);
  const services = fakeServices(lists);
  const props: Omit<ContentTreeProps, 'active'> = {
    strings: en,
    ...services,
    dirty: [],
    errored: [],
    onOpen: vi.fn(),
    ...overrides,
  };
  const draw = (active: boolean): void =>
    render(<ContentTree {...props} active={active} />, root);
  draw(false);
  tabs.set(root, draw);
  return { root, props, ...services };
}

/** Each mounted tree's way to be drawn again as the shown tab (true) or the hidden one (false). */
const tabs = new Map<HTMLElement, (active: boolean) => void>();
const showTree = (root: HTMLElement): void => must(tabs.get(root))(true);
const hideTree = (root: HTMLElement): void => must(tabs.get(root))(false);
const rowOf = (root: HTMLElement, id: string) =>
  root.querySelector<HTMLElement>(`[data-tree-id="${id}"]`);
const searchOf = (root: HTMLElement) =>
  must(root.querySelector<HTMLInputElement>('input[type="search"]'));

/** A collection's answer with these documents. */
function answerOf(documents: DocumentListItem[]): ApiResult<DocumentListBody> {
  return { ok: true, body: { documents } };
}

/** The text of each paragraph of the section, in order. */
function paragraphsOf(root: HTMLElement): (string | null)[] {
  return [...root.querySelectorAll('#content-tree-body p')].map(
    (paragraph) => paragraph.textContent,
  );
}

/** Escape pressed in the search box. */
function escapeIn(root: HTMLElement): void {
  searchOf(root).dispatchEvent(
    new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
  );
}

function typeIntoSearch(root: HTMLElement, text: string): void {
  const input = searchOf(root);
  input.value = text;
  input.dispatchEvent(new Event('input', { bubbles: true }));
}

describe('ContentTree', () => {
  it('reads nothing until its tab is shown', () => {
    const { root, readSchema, listCollection } = mount();
    expect(paragraphsOf(root)).not.toContain('Loading…');
    expect(readSchema).not.toHaveBeenCalled();
    expect(listCollection).not.toHaveBeenCalled();
  });

  it('reads the schema when its tab is first shown, and a collection when its row opens', async () => {
    const { root, readSchema, listCollection } = mount(
      {},
      {
        blog: [item('blog/a', 'Alpha')],
      },
    );
    showTree(root);
    await flush();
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
    showTree(root);
    await flush();
    must(rowOf(root, 'collection:blog')).click();
    await flush();
    const alpha = must(rowOf(root, 'document:blog/a'));
    // A changed document has the amber dot, named "unsaved changes", and no badge of its own.
    expect(alpha.querySelectorAll('.draft-dot')).toHaveLength(1);
    expect(alpha.querySelector('.draft-dot')?.getAttribute('role')).toBe('img');
    expect(alpha.querySelector('.draft-dot')?.getAttribute('aria-label')).toBe(
      'unsaved changes',
    );
    expect(alpha.querySelector('[data-badge="unsaved"]')).toBeNull();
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

  it('shows the Hidden tag at the end of the row of a document the site hides, after its unsaved dot, and on no other row', async () => {
    const { root } = mount(
      { dirty: ['blog/a'], hiddenOf: (key) => key === 'blog/a' },
      {
        blog: [
          item('blog/a', 'Alpha'),
          item('blog/b', 'Bravo'),
          // The list item says hidden, but the tree's own answer (the draft's) wins.
          item('blog/c', 'Charlie', { hidden: true }),
        ],
      },
    );
    showTree(root);
    await flush();
    must(rowOf(root, 'collection:blog')).click();
    await flush();
    const alpha = must(rowOf(root, 'document:blog/a'));
    const tag = must(alpha.querySelector('.tree-end [data-badge="hidden"]'));
    expect(tag.textContent).toBe('Hidden');
    expect(
      must(alpha.querySelector('.draft-dot')).compareDocumentPosition(tag) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    // The label is what gets cut; the tag is outside it.
    expect(alpha.querySelector('.tree-label [data-badge="hidden"]')).toBeNull();
    // A row reads as its name, its key, then the tag.
    expect(must(alpha.querySelector('.tree-row')).textContent).toBe(
      'Alpha blog/a Hidden',
    );
    expect(
      rowOf(root, 'document:blog/b')?.querySelector('[data-badge="hidden"]'),
    ).toBeNull();
    expect(
      rowOf(root, 'document:blog/c')?.querySelector('[data-badge="hidden"]'),
    ).toBeNull();
  });

  it('reads the tag from the list item when no answer of the tree is given', async () => {
    const { root } = mount(
      {},
      {
        blog: [
          item('blog/a', 'Alpha', { hidden: true }),
          item('blog/b', 'Bravo'),
        ],
      },
    );
    showTree(root);
    await flush();
    must(rowOf(root, 'collection:blog')).click();
    await flush();
    expect(
      rowOf(root, 'document:blog/a')?.querySelector('[data-badge="hidden"]')
        ?.textContent,
    ).toBe('Hidden');
    expect(
      rowOf(root, 'document:blog/b')?.querySelector('[data-badge="hidden"]'),
    ).toBeNull();
  });

  it('selects the open document, and opens a document from its row', async () => {
    const onOpen = vi.fn();
    const { root } = mount(
      { openKey: 'blog/a', onOpen },
      { blog: [item('blog/a', 'Alpha'), item('blog/b', 'Bravo')] },
    );
    showTree(root);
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
    showTree(root);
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

  it('says how many documents match when more than one does', async () => {
    const { root } = mount(
      {},
      {
        blog: [item('blog/a', 'Ábaco'), item('blog/b', 'Abaco two')],
      },
    );
    showTree(root);
    await flush();
    typeIntoSearch(root, 'abaco');
    await flush();
    expect(must(root.querySelector('[role="status"]')).textContent).toBe(
      '2 documents match.',
    );
  });

  it('says when no document matches the query', async () => {
    const { root } = mount({}, { blog: [item('blog/a', 'Alpha')] });
    showTree(root);
    await flush();
    typeIntoSearch(root, ' zzz ');
    await flush();
    expect(must(root.querySelector('[role="status"]')).textContent).toBe(
      'No documents match "zzz".',
    );
  });

  it('shows a collection that failed to load, and reads it again from Try again', async () => {
    const { root, listCollection } = mount({}, { blog: 'fail' });
    showTree(root);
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
    showTree(root);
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

  it('opens the folder of a search match, and lets a click or a key close and open it again', async () => {
    const { root } = mount(
      {},
      {
        blog: [item('blog/2025/abaco', 'Ábaco'), item('blog/b', 'Bravo')],
      },
    );
    showTree(root);
    await flush();
    typeIntoSearch(root, 'abaco');
    await flush();
    const folder = must(rowOf(root, 'folder:blog/2025'));
    expect(folder.getAttribute('aria-expanded')).toBe('true');
    expect(rowOf(root, 'document:blog/2025/abaco')).not.toBeNull();

    // A click closes the folder. The search does not open it again while the query stays the same.
    folder.click();
    await flush();
    expect(rowOf(root, 'folder:blog/2025')?.getAttribute('aria-expanded')).toBe(
      'false',
    );
    expect(rowOf(root, 'document:blog/2025/abaco')).toBeNull();

    // A click opens it again.
    must(rowOf(root, 'folder:blog/2025')).click();
    await flush();
    expect(rowOf(root, 'folder:blog/2025')?.getAttribute('aria-expanded')).toBe(
      'true',
    );
    expect(rowOf(root, 'document:blog/2025/abaco')).not.toBeNull();

    // ArrowLeft on the open folder closes it; ArrowRight opens it again.
    must(rowOf(root, 'folder:blog/2025')).focus();
    await flush();
    must(rowOf(root, 'folder:blog/2025')).dispatchEvent(
      new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }),
    );
    await flush();
    expect(rowOf(root, 'folder:blog/2025')?.getAttribute('aria-expanded')).toBe(
      'false',
    );
    expect(rowOf(root, 'document:blog/2025/abaco')).toBeNull();
    must(rowOf(root, 'folder:blog/2025')).dispatchEvent(
      new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }),
    );
    await flush();
    expect(rowOf(root, 'folder:blog/2025')?.getAttribute('aria-expanded')).toBe(
      'true',
    );
    expect(rowOf(root, 'document:blog/2025/abaco')).not.toBeNull();
  });

  it('reads the schema once, reads a collection once, and hiding the tab and showing it again reads nothing more', async () => {
    const { root, readSchema, listCollection } = mount(
      {},
      { blog: [item('blog/a', 'Alpha')] },
    );
    showTree(root);
    await flush();
    must(rowOf(root, 'collection:blog')).click();
    await flush();
    must(rowOf(root, 'collection:blog')).click();
    await flush();
    must(rowOf(root, 'collection:blog')).click();
    await flush();
    expect(listCollection).toHaveBeenCalledTimes(1);
    hideTree(root);
    await flush();
    showTree(root);
    await flush();
    expect(readSchema).toHaveBeenCalledTimes(1);
    expect(rowOf(root, 'document:blog/a')).not.toBeNull();
  });

  it('keeps every row the user closes during a search closed', async () => {
    const { root } = mount(
      {},
      {
        blog: [
          item('blog/2025/alpha', 'Alpha'),
          item('blog/2024/alpha-two', 'Alpha two'),
        ],
      },
    );
    showTree(root);
    await flush();
    typeIntoSearch(root, 'alpha');
    await flush();
    must(rowOf(root, 'folder:blog/2025')).click();
    await flush();
    must(rowOf(root, 'folder:blog/2024')).click();
    await flush();
    expect(rowOf(root, 'folder:blog/2025')?.getAttribute('aria-expanded')).toBe(
      'false',
    );
    expect(rowOf(root, 'folder:blog/2024')?.getAttribute('aria-expanded')).toBe(
      'false',
    );
    expect(rowOf(root, 'document:blog/2025/alpha')).toBeNull();
    expect(rowOf(root, 'document:blog/2024/alpha-two')).toBeNull();
  });

  it('treats a query of spaces as no search', async () => {
    const { root, listCollection } = mount(
      {},
      { blog: [item('blog/a', 'Alpha')] },
    );
    showTree(root);
    await flush();
    typeIntoSearch(root, '   ');
    await flush();
    expect(must(root.querySelector('[role="status"]')).textContent).toBe('');
    expect(rowOf(root, 'collection:blog')?.getAttribute('aria-expanded')).toBe(
      'false',
    );
    expect(listCollection).not.toHaveBeenCalled();
  });

  it('says the schema is loading until it arrives', async () => {
    const { root, readSchema } = mount();
    let answer: (value: ApiResult<SchemaBody>) => void = () => undefined;
    readSchema.mockImplementationOnce(
      () =>
        new Promise<ApiResult<SchemaBody>>((resolve) => {
          answer = resolve;
        }),
    );
    showTree(root);
    await flush();
    expect(paragraphsOf(root)).toContain('Loading…');
    answer({ ok: true, body: { collections: [{ name: 'blog' }] } });
    await flush();
    expect(paragraphsOf(root)).not.toContain('Loading…');
    expect(rowOf(root, 'collection:blog')).not.toBeNull();
  });

  it('says a search is still reading the collections, then how many documents match', async () => {
    let finishFaq: (answer: ApiResult<DocumentListBody>) => void = () =>
      undefined;
    const { root } = mount({
      listCollection: (name: string) =>
        name === 'faq'
          ? new Promise<ApiResult<DocumentListBody>>((resolve) => {
              finishFaq = resolve;
            })
          : Promise.resolve(answerOf([item('blog/a', 'Ábaco')])),
    });
    showTree(root);
    await flush();
    typeIntoSearch(root, 'abaco');
    await flush();
    expect(must(root.querySelector('[role="status"]')).textContent).toBe(
      'Searching the collections…',
    );
    finishFaq(answerOf([]));
    await flush();
    expect(must(root.querySelector('[role="status"]')).textContent).toBe(
      '1 document matches.',
    );
  });

  it('names a collection that failed during a search, and not once the search is cleared', async () => {
    const { root } = mount({}, { blog: 'fail', faq: [] });
    showTree(root);
    await flush();
    typeIntoSearch(root, 'x');
    await flush();
    expect(must(root.querySelector('[role="alert"]')).textContent).toBe(
      'Could not load the documents of blog. Try again',
    );
    escapeIn(root);
    await flush();
    expect(root.querySelector('[role="alert"]')).toBeNull();
  });

  it('shows the loading row of a collection that is being read', async () => {
    const { root } = mount({
      listCollection: () =>
        new Promise<ApiResult<DocumentListBody>>(() => undefined),
    });
    showTree(root);
    await flush();
    must(rowOf(root, 'collection:blog')).click();
    await flush();
    expect(must(rowOf(root, 'status:blog')).textContent).toBe('Loading…');
  });

  it('reads a collection again from Try again, and shows its documents once the read works', async () => {
    const listCollection = vi.fn(
      async (): Promise<ApiResult<DocumentListBody>> =>
        answerOf([item('blog/a', 'Alpha')]),
    );
    listCollection.mockResolvedValueOnce(FAILURE);
    const { root } = mount({ listCollection });
    showTree(root);
    await flush();
    must(rowOf(root, 'collection:blog')).click();
    await flush();
    must(
      root.querySelector<HTMLButtonElement>('[role="alert"] button'),
    ).click();
    await flush();
    expect(listCollection).toHaveBeenCalledTimes(2);
    expect(root.querySelector('[role="alert"]')).toBeNull();
    expect(rowOf(root, 'document:blog/a')).not.toBeNull();
  });

  it('shows each badge only for its own state, with the key beside the title', async () => {
    const { root } = mount(
      { dirty: ['blog/a'], errored: ['blog/d'] },
      {
        blog: [
          item('blog/a', 'Alpha'),
          item('blog/b', 'Bravo', { buildTime: true }),
          item('blog/c', 'Charlie', { editable: false }),
          item('blog/d', 'Delta'),
          item('blog/e', 'Echo', { error: true }),
        ],
      },
    );
    showTree(root);
    await flush();
    must(rowOf(root, 'collection:blog')).click();
    await flush();
    const badgesOf = (key: string) =>
      [
        ...must(rowOf(root, `document:${key}`)).querySelectorAll(
          '[data-badge]',
        ),
      ].map((badge) => badge.textContent);
    expect(badgesOf('blog/a')).toStrictEqual([]);
    const dotsOf = (key: string) =>
      must(rowOf(root, `document:${key}`)).querySelectorAll('.draft-dot')
        .length;
    expect(dotsOf('blog/a')).toBe(1);
    for (const key of ['blog/b', 'blog/c', 'blog/d', 'blog/e'])
      expect(dotsOf(key)).toBe(0);
    expect(badgesOf('blog/b')).toStrictEqual(['Build-time']);
    expect(badgesOf('blog/c')).toStrictEqual(['Read-only']);
    expect(badgesOf('blog/d')).toStrictEqual(['Error']);
    expect(badgesOf('blog/e')).toStrictEqual(['Error']);
    // The collection's own row has no key; its documents are rows of their own, below it.
    expect(
      rowOf(root, 'collection:blog')?.querySelector(
        ':scope > .tree-row .tree-key',
      ),
    ).toBeNull();
    const alpha = must(rowOf(root, 'document:blog/a'));
    expect(alpha.querySelector('.tree-key')?.textContent).toBe('blog/a');
    expect(alpha.querySelector('.draft-dot')?.className).toBe('draft-dot');
  });

  it('opens a document from its row with Enter, and a collection row opens nothing', async () => {
    const onOpen = vi.fn();
    const { root } = mount({ onOpen }, { blog: [item('blog/a', 'Alpha')] });
    showTree(root);
    await flush();
    const blogRow = must(rowOf(root, 'collection:blog'));
    blogRow.focus();
    blogRow.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }),
    );
    await flush();
    expect(onOpen).not.toHaveBeenCalled();
    const docRow = must(rowOf(root, 'document:blog/a'));
    docRow.focus();
    await flush();
    docRow.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }),
    );
    expect(onOpen).toHaveBeenCalledTimes(1);
    expect(onOpen).toHaveBeenCalledWith('blog/a');
  });

  it('gives the search box a placeholder and a decorative search icon before it', async () => {
    const { root } = mount({}, { blog: [item('blog/a', 'Alpha')] });
    showTree(root);
    await flush();
    const input = searchOf(root);
    expect(input.placeholder).toBe('Search pages and entries');
    const icon = root.querySelector('.search-field > svg.search-icon');
    expect(icon?.getAttribute('aria-hidden')).toBe('true');
    expect(icon?.getAttribute('focusable')).toBe('false');
    expect(icon?.nextElementSibling).toBe(input);
  });

  it('clears the search with Escape only when there is a query, and leaves other keys alone', async () => {
    const { root } = mount({}, { blog: [item('blog/a', 'Alpha')] });
    showTree(root);
    await flush();
    typeIntoSearch(root, 'abc');
    await flush();
    const enter = new KeyboardEvent('keydown', {
      key: 'Enter',
      bubbles: true,
      cancelable: true,
    });
    searchOf(root).dispatchEvent(enter);
    expect(enter.defaultPrevented).toBe(false);
    expect(searchOf(root).value).toBe('abc');
    const escapeKey = new KeyboardEvent('keydown', {
      key: 'Escape',
      bubbles: true,
      cancelable: true,
    });
    searchOf(root).dispatchEvent(escapeKey);
    expect(escapeKey.defaultPrevented).toBe(true);
    await flush();
    expect(searchOf(root).value).toBe('');
    const idle = new KeyboardEvent('keydown', {
      key: 'Escape',
      bubbles: true,
      cancelable: true,
    });
    searchOf(root).dispatchEvent(idle);
    expect(idle.defaultPrevented).toBe(false);
  });

  it('keeps a row the user closes during a search closed, and a new query opens its matches again', async () => {
    const { root } = mount({}, { blog: [item('blog/2025/abaco', 'Ábaco')] });
    showTree(root);
    await flush();
    typeIntoSearch(root, 'abaco');
    await flush();
    must(rowOf(root, 'folder:blog/2025')).click();
    await flush();
    expect(rowOf(root, 'folder:blog/2025')?.getAttribute('aria-expanded')).toBe(
      'false',
    );
    expect(rowOf(root, 'document:blog/2025/abaco')).toBeNull();
    typeIntoSearch(root, 'abac');
    await flush();
    expect(rowOf(root, 'folder:blog/2025')?.getAttribute('aria-expanded')).toBe(
      'true',
    );
    expect(rowOf(root, 'document:blog/2025/abaco')).not.toBeNull();
  });

  it('opens a match by default when the same query is typed again after it was cleared', async () => {
    const { root } = mount({}, { blog: [item('blog/2025/abaco', 'Ábaco')] });
    showTree(root);
    await flush();
    typeIntoSearch(root, 'abaco');
    await flush();
    must(rowOf(root, 'folder:blog/2025')).click();
    await flush();
    expect(rowOf(root, 'document:blog/2025/abaco')).toBeNull();
    escapeIn(root);
    await flush();
    typeIntoSearch(root, 'abaco');
    await flush();
    expect(rowOf(root, 'folder:blog/2025')?.getAttribute('aria-expanded')).toBe(
      'true',
    );
    expect(rowOf(root, 'document:blog/2025/abaco')).not.toBeNull();
  });

  it('does not bring back the rows closed for a query when another query is typed and the first is typed again', async () => {
    const { root } = mount(
      {},
      {
        blog: [
          item('blog/2025/abaco', 'Ábaco'),
          item('blog/2024/bravo', 'Bravo'),
        ],
      },
    );
    showTree(root);
    await flush();
    typeIntoSearch(root, 'abaco');
    await flush();
    must(rowOf(root, 'folder:blog/2025')).click();
    await flush();
    typeIntoSearch(root, 'bravo');
    await flush();
    expect(rowOf(root, 'folder:blog/2024')?.getAttribute('aria-expanded')).toBe(
      'true',
    );
    typeIntoSearch(root, 'abaco');
    await flush();
    expect(rowOf(root, 'folder:blog/2025')?.getAttribute('aria-expanded')).toBe(
      'true',
    );
    expect(rowOf(root, 'document:blog/2025/abaco')).not.toBeNull();
  });

  it('clearing the search gives back the rows the user had open before it', async () => {
    const { root } = mount(
      {},
      { blog: [item('blog/2025/abaco', 'Ábaco'), item('blog/b', 'Bravo')] },
    );
    showTree(root);
    await flush();
    must(rowOf(root, 'collection:blog')).click();
    await flush();
    typeIntoSearch(root, 'abaco');
    await flush();
    expect(rowOf(root, 'document:blog/2025/abaco')).not.toBeNull();
    escapeIn(root);
    await flush();
    expect(rowOf(root, 'collection:blog')?.getAttribute('aria-expanded')).toBe(
      'true',
    );
    expect(rowOf(root, 'folder:blog/2025')?.getAttribute('aria-expanded')).toBe(
      'false',
    );
    expect(rowOf(root, 'document:blog/2025/abaco')).toBeNull();
    expect(rowOf(root, 'document:blog/b')).not.toBeNull();
  });

  it('says a collection with no documents is empty', async () => {
    const { root } = mount({}, { faq: [] });
    showTree(root);
    await flush();
    must(rowOf(root, 'collection:faq')).click();
    await flush();
    expect(must(rowOf(root, 'status:faq')).textContent).toBe(
      'No documents in this collection yet.',
    );
  });
});

describe('the content tree: new documents and changed documents', () => {
  /** A schema in which `blog` takes new files and `stats` is one file of entries. */
  const SCHEMA_WITH_LOADERS = async (): Promise<ApiResult<SchemaBody>> => ({
    ok: true,
    body: {
      collections: [
        { name: 'blog', loader: { kind: 'glob', pattern: '**/*.md' } },
        {
          name: 'stats',
          loader: { kind: 'file', pattern: 'src/stats.yaml' },
        },
      ],
    },
  });

  function buttonNamed(root: HTMLElement, text: string): HTMLButtonElement {
    return must(
      [...root.querySelectorAll<HTMLButtonElement>('button')].find(
        (button) => button.textContent === text,
      ),
    );
  }

  it('offers New document, and lists only the collections that take new files', async () => {
    const { root } = mount({
      readSchema: SCHEMA_WITH_LOADERS,
      onCreate: vi.fn(),
    });
    showTree(root);
    await flush();
    buttonNamed(root, en.newDocument).click();
    await flush();
    const options = [...root.querySelectorAll('select option')].map(
      (option) => option.textContent,
    );
    expect(options).toStrictEqual(['Blog']);
  });

  it('leaves a fixed collection out of the new document form, and names it as not offered', async () => {
    const { root } = mount({
      readSchema: async () => ({
        ok: true,
        body: {
          collections: [
            { name: 'blog', loader: { kind: 'glob', pattern: '**/*.md' } },
            {
              name: 'pages',
              fixed: true,
              loader: { kind: 'glob', pattern: '**/*.json' },
            },
          ],
        },
      }),
      onCreate: vi.fn(),
    });
    showTree(root);
    await flush();
    buttonNamed(root, en.newDocument).click();
    await flush();
    expect(
      [...root.querySelectorAll('select option')].map((o) => o.textContent),
    ).toStrictEqual(['Blog']);
    expect(root.querySelector('.content-create-fixed')?.textContent).toBe(
      en.newDocumentFixed('Pages'),
    );
  });

  it('shows New document disabled, with the reason, when every collection is fixed or takes no new file', async () => {
    const { root } = mount({
      readSchema: async () => ({
        ok: true,
        body: {
          collections: [
            {
              name: 'pages',
              fixed: true,
              loader: { kind: 'glob', pattern: '**/*.json' },
            },
            {
              name: 'stats',
              loader: { kind: 'file', pattern: 'src/stats.yaml' },
            },
          ],
        },
      }),
      onCreate: vi.fn(),
    });
    showTree(root);
    await flush();
    const button = buttonNamed(root, en.newDocument);
    expect(button.getAttribute('aria-disabled')).toBe('true');
    const reason = must(root.querySelector('#new-document-fixed'));
    expect(button.getAttribute('aria-describedby')).toBe('new-document-fixed');
    expect(reason.textContent).toBe(en.newDocumentFixed('Pages'));
    button.click();
    await flush();
    expect(root.querySelector('form.content-create')).toBeNull();
  });

  it('shows no New document at all when nothing is fixed and nothing takes a new file', async () => {
    const { root } = mount({
      readSchema: async () => ({
        ok: true,
        body: {
          collections: [
            {
              name: 'stats',
              loader: { kind: 'file', pattern: 'src/stats.yaml' },
            },
          ],
        },
      }),
      onCreate: vi.fn(),
    });
    showTree(root);
    await flush();
    expect(
      [...root.querySelectorAll('button')].some(
        (b) => b.textContent === en.newDocument,
      ),
    ).toBe(false);
    expect(root.querySelector('#new-document-fixed')).toBeNull();
  });

  it('offers no New document when the tree has no way to open a new document', async () => {
    const { root } = mount({ readSchema: SCHEMA_WITH_LOADERS });
    showTree(root);
    await flush();
    expect(
      [...root.querySelectorAll('button')].some(
        (button) => button.textContent === en.newDocument,
      ),
    ).toBe(false);
  });

  it('reads again the collections read so far when the saved changes change, and not before', async () => {
    const { root, props, listCollection } = mount(
      { changes: [] },
      { blog: [item('blog/a', 'A')] },
    );
    showTree(root);
    await flush();
    must(
      root.querySelector<HTMLElement>(
        '[data-tree-id="collection:blog"] > .tree-row',
      ),
    ).click();
    await flush();
    const read = listCollection.mock.calls.length;
    render(<ContentTree {...props} active changes={props.changes} />, root);
    await flush();
    expect(listCollection.mock.calls.length).toBe(read);
    render(<ContentTree {...props} active changes={[]} />, root);
    await flush();
    expect(listCollection.mock.calls.length).toBe(read + 1);
    expect(listCollection).toHaveBeenLastCalledWith('blog');
  });
});

describe('the content tree: the open and create paths', () => {
  const LOADERS = async (): Promise<ApiResult<SchemaBody>> => ({
    ok: true,
    body: {
      collections: [
        { name: 'blog', loader: { kind: 'glob', pattern: '**/*.md' } },
        { name: 'stats', loader: { kind: 'file', pattern: 'src/stats.yaml' } },
      ],
    },
  });
  const PLAIN = async (): Promise<ApiResult<SchemaBody>> => ({
    ok: true,
    body: { collections: [{ name: 'blog' }] },
  });

  function buttonOf(
    root: HTMLElement,
    text: string,
  ): HTMLButtonElement | undefined {
    return [...root.querySelectorAll<HTMLButtonElement>('button')].find(
      (button) => button.textContent === text,
    );
  }

  it('opens nothing when a collection row is selected', async () => {
    const onOpen = vi.fn();
    const { root } = mount({ onOpen }, { blog: [item('blog/a', 'A')] });
    showTree(root);
    await flush();
    must(
      root.querySelector<HTMLElement>(
        '[data-tree-id="collection:blog"] > .tree-row',
      ),
    ).click();
    await flush();
    expect(onOpen).not.toHaveBeenCalled();
  });

  it('offers no New document when no collection takes a new file', async () => {
    const { root } = mount({ readSchema: PLAIN, onCreate: vi.fn() });
    showTree(root);
    await flush();
    expect(buttonOf(root, en.newDocument)).toBeUndefined();
  });

  it('closes the form when a document is created from it', async () => {
    const onCreate = vi.fn();
    const { root } = mount({ readSchema: LOADERS, onCreate }, { blog: [] });
    showTree(root);
    await flush();
    must(buttonOf(root, en.newDocument)).click();
    await flush();
    const input = must(
      root.querySelector<HTMLInputElement>(
        'form.content-create input[type="text"]',
      ),
    );
    input.value = 'New post';
    input.dispatchEvent(new Event('input'));
    await flush();
    must(
      root.querySelector<HTMLFormElement>('form.content-create'),
    ).dispatchEvent(new Event('submit', { cancelable: true }));
    await flush();
    expect(onCreate).toHaveBeenCalledWith(
      'blog/new-post',
      'New post',
      undefined,
    );
    expect(root.querySelector('form.content-create')).toBeNull();
  });

  it('closes the form when it is cancelled', async () => {
    const { root } = mount({ readSchema: LOADERS, onCreate: vi.fn() });
    showTree(root);
    await flush();
    must(buttonOf(root, en.newDocument)).click();
    await flush();
    must(buttonOf(root, en.cancel)).click();
    await flush();
    expect(root.querySelector('form.content-create')).toBeNull();
  });

  it('shows the names of the read that began after a save, when a read that began before it ends later', async () => {
    const held: ((answer: ApiResult<DocumentListBody>) => void)[] = [];
    const names = createDocumentNames(
      () =>
        new Promise<ApiResult<DocumentListBody>>((resolve) => {
          held.push(resolve);
        }),
    );
    const { root, props } = mount({
      listCollection: names.list,
      reloadCollection: names.reload,
    });
    showTree(root);
    await flush();
    must(
      root.querySelector<HTMLElement>(
        '[data-tree-id="collection:blog"] > .tree-row',
      ),
    ).click();
    await flush();
    // The read of the blog began before the save and has not answered.
    expect(held).toHaveLength(1);
    render(<ContentTree {...props} active changes={[]} />, root);
    await flush();
    // The save is done: the older read answers with the names from before it, and a read that began after it answers next.
    held[0]?.(answerOf([item('blog/a', 'Old name')]));
    await vi.waitFor(() => expect(held).toHaveLength(2));
    held[1]?.(answerOf([item('blog/a', 'New name')]));
    await flush();
    expect(rowOf(root, 'document:blog/a')?.textContent).toContain('New name');
    expect(rowOf(root, 'document:blog/a')?.textContent).not.toContain(
      'Old name',
    );
    expect(held).toHaveLength(2);
  });

  it('reads a list that is not in flight again, once, when the saved changes change', async () => {
    const listCollection = vi.fn(async () => answerOf([item('blog/a', 'A')]));
    const reloadCollection = vi.fn(async () => answerOf([item('blog/a', 'B')]));
    const { root, props } = mount({ listCollection, reloadCollection });
    showTree(root);
    await flush();
    must(
      root.querySelector<HTMLElement>(
        '[data-tree-id="collection:blog"] > .tree-row',
      ),
    ).click();
    await flush();
    expect(listCollection).toHaveBeenCalledTimes(1);
    expect(reloadCollection).not.toHaveBeenCalled();
    render(<ContentTree {...props} active changes={[]} />, root);
    await flush();
    expect(reloadCollection).toHaveBeenCalledExactlyOnceWith('blog');
    expect(listCollection).toHaveBeenCalledTimes(1);
    expect(rowOf(root, 'document:blog/a')?.textContent).toContain('B');
  });

  it('reads again with the reader of the first read when it is given no reloader', async () => {
    const listCollection = vi.fn(async () => answerOf([item('blog/a', 'A')]));
    const { root, props } = mount({ listCollection });
    showTree(root);
    await flush();
    must(
      root.querySelector<HTMLElement>(
        '[data-tree-id="collection:blog"] > .tree-row',
      ),
    ).click();
    await flush();
    render(<ContentTree {...props} active changes={[]} />, root);
    await flush();
    expect(listCollection).toHaveBeenCalledTimes(2);
  });
});

describe('ContentTree collection names', () => {
  const labelOf = (root: HTMLElement, name: string) =>
    must(rowOf(root, `collection:${name}`)).textContent;

  it('shows a collection by the label of the site config, else by its slug made readable, a data folder by its folder', async () => {
    const { root } = mount({
      readSchema: async () => ({
        ok: true,
        body: {
          collections: [
            { name: 'blog', label: 'Articles' },
            { name: 'team-members' },
          ],
          dataCollections: ['data:src/config'],
        },
      }),
    });
    showTree(root);
    await flush();
    expect(labelOf(root, 'blog')).toBe('Articles');
    expect(labelOf(root, 'team-members')).toBe('Team members');
    expect(labelOf(root, 'data:src/config')).toBe('Config');
  });

  it('shows the slug made readable for an answer of an older server, which has no label', async () => {
    const { root } = mount();
    showTree(root);
    await flush();
    expect(labelOf(root, 'blog')).toBe('Blog');
    expect(labelOf(root, 'faq')).toBe('Faq');
  });

  it('finds a document by its name and by its key, and shows both in its row', async () => {
    const { root } = mount(
      {},
      { blog: [item('blog/first-post', 'Hello world')], faq: [] },
    );
    showTree(root);
    await flush();
    typeIntoSearch(root, 'hello');
    await flush();
    const row = must(rowOf(root, 'document:blog/first-post'));
    expect(row.querySelector('.tree-key')?.textContent).toBe('blog/first-post');
    expect(row.textContent).toContain('Hello world');
    typeIntoSearch(root, 'first-post');
    await flush();
    expect(rowOf(root, 'document:blog/first-post')).not.toBeNull();
    typeIntoSearch(root, 'nothing like it');
    await flush();
    expect(rowOf(root, 'document:blog/first-post')).toBeNull();
  });
});

describe('ContentTree reveal', () => {
  it('opens the collection it is revealed with and focuses the search', async () => {
    const { root } = mount(
      { reveal: { collection: 'blog', at: 1 } },
      { blog: [item('blog/first-post', 'First post')], faq: [] },
    );
    showTree(root);
    await flush();
    await flush();
    expect(rowOf(root, 'document:blog/first-post')).not.toBeNull();
    expect(document.activeElement).toBe(searchOf(root));
  });

  it('clears an earlier search when it reveals a collection, so the collection is not hidden by it', async () => {
    const { root, props } = mount(
      {},
      { blog: [item('blog/first-post', 'First post')], faq: [] },
    );
    showTree(root);
    await flush();
    await flush();
    const search = searchOf(root);
    search.value = 'no document has this text';
    search.dispatchEvent(new Event('input', { bubbles: true }));
    await flush();
    render(
      <ContentTree {...props} active reveal={{ collection: 'blog', at: 1 }} />,
      root,
    );
    await flush();
    await flush();
    expect(searchOf(root).value).toBe('');
    expect(rowOf(root, 'document:blog/first-post')).not.toBeNull();
  });
});

describe('ContentTree: collections of the same name', () => {
  it('shows the folder of a data folder in grey on its row, and nothing on the other', async () => {
    const schema: ApiResult<SchemaBody> = {
      ok: true,
      body: {
        collections: [{ name: 'settings' }],
        dataCollections: ['data:src/data/settings'],
      },
    };
    const { root } = mount({ readSchema: async () => schema });
    showTree(root);
    await flush();
    const labelOf = (name: string) =>
      must(rowOf(root, `collection:${name}`)).querySelector('.tree-row');
    expect(
      labelOf('data:src/data/settings')?.querySelector('.tree-key')
        ?.textContent,
    ).toBe('src/data/settings');
    expect(labelOf('data:src/data/settings')?.textContent).toBe(
      'Settings src/data/settings',
    );
    expect(labelOf('settings')?.textContent).toBe('Settings');
  });
});

describe('the order the settings file gives a fixed set', () => {
  it('leads a fixed collection and a data folder, and leaves a growing one in key order', async () => {
    const two = (name: string) => [
      item(`${name}/a`, 'A'),
      item(`${name}/b`, 'B'),
    ];
    const { root } = mount(
      {
        readSchema: async () => ({
          ok: true,
          body: {
            collections: [{ name: 'parts', fixed: true }, { name: 'posts' }],
            dataCollections: ['data:src'],
            documents: {
              'posts/b': {},
              'parts/b': {},
              'data:src/b': {},
            },
          },
        }),
      },
      { parts: two('parts'), posts: two('posts'), 'data:src': two('data:src') },
    );
    showTree(root);
    await flush();
    for (const id of ['parts', 'posts', 'data:src']) {
      must(
        rowOf(root, `collection:${id}`)?.querySelector<HTMLElement>(
          '.tree-row',
        ) ?? rowOf(root, `collection:${id}`),
      ).click();
      await flush();
    }
    const ids = [...root.querySelectorAll('[data-tree-id^="document:"]')].map(
      (row) => row.getAttribute('data-tree-id')?.slice('document:'.length),
    );
    expect(ids).toStrictEqual([
      'parts/b',
      'parts/a',
      'posts/a',
      'posts/b',
      'data:src/b',
      'data:src/a',
    ]);
  });
});

describe('ContentTree while signed out', () => {
  it('shows no message of a failed read until signed in', async () => {
    const readSchema = vi.fn(
      async (): Promise<ApiResult<SchemaBody>> => ({
        ok: false,
        failure: { kind: 'network', status: 0, text: 'offline' },
      }),
    );
    const out = mount({ readSchema, signedOut: true });
    showTree(out.root);
    await flush();
    expect(readSchema).toHaveBeenCalledOnce();
    expect(out.root.querySelector('[role="alert"]')).toBeNull();
    const back = mount({ readSchema });
    showTree(back.root);
    await flush();
    expect(back.root.querySelector('[role="alert"]')).not.toBeNull();
  });

  it('reads again what was refused, once signed in', async () => {
    let refused = true;
    const failure: ApiResult<never> = {
      ok: false,
      failure: { kind: 'network', status: 0, text: 'offline' },
    };
    const readSchema = vi.fn(mount().readSchema);
    const schema = vi.fn(async () => (refused ? failure : await readSchema()));
    const out = mount({ readSchema: schema, signedOut: true });
    showTree(out.root);
    await flush();
    expect(rowOf(out.root, 'collection:blog')).toBeNull();
    refused = false;
    Object.assign(out.props, { signedOut: false });
    showTree(out.root);
    await flush();
    await flush();
    expect(schema).toHaveBeenCalledTimes(2);
    expect(rowOf(out.root, 'collection:blog')).not.toBeNull();
    expect(out.root.querySelector('[role="alert"]')).toBeNull();
  });

  it('reads again a refused collection, once signed in', async () => {
    let refused = true;
    const listCollection = vi.fn(
      async (): Promise<ApiResult<DocumentListBody>> =>
        refused
          ? {
              ok: false,
              failure: { kind: 'network', status: 0, text: 'offline' },
            }
          : answerOf([item('blog/a', 'Alpha')]),
    );
    const out = mount({ listCollection, signedOut: true });
    showTree(out.root);
    await flush();
    typeIntoSearch(out.root, 'Alpha');
    await flush();
    expect(rowOf(out.root, 'document:blog/a')).toBeNull();
    refused = false;
    Object.assign(out.props, { signedOut: false });
    showTree(out.root);
    await flush();
    await flush();
    expect(out.root.textContent).toContain('Alpha');
    expect(out.root.querySelector('[role="alert"]')).toBeNull();
  });

  it('shows no message of a collection that could not be read', async () => {
    const { root, listCollection } = mount(
      { signedOut: true },
      { blog: 'fail' },
    );
    showTree(root);
    await flush();
    typeIntoSearch(root, 'a');
    await flush();
    expect(listCollection).toHaveBeenCalled();
    expect(root.querySelector('[role="alert"]')).toBeNull();
  });
});
