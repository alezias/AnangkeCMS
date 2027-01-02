// @vitest-environment happy-dom
// Where the preview goes when a document opens, and the line for a document that no page shows. The shell is a stub: a
// move is a call of showPage.
import { signal } from '@preact/signals';
import type { DocumentPageBody } from 'cms-contract';
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { FetchLike } from '../api/api.ts';
import { createDocumentSession } from '../model/document-session.ts';
import { createDraftStore, type DraftStore } from '../model/draft-store.ts';
import type { ShownFields } from '../model/field-map.ts';
import { NO_IMAGE_STATE } from '../model/image-marks.ts';
import type { Shell, ShellView } from '../shell/shell.ts';
import { en } from '../strings/en.ts';
import { App } from './app.tsx';
import { ASK_AGAIN_MS, type DocumentPageRequest } from './use-document-page.ts';

const VIEW: ShellView = {
  originOnly: false,
  frameSrc: 'http://localhost:4330/about',
  frameLoads: 1,
  frameText: undefined,
  frameWaits: false,
  firstBuild: false,
  unanswered: false,
  loading: false,
  opening: false,
  path: '/about',
  documents: ['crew/ana'],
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

const PAGE: DocumentPageBody = { state: 'page', path: '/crew' };

const fetchImpl: FetchLike = async (url) =>
  url === '/api/schema'
    ? Response.json({
        collections: [
          {
            name: 'crew',
            loader: { kind: 'glob', pattern: '**/*.json' },
            schema: {
              type: 'object',
              properties: { name: { type: 'string' } },
            },
          },
        ],
      })
    : Response.json({
        key: 'crew/ana',
        format: 'json',
        editable: true,
        revision: 'r1',
        buildTime: false,
        value: { name: 'Ana' },
      });

afterEach(() => document.body.replaceChildren());

const settle = () =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });

function mount(
  request: DocumentPageRequest,
  {
    reads = [] as readonly string[],
    evidence,
    frameText,
    store = createDraftStore(),
    shared = false,
    shown,
    fetching = fetchImpl,
  }: {
    reads?: readonly string[];
    evidence?: ShownFields;
    frameText?: string;
    store?: DraftStore;
    shared?: boolean;
    shown?: ShownFields;
    fetching?: FetchLike;
  } = {},
) {
  const view = signal<ShellView>({ ...VIEW, pageReads: reads, frameText });
  const showPage = vi.fn();
  let navigations = 0;
  /** The move a click starts: its page is asked for as any other. */
  const move = { show: vi.fn(showPage), stay: vi.fn() };
  const expectPage = vi.fn(() => move);
  const shell = {
    view,
    imageState: signal(NO_IMAGE_STATE),
    shown: signal(shown),
    evidence: signal(evidence),
    click: signal(undefined),
    clickToField: signal(false),
    renderFailed: signal([]),
    failedPages: signal(new Map()),
    showPage,
    expectPage,
    navigations: () => navigations,
    openPage: vi.fn(),
    followPage: vi.fn(),
    back: vi.fn(),
    onShortcut: () => () => undefined,
    onHover: () => () => undefined,
    showFields: vi.fn(),
    noteOpened: vi.fn(),
    highlight: vi.fn(),
    scrollTo: vi.fn(async () => 'yes' as const),
    frameLoaded: vi.fn(),
    previewStatus: () => undefined,
  } as unknown as Shell;
  const session = createDocumentSession({
    fetchImpl: fetching,
    store,
    changed: () => undefined,
  });
  const root = document.createElement('div');
  render(
    <App
      shell={shell}
      session={session}
      drafts={store}
      documentPage={request}
      services={{
        uploadImage: vi.fn(),
        listPublicImages: vi.fn(),
        listCollection: vi.fn(),
      }}
      strings={en}
      siteName={signal('Acme')}
      base={signal('/docs/')}
      entries={signal(
        new Map(shared ? [['crew', { name: 'crew', shared: true }]] : []),
      )}
      contentTree={{
        readSchema: async () => ({
          ok: true,
          body: { collections: [{ name: 'crew' }] },
        }),
        listCollection: async () => ({
          ok: true,
          body: {
            documents: [
              {
                key: 'crew/ana',
                revision: 'r1',
                format: 'json',
                editable: true,
                buildTime: false,
                title: 'Ana',
              },
            ],
          },
        }),
      }}
    />,
    root,
  );
  root.querySelector('iframe')?.remove();
  document.body.append(root);
  const press = async (selector: string) => {
    const element = root.querySelector<HTMLElement>(selector);
    if (element === null) throw new Error(`no ${selector}`);
    await act(async () => element.click());
    await settle();
  };
  const openFromContent = async () => {
    await press('#list-tab-all');
    await press('[data-tree-id="collection:crew"] > .tree-row');
    await press('[data-tree-id="document:crew/ana"]');
    await settle();
  };
  const moveTo = async (path: string) => {
    await act(async () => {
      view.value = { ...view.value, path };
    });
  };
  const line = () => root.querySelector('.no-page')?.textContent;
  /** The person asks for a page: the frame has not loaded it, so the view still has the page it was on. */
  const navigate = () => {
    navigations++;
  };
  return {
    root,
    showPage,
    expectPage,
    move,
    view,
    session,
    press,
    openFromContent,
    moveTo,
    navigate,
    line,
  };
}

