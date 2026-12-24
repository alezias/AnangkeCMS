// @vitest-environment happy-dom
// Click-to-field in the App: a mapped click opens its document and reveals the path; the text fallback opens one match,
// lists several matches, and says so when none matches.
import { signal } from '@preact/signals';
import { fieldTree } from 'cms-contract';
import { render } from 'preact';
import { act } from 'preact/test-utils';
import type { ClickMessage } from 'preview-protocol';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { type FetchLike, getCollection, getSchema } from '../api/api.ts';
import { createDocumentSession } from '../model/document-session.ts';
import { createDraftStore } from '../model/draft-store.ts';
import { type ShownFields, shownFieldsOf } from '../model/field-map.ts';
import { NO_IMAGE_STATE } from '../model/image-marks.ts';
import type { Shell, ShellView } from '../shell/shell.ts';
import { en } from '../strings/en.ts';
import { App } from './app.tsx';
import type { FieldServices } from './fields/field-props.ts';

const VIEW: ShellView = {
  originOnly: false,
  frameSrc: undefined,
  frameText: undefined,
  unanswered: false,
  path: '/blog',
  documents: [],
  pageReads: [],
  collections: [],
  lastValid: false,
  draftErrors: [],
  placeholder: undefined,
  markdownPlugins: undefined,
  pageMissing: false,
  status: undefined,
  updating: false,
  message: undefined,
};

interface FakeDocument {
  readonly format: 'json' | 'md';
  readonly value: unknown;
}

function serverFetch(documents: Record<string, FakeDocument>): FetchLike {
  return async (url) => {
    if (url === '/api/schema')
      return Response.json({
        collections: [
          {
            name: 'pages',
            schema: {
              type: 'object',
              properties: {
                title: { type: 'string' },
                shared: { type: 'string' },
              },
            },
          },
          {
            name: 'posts',
            schema: {
              type: 'object',
              properties: {
                title: { type: 'string' },
                body: { type: 'string' },
              },
            },
          },
          {
            name: 'docs',
            schema: {
              type: 'object',
              properties: {
                title: { type: 'string' },
                data: {
                  type: 'object',
                  properties: { title: { type: 'string' } },
                },
                box: {
                  type: 'object',
                  properties: {
                    hero: {
                      oneOf: [
                        {
                          type: 'object',
                          properties: {
                            type: { const: 'plain' },
                            title: { type: 'string' },
                          },
                        },
                      ],
                      cmsDiscriminator: 'type',
                    },
                  },
                },
              },
            },
          },
        ],
      });
    const key = decodeURIComponent(url.split('key=')[1] ?? '');
    const doc = documents[key];
    if (doc === undefined)
      return Response.json(
        { error: 'unknown-document', message: 'Unknown document' },
        { status: 404 },
      );
    return Response.json({
      key,
      file: `src/content/${key}.json`,
      format: doc.format,
      editable: true,
      buildTime: false,
      revision: `r-${key}`,
      value: doc.value,
    });
  };
}

const SERVICES: FieldServices = {
  uploadImage: () => Promise.reject(new Error('not used')),
  listPublicImages: () => Promise.reject(new Error('not used')),
  listCollection: () =>
    Promise.resolve({
      ok: false,
      failure: { kind: 'network', status: 0, text: 'no' },
    }),
};

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

function jsonDocument(key: string, value: unknown): Response {
  return Response.json({
    key,
    file: `src/content/${key}.json`,
    format: 'json',
    editable: true,
    buildTime: false,
    revision: `r-${key}`,
    value,
  });
}

/** A fetch whose document answers are taken in order from `answers` by key; each is a Response or a function that delays it. */
function scriptedFetch(
  answers: Record<string, Array<() => Response | Promise<Response>>>,
) {
  const calls: string[] = [];
  const fetchImpl: FetchLike = async (url) => {
    calls.push(url);
    if (url === '/api/schema')
      return Response.json({
        collections: [
          {
            name: 'pages',
            loader: { kind: 'glob', pattern: '**/*.json' },
            schema: {
              type: 'object',
              properties: {
                title: { type: 'string' },
                shared: { type: 'string' },
              },
            },
          },
        ],
      });
    if (url.startsWith('/api/documents?collection='))
      return Response.json({ documents: [] });
    const key = decodeURIComponent(url.split('key=')[1] ?? '');
    const next = answers[key]?.shift();
    if (next === undefined)
      return Response.json(
        { error: 'unknown-document', message: 'Unknown document' },
        { status: 404 },
      );
    return next();
  };
  return { calls, fetchImpl };
}

