// @vitest-environment happy-dom
// The link to the open document's own page: each way of opening, the preview taken there with unsaved changes kept, the back
// button from both pages, and the cases with no link.
import { signal } from '@preact/signals';
import { render } from 'preact';
import { act } from 'preact/test-utils';
import type { ClickMessage } from 'preview-protocol';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { FetchLike } from '../api/api.ts';
import { createDocumentSession } from '../model/document-session.ts';
import { createDraftStore } from '../model/draft-store.ts';
import type { ShownFields } from '../model/field-map.ts';
import { NO_IMAGE_STATE } from '../model/image-marks.ts';
import type { Shell, ShellView } from '../shell/shell.ts';
import { en } from '../strings/en.ts';
import { App, type AppProps } from './app.tsx';
import type { FieldServices } from './fields/field-props.ts';

const object = (properties: unknown) => ({ type: 'object', properties });

const VALUES: Record<string, unknown> = {
  'pages/news': { title: 'Latest news' },
  'blog/sleep': { title: 'Sleep better' },
  'blog/tea': { title: 'Latest news' },
  'faq/why': { title: 'Why' },
};

const fetchImpl: FetchLike = async (url) => {
  if (url === '/api/schema')
    return Response.json({
      collections: ['pages', 'blog', 'faq'].map((name) => ({
        name,
        loader: { kind: 'glob', pattern: '**/*.json' },
        schema: object({ title: { type: 'string' } }),
      })),
    });
  const key = decodeURIComponent(url.split('key=')[1] ?? '');
  return Response.json({
    key,
    file: `src/content/${key}.json`,
    format: 'json',
    editable: true,
    buildTime: false,
    revision: `r-${key}`,
    value: VALUES[key],
  });
};

const SERVICES: FieldServices = {
  uploadImage: () => Promise.reject(new Error('not used')),
  listPublicImages: () => Promise.reject(new Error('not used')),
  listCollection: () => Promise.reject(new Error('not used')),
};

const VIEW: ShellView = {
  originOnly: false,
  frameSrc: undefined,
  frameLoads: 0,
  frameText: undefined,
  frameWaits: true,
  firstBuild: false,
  unanswered: false,
  loading: false,
  path: '/docs/news',
  pageOwn: { document: 'pages/news', rule: 'props' },
  documents: Object.keys(VALUES),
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

const roots: HTMLElement[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) {
    render(null, root);
    root.remove();
  }
});

async function settle(): Promise<void> {
  for (let frame = 0; frame < 2; frame += 1)
    await new Promise<void>((resolve) =>
      requestAnimationFrame(() => resolve()),
    );
  await new Promise<void>((resolve) => setTimeout(resolve, 0));
}

const NAMES: Record<string, string> = {
  'pages/news': 'Latest news',
  'blog/sleep': 'Sleep better',
  'blog/tea': 'Latest news',
};

function mount(props: Partial<AppProps> = {}, start: Partial<ShellView> = {}) {
  const view = signal<ShellView>({ ...VIEW, ...start });
  const click = signal<ClickMessage | undefined>(undefined);
  const shell: Shell = {
    view,
    imageState: signal(NO_IMAGE_STATE),
    shown: signal<ShownFields | undefined>(undefined),
    evidence: signal<ShownFields | undefined>(undefined),
    click,
    clickToField: signal(true),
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
    onShortcut: () => () => undefined,
    onHover: () => () => undefined,
    highlight: vi.fn(),
    showFields: vi.fn(),
    moved: vi.fn(),
    noteOpened: vi.fn(),
    start: () => () => undefined,
    frameLoaded: vi.fn(),
    reload: vi.fn(),
    openPage: vi.fn(),
    showPage: vi.fn(),
    followPage: vi.fn(),
    back: vi.fn(),
    draftsChanged: vi.fn(),
    refreshOverlay: vi.fn(async () => undefined),
    previewStatus: () => undefined,
    uploadImage: vi.fn(),
  };
  const store = createDraftStore();
  const session = createDocumentSession({
    fetchImpl,
    store,
    changed: vi.fn(),
  });
  const root = document.body.appendChild(document.createElement('div'));
  roots.push(root);
  render(
    <App
      shell={shell}
      session={session}
      services={SERVICES}
      strings={en}
      siteName={signal('Acme')}
      base={signal<string | undefined>('/docs')}
      permalinks={signal(
        new Map([
          ['blog', '/blog/{id}'],
          ['pages', '/{id}'],
        ]),
      )}
      drafts={store}
      names={{
        nameOf: (key: string) => NAMES[key],
        itemOf: () => undefined,
        list: async () => ({ ok: true, body: { documents: [] } }),
        ensure: vi.fn(),
        known: async () => [],
        reload: vi.fn(),
        refresh: vi.fn(),
      }}
      contentTree={{
        readSchema: async () => ({
          ok: true,
          body: { collections: [{ name: 'blog' }] },
        }),
        listCollection: async () => ({
          ok: true,
          body: {
            documents: [
              {
                key: 'blog/sleep',
                revision: 'r',
                format: 'json',
                editable: true,
                buildTime: false,
                title: 'Sleep better',
              },
            ],
          },
        }),
      }}
      {...props}
    />,
    root,
  );
  const press = async (selector: string): Promise<void> => {
    await act(async () => {
      const found = root.querySelector<HTMLElement>(selector);
      if (found === null) throw new Error(`no ${selector}`);
      found.click();
      await settle();
    });
    await settle();
  };
  const open = async (key: string): Promise<void> => {
    await press(`li[data-key="${key}"] button`);
  };
  const goTo = async (path: string): Promise<void> => {
    await act(async () => {
      view.value = { ...view.value, path, pageOwn: undefined };
      await settle();
    });
  };
  const link = () => root.querySelector<HTMLButtonElement>('.see-page');
  const back = () => root.querySelector<HTMLButtonElement>('.panel-back');
  const asked = () => vi.mocked(shell.showPage).mock.calls.flat();
  return {
    root,
    shell,
    session,
    view,
    click,
    press,
    open,
    goTo,
    link,
    back,
    asked,
  };
}

