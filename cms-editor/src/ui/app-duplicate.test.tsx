// @vitest-environment happy-dom
// Duplicate in the page menu: when the row is offered, what it is called, and the copy that Create opens.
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
import { App } from './app.tsx';
import type { FieldServices } from './fields/field-props.ts';

const glob = (name: string, permalink: string, fixed = false) => ({
  name,
  loader: {
    kind: 'glob' as const,
    pattern: '**/*.{json,yaml}',
    base: `src/content/${name}`,
  },
  permalink,
  ...(fixed ? { fixed: true } : {}),
  schema: { type: 'object', properties: { title: { type: 'string' } } },
});

const ENTRIES = [
  glob('walks', '/walks/{id}'),
  glob('legal', '/legal/{id}', true),
];

const fetchImpl: FetchLike = async (url) => {
  if (url === '/api/schema') return Response.json({ collections: ENTRIES });
  const key = decodeURIComponent(url.split('key=')[1] ?? '');
  return Response.json({
    key,
    format: 'json',
    editable: true,
    buildTime: false,
    revision: 'r',
    value: { title: 'Ridge', slug: 'es/ridge', length: 4 },
  });
};

const SERVICES: FieldServices = {
  uploadImage: () => Promise.reject(new Error('not used')),
  listPublicImages: () => Promise.reject(new Error('not used')),
  listCollection: () => Promise.reject(new Error('not used')),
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

/** `file`: what the collection's list names as the owner's file; by default the one a new document of its id gets, and
 *  null for a list item with none. */
function mount(
  owner: string,
  name: string | undefined,
  file: string | null = `src/content/${owner}.json`,
) {
  const view = signal<ShellView>({
    originOnly: false,
    frameSrc: undefined,
    frameLoads: 0,
    frameText: undefined,
    frameWaits: true,
    firstBuild: false,
    unanswered: false,
    loading: false,
    opening: false,
    path: '/walks/es/ridge',
    pageOwn: { document: owner, rule: 'props' },
    documents: [owner],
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
  });
  const shell: Shell = {
    view,
    imageState: signal(NO_IMAGE_STATE),
    shown: signal<ShownFields | undefined>(undefined),
    evidence: signal<ShownFields | undefined>(undefined),
    click: signal<ClickMessage | undefined>(undefined),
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
      entries={signal(new Map(ENTRIES.map((entry) => [entry.name, entry])))}
      drafts={store}
      names={{
        nameOf: () => name,
        itemOf: (key) =>
          key === owner
            ? {
                key,
                ...(file === null ? {} : { file }),
                revision: 'r',
                format: 'json',
                editable: true,
                buildTime: false,
                title: name ?? key,
              }
            : undefined,
        list: async () => ({ ok: true, body: { documents: [] } }),
        ensure: vi.fn(),
        known: async () => [],
        reload: vi.fn(),
        refresh: vi.fn(),
      }}
      contentTree={{
        readSchema: async () => ({
          ok: true,
          body: { collections: [{ name: 'walks' }] },
        }),
        listCollection: async () => ({ ok: true, body: { documents: [] } }),
      }}
    />,
    root,
  );
  const press = async (selector: string, at = 0): Promise<void> => {
    await act(async () => {
      const found = root.querySelectorAll<HTMLElement>(selector)[at];
      if (found === undefined) throw new Error(`no ${selector} ${at}`);
      found.click();
      await settle();
    });
    await settle();
  };
  const rows = async (): Promise<readonly (string | null)[]> => {
    await press('.page-button');
    return [...root.querySelectorAll('.page-action button')].map(
      (row) => row.textContent,
    );
  };
  return { root, press, rows, session, store, shell, view };
}

describe('App: Duplicate in the page menu', () => {
  it('is the row under New page, named by the page in view, only for a kind New page offers', async () => {
    const other = mount('legal/terms', 'Terms');
    const { rows, root } = mount('walks/es/ridge', 'Ridge walk');
    expect(await rows()).toEqual([
      `＋ ${en.newPage}`,
      `⧉ ${en.duplicatePage('Ridge walk')}`,
    ]);
    expect(
      root.querySelectorAll<HTMLElement>('.page-action button')[1]?.title,
    ).toBe(en.duplicatePage('Ridge walk'));
    expect(await other.rows()).toEqual([`＋ ${en.newPage}`]);
  });

  it.each([
    [
      'another extension than a new document gets',
      'src/content/walks/es/ridge.yaml',
    ],
    [
      'an index file in a folder of its own',
      'src/content/walks/es/ridge/index.json',
    ],
    [
      'a slug that puts its id in another folder',
      'src/content/walks/ridge.json',
    ],
    [
      'a folder that is not written as the id has it',
      'src/content/walks/Es 2026/ridge.json',
    ],
    ['no file in the list', null],
  ])('is not offered for a document with %s', async (_case, file) => {
    const { rows } = mount('walks/es/ridge', 'Ridge walk', file);
    expect(await rows()).toEqual([`＋ ${en.newPage}`]);
  });

  it('is offered for a page never saved, which has no file yet', async () => {
    const { rows, session } = mount('walks/es/ridge', 'Ridge walk', null);
    await act(async () => {
      await session.create('walks/es/ridge', 'Ridge walk');
      session.close();
      await settle();
    });
    expect(await rows()).toHaveLength(2);
  });

  it('refuses the title of a copy that is not saved yet', async () => {
    const { rows, press, root, session, store } = mount(
      'walks/es/ridge',
      'Ridge walk',
    );
    const copy = async (): Promise<void> => {
      await rows();
      await press('.page-action button', 1);
      const title = root.querySelector<HTMLInputElement>('.new-page input');
      if (title === null) throw new Error('no title box');
      await act(async () => {
        title.value = 'Night';
        title.dispatchEvent(new Event('input', { bubbles: true }));
      });
      await press('.new-page button[type="submit"]');
    };
    await copy();
    await act(async () => {
      session.close();
      await settle();
    });
    await copy();
    expect(root.querySelector('.new-page [role="alert"]')?.textContent).toBe(
      en.documentExists('Night'),
    );
    expect(session.current.value).toBeUndefined();
    expect([...store.entries().keys()]).toEqual(['walks/es/night']);
  });

  it('names a page with no known name by the key of its document', async () => {
    const { rows } = mount('walks/es/ridge', undefined);
    expect((await rows())[1]).toBe(`⧉ ${en.duplicatePage('walks/es/ridge')}`);
  });

  it('creates the copy in the folder of the page, and opens it', async () => {
    const { rows, press, root, session, shell, view } = mount(
      'walks/es/north/ridge',
      'Ridge walk',
    );
    await rows();
    await press('.page-action button', 1);
    expect(root.querySelector('.new-page h2')?.textContent).toBe(
      en.copyOf('Ridge walk'),
    );
    expect(root.querySelector('.new-page select')).toBeNull();
    const title = root.querySelector<HTMLInputElement>('.new-page input');
    if (title === null) throw new Error('no title box');
    await act(async () => {
      title.value = 'Ridge at night';
      title.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await press('.new-page button[type="submit"]');
    expect(session.current.value?.key).toBe('walks/es/north/ridge-at-night');
    expect(session.value.value).toStrictEqual({
      title: 'Ridge at night',
      length: 4,
    });
    expect(shell.openPage).toHaveBeenCalledWith(
      '/walks/es/north/ridge-at-night',
    );
    expect(view.value.path).toBe('/walks/es/ridge');
  });
});
