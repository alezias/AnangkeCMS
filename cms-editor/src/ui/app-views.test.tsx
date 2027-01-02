// @vitest-environment happy-dom
// The panel's two views through the App and a real session: the list view (two tabs, no form) when no document is open, and the
// document view (a back button, the breadcrumbs, the form) when one is.
import { type ReadonlySignal, type Signal, signal } from '@preact/signals';
import { render } from 'preact';
import { act } from 'preact/test-utils';
import type { ClickMessage } from 'preview-protocol';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { type FetchLike, getCollection, getSchema } from '../api/api.ts';
import {
  createDocumentNames,
  type DocumentNames,
} from '../model/document-names.ts';
import { createDocumentSession } from '../model/document-session.ts';
import { createDraftStore } from '../model/draft-store.ts';
import { type ShownFields, shownFieldsOf } from '../model/field-map.ts';
import { NO_IMAGE_STATE } from '../model/image-marks.ts';
import type { Shell, ShellView } from '../shell/shell.ts';
import { en } from '../strings/en.ts';
import { es } from '../strings/es.ts';
import type { Strings } from '../strings/strings.ts';
import { App } from './app.tsx';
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
  path: '/pages',
  documents: ['pages/one', 'pages/two'],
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

const DOCUMENTS: Record<string, unknown> = {
  'pages/one': { title: 'One', shared: 'Repeated' },
  'pages/two': { title: 'Two', shared: 'Repeated too' },
};

