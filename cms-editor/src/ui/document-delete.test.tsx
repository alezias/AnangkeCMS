// @vitest-environment happy-dom
import { render } from 'preact';
import { describe, expect, it, vi } from 'vitest';
import type { FetchLike } from '../api/api.ts';
import type { ClickTarget } from '../model/click-also.ts';
import { createDocumentSession } from '../model/document-session.ts';
import { createDraftStore } from '../model/draft-store.ts';
import { usageButtonsOf } from '../model/usage-places.ts';
import { en } from '../strings/en.ts';
import { DocumentDelete } from './document-delete.tsx';

const SCHEMA = {
  type: 'object',
  properties: {
    title: { type: 'string' },
    author: { type: 'string' },
    sections: {
      type: 'array',
      items: {
        type: 'object',
        properties: { title: { type: 'string' }, cta: { type: 'string' } },
      },
    },
  },
};

/** The places that name `blog/a`, as the server answers them: one in a field, one in a list item. */
const PLACES = [
  { document: 'blog/b', title: 'Second post', path: ['author'] },
  { document: 'blog/c', title: 'Third post', path: ['sections', 0, 'cta'] },
];

/** The documents the places are in, as the server reads them: their references hold the id `a` of `blog/a`, and `blog/c`
 *  has one list item, named by its title. */
const DOCUMENTS: Record<string, unknown> = {
  'blog/b': { title: 'Second post', author: 'a' },
  'blog/c': {
    title: 'Third post',
    sections: [{ title: 'Book now', cta: 'a' }],
  },
};

/** A fake server: the schema, any document read by its key from `documents`, and the answer to who uses `blog/a`. */
function serverOf(
  usage: { readonly status: number; readonly body: unknown },
  documents: Record<string, unknown>,
) {
  const requests: string[] = [];
  const fetchImpl: FetchLike = async (url) => {
    requests.push(url);
    if (url === '/api/schema')
      return Response.json({
        collections: [{ name: 'blog', schema: SCHEMA }],
      });
    if (url.startsWith('/api/documents/usage'))
      return Response.json(usage.body, { status: usage.status });
    const key = decodeURIComponent(url.split('key=')[1] ?? '');
    return Response.json({
      key,
      file: `src/content/${key}.json`,
      format: 'json',
      editable: true,
      buildTime: false,
      revision: `r-${key}`,
      value: documents[key] ?? { title: key },
    });
  };
  return { fetchImpl, requests };
}

const NOT_ANSWERED = {
  status: 500,
  body: { error: 'changes-unavailable', message: 'git broke' },
};

const LABELS = { item: en.itemTitle, join: en.fieldPathLabel };

function mount(
  usage: { readonly status: number; readonly body: unknown } = NOT_ANSWERED,
  nameOf?: (key: string) => string | undefined,
  documents: Record<string, unknown> = DOCUMENTS,
) {
  const onRemove = vi.fn();
  const onOpen = vi.fn<(target: ClickTarget) => void>();
  const server = serverOf(usage, documents);
  const session = createDocumentSession({
    fetchImpl: server.fetchImpl,
    store: createDraftStore(),
    changed: () => undefined,
  });
  const root = document.createElement('div');
  render(
    <DocumentDelete
      documentKey="blog/a"
      nameOf={nameOf}
      onRemove={onRemove}
      onOpen={onOpen}
      usersOf={(key) => usageButtonsOf(session, key, LABELS)}
      strings={en}
    />,
    root,
  );
  const buttons = () =>
    [...root.querySelectorAll('button')].map((button) => button.textContent);
  const classes = () =>
    [...root.querySelectorAll('button')].map((button) => button.className);
  const click = (text: string) =>
    [...root.querySelectorAll('button')]
      .find((button) => button.textContent === text)
      ?.click();
  return {
    root,
    onRemove,
    onOpen,
    requests: server.requests,
    buttons,
    classes,
    click,
  };
}