const roots: HTMLElement[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) {
    render(null, root);
    root.remove();
  }
});

function mount(
  documents: Record<string, FakeDocument>,
  listed: readonly string[],
  fetchImpl: FetchLike = serverFetch(documents),
  withTree = false,
) {
  const view = signal<ShellView>({ ...VIEW, documents: listed });
  const click = signal<ClickMessage | undefined>(undefined);
  const noteOpened = vi.fn();
  const shown = signal<ShownFields | undefined>(undefined);
  const shell: Shell = {
    view,
    imageState: signal(NO_IMAGE_STATE),
    shown,
    evidence: signal<ShownFields | undefined>(undefined),
    click,
    clickToField: signal(false),
    setClickToField: vi.fn(),
    relabel: vi.fn(),
    report: vi.fn(),
    scrollTo: vi.fn(async () => 'yes' as const),
    renderFailed: signal<readonly string[]>([]),
    saveRefused: vi.fn(),
    saveAccepted: vi.fn(),
    buildAsked: vi.fn(),
    documentEdited: vi.fn(),
    draftDiscarded: vi.fn(),
    noteOpened,
    start: () => () => undefined,
    frameLoaded: vi.fn(),
    reload: vi.fn(),
    openPage: vi.fn(),
    draftsChanged: vi.fn(),
    refreshOverlay: vi.fn(async () => undefined),
    uploadImage: vi.fn(),
  };
  const session = createDocumentSession({
    fetchImpl,
    store: createDraftStore(),
    changed: vi.fn(),
  });
  const root = document.createElement('div');
  document.body.append(root);
  roots.push(root);
  render(
    <App
      shell={shell}
      session={session}
      services={SERVICES}
      strings={en}
      siteName={signal('Site')}
      {...(withTree
        ? {
            contentTree: {
              readSchema: () => getSchema(fetchImpl),
              listCollection: (collection) =>
                getCollection(fetchImpl, collection),
            },
          }
        : {})}
    />,
    root,
  );
  return { root, session, click, noteOpened, view, shown, shell };
}

async function clickOn(
  click: ReturnType<typeof signal<ClickMessage | undefined>>,
  message: ClickMessage,
) {
  await act(async () => {
    click.value = message;
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
  });
}

