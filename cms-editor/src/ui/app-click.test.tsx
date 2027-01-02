// @vitest-environment happy-dom
// Click-to-field in the App: a mapped click opens its document and reveals the path; the text fallback opens one match,
// offers the other matches under it, and notes when none matches.
import { signal } from '@preact/signals';
import { fieldTree } from 'cms-contract';
import { render } from 'preact';
import { act } from 'preact/test-utils';
import type { ClickMessage } from 'preview-protocol';
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { type FetchLike, getCollection, getSchema } from '../api/api.ts';
import { createDocumentSession } from '../model/document-session.ts';
import { createDraftStore } from '../model/draft-store.ts';
import { type ShownFields, shownFieldsOf } from '../model/field-map.ts';
import { NO_IMAGE_STATE } from '../model/image-marks.ts';
import { createPreviewControl } from '../model/preview-width.ts';
import type { Shell, ShellView } from '../shell/shell.ts';
import { en } from '../strings/en.ts';
import { App, type AppProps, NOTE_MS } from './app.tsx';
import type { FieldServices } from './fields/field-props.ts';

const VIEW: ShellView = {
  originOnly: false,
  frameSrc: undefined,
  frameLoads: 0,
  frameText: undefined,
  frameWaits: true,
  firstBuild: false,
  unanswered: false,
  loading: false,
  opening: false,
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
            name: 'menus',
            schema: {
              type: 'object',
              properties: {
                main: {
                  type: 'array',
                  items: {
                    type: 'object',
                    properties: {
                      name: { type: 'string' },
                      url: { type: 'string' },
                    },
                  },
                },
              },
            },
          },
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
  extra: Partial<AppProps> = {},
) {
  const view = signal<ShellView>({ ...VIEW, documents: listed });
  const click = signal<ClickMessage | undefined>(undefined);
  const noteOpened = vi.fn();
  const hovers: Parameters<Shell['onHover']>[0][] = [];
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
    failedPages: signal<ReadonlyMap<string, readonly string[]>>(new Map()),
    saveRefused: vi.fn(),
    saveAccepted: vi.fn(),
    buildAsked: vi.fn(),
    documentEdited: vi.fn(),
    draftDiscarded: vi.fn(),
    documentGone: vi.fn(),
    onShortcut: () => () => undefined,
    onHover: (name) => {
      hovers.push(name);
      return () => undefined;
    },
    highlight: vi.fn(),
    showFields: vi.fn(),
    moved: vi.fn(),
    noteOpened,
    start: () => () => undefined,
    frameLoaded: vi.fn(),
    reload: vi.fn(),
    openPage: vi.fn(),
    showPage: vi.fn(),
    expectPage(this: Shell) {
      return { show: this.showPage, stay: () => undefined };
    },
    navigations: () => 0,
    followPage: vi.fn(),
    back: vi.fn(),
    draftsChanged: vi.fn(),
    refreshOverlay: vi.fn(async () => undefined),
    previewStatus: () => undefined,
    registerImage: vi.fn(),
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
      {...extra}
    />,
    root,
  );
  return { root, session, click, noteOpened, view, shown, shell, hovers };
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

  /** The text links of the "Also" line, and the field whose frame holds it. */
  const alsoOf = (root: HTMLElement) => ({
    names: [...root.querySelectorAll('.also button')].map(
      (button) => button.textContent,
    ),
    under: root
      .querySelector('.also')
      ?.closest('.field')
      ?.getAttribute('data-field-path'),
  });
  const textClick = (text: string): ClickMessage => ({
    type: 'preview:click',
    x: 0,
    y: 0,
    target: 'text',
    text,
    tag: 'P',
  });

  it('opens the best text match and offers the others under its field, with no list', async () => {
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
    shown.value = shownFieldsOf('/blog', { 'pages/two': located }, true);
    await clickOn(click, textClick('Repeated'));
    await vi.waitFor(() =>
      expect(document.activeElement?.id).toBe('field-shared'),
    );
    expect(session.current.value?.key).toBe('pages/one');
    expect(shell.showFields).toHaveBeenLastCalledWith('pages/one');
    await vi.waitFor(() =>
      expect(alsoOf(root)).toStrictEqual({
        names: ['Two › Shared'],
        under: '["shared"]',
      }),
    );
    expect(root.querySelector('.also span')?.textContent).toBe(en.alsoLabel);

    const link = root.querySelector<HTMLButtonElement>('.also button');
    if (link === null) throw new Error('no also link');
    await act(async () => {
      link.click();
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
    });
    await vi.waitFor(() =>
      expect(session.current.value?.key).toBe('pages/two'),
    );
    await vi.waitFor(() =>
      expect(document.activeElement?.id).toBe('field-shared'),
    );
    expect(document.activeElement?.closest('[data-arrival]')).not.toBeNull();
    expect(shell.showFields).toHaveBeenLastCalledWith('pages/two');
    // The field it came from is now the one offered.
    await vi.waitFor(() =>
      expect(alsoOf(root).names).toStrictEqual(['One › Shared']),
    );
    // The link is not the page: the page is asked to show the field.
    expect(shell.scrollTo).toHaveBeenCalledExactlyOnceWith(
      'pages/two',
      ['shared'],
      undefined,
    );
  });

  it('offers the address beside a field the page named, by its label alone', async () => {
    const { root, click } = mount(
      {
        'pages/one': {
          format: 'json',
          value: { title: 'Pricing', shared: '/pricing' },
        },
      },
      ['pages/one'],
    );
    await clickOn(click, {
      ...textClick('Pricing'),
      document: 'pages/one',
      path: ['title'],
    });
    await vi.waitFor(() =>
      expect(alsoOf(root)).toStrictEqual({
        names: ['Shared'],
        under: '["title"]',
      }),
    );
    // Another field focused by hand keeps the line where it is and washes nothing.
    await vi.waitFor(() =>
      expect(document.querySelector('[data-arrival]')).not.toBeNull(),
    );
    document.querySelector('[data-arrival]')?.removeAttribute('data-arrival');
    await act(async () => {
      document.querySelector<HTMLElement>('#field-shared')?.focus();
    });
    expect(document.querySelector('[data-arrival]')).toBeNull();
    expect(alsoOf(root).under).toBe('["title"]');
  });

  it('takes the line away at the next click and when the preview navigates', async () => {
    const { root, click, view } = mount(
      {
        'pages/one': {
          format: 'json',
          value: { title: 'Pricing', shared: '/pricing' },
        },
      },
      ['pages/one'],
    );
    const named: ClickMessage = {
      ...textClick('Pricing'),
      document: 'pages/one',
      path: ['title'],
    };
    await clickOn(click, named);
    await vi.waitFor(() => expect(root.querySelector('.also')).not.toBeNull());
    await clickOn(click, textClick('Nothing here'));
    await vi.waitFor(() => expect(root.querySelector('.also')).toBeNull());
    await clickOn(click, { ...named });
    await vi.waitFor(() => expect(root.querySelector('.also')).not.toBeNull());
    await act(async () => {
      view.value = { ...view.value, path: '/other' };
    });
    await vi.waitFor(() => expect(root.querySelector('.also')).toBeNull());
  });

  it('keeps the line while a field is typed in, and drops it when the list is reordered', async () => {
    const { root, session, click } = mount(
      {
        'menus/one': {
          format: 'json',
          value: {
            main: [
              { name: 'Pricing', url: '/pricing' },
              { name: 'Blog', url: '/blog' },
            ],
          },
        },
      },
      ['menus/one'],
    );
    await clickOn(click, {
      ...textClick('Pricing'),
      document: 'menus/one',
      path: ['main', 0, 'name'],
    });
    await vi.waitFor(() => expect(root.querySelector('.also')).not.toBeNull());
    await act(async () => {
      session.write(['main', 0, 'name'], 'Prices');
    });
    expect(root.querySelector('.also')).not.toBeNull();
    const down = root.querySelector<HTMLButtonElement>('.row-down');
    if (down === null) throw new Error('no move button');
    await act(async () => {
      down.click();
    });
    expect(session.value.value).toMatchObject({
      main: [{ name: 'Blog' }, { name: 'Prices' }],
    });
    await vi.waitFor(() => expect(root.querySelector('.also')).toBeNull());
  });

  const noteOf = (root: HTMLElement) =>
    root.querySelector('[aria-live="polite"] .click-note')?.textContent;

  it('says that the page could not be searched when its probe gave no answer', async () => {
    const { root, click, shown } = mount({}, []);
    shown.value = shownFieldsOf('/blog', {}, false);
    await clickOn(click, textClick('Nothing here'));
    await vi.waitFor(() => expect(noteOf(root)).toBe(en.pageNotSearched));
    shown.value = shownFieldsOf('/blog', {}, true);
    await clickOn(click, textClick('Nothing there'));
    await vi.waitFor(() => expect(noteOf(root)).toBe(en.nothingToEdit));
  });

  describe('a marked click', () => {
    const pages = {
      'pages/one': {
        format: 'json' as const,
        value: { title: 'One', shared: 'Same' },
      },
    };
    const marked = (mark: string, text = 'Same'): ClickMessage => ({
      ...textClick(text),
      document: 'pages/one',
      path: ['title'],
      mark,
    });

    it('opens the field the mark names, over the one the page named', async () => {
      const { click } = mount(pages, ['pages/one']);
      await clickOn(click, marked('pages/one#shared'));
      await vi.waitFor(() =>
        expect(document.activeElement?.id).toBe('field-shared'),
      );
    });

    it('takes no notice of a mark that names nothing', async () => {
      const { click } = mount(pages, ['pages/one']);
      await clickOn(click, marked('pages/one#price'));
      await vi.waitFor(() =>
        expect(document.activeElement?.id).toBe('field-title'),
      );
    });

    it('gives way from a mark of a document to the field the page named', async () => {
      const { click } = mount(pages, ['pages/one']);
      await clickOn(click, marked('pages/one'));
      await vi.waitFor(() =>
        expect(document.activeElement?.id).toBe('field-title'),
      );
    });

    it('opens a marked document at its top, with no field reached', async () => {
      const { root, session, click, noteOpened } = mount(pages, ['pages/one']);
      const pane = root.querySelector<HTMLElement>('.pane-scroll');
      if (pane === null) throw new Error('no pane');
      pane.scrollTop = 300;
      // The page named no field below the marked element.
      const { document: _, path: __, ...unnamed } = marked('pages/one');
      await clickOn(click, unnamed);
      await vi.waitFor(() => expect(pane.scrollTop).toBe(0));
      expect(session.current.value?.key).toBe('pages/one');
      expect(noteOpened).toHaveBeenCalledExactlyOnceWith('pages/one');
      expect(document.activeElement?.id).not.toBe('field-title');
      expect(root.querySelector('.also')).toBeNull();
    });

    it('opens a marked document that the page named as a whole at its heading, whatever the text', async () => {
      const { session, click } = mount(pages, ['pages/one']);
      await clickOn(click, { ...marked('pages/one', 'One'), path: [] });
      await vi.waitFor(() =>
        expect(
          document.activeElement?.hasAttribute('data-document-heading'),
        ).toBe(true),
      );
      expect(session.current.value?.key).toBe('pages/one');
    });

    it.each(['../x#title', 'pages/nope#title'])(
      'asks the server for no document that a mark such as %s makes up',
      async (mark) => {
        const server = serverFetch(pages);
        const asked: string[] = [];
        const { click } = mount(pages, ['pages/one'], (url, init) => {
          asked.push(url);
          return server(url, init);
        });
        await clickOn(click, marked(mark));
        await vi.waitFor(() =>
          expect(document.activeElement?.id).toBe('field-title'),
        );
        expect(
          asked.filter((url) => /key=(\.\.|pages%2Fnope)/.test(url)),
        ).toStrictEqual([]);
      },
    );

    it('looks for the text where a mark made the page name what is in no document', async () => {
      const server = serverFetch(pages);
      const asked: string[] = [];
      const { click } = mount(pages, ['pages/one'], (url, init) => {
        asked.push(url);
        return server(url, init);
      });
      await clickOn(click, {
        ...marked('pages/nope', 'One'),
        document: 'pages/nope',
        path: [],
      });
      await vi.waitFor(() =>
        expect(document.activeElement?.id).toBe('field-title'),
      );
      expect(asked.filter((url) => url.includes('nope'))).toStrictEqual([]);
    });

    it('says that the site works it out, and opens nothing', async () => {
      const { root, session, click } = mount(pages, ['pages/one']);
      await clickOn(click, marked('none'));
      await vi.waitFor(() => expect(noteOf(root)).toBe(en.calculatedBySite));
      expect(session.current.value).toBeUndefined();
    });
  });

  it.each([
    ['named by the page', { path: ['data', 'box'] }],
    ['named by a mark', { mark: 'docs/a#box' }],
  ])(
    'opens a part %s at its heading row, and outlines it in the page',
    async (_, named) => {
      const { root, click, shell } = mount(
        {
          'docs/a': {
            format: 'md',
            value: {
              data: {
                title: 'Top',
                box: { hero: { type: 'plain', title: 'Big' } },
              },
              body: '',
            },
          },
        },
        ['docs/a'],
      );
      await clickOn(click, {
        ...textClick('Big Words'),
        target: 'other',
        document: 'docs/a',
        path: [],
        ...named,
      });
      await vi.waitFor(() =>
        expect(document.activeElement?.tagName).toBe('SUMMARY'),
      );
      expect(document.activeElement?.textContent).toBe('Box');
      expect(document.activeElement?.hasAttribute('data-arrival')).toBe(true);
      expect(shell.highlight).toHaveBeenLastCalledWith('docs/a', [
        'data',
        'box',
      ]);
      expect(shell.scrollTo).not.toHaveBeenCalled();
      expect(root.querySelector('.also')).toBeNull();
    },
  );

  it('shows a row closed and tinted for a click on its empty space, and open for one a mark names', async () => {
    const { root, click } = mount(
      {
        'menus/nav': {
          format: 'json',
          value: { main: [{ name: 'First' }, { name: 'Second' }] },
        },
      },
      ['menus/nav'],
    );
    const empty = {
      ...textClick('Second'),
      target: 'other' as const,
      document: 'menus/nav',
      path: ['main', 1],
    };
    const row = () => root.querySelectorAll<HTMLElement>('.list-row')[1];
    const expanded = () =>
      row()?.querySelector('.row-toggle')?.getAttribute('aria-expanded');
    await clickOn(click, empty);
    await vi.waitFor(() =>
      expect(document.activeElement?.className).toBe('row-toggle'),
    );
    expect(expanded()).toBe('false');
    expect(row()?.classList.contains('is-tinted')).toBe(true);
    // Another click, also one that opens nothing, ends the tint.
    await clickOn(click, textClick('Nothing here'));
    await vi.waitFor(() =>
      expect(row()?.classList.contains('is-tinted')).toBe(false),
    );
    await clickOn(click, { ...empty, mark: 'menus/nav#main[1]' });
    await vi.waitFor(() => expect(expanded()).toBe('true'));
    expect(row()?.classList.contains('is-tinted')).toBe(false);
  });

  it('notes over the frame that there is nothing to edit, until the next click', async () => {
    const { root, session, click } = mount(
      {
        'pages/one': {
          format: 'json',
          value: { title: 'One', shared: 'Same' },
        },
      },
      ['pages/one'],
    );
    await clickOn(click, textClick('Nothing here'));
    await vi.waitFor(() => expect(noteOf(root)).toBe(en.nothingToEdit));
    expect(session.current.value).toBeUndefined();
    await clickOn(click, textClick('Same'));
    await vi.waitFor(() =>
      expect(session.current.value?.key).toBe('pages/one'),
    );
    expect(noteOf(root)).toBeUndefined();
  });

  it('notes a text in two documents and opens neither, until the link tells one', async () => {
    const same = { format: 'json', value: { title: 'Twin' } } as const;
    const { root, session, click, view } = mount(
      { 'pages/one': same, 'pages/two': same },
      ['pages/one', 'pages/two'],
    );
    view.value = {
      ...view.value,
      frameSrc: 'http://preview.test/blog?token=1',
    };
    await clickOn(click, textClick('Twin'));
    await vi.waitFor(() => expect(noteOf(root)).toBe(en.severalDocuments));
    expect(session.current.value).toBeUndefined();
    await clickOn(click, { ...textClick('Twin'), href: '/two' });
    await vi.waitFor(() =>
      expect(session.current.value?.key).toBe('pages/two'),
    );
    expect(noteOf(root)).toBeUndefined();
  });

  it('takes the note away on a press in the editor', async () => {
    const { root, click } = mount({}, []);
    await clickOn(click, textClick('Nothing here'));
    await vi.waitFor(() => expect(noteOf(root)).toBe(en.nothingToEdit));
    await act(async () => {
      document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    });
    await vi.waitFor(() => expect(noteOf(root)).toBeUndefined());
  });

  it('gives the note a clock of four seconds, which takes it away', async () => {
    const timers = vi.spyOn(globalThis, 'setTimeout');
    const { root, click } = mount({}, []);
    await clickOn(click, textClick('Nothing here'));
    await vi.waitFor(() => expect(noteOf(root)).toBe(en.nothingToEdit));
    expect(NOTE_MS).toBe(4000);
    const clock = await vi.waitFor(() => {
      const call = timers.mock.calls.find(([, delay]) => delay === 4000);
      if (call === undefined) throw new Error('no clock');
      return call[0] as () => void;
    });
    await act(async () => {
      clock();
    });
    await vi.waitFor(() => expect(noteOf(root)).toBeUndefined());
    timers.mockRestore();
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
    expect(root.querySelector('.also, .click-note')).toBeNull();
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
    expect(root.querySelector('.also, .click-note')).toBeNull();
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
    expect(root.querySelector('.also, .click-note')).toBeNull();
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
    if (toggle === null) throw new Error('no All site content tab');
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
    expect(root.querySelector('.also, .click-note')).toBeNull();
  });

  it('reveals only the newest of two mapped clicks into the same document', async () => {
    const first = deferred<Response>();
    const second = deferred<Response>();
    const { calls, fetchImpl } = scriptedFetch({
      // Each click first reads what its path is.
      'pages/one': [
        () => first.promise,
        () => second.promise,
        () => jsonDocument('pages/one', { title: 'Title', shared: 'Shared' }),
      ],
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

describe('App: a click while another size is tried', () => {
  it('goes back to the width it had for a click with no field, and a late answer starts nothing', async () => {
    const keep = vi.fn();
    const preview = createPreviewControl({ size: 'desktop', fit: true }, keep);
    const { root, session, click, shown, shell } = mount(
      { 'pages/one': { format: 'json', value: { title: 'Hello' } } },
      ['pages/one'],
      undefined,
      false,
      { preview },
    );
    const late = deferred<'yes'>();
    // The page does not show the field at the first width, and never answers at the next.
    vi.mocked(shell.scrollTo).mockImplementation(() =>
      preview.settings.peek().size === 'desktop'
        ? Promise.resolve('size')
        : late.promise,
    );
    await act(async () => {
      shown.value = shownFieldsOf(
        '/blog',
        { 'pages/one': { body: [['title']], own: [['title']], head: [] } },
        true,
      );
      await session.open('pages/one');
    });
    await act(async () => {
      root.querySelector<HTMLElement>('.field .preview-icon')?.click();
    });
    await vi.waitFor(() => expect(preview.settings.peek().size).toBe('mobile'));
    await vi.waitFor(() => expect(shell.scrollTo).toHaveBeenCalledTimes(2));

    await clickOn(click, {
      type: 'preview:click',
      x: 0,
      y: 0,
      target: 'text',
      tag: 'BODY',
      text: '',
    });

    expect(preview.settings.peek().size).toBe('desktop');
    await act(async () => {
      late.resolve('yes');
      await new Promise<void>((resolve) => setTimeout(resolve, 500));
    });
    expect(preview.settings.peek().size).toBe('desktop');
    expect(shell.scrollTo).toHaveBeenCalledTimes(2);
    expect(keep).not.toHaveBeenCalled();
  });
});

describe('App: the name for a resting pointer', () => {
  const documents = {
    'docs/a': {
      format: 'md' as const,
      value: {
        data: { box: { hero: { type: 'plain', title: 'Big' } } },
        body: '',
      },
    },
    'posts/a': {
      format: 'md' as const,
      value: { data: { title: 'Hello' }, body: 'First line.' },
    },
    'posts/b': {
      format: 'md' as const,
      value: { data: { title: 'Other' }, body: '' },
    },
  };

  it('is the kind and the name of a whole document', async () => {
    const { hovers } = mount(
      documents,
      ['posts/a'],
      serverFetch(documents),
      true,
    );
    await vi.waitFor(async () =>
      expect(await hovers.at(-1)?.({ document: 'posts/a', path: [] })).toBe(
        'Posts: Hello',
      ),
    );
  });

  it('is the field label, after one read of the document for a block and a body, and opens nothing', async () => {
    const fetchImpl = vi.fn(serverFetch(documents));
    const { session, hovers, root } = mount(
      documents,
      ['docs/a', 'posts/a'],
      fetchImpl,
    );
    await vi.waitFor(() => expect(hovers).not.toHaveLength(0));
    const gets = (key: string) =>
      fetchImpl.mock.calls.filter(
        ([url]) => url === `/api/documents?key=${encodeURIComponent(key)}`,
      ).length;
    const hover = (document: string, path: string[]) =>
      hovers.at(-1)?.({ document, path, text: 'First line.' });
    const before = root.innerHTML;
    expect(gets('docs/a') + gets('posts/a')).toBe(0);
    expect(await hover('docs/a', ['data', 'box', 'hero', 'title'])).toBe(
      'Title',
    );
    expect(await hover('posts/a', ['body'])).toBe('Body');
    expect([gets('docs/a'), gets('posts/a')]).toEqual([1, 1]);

    const calls = fetchImpl.mock.calls.length;
    expect(await hover('posts/a', ['data', 'title'])).toBe('Title');
    expect(await hover('posts/a', ['body'])).toBe('Body');
    // Not a document of the page.
    expect(await hover('posts/b', ['data', 'title'])).toBeUndefined();
    expect(fetchImpl.mock.calls).toHaveLength(calls);
    expect(session.current.value).toBeUndefined();
    expect(root.innerHTML).toBe(before);
  });
});

describe('App: a click with the panel hidden', () => {
  const documents = () => ({
    'pages/one': { format: 'json' as const, value: { title: 'Hello' } },
    'pages/md': {
      format: 'md' as const,
      value: { data: { title: 'Markdown' }, body: 'Text' },
    },
  });
  const base = {
    type: 'preview:click' as const,
    x: 900,
    y: 0,
    target: 'text' as const,
    tag: 'H1',
  };
  const onTitle = (): ClickMessage => ({
    ...base,
    document: 'pages/one',
    path: ['title'],
    text: 'Hello',
  });
  const onTop = (): ClickMessage => ({
    ...base,
    mark: 'pages/one',
    text: '',
  });

  const hiddenApp = (extra: Partial<AppProps> = {}) => {
    const onPanelHidden = vi.fn();
    const app = mount(
      documents(),
      ['pages/one', 'pages/md'],
      undefined,
      false,
      { panelHidden: true, onPanelHidden, ...extra },
    );
    const panel = () =>
      app.root.querySelector('main')?.getAttribute('data-panel') ?? 'shown';
    return { ...app, onPanelHidden, panel };
  };
  const paneOf = (root: HTMLElement) => {
    const pane = root.querySelector<HTMLElement>('.pane-scroll');
    if (pane === null) throw new Error('no pane');
    return pane;
  };
  const stageWidth = (root: HTMLElement, width: number) => {
    const stage = root.querySelector<HTMLElement>('.preview-stage');
    if (stage === null) throw new Error('no stage');
    Object.defineProperty(stage, 'clientWidth', { value: width });
    return stage;
  };

  it.each([
    ['a field', onTitle(), 'field-title'],
    [
      'the body',
      { ...base, document: 'pages/md', path: ['body'], text: 'Text' },
      'body-field',
    ],
  ])(
    'shows the panel for %s, focuses it and keeps the choice',
    async (_name, message, focused) => {
      const { click, panel, onPanelHidden } = hiddenApp();
      expect(panel()).toBe('hidden');
      await clickOn(click, message);
      await vi.waitFor(() => expect(document.activeElement?.id).toBe(focused));
      expect(panel()).toBe('shown');
      expect(onPanelHidden).toHaveBeenCalledExactlyOnceWith(false);
    },
  );

  it('shows the panel at the top of a document that is already open, and focuses its heading', async () => {
    const { root, session, click, panel } = hiddenApp();
    await act(() => session.open('pages/one'));
    (document.activeElement as HTMLElement | null)?.blur();
    paneOf(root).scrollTop = 120;
    await clickOn(click, onTop());
    await vi.waitFor(() =>
      expect(
        document.activeElement?.hasAttribute('data-document-heading'),
      ).toBe(true),
    );
    expect(panel()).toBe('shown');
    expect(paneOf(root).scrollTop).toBe(0);
  });

  it('leaves the focus where it is, and keeps no choice, when the panel shows already', async () => {
    const { root, session, click, onPanelHidden } = hiddenApp({
      panelHidden: false,
    });
    await act(() => session.open('pages/one'));
    const input = root.querySelector<HTMLInputElement>('#field-title');
    input?.focus();
    await clickOn(click, onTop());
    expect(document.activeElement).toBe(input);
    expect(onPanelHidden).not.toHaveBeenCalled();
  });

  it('keeps the panel hidden for a click that opens nothing', async () => {
    const { click, panel, onPanelHidden } = hiddenApp();
    await clickOn(click, { ...base, mark: 'none', text: 'Hello' });
    await clickOn(click, { ...base, text: 'Nowhere to be found' });
    expect(panel()).toBe('hidden');
    expect(onPanelHidden).not.toHaveBeenCalled();
  });

  it('keeps the panel hidden when the document does not open', async () => {
    const { session, click, panel } = hiddenApp();
    const open = vi.spyOn(session, 'open').mockResolvedValue(undefined);
    await clickOn(click, onTop());
    await clickOn(click, onTitle());
    await vi.waitFor(() => expect(open).toHaveBeenCalledTimes(2));
    expect(panel()).toBe('hidden');
  });

  const read = (key: string) => () => jsonDocument(key, { title: 'Hello' });
  const broken = () => new Response('', { status: 500 });

  it.each([
    ['a field', onTitle()],
    ['the top of a document', onTop()],
  ])(
    'shows the panel with the message in view when %s cannot be read, and leaves the focus',
    async (_name, message) => {
      // The first read finds what the click means; the second, which opens the document, fails.
      const { fetchImpl } = scriptedFetch({
        'pages/one': [read('pages/one'), broken],
        'pages/two': [read('pages/two')],
      });
      const onPanelHidden = vi.fn();
      const { root, session, click } = mount(
        {},
        ['pages/one'],
        fetchImpl,
        false,
        { panelHidden: true, onPanelHidden },
      );
      await act(() => session.open('pages/two'));
      (document.activeElement as HTMLElement | null)?.blur();
      const scrollIntoView = vi.spyOn(Element.prototype, 'scrollIntoView');
      onTestFinished(() => scrollIntoView.mockRestore());
      await clickOn(click, message);
      await vi.waitFor(() =>
        expect(onPanelHidden).toHaveBeenCalledExactlyOnceWith(false),
      );
      expect(session.current.value?.key).toBe('pages/two');
      const alert = root.querySelector('section.form > [role="alert"]');
      expect(alert).not.toBeNull();
      await vi.waitFor(() =>
        expect(scrollIntoView.mock.contexts).toStrictEqual([alert]),
      );
      expect(scrollIntoView).toHaveBeenCalledWith({ block: 'nearest' });
      expect(document.activeElement).toBe(document.body);
    },
  );

  it('shows the message under the list when no document is open', async () => {
    const { fetchImpl } = scriptedFetch({
      'pages/one': [read('pages/one'), broken],
    });
    const { root, click } = mount({}, ['pages/one'], fetchImpl, false, {
      panelHidden: true,
    });
    const scrollIntoView = vi.spyOn(Element.prototype, 'scrollIntoView');
    onTestFinished(() => scrollIntoView.mockRestore());
    await clickOn(click, onTop());
    await vi.waitFor(() =>
      expect(scrollIntoView.mock.contexts).toStrictEqual([
        root.querySelector('.pane-scroll > [role="alert"]'),
      ]),
    );
  });

  it.each([
    ['a field', onTitle()],
    ['the top of a document', onTop()],
  ])(
    'keeps the panel hidden for %s when a newer click overtook it',
    async (_name, message) => {
      const { session, click, panel } = hiddenApp();
      const answer = deferred<void>();
      const original = session.open;
      const open = vi
        .spyOn(session, 'open')
        .mockImplementation(async (key, options) => {
          await answer.promise;
          await original(key, options);
        });
      await clickOn(click, message);
      await vi.waitFor(() => expect(open).toHaveBeenCalledOnce());
      await clickOn(click, { ...base, mark: 'none', text: '' });
      await act(async () => {
        answer.resolve();
        await new Promise<void>((resolve) => setTimeout(resolve, 0));
      });
      expect(panel()).toBe('hidden');
    },
  );

  it.each([
    ['without Fit, scrolls the preview to', false, 5 + 900 - 100],
    ['with Fit, does not scroll the preview to', true, 0],
  ])('%s the clicked place', async (_name, fit, scrolled) => {
    const { root, click, panel } = hiddenApp({
      preview: createPreviewControl({ size: 'desktop', fit }),
    });
    const stage = stageWidth(root, 200);
    await clickOn(click, onTitle());
    await vi.waitFor(() => expect(panel()).toBe('shown'));
    expect(stage.scrollLeft).toBe(scrolled);
  });
});
