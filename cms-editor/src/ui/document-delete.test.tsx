// @vitest-environment happy-dom
import { render } from 'preact';
import { describe, expect, it, vi } from 'vitest';
import type { FetchLike } from '../api/api.ts';
import { createDocumentSession } from '../model/document-session.ts';
import { createDraftStore } from '../model/draft-store.ts';
import { en } from '../strings/en.ts';
import { DocumentDelete } from './document-delete.tsx';

const SCHEMA = {
  type: 'object',
  properties: { title: { type: 'string' }, author: { type: 'string' } },
};

/** The places that name `blog/a`, as the server answers them: two, one of them in a list. */
const PLACES = [
  {
    document: 'blog/b',
    title: 'Second post',
    section: 'Author',
    path: ['author'],
  },
  { document: 'blog/c', title: 'Third post', path: ['sections', 0, 'cta'] },
];

/** A fake server: the schema, any document read by its key, and the answer to who uses `blog/a`. */
function serverOf(usage: { readonly status: number; readonly body: unknown }) {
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
      value: { title: key },
    });
  };
  return { fetchImpl, requests };
}

const NOT_ANSWERED = {
  status: 500,
  body: { error: 'changes-unavailable', message: 'git broke' },
};

function mount(
  usage: { readonly status: number; readonly body: unknown } = NOT_ANSWERED,
  nameOf?: (key: string) => string | undefined,
) {
  const onRemove = vi.fn();
  const server = serverOf(usage);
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
      session={session}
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
    session,
    onRemove,
    requests: server.requests,
    buttons,
    classes,
    click,
  };
}

const settled = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('DocumentDelete', () => {
  it('draws Delete as red text, and the confirmed Delete as the one filled red call to action next to a Cancel of its size', async () => {
    const { classes, click } = mount();
    expect(classes()).toEqual(['btn-danger-text']);
    click(en.deleteDocument);
    await settled();
    expect(classes()).toEqual(['btn-cta btn-danger-filled', 'btn-cta']);
  });

  it('shows only Delete until it is pressed, then the confirmation with its two buttons', async () => {
    const { root, buttons, click, onRemove } = mount();
    expect(buttons()).toEqual([en.deleteDocument]);
    expect(root.querySelector('p')).toBeNull();
    click(en.deleteDocument);
    await settled();
    expect(buttons()).toEqual([en.confirmDeleteAction, en.cancel]);
    expect(root.querySelector('p')?.getAttribute('role')).toBe('alert');
    expect(onRemove).not.toHaveBeenCalled();
  });

  it('asks the server who uses the document when Delete is pressed, before it asks about the delete', async () => {
    const { requests, click } = mount({ status: 200, body: { places: [] } });
    expect(requests).toEqual([]);
    click(en.deleteDocument);
    await settled();
    expect(requests).toEqual(['/api/documents/usage?key=blog%2Fa']);
  });

  it.each<[string, { readonly status: number; readonly body: unknown }]>([
    ['no place names the document', { status: 200, body: { places: [] } }],
    ['the server cannot answer', NOT_ANSWERED],
  ])('asks about the delete as before when %s', async (_name, usage) => {
    const { root, buttons, click } = mount(usage);
    click(en.deleteDocument);
    await settled();
    expect(buttons()).toEqual([en.confirmDeleteAction, en.cancel]);
    expect(root.textContent).not.toContain(en.deleteInUse);
  });

  it('lists each place by its document name and section, with no Delete, in place of the question', async () => {
    const { root, buttons, click } = mount({
      status: 200,
      body: { places: PLACES },
    });
    click(en.deleteDocument);
    await settled();
    expect(root.querySelector('p')?.textContent).toBe(en.deleteInUse);
    expect(buttons()).toEqual([
      en.fieldPathLabel(['Second post', 'Author']),
      'Third post',
    ]);
    expect(root.textContent).not.toContain(en.confirmDelete('blog/a'));
  });

  it('opens the document of a place and reveals its field there', async () => {
    const { session, buttons, click } = mount({
      status: 200,
      body: { places: PLACES },
    });
    const reveal = vi.spyOn(session.expand, 'reveal');
    click(en.deleteDocument);
    await settled();
    click(en.fieldPathLabel(['Second post', 'Author']));
    await vi.waitFor(() => expect(session.current.peek()?.key).toBe('blog/b'));
    expect(reveal).toHaveBeenCalledExactlyOnceWith(['author'], 'form');
    expect(buttons()).toEqual([
      en.fieldPathLabel(['Second post', 'Author']),
      'Third post',
    ]);
  });

  it('names the document by its readable name, or by its key while it has none', async () => {
    const named = mount(NOT_ANSWERED, (key) =>
      key === 'blog/a' ? 'A post' : undefined,
    );
    named.click(en.deleteDocument);
    await settled();
    expect(named.root.querySelector('p')?.textContent).toBe(
      en.confirmDelete('A post'),
    );
    const unnamed = mount(NOT_ANSWERED, () => undefined);
    unnamed.click(en.deleteDocument);
    await settled();
    expect(unnamed.root.querySelector('p')?.textContent).toBe(
      en.confirmDelete('blog/a'),
    );
  });

  it('removes the document on confirm, and goes back to Delete on cancel without removing', async () => {
    const confirmed = mount();
    confirmed.click(en.deleteDocument);
    await settled();
    confirmed.click(en.confirmDeleteAction);
    expect(confirmed.onRemove).toHaveBeenCalledTimes(1);
    expect(confirmed.onRemove).toHaveBeenCalledWith('blog/a');
    const cancelled = mount();
    cancelled.click(en.deleteDocument);
    await settled();
    cancelled.click(en.cancel);
    await settled();
    expect(cancelled.buttons()).toEqual([en.deleteDocument]);
    expect(cancelled.onRemove).not.toHaveBeenCalled();
  });
});