describe('App: the link to the document’s page', () => {
  const backNames = (back: HTMLButtonElement | null) => [
    back?.textContent,
    back?.getAttribute('aria-label'),
    back?.title,
  ];
  const byPage = [en.byPageTab, en.backToList(en.byPageTab), en.byPageTab];

  it('is offered for a row of the page list, and the back button names the tab', async () => {
    const { open, link, back } = mount();
    await open('blog/sleep');
    expect(link()?.textContent).toBe(en.seeItsPage);
    expect(backNames(back())).toEqual(byPage);
  });

  it('is offered for a click in the preview', async () => {
    const { click, link } = mount();
    await act(async () => {
      click.value = {
        type: 'preview:click',
        x: 1,
        y: 1,
        target: 'text',
        text: 'Sleep better',
        tag: 'H3',
        document: 'blog/sleep',
        path: ['title'],
      } as ClickMessage;
      await settle();
    });
    await settle();
    expect(link()).not.toBeNull();
  });

  it('is not offered for a document opened from All site content, and the page it left is kept', async () => {
    const { root, press, goTo, view, link, asked, back } = mount(
      { fixedPages: signal<readonly string[]>(['/blog']) },
      { path: '/docs/blog' },
    );
    await press('#list-tab-all');
    await press('[data-tree-id="collection:blog"]');
    await act(async () => {
      root
        .querySelector<HTMLElement>('[data-tree-id="document:blog/sleep"]')
        ?.click();
      // The preview answers first: the document is still being read.
      view.value = { ...view.value, path: '/docs/blog/sleep' };
      await settle();
    });
    await settle();
    expect(asked()).toEqual(['/docs/blog/sleep']);
    expect(link()).toBeNull();
    expect(back()?.textContent).toBe(en.contentHeading);
    // A link of the address turns the panel to By page: the back button then returns to the page that was left.
    await press('.page-trail .trail-link:last-of-type, .trail-middle button');
    await goTo('/docs/blog');
    expect(back()?.textContent).toBe(en.byPageTab);
    await press('.panel-back');
    expect(asked()).toEqual(['/docs/blog/sleep', '/docs/blog']);
  });

  it('takes the preview to the page and goes, with the form and its unsaved changes kept', async () => {
    const { open, press, goTo, link, asked, session, back, root } = mount();
    await open('blog/sleep');
    void act(() => {
      session.write(['title'], 'Sleep well');
    });
    link()?.focus();
    await press('.see-page');
    expect(asked()).toEqual(['/docs/blog/sleep']);
    await goTo('/docs/blog/sleep');
    expect(link()).toBeNull();
    expect(document.activeElement).toBe(
      root.querySelector('[data-document-heading]'),
    );
    expect(backNames(back())).toEqual(byPage);
    expect(session.value.peek()).toEqual({ title: 'Sleep well' });
    expect(session.current.peek()?.key).toBe('blog/sleep');
    await press('.panel-back');
    expect(asked()).toEqual(['/docs/blog/sleep', '/docs/news']);
  });

  it('names the tab on the back button of the bar too', async () => {
    const { open, root } = mount();
    await open('blog/sleep');
    const title = root.querySelector<HTMLElement>('.doc-title') as HTMLElement;
    title.getBoundingClientRect = () =>
      ({ top: -30, height: 20, bottom: -10 }) as DOMRect;
    void act(() => {
      document.dispatchEvent(new Event('scroll'));
    });
    expect(
      backNames(root.querySelector<HTMLButtonElement>('.bar-back')),
    ).toEqual(byPage);
  });

  it.each(['/docs/news', '/docs/blog/sleep'])(
    'closes the form and brings the preview back to the page the person was on, from %s',
    async (path) => {
      const { open, press, goTo, asked, session, link } = mount();
      await open('blog/sleep');
      await goTo(path);
      await press('.panel-back');
      expect(session.current.peek()).toBeUndefined();
      expect(asked()).toEqual(['/docs/news']);
      expect(link()).toBeNull();
    },
  );

  it('takes the address the settings file names before the permalink', async () => {
    const { session, press, asked } = mount({
      pageDocuments: signal(new Map([['/rest', 'blog/sleep']])),
    });
    // The page lists it for its other address, so it is opened as from a place or a drawer.
    await act(async () => {
      await session.open('blog/sleep');
      await settle();
    });
    await press('.see-page');
    expect(asked()).toEqual(['/docs/rest']);
  });

  it.each([
    ['on the document’s own page', 'blog/sleep', '/docs/blog/sleep'],
    ['for a document with no page', 'faq/why', '/docs/news'],
  ])('is not offered %s', async (_name, key, path) => {
    const { open, link, back } = mount({}, { path });
    await open(key);
    expect(back()).not.toBeNull();
    expect(link()).toBeNull();
  });

  it('is not offered before the preview has a page', async () => {
    const { open, link, back } = mount({}, { path: undefined });
    await open('blog/sleep');
    expect(back()).not.toBeNull();
    expect(link()).toBeNull();
  });

  it('is not offered for a new document', async () => {
    const { session, link } = mount();
    await act(async () => {
      await session.create('blog/new', 'New', undefined);
      await settle();
    });
    await settle();
    expect(session.current.peek()?.key).toBe('blog/new');
    expect(link()).toBeNull();
  });

  it('stays on a third page, and the back button then leaves the preview where it is', async () => {
    const { open, goTo, press, link, asked, session } = mount();
    await open('blog/sleep');
    // The editor asked for this move, so the document stays open.
    await goTo('/docs/about');
    expect(session.current.peek()?.key).toBe('blog/sleep');
    expect(link()).not.toBeNull();
    await press('.panel-back');
    expect(session.current.peek()).toBeUndefined();
    expect(asked()).toEqual([]);
  });

  it('keeps the third page forgotten when the form is drawn again, until the document is opened again', async () => {
    const { open, goTo, press, asked, session } = mount();
    await open('blog/sleep');
    await goTo('/docs/about');
    for (const redraw of [
      () => session.discarded?.('blog/sleep'),
      () => session.reinstated?.('blog/sleep'),
      () => session.rebuildTree?.(),
    ]) {
      const before = session.current.peek();
      await act(async () => {
        redraw();
        await settle();
      });
      expect(session.current.peek()).not.toBe(before);
    }
    // Back on the page the document was opened from, which is forgotten by now.
    await goTo('/docs/news');
    await goTo('/docs/about');
    await act(async () => {
      await session.open('blog/sleep');
      await settle();
    });
    await settle();
    await press('.panel-back');
    expect(asked()).toEqual(['/docs/about']);
  });

  it('is not offered while the preview cannot be asked for a page', async () => {
    const { open, link } = mount({}, { frameText: 'Waiting' });
    await open('blog/sleep');
    expect(link()).toBeNull();
  });
});