describe('App click-to-field', () => {
  it('opens the document of a mapped click and reveals the field', async () => {
    const { session, click, noteOpened } = mount(
      {
        'pages/one': {
          format: 'json',
          value: { title: 'Hello', shared: 'Same' },
        },
      },
      ['pages/one'],
    );
    await clickOn(click, {
      type: 'preview:click',
      x: 0,
      y: 0,
      target: 'text',
      document: 'pages/one',
      path: ['title'],
      text: 'Hello',
      tag: 'H1',
    });
    await vi.waitFor(() =>
      expect(session.current.value?.key).toBe('pages/one'),
    );
    expect(noteOpened).toHaveBeenCalledWith('pages/one');
    expect(document.activeElement?.id).toBe('field-title');
  });

  it('reveals the Markdown body for a mapped click on the body path', async () => {
    const { session, click } = mount(
      {
        'pages/md': {
          format: 'md',
          value: { data: { title: 'Markdown', shared: '' }, body: 'Text' },
        },
      },
      ['pages/md'],
    );
    await clickOn(click, {
      type: 'preview:click',
      x: 0,
      y: 0,
      target: 'text',
      document: 'pages/md',
      path: ['body'],
      text: 'Text',
      tag: 'P',
    });
    await vi.waitFor(() =>
      expect(document.activeElement?.id).toBe('body-field'),
    );
    expect(session.current.value?.key).toBe('pages/md');
  });

  const postsDocument = {
    'posts/a': {
      format: 'md' as const,
      value: {
        data: { title: 'Post', body: 'Frontmatter body' },
        body: 'Rendered body',
      },
    },
  };

  it('focuses the Markdown body for a click on its body path', async () => {
    const { session, click } = mount(postsDocument, ['posts/a']);
    await clickOn(click, {
      type: 'preview:click',
      x: 0,
      y: 0,
      target: 'text',
      document: 'posts/a',
      path: ['body'],
      text: 'Rendered body',
      tag: 'P',
    });
    await vi.waitFor(() =>
      expect(document.activeElement?.id).toBe('body-field'),
    );
    expect(session.current.value?.key).toBe('posts/a');
  });

  it('focuses data.body for a click on a frontmatter field named body', async () => {
    const { session, click } = mount(postsDocument, ['posts/a']);
    await clickOn(click, {
      type: 'preview:click',
      x: 0,
      y: 0,
      target: 'text',
      document: 'posts/a',
      path: ['data', 'body'],
      text: 'Frontmatter body',
      tag: 'P',
    });
    await vi.waitFor(() =>
      expect(document.activeElement?.id).toBe('field-body'),
    );
    expect(document.querySelector<HTMLInputElement>('#field-body')?.value).toBe(
      'Frontmatter body',
    );
    expect(session.current.value?.key).toBe('posts/a');
  });

  it('focuses a Markdown top-level title and a nested frontmatter title by their draft paths', async () => {
    const { session, click } = mount(
      {
        'docs/md': {
          format: 'md',
          value: {
            data: { title: 'Top title', data: { title: 'Front title' } },
            body: 'Body',
          },
        },
      },
      ['docs/md'],
    );
    await clickOn(click, {
      type: 'preview:click',
      x: 0,
      y: 0,
      target: 'text',
      document: 'docs/md',
      path: ['data', 'title'],
      text: 'Top title',
      tag: 'H1',
    });
    await vi.waitFor(() =>
      expect(document.activeElement?.id).toBe('field-title'),
    );
    await clickOn(click, {
      type: 'preview:click',
      x: 0,
      y: 0,
      target: 'text',
      document: 'docs/md',
      path: ['data', 'data', 'title'],
      text: 'Front title',
      tag: 'H2',
    });
    await vi.waitFor(() =>
      expect(document.activeElement?.id).toBe('field-data-title'),
    );
    expect(
      document.querySelector<HTMLInputElement>('#field-data-title')?.value,
    ).toBe('Front title');
    expect(session.current.value?.key).toBe('docs/md');
  });

  it('focuses a Markdown top-level title and a nested frontmatter title through text matches', async () => {
    const { session, click } = mount(
      {
        'docs/md': {
          format: 'md',
          value: {
            data: { title: 'Top title', data: { title: 'Front title' } },
            body: 'Body',
          },
        },
      },
      ['docs/md'],
    );
    await clickOn(click, {
      type: 'preview:click',
      x: 0,
      y: 0,
      target: 'text',
      text: 'Top title',
      tag: 'H1',
    });
    await vi.waitFor(() =>
      expect(document.activeElement?.id).toBe('field-title'),
    );
    await clickOn(click, {
      type: 'preview:click',
      x: 0,
      y: 0,
      target: 'text',
      text: 'Front title',
      tag: 'H2',
    });
    await vi.waitFor(() =>
      expect(document.activeElement?.id).toBe('field-data-title'),
    );
    expect(session.current.value?.key).toBe('docs/md');
  });

  const brokenDocument = {
    'docs/broken': {
      format: 'json' as const,
      value: { title: 'Top title', box: { hero: { type: 'nope' } } },
    },
  };

  it('focuses the ancestor json editor for a mapped click on a nested field', async () => {
    const { session, click } = mount(brokenDocument, ['docs/broken']);
    await clickOn(click, {
      type: 'preview:click',
      x: 0,
      y: 0,
      target: 'text',
      document: 'docs/broken',
      path: ['box', 'hero', 'type'],
      text: 'Nested field',
      tag: 'P',
    });
    await vi.waitFor(() =>
      expect(document.activeElement?.id).toBe('field-box-hero'),
    );
    expect(document.activeElement).toBe(
      document.querySelector('textarea#field-box-hero'),
    );
    expect(session.current.value?.key).toBe('docs/broken');
  });

  it('focuses the ancestor json editor for a text-match click on a nested field', async () => {
    const { session, click } = mount(brokenDocument, ['docs/broken']);
    const nested = { box: { hero: { title: 'Nested field' } } };
    const schema = {
      type: 'object',
      properties: {
        box: {
          type: 'object',
          properties: {
            hero: {
              type: 'object',
              properties: { title: { type: 'string' } },
            },
          },
        },
      },
    };
    vi.spyOn(session, 'searchable').mockResolvedValue({
      key: 'docs/broken',
      format: 'json',
      value: nested,
      tree: fieldTree({
        document: { format: 'json' },
        entry: { schema },
        value: nested,
      }),
    });
    await clickOn(click, {
      type: 'preview:click',
      x: 0,
      y: 0,
      target: 'text',
      text: 'Nested field',
      tag: 'P',
    });
    await vi.waitFor(() =>
      expect(document.activeElement?.id).toBe('field-box-hero'),
    );
    expect(document.activeElement).toBe(
      document.querySelector('textarea#field-box-hero'),
    );
    expect(session.current.value?.key).toBe('docs/broken');
  });

  it('focuses a JSON body key as its field, not the Markdown body', async () => {
    const { click } = mount(
      {
        'posts/a': {
          format: 'json',
          value: { title: 'Post', body: 'JSON body' },
        },
      },
      ['posts/a'],
    );
    await clickOn(click, {
      type: 'preview:click',
      x: 0,
      y: 0,
      target: 'text',
      document: 'posts/a',
      path: ['body'],
      text: 'JSON body',
      tag: 'P',
    });
    await vi.waitFor(() =>
      expect(document.activeElement?.id).toBe('field-body'),
    );
    expect(document.querySelector<HTMLInputElement>('#field-body')?.value).toBe(
      'JSON body',
    );
  });

  it('opens a single text match and focuses its field', async () => {
    const { session, click } = mount(
      {
        'pages/one': {
          format: 'json',
          value: { title: 'Unique title', shared: 'Same' },
        },
      },
      ['pages/one'],
    );
    await clickOn(click, {
      type: 'preview:click',
      x: 0,
      y: 0,
      target: 'text',
      text: 'Unique title',
      tag: 'H1',
    });
    await vi.waitFor(() =>
      expect(session.current.value?.key).toBe('pages/one'),
    );
    await vi.waitFor(() =>
      expect(document.activeElement?.id).toBe('field-title'),
    );
  });

  it('lists several text matches and opens the one clicked', async () => {
    const { root, session, click, shown, shell } = mount(
      {
        'pages/one': {
          format: 'json',
          value: { title: 'One', shared: 'Repeated' },
        },
        'pages/two': {
          format: 'json',
          value: { title: 'Two', shared: 'Repeated too' },
        },
      },
      ['pages/one', 'pages/two'],
    );
    const located = { body: [['shared']], head: [], allocated: [['shared']] };
    shown.value = shownFieldsOf('/blog', { 'pages/one': located }, true);
    await clickOn(click, {
      type: 'preview:click',
      x: 0,
      y: 0,
      target: 'text',
      text: 'Repeated',
      tag: 'P',
    });
    await vi.waitFor(() =>
      expect(
        root.querySelectorAll('section.click-matches button'),
      ).toHaveLength(2),
    );
    expect(
      [...root.querySelectorAll('section.click-matches button')].map(
        (button) => button.textContent,
      ),
    ).toStrictEqual(['pages/one: shared', 'pages/two: shared']);
    expect(
      [...root.querySelectorAll('section.click-matches button')].map(
        (button) => button.className,
      ),
    ).toStrictEqual(['btn-text', 'btn-text']);
    const first = root.querySelector<HTMLButtonElement>(
      'section.click-matches button',
    );
    if (first === null) throw new Error('no match button');
    await act(async () => {
      first.click();
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
    });
    await vi.waitFor(() =>
      expect(document.activeElement?.id).toBe('field-shared'),
    );
    expect(session.current.value?.key).toBe('pages/one');
    expect(root.querySelector('section.click-matches')).toBeNull();
    // The choice was made in the list, not on the page, so the page is asked to show the field.
    expect(shell.scrollTo).toHaveBeenCalledExactlyOnceWith('pages/one', [
      'shared',
    ]);
  });

  it('says so when no field matches the clicked text', async () => {
    const { root, click } = mount(
      {
        'pages/one': {
          format: 'json',
          value: { title: 'One', shared: 'Same' },
        },
      },
      ['pages/one'],
    );
    await clickOn(click, {
      type: 'preview:click',
      x: 0,
      y: 0,
      target: 'text',
      text: 'Nothing here',
      tag: 'P',
    });
    await vi.waitFor(() =>
      expect(root.querySelector('.click-matches')?.textContent).toBe(
        en.clickNoMatch('Nothing here'),
      ),
    );
  });

  it('discards a held text search when the preview navigates', async () => {
    const held = deferred<Response>();
    const { calls, fetchImpl } = scriptedFetch({
      'pages/one': [
        () => held.promise,
        () =>
          jsonDocument('pages/one', { title: 'Held title', shared: 'Same' }),
      ],
    });
    const { root, session, click, view } = mount({}, ['pages/one'], fetchImpl);
    await clickOn(click, {
      type: 'preview:click',
      x: 0,
      y: 0,
      target: 'text',
      text: 'Held title',
      tag: 'H1',
    });
    await vi.waitFor(() =>
      expect(calls.some((url) => url.includes('pages%2Fone'))).toBe(true),
    );
    await act(async () => {
      view.value = { ...view.value, path: '/other', documents: [] };
    });
    await act(async () => {
      held.resolve(
        jsonDocument('pages/one', { title: 'Held title', shared: 'Same' }),
      );
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
    });
    expect(session.current.value).toBeUndefined();
    expect(document.activeElement?.id).not.toBe('field-title');
    expect(root.querySelector('.click-matches')).toBeNull();
  });

  it('discards a held text search when a document is opened explicitly from the list', async () => {
    const held = deferred<Response>();
    const { calls, fetchImpl } = scriptedFetch({
      'pages/one': [
        () => held.promise,
        () =>
          jsonDocument('pages/one', { title: 'Held title', shared: 'Same' }),
      ],
      'pages/two': [
        () => jsonDocument('pages/two', { title: 'Two', shared: '' }),
        () => jsonDocument('pages/two', { title: 'Two', shared: '' }),
      ],
    });
    const { root, session, click } = mount(
      {},
      ['pages/one', 'pages/two'],
      fetchImpl,
    );
    await clickOn(click, {
      type: 'preview:click',
      x: 0,
      y: 0,
      target: 'text',
      text: 'Held title',
      tag: 'H1',
    });
    await vi.waitFor(() =>
      expect(calls.some((url) => url.includes('pages%2Fone'))).toBe(true),
    );
    const openTwo = root.querySelector<HTMLButtonElement>(
      'aside li[data-key="pages/two"] > button',
    );
    if (openTwo === null) throw new Error('no pages/two button');
    await act(async () => {
      openTwo.click();
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
    });
    await vi.waitFor(() =>
      expect(session.current.value?.key).toBe('pages/two'),
    );
    await act(async () => {
      held.resolve(
        jsonDocument('pages/one', { title: 'Held title', shared: 'Same' }),
      );
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
    });
    expect(session.current.value?.key).toBe('pages/two');
    expect(document.activeElement?.id).not.toBe('field-title');
    expect(root.querySelector('.click-matches')).toBeNull();
  });

  it('discards the older held text search when a later click starts a new one', async () => {
    const held = deferred<Response>();
    const { calls, fetchImpl } = scriptedFetch({
      'pages/one': [
        () => held.promise,
        () => jsonDocument('pages/one', { title: 'Alpha', shared: 'One' }),
        () => jsonDocument('pages/one', { title: 'Alpha', shared: 'One' }),
      ],
      'pages/two': [
        () => jsonDocument('pages/two', { title: 'Beta', shared: 'Two' }),
        () => jsonDocument('pages/two', { title: 'Beta', shared: 'Two' }),
        () => jsonDocument('pages/two', { title: 'Beta', shared: 'Two' }),
      ],
    });
    const { root, session, click } = mount(
      {},
      ['pages/one', 'pages/two'],
      fetchImpl,
    );
    await clickOn(click, {
      type: 'preview:click',
      x: 0,
      y: 0,
      target: 'text',
      text: 'Alpha',
      tag: 'H1',
    });
    await vi.waitFor(() =>
      expect(calls.filter((url) => url.includes('pages%2Fone'))).toHaveLength(
        1,
      ),
    );
    await clickOn(click, {
      type: 'preview:click',
      x: 0,
      y: 0,
      target: 'text',
      text: 'Beta',
      tag: 'H1',
    });
    await vi.waitFor(() =>
      expect(session.current.value?.key).toBe('pages/two'),
    );
    await vi.waitFor(() =>
      expect(document.activeElement?.id).toBe('field-title'),
    );
    await act(async () => {
      held.resolve(
        jsonDocument('pages/one', { title: 'Alpha', shared: 'One' }),
      );
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
    });
    expect(session.current.value?.key).toBe('pages/two');
    expect(document.activeElement?.id).toBe('field-title');
    expect(root.querySelector('.click-matches')).toBeNull();
  });

  it('discards a held text search when a new document is created', async () => {
    const held = deferred<Response>();
    const { calls, fetchImpl } = scriptedFetch({
      'pages/one': [
        () => held.promise,
        () =>
          jsonDocument('pages/one', { title: 'Held title', shared: 'Same' }),
      ],
    });
    const { root, session, click } = mount({}, ['pages/one'], fetchImpl, true);
    await clickOn(click, {
      type: 'preview:click',
      x: 0,
      y: 0,
      target: 'text',
      text: 'Held title',
      tag: 'H1',
    });
    await vi.waitFor(() =>
      expect(calls.some((url) => url.includes('pages%2Fone'))).toBe(true),
    );
    const toggle = root.querySelector<HTMLButtonElement>('#list-tab-all');
    if (toggle === null) throw new Error('no All content tab');
    await act(async () => {
      toggle.click();
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
    });
    await vi.waitFor(() => {
      const button = [
        ...root.querySelectorAll<HTMLButtonElement>('button'),
      ].find((item) => item.textContent === en.newDocument);
      expect(button).toBeDefined();
    });
    const newDocument = [
      ...root.querySelectorAll<HTMLButtonElement>('button'),
    ].find((item) => item.textContent === en.newDocument);
    if (newDocument === undefined) throw new Error('no new document button');
    await act(async () => {
      newDocument.click();
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
    });
    const input = root.querySelector<HTMLInputElement>(
      'form.content-create input[type="text"]',
    );
    if (input === null) throw new Error('no title input');
    input.value = 'New page';
    await act(async () => {
      input.dispatchEvent(new Event('input'));
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
    });
    const form = root.querySelector<HTMLFormElement>('form.content-create');
    if (form === null) throw new Error('no create form');
    await act(async () => {
      form.dispatchEvent(new Event('submit', { cancelable: true }));
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
    });
    await vi.waitFor(() =>
      expect(session.current.value?.key).toBe('pages/new-page'),
    );
    await act(async () => {
      held.resolve(
        jsonDocument('pages/one', { title: 'Held title', shared: 'Same' }),
      );
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
    });
    await act(async () => {
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
    });
    expect(session.current.value?.key).toBe('pages/new-page');
    expect(document.activeElement?.id).not.toBe('field-title');
    expect(root.querySelector('.click-matches')).toBeNull();
  });

  it('reveals only the newest of two mapped clicks into the same document', async () => {
    const first = deferred<Response>();
    const second = deferred<Response>();
    const { calls, fetchImpl } = scriptedFetch({
      'pages/one': [() => first.promise, () => second.promise],
    });
    const { session, click } = mount({}, ['pages/one'], fetchImpl);
    await clickOn(click, {
      type: 'preview:click',
      x: 0,
      y: 0,
      target: 'text',
      document: 'pages/one',
      path: ['title'],
      text: 'Title',
      tag: 'H1',
    });
    await clickOn(click, {
      type: 'preview:click',
      x: 0,
      y: 0,
      target: 'text',
      document: 'pages/one',
      path: ['shared'],
      text: 'Shared',
      tag: 'P',
    });
    await vi.waitFor(() =>
      expect(calls.filter((url) => url.includes('pages%2Fone'))).toHaveLength(
        2,
      ),
    );
    await act(async () => {
      second.resolve(
        jsonDocument('pages/one', { title: 'Title', shared: 'Shared' }),
      );
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
    });
    await vi.waitFor(() =>
      expect(document.activeElement?.id).toBe('field-shared'),
    );
    await act(async () => {
      first.resolve(
        jsonDocument('pages/one', { title: 'Title', shared: 'Shared' }),
      );
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
    });
    expect(session.current.value?.key).toBe('pages/one');
    expect(document.activeElement?.id).toBe('field-shared');
  });
});