const answering = (body: DocumentPageBody) =>
  vi.fn<DocumentPageRequest>(async () => ({ ok: true, body }));

describe('App: the page of an open document', () => {
  it('goes to it, with the base, when a document opens from All site content', async () => {
    const app = mount(answering(PAGE));
    await app.openFromContent();
    expect(app.showPage.mock.calls).toStrictEqual([['/docs/crew']]);
    expect(app.line()).toBeUndefined();
  });

  it('goes to its own page, as the server says, from a page that shows it', async () => {
    const app = mount(answering({ ...PAGE, own: true }), {
      reads: ['crew/ana'],
    });
    await app.openFromContent();
    expect(app.showPage.mock.calls).toStrictEqual([['/docs/crew']]);
  });

  it.each(['discard alone', 'discard and its Undo'])(
    'moves nothing again after a %s, and keeps the link',
    async (what) => {
      const store = createDraftStore();
      const request = answering(PAGE);
      const app = mount(request, { store });
      await app.openFromContent();
      await app.moveTo('/docs/crew');
      await app.moveTo('/docs/about');
      await act(async () => {
        app.session.write(['name'], 'Edited');
      });
      await act(async () => {
        app.session.discarded?.('crew/ana');
        const dropped = store.discard('crew/ana');
        if (what === 'discard and its Undo') {
          store.reinstate(dropped);
          app.session.reinstated?.('crew/ana');
        }
      });
      await settle();
      expect(app.showPage.mock.calls).toStrictEqual([['/docs/crew']]);
      expect(request).toHaveBeenCalledTimes(1);
      expect(app.root.querySelector('.see-page-end button')).not.toBeNull();
    },
  );

  it('stays on a page that reads it', async () => {
    const app = mount(answering(PAGE), { reads: ['crew/ana'] });
    await app.openFromContent();
    expect(app.showPage).not.toHaveBeenCalled();
  });

  it('asks for the preview nothing while it cannot show a page', async () => {
    const app = mount(answering(PAGE), { frameText: 'Waiting' });
    await app.openFromContent();
    expect(app.showPage).not.toHaveBeenCalled();
  });

  it('never moves for a document opened from the list of the page, and offers the page', async () => {
    const app = mount(answering(PAGE));
    await app.press('#list-view li[data-key="crew/ana"] > button');
    expect(app.showPage).not.toHaveBeenCalled();
    expect(app.root.querySelector('.see-page-end button')?.textContent).toBe(
      en.seeItsPage,
    );
  });

  it('does not offer the page while one is opening, and offers it again when it is not', async () => {
    const app = mount(answering(PAGE));
    await app.press('#list-view li[data-key="crew/ana"] > button');
    const offered = () => app.root.querySelector('.see-page-end button');
    const opening = (value: boolean) =>
      act(async () => {
        app.view.value = { ...app.view.value, opening: value };
      });
    await opening(true);
    expect(offered()).toBeNull();
    await opening(false);
    expect(offered()?.textContent).toBe(en.seeItsPage);
  });

  it.each(['has loaded', 'is still loading'])(
    'stays where the person went while the answer was on its way, a page that %s',
    async (page) => {
      let answer: () => void = () => undefined;
      const app = mount(
        vi.fn<DocumentPageRequest>(
          () =>
            new Promise((done) => {
              answer = () => done({ ok: true, body: PAGE });
            }),
        ),
      );
      await app.openFromContent();
      if (page === 'has loaded') await app.moveTo('/docs/news');
      else app.navigate();
      await act(async () => answer());
      expect(app.showPage).not.toHaveBeenCalled();
    },
  );

  it('offers a page that is found late, and does not go there', async () => {
    const answers: DocumentPageBody[] = [{ state: 'pending' }, PAGE];
    const request = vi.fn<DocumentPageRequest>(async () => ({
      ok: true,
      body: answers.shift() ?? PAGE,
    }));
    const app = mount(request);
    await app.openFromContent();
    expect(app.root.querySelector('.see-page-end')).toBeNull();
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, ASK_AGAIN_MS + 100));
    });
    expect(request).toHaveBeenCalledTimes(2);
    expect(app.showPage).not.toHaveBeenCalled();
    expect(app.root.querySelector('.see-page-end button')).not.toBeNull();
  }, 10_000);

  it('moves nothing when a new document, opened from All site content, is saved', async () => {
    const store = createDraftStore();
    store.open('crew/ana', { revision: null, value: { name: 'Ana' } });
    const request = answering(PAGE);
    const app = mount(request, { store });
    await app.openFromContent();
    expect(request).not.toHaveBeenCalled();
    await act(async () => {
      store.saved('crew/ana', 'r1', { name: 'Ana' });
    });
    await settle();
    expect(request).toHaveBeenCalledTimes(1);
    expect(app.showPage).not.toHaveBeenCalled();
  });

  it('says that no page was found only for none', async () => {
    const app = mount(answering({ state: 'none' }));
    await app.openFromContent();
    expect(app.line()).toBe(en.noPageShowsThis);
    expect(app.root.querySelector('.see-page-end')).toBeNull();
    expect(app.showPage).not.toHaveBeenCalled();
  });

  it.each(['pending', 'unknown'] as const)(
    'says nothing while the page is %s',
    async (state) => {
      const app = mount(answering({ state }));
      await app.openFromContent();
      expect(app.line()).toBeUndefined();
      expect(app.showPage).not.toHaveBeenCalled();
    },
  );

  it('does not say it beside the chip of a document that other pages use', async () => {
    const app = mount(answering({ state: 'none' }), { shared: true });
    await app.openFromContent();
    expect(app.root.querySelector('.doc-chip')).not.toBeNull();
    expect(app.line()).toBeUndefined();
  });

  it('says it for none also while the page on screen reads the document', async () => {
    const app = mount(answering({ state: 'none' }), { reads: ['crew/ana'] });
    await app.openFromContent();
    expect(app.line()).toBe(en.noPageShowsThis);
  });

  it('says nothing for none while the page on screen has a field of the document', async () => {
    const app = mount(answering({ state: 'none' }), {
      evidence: {
        path: '/about',
        complete: true,
        documents: new Map([
          [
            'crew/ana',
            {
              body: [['name']],
              head: [],
              allocated: [['name']],
              skipped: [],
              places: [],
            },
          ],
        ]),
      },
    });
    await app.openFromContent();
    expect(app.line()).toBeUndefined();
  });

  /** A request that the test answers when it likes. */
  const held = () => {
    let answer: (body: DocumentPageBody) => void = () => undefined;
    const request = vi.fn<DocumentPageRequest>(
      () =>
        new Promise((done) => {
          answer = (body) => done({ ok: true, body });
        }),
    );
    return { request, answer: (body: DocumentPageBody) => answer(body) };
  };
  const row = '#list-view li[data-key="crew/ana"] > button';

  it('says at the click that the preview may move, before the server names the page', async () => {
    const app = mount(held().request);
    await app.openFromContent();
    expect(app.expectPage).toHaveBeenCalledTimes(1);
    expect(app.move.stay).not.toHaveBeenCalled();
  });

  it.each(['the page shows', 'is opened from the list of the page', 'is new'])(
    'says it for another document, and not for one that %s',
    async (which) => {
      const store = createDraftStore();
      if (which === 'is new')
        store.open('crew/ana', { revision: null, value: { name: 'Ana' } });
      const quiet = mount(held().request, {
        store,
        reads: which === 'the page shows' ? ['crew/ana'] : [],
      });
      if (which === 'is opened from the list of the page')
        await quiet.press(row);
      else await quiet.openFromContent();
      expect(quiet.expectPage).not.toHaveBeenCalled();
      document.body.replaceChildren();
      const app = mount(held().request);
      await app.openFromContent();
      expect(app.expectPage).toHaveBeenCalledTimes(1);
    },
  );

  it('asks for the page that was found through the move the click started', async () => {
    const lookup = held();
    const app = mount(lookup.request);
    await app.openFromContent();
    await act(async () => lookup.answer(PAGE));
    expect(app.move.show.mock.calls).toStrictEqual([['/docs/crew']]);
    expect(app.move.stay).toHaveBeenCalled();
  });

  it('ends the move when the page stays', async () => {
    const lookup = held();
    const app = mount(lookup.request);
    await app.openFromContent();
    await act(async () => lookup.answer({ state: 'none' }));
    expect(app.move.show).not.toHaveBeenCalled();
    expect(app.move.stay).toHaveBeenCalled();
  });

  it('ends the move when the document closes before the server answers', async () => {
    const app = mount(held().request);
    await app.openFromContent();
    await act(async () => app.session.close());
    await settle();
    expect(app.move.stay).toHaveBeenCalled();
  });

  it('ends the move when the document cannot be read', async () => {
    const app = mount(held().request, {
      fetching: async (url) =>
        url === '/api/schema'
          ? fetchImpl(url)
          : Response.json({ message: 'gone' }, { status: 500 }),
    });
    await app.openFromContent();
    expect(app.expectPage).toHaveBeenCalledTimes(1);
    expect(app.move.stay).toHaveBeenCalled();
  });

  it('says no field is missing from the page while another one is opening', async () => {
    const app = mount(held().request, {
      reads: ['crew/ana'],
      shown: {
        path: '/about',
        complete: true,
        documents: new Map([
          [
            'crew/ana',
            {
              body: [],
              head: [],
              allocated: [['name']],
              own: [],
              skipped: [],
              places: [],
            },
          ],
        ]),
      },
    });
    await app.press(row);
    const note = () => app.root.querySelector('.field-mark')?.textContent;
    expect(note()).toBe(en.notShownOnPage);
    await act(async () => {
      app.view.value = { ...app.view.value, opening: true };
    });
    expect(note()).toBeUndefined();
    await act(async () => {
      app.view.value = { ...app.view.value, opening: false };
    });
    expect(note()).toBe(en.notShownOnPage);
  });
});
