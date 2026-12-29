// @vitest-environment happy-dom
// The switch between the page the person was on and the open document's own page: each way of opening, both directions with
// unsaved changes kept, the back button from both sides, and the cases with no switch.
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
  const buttons = () => [
    ...root.querySelectorAll<HTMLButtonElement>('.see-on button'),
  ];
  const pages = () =>
    buttons().map((button) => [
      button.textContent,
      button.getAttribute('aria-current'),
    ]);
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
    buttons,
    pages,
    back,
    asked,
  };
}

const BOTH = [
  ['Latest news', 'page'],
  ['Sleep better', null],
];

describe('App: the page switch', () => {
  it('is offered for a row of the page list, with the page the person was on filled', async () => {
    const { open, pages, root } = mount();
    await open('blog/sleep');
    expect(pages()).toEqual(BOTH);
    expect(root.querySelector('.see-on > p')?.textContent).toBe(en.seeItOn);
  });

  it('is offered for a click in the preview', async () => {
    const { click, pages } = mount();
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
    expect(pages()).toEqual(BOTH);
  });

  it('keeps the page the tree left, though the preview moved before the document arrived', async () => {
    const { root, press, view, pages, asked, back } = mount();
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
    expect(pages()).toEqual([
      ['Latest news', null],
      ['Sleep better', 'page'],
    ]);
    // From All site content the back button stays as it is.
    expect(back()?.textContent).toBe(en.contentHeading);
    await press('.panel-back');
    expect(asked()).toEqual(['/docs/blog/sleep']);
  });

  it('takes the preview there and back, and the form keeps its unsaved changes', async () => {
    const { open, press, goTo, buttons, pages, asked, session, back } = mount();
    await open('blog/sleep');
    void act(() => {
      session.write(['title'], 'Sleep well');
    });
    await press('.see-on button:nth-child(2)');
    expect(asked()).toEqual(['/docs/blog/sleep']);
    const pressed = buttons()[1];
    await goTo('/docs/blog/sleep');
    expect(buttons()[1]).toBe(pressed);
    expect(pages().map(([, current]) => current)).toEqual([null, 'page']);
    expect(back()?.textContent).toBe('Latest news');
    expect(back()?.getAttribute('aria-label')).toBe(
      en.backToList('Latest news'),
    );
    await press('.see-on button:nth-child(1)');
    expect(asked()).toEqual(['/docs/blog/sleep', '/docs/news']);
    await goTo('/docs/news');
    expect(pages().map(([, current]) => current)).toEqual(['page', null]);
    expect(session.value.peek()).toEqual({ title: 'Sleep well' });
    expect(session.current.peek()?.key).toBe('blog/sleep');
  });

  it('has the arrow alone as the back button of the bar under the switch', async () => {
    const { open, root } = mount();
    await open('blog/sleep');
    const title = root.querySelector<HTMLElement>('.doc-title') as HTMLElement;
    title.getBoundingClientRect = () =>
      ({ top: -30, height: 20, bottom: -10 }) as DOMRect;
    void act(() => {
      document.dispatchEvent(new Event('scroll'));
    });
    const bar = root.querySelector('.bar-back');
    expect([bar?.textContent, bar?.getAttribute('aria-label')]).toEqual([
      '',
      en.backToList('Latest news'),
    ]);
  });

  it.each(['/docs/news', '/docs/blog/sleep'])(
    'closes the form and brings the preview back to the page the person was on, from %s',
    async (path) => {
      const { open, press, goTo, asked, session, root } = mount();
      await open('blog/sleep');
      await goTo(path);
      await press('.panel-back');
      expect(session.current.peek()).toBeUndefined();
      expect(asked()).toEqual(['/docs/news']);
      expect(root.querySelector('.see-on')).toBeNull();
    },
  );

  it('tells two equal names apart by their addresses', async () => {
    const { open, pages } = mount();
    await open('blog/tea');
    expect(pages().map(([name]) => name)).toEqual(['/news', '/blog/tea']);
  });

  it('takes the address the settings file names before the permalink', async () => {
    const { session, press, asked } = mount({
      pageDocuments: signal(new Map([['/rest', 'blog/sleep']])),
    });
    // The page lists it for its other address, so it is opened as from a place or a drawer.
    await act(async () => {
      await session.open('blog/sleep');
      await settle();
    });
    await press('.see-on button:nth-child(2)');
    expect(asked()).toEqual(['/docs/rest']);
  });

  it.each([
    ['on the document’s own page', 'blog/sleep', '/docs/blog/sleep'],
    ['for a document with no page', 'faq/why', '/docs/news'],
  ])('is not offered %s', async (_name, key, path) => {
    const { open, root, back } = mount({}, { path });
    await open(key);
    expect(back()).not.toBeNull();
    expect(root.querySelector('.see-on')).toBeNull();
  });

  it('is not offered for a new document', async () => {
    const { session, root } = mount();
    await act(async () => {
      await session.create('blog/new', 'New', undefined);
      await settle();
    });
    await settle();
    expect(session.current.peek()?.key).toBe('blog/new');
    expect(root.querySelector('.see-on')).toBeNull();
  });

  it('is forgotten on a move to a third page', async () => {
    const { open, goTo, root, back, session } = mount();
    await open('blog/sleep');
    // The editor asked for this move, so the document stays open.
    await goTo('/docs/about');
    expect(session.current.peek()?.key).toBe('blog/sleep');
    expect(root.querySelector('.see-on')).toBeNull();
    expect(back()?.textContent).toBe('/about');
  });

  it('stays forgotten when the form is drawn again, until the document is opened again', async () => {
    const { open, goTo, pages, session, root } = mount();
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
      expect(root.querySelector('.see-on')).toBeNull();
    }
    await act(async () => {
      await session.open('blog/sleep');
      await settle();
    });
    await settle();
    expect(pages()[0]).toEqual(['/about', 'page']);
  });

  it('is not usable while the preview cannot be asked for a page', async () => {
    const { open, press, buttons, asked } = mount({}, { frameText: 'Waiting' });
    await open('blog/sleep');
    expect(buttons().map((b) => b.getAttribute('aria-disabled'))).toEqual([
      'true',
      'true',
    ]);
    await press('.see-on button:nth-child(2)');
    expect(asked()).toEqual([]);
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