/** The label of Delete for `blog/a`, which no list names here: its id made readable. */
const DELETE = en.deleteDocument('A');

const settled = () => new Promise((resolve) => setTimeout(resolve, 0));

const BOTH_PLACES = [
  en.fieldPathLabel(['Second post', 'Author']),
  en.fieldPathLabel(['Third post', 'Book now']),
];

describe('DocumentDelete', () => {
  it('draws Delete as red text, and the confirmed Delete as the one filled red call to action next to a Cancel of its size', async () => {
    const { classes, click } = mount();
    expect(classes()).toEqual(['btn-danger-text']);
    click(DELETE);
    await settled();
    expect(classes()).toEqual(['btn-cta btn-danger-filled', 'btn-cta']);
  });

  it('shows only Delete until it is pressed, then the confirmation with its two buttons', async () => {
    const { root, buttons, click, onRemove } = mount();
    expect(buttons()).toEqual([DELETE]);
    expect(root.querySelector('p')).toBeNull();
    click(DELETE);
    await settled();
    expect(buttons()).toEqual([en.confirmDeleteAction, en.cancel]);
    expect(root.querySelector('p')?.getAttribute('role')).toBe('alert');
    expect(onRemove).not.toHaveBeenCalled();
  });

  it.each<[string, { readonly status: number; readonly body: unknown }]>([
    ['the question', NOT_ANSWERED],
    ['the list of places', { status: 200, body: { places: PLACES } }],
  ])('brings %s into view as it opens, once', async (_name, usage) => {
    const reveal = vi
      .spyOn(HTMLElement.prototype, 'scrollIntoView')
      .mockImplementation(() => undefined);
    const { root, click } = mount(usage);
    expect(reveal).not.toHaveBeenCalled();
    click(DELETE);
    await vi.waitFor(() => expect(reveal).toHaveBeenCalledTimes(1));
    expect(reveal.mock.contexts[0]).toBe(root.querySelector('.form-delete'));
    reveal.mockRestore();
  });

  it('asks the server who uses the document when Delete is pressed, before it asks about the delete', async () => {
    const { requests, click } = mount({ status: 200, body: { places: [] } });
    expect(requests).toEqual([]);
    click(DELETE);
    await settled();
    expect(requests).toContain('/api/documents/usage?key=blog%2Fa');
  });

  it.each<[string, { readonly status: number; readonly body: unknown }]>([
    ['no place names the document', { status: 200, body: { places: [] } }],
    ['the server cannot answer', NOT_ANSWERED],
  ])('asks about the delete as before when %s', async (_name, usage) => {
    const { root, buttons, click } = mount(usage);
    click(DELETE);
    await settled();
    expect(buttons()).toEqual([en.confirmDeleteAction, en.cancel]);
    expect(root.textContent).not.toContain(en.deleteInUse('A'));
  });

  it('lists each place by its document name and its item or field, with no Delete, in place of the question', async () => {
    const { root, buttons, click } = mount({
      status: 200,
      body: { places: PLACES },
    });
    click(DELETE);
    await settled();
    expect(root.querySelector('p')?.textContent).toBe(en.deleteInUse('A'));
    expect(buttons()).toEqual([...BOTH_PLACES, en.cancel]);
    expect(
      [...root.querySelectorAll('ul > li > button')].map(
        (button) => button.className,
      ),
    ).toEqual(['btn-text delete-place', 'btn-text delete-place']);
    expect(root.textContent).not.toContain(en.confirmDelete('A'));
  });

  it('lists ten places and counts the rest, and reads only the documents of the ten', async () => {
    const documents: Record<string, unknown> = {};
    const places: Array<{ document: string; title: string; path: string[] }> =
      [];
    for (let at = 1; at <= 12; at += 1) {
      documents[`blog/p${at}`] = { title: `Post ${at}`, author: 'a' };
      places.push({
        document: `blog/p${at}`,
        title: `Post ${at}`,
        path: ['author'],
      });
    }
    const { root, buttons, click, requests } = mount(
      { status: 200, body: { places } },
      undefined,
      documents,
    );
    click(DELETE);
    await vi.waitFor(() => expect(buttons()).toHaveLength(11));
    const shown = Array.from({ length: 10 }, (_, at) =>
      en.fieldPathLabel([`Post ${at + 1}`, 'Author']),
    );
    expect(buttons()).toEqual([...shown, en.cancel]);
    expect(root.querySelector('ul > li:last-child')?.textContent).toBe(
      en.placesMore(2),
    );
    const read = requests.map((url) =>
      decodeURIComponent(url.split('key=')[1] ?? ''),
    );
    expect(read).toEqual(
      expect.arrayContaining(
        Array.from({ length: 10 }, (_, at) => `blog/p${at + 1}`),
      ),
    );
    expect(read).not.toContain('blog/p11');
    expect(read).not.toContain('blog/p12');
  });

  it('opens the place its button names, and only that one', async () => {
    const { onOpen, click } = mount({ status: 200, body: { places: PLACES } });
    click(DELETE);
    await settled();
    click(en.fieldPathLabel(['Third post', 'Book now']));
    expect(onOpen).toHaveBeenCalledExactlyOnceWith({
      document: 'blog/c',
      path: ['sections', 0, 'cta'],
    });
  });

  it('goes back to Delete from the list with Cancel, and removes nothing', async () => {
    const { buttons, click, onRemove, onOpen } = mount({
      status: 200,
      body: { places: PLACES },
    });
    click(DELETE);
    await settled();
    click(en.cancel);
    await settled();
    expect(buttons()).toEqual([DELETE]);
    expect(onRemove).not.toHaveBeenCalled();
    expect(onOpen).not.toHaveBeenCalled();
  });

  it('names the document by its readable name, or as its heading does while no list has one', async () => {
    const named = mount(NOT_ANSWERED, (key) =>
      key === 'blog/a' ? 'A post' : undefined,
    );
    named.click(en.deleteDocument('A post'));
    await settled();
    expect(named.root.querySelector('p')?.textContent).toBe(
      en.confirmDelete('A post'),
    );
    expect(named.buttons()).toEqual([en.confirmDeleteAction, en.cancel]);
    const unnamed = mount(NOT_ANSWERED, () => undefined);
    unnamed.click(DELETE);
    await settled();
    expect(unnamed.root.querySelector('p')?.textContent).toBe(
      en.confirmDelete('A'),
    );
  });

  it('names the document in the in-use line by its readable name, or as its heading does while no list has one', async () => {
    const named = mount({ status: 200, body: { places: PLACES } }, (key) =>
      key === 'blog/a' ? 'A post' : undefined,
    );
    named.click(en.deleteDocument('A post'));
    await settled();
    expect(named.root.querySelector('p')?.textContent).toBe(
      en.deleteInUse('A post'),
    );
    const unnamed = mount(
      { status: 200, body: { places: PLACES } },
      () => undefined,
    );
    unnamed.click(DELETE);
    await settled();
    expect(unnamed.root.querySelector('p')?.textContent).toBe(
      en.deleteInUse('A'),
    );
  });

  it('removes the document on confirm, and goes back to Delete on cancel without removing', async () => {
    const confirmed = mount();
    confirmed.click(DELETE);
    await settled();
    confirmed.click(en.confirmDeleteAction);
    expect(confirmed.onRemove).toHaveBeenCalledTimes(1);
    expect(confirmed.onRemove).toHaveBeenCalledWith('blog/a');
    const cancelled = mount();
    cancelled.click(DELETE);
    await settled();
    cancelled.click(en.cancel);
    await settled();
    expect(cancelled.buttons()).toEqual([DELETE]);
    expect(cancelled.onRemove).not.toHaveBeenCalled();
  });
});