const fetchImpl: FetchLike = async (url) => {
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
    return Response.json({
      documents: Object.keys(DOCUMENTS).map((key) => ({
        key,
        revision: `r-${key}`,
        format: 'json',
        editable: true,
        buildTime: false,
        title: key,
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
    value: DOCUMENTS[key],
  });
};

const SERVICES: FieldServices = {
  uploadImage: () => Promise.reject(new Error('not used')),
  listPublicImages: () => Promise.reject(new Error('not used')),
  listCollection: () =>
    Promise.resolve({
      ok: false,
      failure: { kind: 'network', status: 0, text: 'no' },
    }),
};

const roots: HTMLElement[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) {
    render(null, root);
    root.remove();
  }
});

function mount(
  strings: Strings = en,
  fetcher: FetchLike = fetchImpl,
  permalinks: ReadonlySignal<ReadonlyMap<string, string>> = signal(new Map()),
  names?: DocumentNames,
) {
  const view = signal<ShellView>(VIEW);
  const click = signal<ClickMessage | undefined>(undefined);
  const shell: Shell = {
    view,
    imageState: signal(NO_IMAGE_STATE),
    shown: signal(undefined),
    evidence: signal(undefined),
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
  const store = createDraftStore();
  const session = createDocumentSession({
    fetchImpl: fetcher,
    store,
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
      strings={strings}
      siteName={signal('Site')}
      permalinks={permalinks}
      names={names}
      drafts={store}
      contentTree={{
        readSchema: () => getSchema(fetcher),
        listCollection: (collection) => getCollection(fetcher, collection),
      }}
    />,
    root,
  );
  return { root, session, store, view, click, shell };
}

/** Lets the effects run and their answers render: Preact runs an effect after a frame, so two frames pass first. */
async function settle(): Promise<void> {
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

const rowOf = (root: HTMLElement, key: string) =>
  must(
    root.querySelector<HTMLButtonElement>(
      `#list-panel-page li[data-key="${key}"] > button`,
    ),
  );

const treeRowOf = (root: HTMLElement, id: string) =>
  must(root.querySelector<HTMLElement>(`[data-tree-id="${id}"]`));

const listHidden = (root: HTMLElement): boolean =>
  must(root.querySelector('#list-view')).hasAttribute('hidden');

async function openFromList(root: HTMLElement, key: string): Promise<void> {
  await act(async () => {
    rowOf(root, key).click();
    await settle();
  });
}

/** Chooses All site content, opens the collection and clicks the document's row. */
async function openFromTree(root: HTMLElement, key: string): Promise<void> {
  await act(async () => {
    must(root.querySelector<HTMLElement>('#list-tab-all')).click();
    await settle();
  });
  await vi.waitFor(() =>
    expect(
      root.querySelector('[data-tree-id="collection:pages"]'),
    ).not.toBeNull(),
  );
  await act(async () => {
    treeRowOf(root, 'collection:pages').click();
    await settle();
  });
  await vi.waitFor(() =>
    expect(
      root.querySelector(`[data-tree-id="document:${key}"]`),
    ).not.toBeNull(),
  );
  await act(async () => {
    treeRowOf(root, `document:${key}`).click();
    await settle();
  });
}

const backOf = (root: HTMLElement) =>
  root.querySelector<HTMLButtonElement>('.panel-back');

describe('the list view', () => {
  it("shows the two tabs, the page's list (the first) chosen, and no form, no back button and no breadcrumbs", async () => {
    const { root } = mount();
    await settle();
    const tabs = [...root.querySelectorAll('[role="tab"]')];
    expect(tabs.map((tab) => tab.textContent)).toStrictEqual([
      'By page',
      'All site content',
    ]);
    expect(root.querySelector('.page-button')?.textContent).toBe('/pages');
    expect(tabs.map((tab) => tab.getAttribute('aria-selected'))).toStrictEqual([
      'true',
      'false',
    ]);
    expect(listHidden(root)).toBe(false);
    expect(root.querySelector('section.form')).toBeNull();
    expect(backOf(root)).toBeNull();
    expect(root.querySelector('.breadcrumbs')).toBeNull();
    expect(root.querySelector('h1')?.textContent).toBe('Site');
  });

  it('names the page button by its own document once the permalink is read, and by the address before', async () => {
    const permalinks = signal<ReadonlyMap<string, string>>(new Map());
    const names = createDocumentNames(async () => ({
      ok: true,
      body: {
        documents: [
          {
            key: 'pages/one',
            revision: 'r',
            format: 'json' as const,
            editable: true,
            buildTime: false,
            title: 'One',
          },
        ],
      },
    }));
    const { root, view } = mount(en, fetchImpl, permalinks, names);
    await settle();
    view.value = { ...VIEW, path: '/elsewhere/one/detail' };
    await settle();
    const pageButton = () => root.querySelector('.page-button')?.textContent;
    expect(pageButton()).toBe('/elsewhere/one/detail');
    permalinks.value = new Map([['pages', '/elsewhere/{id}/detail']]);
    await vi.waitFor(() => expect(pageButton()).toBe('One'));
  });

  it('says a failed open with no answer in the list view, with the plain request text', async () => {
    const { root, session } = mount(en, async (url, init) => {
      if (url.includes('gone')) throw new TypeError('Failed to fetch');
      return fetchImpl(url, init);
    });
    await settle();
    await act(async () => {
      await session.open('pages/gone');
      await settle();
    });
    expect(
      root.querySelector('.pane-scroll > p[role="alert"]')?.textContent,
    ).toBe('Could not reach the server.');
  });

  it('says a failed open in the list view, where the form is not', async () => {
    const { root, session } = mount(en, async (url, init) =>
      url.includes('gone')
        ? Response.json(
            { error: 'unknown-document', message: 'Unknown document' },
            { status: 404 },
          )
        : fetchImpl(url, init),
    );
    await settle();
    await act(async () => {
      await session.open('pages/gone');
      await settle();
    });
    expect(root.querySelector('section.form')).toBeNull();
    expect(
      root.querySelector('.pane-scroll > p[role="alert"]')?.textContent,
    ).toBe('Could not open the document: Unknown document');
    expect(listHidden(root)).toBe(false);
  });

  it('moves between the tabs with the arrow keys, and keeps the chosen tab', async () => {
    const { root } = mount();
    await settle();
    const press = async (key: string): Promise<void> => {
      await act(async () => {
        document.activeElement?.dispatchEvent(
          new KeyboardEvent('keydown', { key, bubbles: true }),
        );
        await settle();
      });
    };
    must(root.querySelector<HTMLElement>('#list-tab-page')).focus();
    await press('ArrowRight');
    expect(document.activeElement?.id).toBe('list-tab-all');
    expect(
      must(root.querySelector('#list-tab-all')).getAttribute('aria-selected'),
    ).toBe('true');
    expect(
      must(root.querySelector('#list-panel-all')).hasAttribute('hidden'),
    ).toBe(false);
    await press('ArrowRight');
    expect(document.activeElement?.id).toBe('list-tab-page');
    await press('Home');
    expect(document.activeElement?.id).toBe('list-tab-page');
    await press('End');
    expect(document.activeElement?.id).toBe('list-tab-all');
  });
});

describe('the document view', () => {
  it('replaces the list with the back button, the breadcrumbs and the form, and focuses the heading', async () => {
    const { root, session } = mount();
    await settle();
    await openFromList(root, 'pages/one');
    expect(session.current.value?.key).toBe('pages/one');
    expect(listHidden(root)).toBe(true);
    const back = must(backOf(root));
    expect(back.getAttribute('aria-label')).toBe('Back to By page');
    expect(back.textContent).toBe('By page');
    expect(back.className).toBe('panel-back btn-text');
    const form = must(root.querySelector('section.form'));
    const crumbs = must(root.querySelector('.breadcrumbs'));
    // The back button ends the line of the site's name, and the trail is in the form's top bar.
    expect(back.parentElement?.className).toBe('editor-header is-document');
    expect(crumbs.closest('.form-bar')?.parentElement?.parentElement).toBe(
      form,
    );
    expect(document.activeElement).toBe(
      form.querySelector('[data-document-heading]'),
    );
    expect(root.querySelector('h1')?.textContent).toBe('Site');
  });

  it('says in Spanish which tab it came from', async () => {
    const { root } = mount(es);
    await settle();
    await openFromList(root, 'pages/one');
    expect(must(backOf(root)).getAttribute('aria-label')).toBe(
      'Volver a Por página',
    );
    expect(must(backOf(root)).textContent).toBe('Por página');
  });

  it('closes the document on Back, keeps its draft, and returns the focus to the row that opened it', async () => {
    const { root, session, store } = mount();
    await settle();
    await openFromList(root, 'pages/one');
    await act(async () => {
      session.write(['title'], 'Draft title');
      await settle();
    });
    await act(async () => {
      must(backOf(root)).focus();
      must(backOf(root)).click();
      await settle();
    });
    expect(session.current.value).toBeUndefined();
    expect(root.querySelector('section.form')).toBeNull();
    expect(listHidden(root)).toBe(false);
    expect(store.entry('pages/one')?.peek().dirty).toBe(true);
    expect(document.activeElement).toBe(rowOf(root, 'pages/one'));
  });

  it('returns the focus to the chosen tab on Back when the row that opened the document is gone', async () => {
    const { root, view } = mount();
    await settle();
    await openFromList(root, 'pages/one');
    await act(async () => {
      view.value = { ...VIEW, documents: ['pages/two'] };
      await settle();
    });
    await act(async () => {
      must(backOf(root)).focus();
      must(backOf(root)).click();
      await settle();
    });
    expect(
      root.querySelector('#list-panel-page li[data-key="pages/one"]'),
    ).toBe(null);
    expect(document.activeElement?.id).toBe('list-tab-page');
  });

  it('comes back to the tab it came from, and to the tree row that opened the document', async () => {
    const { root, session } = mount();
    await settle();
    await openFromTree(root, 'pages/two');
    expect(session.current.value?.key).toBe('pages/two');
    expect(must(backOf(root)).getAttribute('aria-label')).toBe(
      'Back to All site content',
    );
    expect(must(backOf(root)).textContent).toBe('All site content');
    await act(async () => {
      must(backOf(root)).click();
      await settle();
    });
    expect(
      must(root.querySelector('#list-tab-all')).getAttribute('aria-selected'),
    ).toBe('true');
    expect(
      must(root.querySelector('#list-panel-all')).hasAttribute('hidden'),
    ).toBe(false);
    expect(document.activeElement).toBe(treeRowOf(root, 'document:pages/two'));
  });

  it('shows the document view for a click in the preview that maps to a field, and Back names the chosen tab', async () => {
    const { root, session, click } = mount();
    await settle();
    await act(async () => {
      click.value = {
        type: 'preview:click',
        x: 0,
        y: 0,
        target: 'text',
        text: 'One',
        tag: 'H1',
        document: 'pages/one',
        path: ['title'],
      };
      await settle();
    });
    await vi.waitFor(() =>
      expect(session.current.value?.key).toBe('pages/one'),
    );
    await settle();
    expect(listHidden(root)).toBe(true);
    expect(must(backOf(root)).textContent).toBe('By page');
    expect(document.activeElement?.id).toBe('field-title');
    await act(async () => {
      must(backOf(root)).click();
      await settle();
    });
    expect(document.activeElement?.id).toBe('list-tab-page');
  });

  it('returns the focus to the row when a click in the preview reaches the document that row opened, and to the tab when it reaches another one', async () => {
    const { root, click } = mount();
    await settle();
    const clickInto = async (key: string): Promise<void> => {
      await act(async () => {
        click.value = {
          type: 'preview:click',
          x: 0,
          y: 0,
          target: 'text',
          text: key,
          tag: 'H1',
          document: key,
          path: ['title'],
        };
        await settle();
      });
      await settle();
    };
    const back = async (): Promise<void> => {
      await act(async () => {
        must(backOf(root)).click();
        await settle();
      });
    };
    await openFromList(root, 'pages/one');
    await clickInto('pages/one');
    await back();
    expect(document.activeElement).toBe(rowOf(root, 'pages/one'));

    await openFromList(root, 'pages/one');
    await clickInto('pages/two');
    await back();
    expect(document.activeElement?.id).toBe('list-tab-page');
  });

  it('keeps the focus where it is on a redraw of the open document, and moves it to the heading of another document', async () => {
    const { root, session } = mount();
    await settle();
    await openFromList(root, 'pages/one');
    const input = must(
      root.querySelector<HTMLInputElement>('section.form input'),
    );
    input.focus();
    await act(async () => {
      session.write(['title'], 'Typed');
      await settle();
    });
    expect(document.activeElement).toBe(input);
    await act(async () => {
      await session.open('pages/two');
      await settle();
    });
    expect(session.current.value?.key).toBe('pages/two');
    expect(document.activeElement).toBe(
      root.querySelector('section.form [data-document-heading]'),
    );
  });
});

function tabOf(root: Element, id: string): HTMLElement {
  const tab = root.querySelector<HTMLElement>(`#${id}`);
  if (tab === null) throw new Error(`no ${id}`);
  return tab;
}

describe('a page change', () => {
  it('closes an unpinned document and shows the list, and leaves a pinned one open', async () => {
    const { root, session } = mount();
    await settle();
    await openFromList(root, 'pages/one');
    await act(async () => {
      session.pageMoved();
      await settle();
    });
    expect(session.current.value).toBeUndefined();
    expect(listHidden(root)).toBe(false);
    expect(root.querySelector('section.form')).toBeNull();

    await openFromTree(root, 'pages/one');
    expect(session.current.value?.pinned).toBe(true);
    await act(async () => {
      session.pageMoved();
      await settle();
    });
    expect(session.current.value?.key).toBe('pages/one');
    expect(listHidden(root)).toBe(true);
  });

  it('returns to the tab of the page when the document it closes was opened from the other tab', async () => {
    const { root, session } = mount();
    await settle();
    await act(async () => {
      tabOf(root, 'list-tab-all').click();
      await settle();
    });
    await act(async () => {
      await session.open('pages/one');
      await settle();
    });
    await act(async () => {
      session.pageMoved();
      await settle();
    });
    expect(tabOf(root, 'list-tab-page').getAttribute('aria-selected')).toBe(
      'true',
    );

    // The tab can be chosen again afterwards.
    await act(async () => {
      tabOf(root, 'list-tab-all').click();
      await settle();
    });
    expect(tabOf(root, 'list-tab-all').getAttribute('aria-selected')).toBe(
      'true',
    );
  });
});

describe('the click-to-edit matches', () => {
  const REPEATED: ClickMessage = {
    type: 'preview:click',
    x: 0,
    y: 0,
    target: 'text',
    text: 'Repeat',
    tag: 'P',
  };

  it('opens no document when two hold the text, else the open one, with the other under the field', async () => {
    const { root, session, click } = mount();
    await settle();
    const clickAgain = async (): Promise<void> => {
      await act(async () => {
        click.value = { ...REPEATED };
        await settle();
      });
    };
    const links = (): (string | null)[] =>
      [...root.querySelectorAll('.also button')].map(
        (button) => button.textContent,
      );
    await clickAgain();
    await vi.waitFor(() =>
      expect(root.querySelector('.click-note')?.textContent).toBe(
        en.severalDocuments,
      ),
    );
    expect(session.current.value).toBeUndefined();

    await openFromList(root, 'pages/two');
    expect(links()).toStrictEqual([]);
    await clickAgain();
    await vi.waitFor(() => expect(links()).toHaveLength(1));
    expect(session.current.value?.key).toBe('pages/two');
    expect(listHidden(root)).toBe(true);
  });

  /** The documents a click read, on a page whose render named the entries of `named`, with `change` made first. */
  async function readsOfClick(
    named: readonly string[],
    change: (mounted: ReturnType<typeof mount>) => void = () => undefined,
  ): Promise<readonly string[]> {
    const read: string[] = [];
    const mounted = mount();
    const searchable = mounted.session.searchable.bind(mounted.session);
    vi.spyOn(mounted.session, 'searchable').mockImplementation((key) => {
      read.push(key);
      return searchable(key);
    });
    await act(async () => {
      mounted.view.value = { ...VIEW, pageNamed: named };
      change(mounted);
      await settle();
    });
    await act(async () => {
      mounted.click.value = { ...REPEATED, text: 'Repeated' };
      await settle();
    });
    await vi.waitFor(() => expect(mounted.session.current.value).toBeDefined());
    return [...new Set(read)].sort();
  }

  it('reads the entries the panel lists, and the others only with no match', async () => {
    await expect(readsOfClick(['pages/one'])).resolves.toStrictEqual([
      'pages/one',
    ]);
    await expect(readsOfClick([])).resolves.toStrictEqual([
      'pages/one',
      'pages/two',
    ]);
  });

  it('reads a document with a draft among the first', async () => {
    await expect(
      readsOfClick([], ({ store }) => {
        store.open('pages/two', {
          revision: 'r-pages/two',
          value: DOCUMENTS['pages/two'],
        } as Parameters<typeof store.open>[1]);
        store.set('pages/two', ['shared'], 'Repeated');
      }),
    ).resolves.toStrictEqual(['pages/two']);
  });

  it('after a finished check of the page, reads only the documents it shows', async () => {
    const shown = shownFieldsOf(
      '/pages',
      {
        'pages/one': { body: [['shared']], head: [], allocated: [['shared']] },
        'pages/two': { body: [], head: [], allocated: [['shared']] },
      },
      true,
    );
    await expect(
      readsOfClick([], ({ shell }) => {
        (shell.evidence as Signal<ShownFields | undefined>).value = shown;
      }),
    ).resolves.toStrictEqual(['pages/one']);
  });

  it('says to look in the list when documents were left unread, and Not editable after a finished check', async () => {
    const keys = Array.from({ length: 101 }, (_, index) => `pages/${index}`);
    const { root, view, click, shell } = mount(en, (url, init) =>
      url.includes('key=pages')
        ? fetchImpl('/api/document?key=pages%2Fone', init)
        : fetchImpl(url, init),
    );
    const noteAfterClick = async (): Promise<string | null | undefined> => {
      await act(async () => {
        click.value = { ...REPEATED, text: 'Nowhere' };
        await settle();
      });
      await vi.waitFor(() =>
        expect(root.querySelector('.click-notes')?.textContent).not.toBe(''),
      );
      return root.querySelector('.click-notes')?.textContent;
    };
    await act(async () => {
      view.value = { ...VIEW, documents: keys, pageNamed: [] };
      await settle();
    });
    expect(await noteAfterClick()).toBe(en.pageNotSearched);
    (shell.evidence as Signal<ShownFields | undefined>).value = shownFieldsOf(
      '/pages',
      {},
      true,
    );
    expect(await noteAfterClick()).toBe(en.nothingToEdit);
  });
});

describe('the chip of a shared document', () => {
  const chipOf = (root: HTMLElement): string | undefined =>
    root.querySelector('.form .doc-chip')?.textContent ?? undefined;
  const MENU = 'data:src/menu.json';
  /** The pages of `fetchImpl`, and a data file. */
  const withMenu: FetchLike = async (url, init) =>
    decodeURIComponent(url).endsWith(`key=${MENU}`)
      ? Response.json({
          key: MENU,
          file: 'src/menu.json',
          format: 'json',
          editable: true,
          buildTime: false,
          revision: 'r-menu',
          value: { title: 'Menu' },
        })
      : fetchImpl(url, init);

  it.each([
    ['a data file of the page', MENU, 'Also used on other pages'],
    ['an entry of the page', 'pages/one', undefined],
  ])('is on the form of %s as expected', async (_, key, chip) => {
    const { root, view, session } = mount(en, withMenu);
    await act(async () => {
      view.value = { ...VIEW, documents: [key] };
      await settle();
      await session.open(key);
      await settle();
    });
    expect(root.querySelector('.form .doc-title')).not.toBeNull();
    expect(chipOf(root)).toBe(chip);
  });

  it('is on a data file the page does not read, however it was opened', async () => {
    const { root, session } = mount(en, withMenu);
    await act(async () => {
      await settle();
      await session.open(MENU, { pinned: true });
      await settle();
    });
    expect(chipOf(root)).toBe('Also used on other pages');
  });
});