describe('App: the address above the preview', () => {
  const fixed = signal<readonly string[]>(['/', '/blog']);
  const PAGE = {
    path: '/docs/blog/page/2',
    history: { trail: ['/docs/blog/page/2'], seen: ['/docs/faq/why'] },
  };
  const words = (root: HTMLElement) =>
    [...root.querySelectorAll('.page-trail :is(.trail-link, .trail-text)')].map(
      (word) => [word.className, word.textContent],
    );

  it('names the page without the base, and links the fixed pages and the pages shown', () => {
    const { root } = mount({ fixedPages: fixed }, PAGE);
    expect(words(root)).toStrictEqual([
      ['trail-link', en.homeName],
      ['trail-link', 'blog'],
      ['trail-text', 'page'],
    ]);
    expect(root.querySelector('.trail-current')?.textContent).toBe('2');
  });

  it('asks for the page of a link under the base, and shows its list', async () => {
    const { root, shell, press } = mount(
      { fixedPages: fixed },
      { ...PAGE, path: '/docs/faq/why/more' },
    );
    await press('[role="tab"]:nth-of-type(2)');
    const selected = () =>
      root.querySelector('[role="tab"][aria-selected="true"]')?.textContent;
    expect(selected()).toBe(en.contentHeading);
    await press('.trail-middle button');
    expect(vi.mocked(shell.followPage).mock.calls).toStrictEqual([
      ['/docs/faq/why'],
    ]);
    expect(selected()).not.toBe(en.contentHeading);
  });

  it('links only the fixed pages before the shell has a list of pages shown', () => {
    const { root } = mount({}, { path: '/docs/blog/a' });
    expect(words(root)).toStrictEqual([
      ['trail-text', en.homeName],
      ['trail-text', 'blog'],
    ]);
  });

  it('has no address before the first page', () => {
    const { root } = mount({}, { path: undefined });
    expect(root.querySelector('.page-trail')).toBeNull();
  });
});
