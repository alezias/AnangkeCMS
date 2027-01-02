// @vitest-environment happy-dom
// New page as the App wires it: the row of the page menu, and what follows Create. The shell is a stub: a test moves the
// preview by writing its view.
import { signal } from '@preact/signals';
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { FetchLike } from '../api/api.ts';
import { createDocumentSession } from '../model/document-session.ts';
import { createDraftStore } from '../model/draft-store.ts';
import { NO_IMAGE_STATE } from '../model/image-marks.ts';
import type { Shell, ShellView } from '../shell/shell.ts';
import { en } from '../strings/en.ts';
import { App } from './app.tsx';
import { ASK_AGAIN_MS } from './use-document-page.ts';
import { ADDRESS_PAUSE_MS, type NewPageRequests } from './use-new-page.ts';

const NEW = '/club/walks/long-way';

const VIEW: ShellView = {
  originOnly: false,
  frameSrc: 'http://localhost:4330/club/',
  frameLoads: 1,
  frameBuild: 'one',
  frameText: undefined,
  frameWaits: false,
  firstBuild: false,
  unanswered: false,
  loading: false,
  opening: false,
  path: '/club/',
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

const collections = (permalink: string | undefined, required: string[]) => [
  {
    name: 'walks',
    ...(permalink === undefined ? {} : { permalink }),
    loader: { kind: 'glob' as const, pattern: '**/*.json' },
    schema: {
      type: 'object',
      properties: {
        title: { type: 'string' },
        place: { type: 'string' },
        draft: { type: 'boolean' },
      },
      required,
    },
  },
];

afterEach(() => document.body.replaceChildren());

const settle = () =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
    await new Promise((resolve) => setTimeout(resolve, 0));
  });

function mount({
  permalink = '/walks/{id}' as string | null,
  required = ['title', 'place'],
  fixedPages = [] as string[],
  requests = undefined as NewPageRequests | undefined,
} = {}) {
  const entries = collections(permalink ?? undefined, required);
  const fetchImpl: FetchLike = async () =>
    Response.json({ collections: entries });
  const view = signal<ShellView>(VIEW);
  const patch = async (next: Partial<ShellView>) => {
    await act(async () => {
      view.value = { ...view.peek(), ...next };
    });
    await settle();
  };
  let navigations = 0;
  const openPage = vi.fn((_path: string) => {
    navigations += 1;
  });
  const showPage = vi.fn();
  const documentGone = vi.fn();
  const shell = {
    documentGone,
    draftDiscarded: vi.fn(),
    draftsChanged: vi.fn(),
    view,
    imageState: signal(NO_IMAGE_STATE),
    shown: signal(undefined),
    evidence: signal(undefined),
    click: signal(undefined),
    clickToField: signal(false),
    renderFailed: signal([]),
    failedPages: signal(new Map()),
    showPage,
    expectPage: () => ({ show: showPage, stay: () => undefined }),
    openPage,
    navigations: () => navigations,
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
  const store = createDraftStore();
  const session = createDocumentSession({
    fetchImpl,
    store,
    changed: () => undefined,
  });
  const root = document.createElement('div');
  render(
    <App
      shell={shell}
      session={session}
      drafts={store}
      services={{
        uploadImage: vi.fn(),
        listPublicImages: vi.fn(),
        listCollection: vi.fn(),
      }}
      strings={en}
      {...(requests === undefined ? {} : { newPages: requests })}
      siteName={signal('Acme')}
      base={signal('/club')}
      fixedPages={signal(fixedPages)}
      permalinks={signal(
        new Map(permalink === null ? [] : [['walks', permalink]]),
      )}
      entries={signal(new Map(entries.map((entry) => [entry.name, entry])))}
      contentTree={{
        readSchema: async () => ({
          ok: true,
          body: { collections: entries },
        }),
        listCollection: async () => ({ ok: true, body: { documents: [] } }),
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
  const write = async (selector: string, value: string) => {
    const box = root.querySelector<HTMLInputElement>(selector);
    if (box === null) throw new Error(`no ${selector}`);
    await act(async () => {
      box.value = value;
      box.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await settle();
  };
  const create = async () => {
    await settle();
    await press('.page-button');
    await press('.page-action button');
    await write('.new-page input', 'Long way');
    await press('.new-page [type="submit"]');
    await settle();
  };
  const text = (selector: string) =>
    root.querySelector(selector)?.textContent ?? undefined;
  return {
    root,
    view,
    patch,
    press,
    write,
    create,
    openPage,
    showPage,
    expectPage: () => ({ show: showPage, stay: () => undefined }),
    documentGone,
    store,
    session,
    navigate: () => {
      navigations += 1;
    },
    text,
    cover: () => text('.preview-cover p'),
    hint: () => text('.new-page-hint'),
  };
}

/** The preview's view once a load has ended on an address other than the new page. */
const ELSEWHERE = { frameLoads: 2, path: '/club/' };

describe('New page in the App', () => {
  it.each([['no kind has a permalink', { permalink: null }]])(
    'has no row when %s',
    async (_case, options) => {
      const app = mount(options);
      await settle();
      await app.press('.page-button');
      expect(app.root.querySelector('[data-page="/"]')).not.toBeNull();
      expect(app.root.querySelector('.page-action')).toBeNull();
    },
  );

  it('refuses the address of a page of another collection that the preview has shown', async () => {
    const app = mount({ permalink: '/{id}' });
    await app.patch({
      history: { trail: ['/club/Long-Way/'], seen: ['/club/Long-Way/'] },
    });
    await app.create();
    expect(app.text('.new-page [role="alert"]')).toBe(
      en.documentExists('/club/long-way'),
    );
  });

  it('refuses the address of a fixed page', async () => {
    const app = mount({ permalink: '/{id}', fixedPages: ['/long-way'] });
    await app.create();
    expect(app.text('.new-page [role="alert"]')).toBe(
      en.documentExists('/club/long-way'),
    );
    expect(app.store.entry('walks/long-way')).toBeUndefined();
  });

  it('opens the new page, and asks the preview for it once nothing is left to fill in', async () => {
    const app = mount();
    await app.create();
    expect(app.store.entry('walks/long-way')).toBeDefined();
    expect(app.root.querySelector('.page-menu')).toBeNull();
    expect(app.hint()).toBe(en.newPageMenuHint);
    expect(app.cover()).toBe(en.newPageFillIn('Place'));
    expect(app.openPage).not.toHaveBeenCalled();
    await app.write('#field-place', 'Gate');
    expect(app.openPage.mock.calls).toEqual([[NEW]]);
    expect(app.cover()).toBeUndefined();
    await app.patch({ frameLoads: 2, path: NEW, renderedPath: NEW });
    expect(app.cover()).toBeUndefined();
    expect(app.openPage).toHaveBeenCalledTimes(1);
  });

  it('asks at once for a page with nothing to fill in', async () => {
    const app = mount({ required: ['title'] });
    await app.create();
    expect(app.openPage.mock.calls).toEqual([[NEW]]);
    expect(app.cover()).toBeUndefined();
  });

  it('waits while the preview cannot be asked for a page', async () => {
    const app = mount({ required: ['title'] });
    await app.patch({ frameText: 'Starting' });
    await app.press('#list-tab-all');
    await app.patch({ frameText: undefined });
    await app.press('#list-tab-page');
    await app.create();
    expect(app.openPage).toHaveBeenCalledTimes(1);
  });

  it('says that a publish comes first when the load ends elsewhere, and asks again once the site is built again', async () => {
    const app = mount({ required: ['title'] });
    await app.create();
    await app.patch(ELSEWHERE);
    expect(app.cover()).toBe(en.newPageAfterPublish);
    expect(app.openPage).toHaveBeenCalledTimes(1);
    // The frame is loaded from a new build, as after a publish.
    await app.patch({ frameLoads: 3, frameBuild: 'two' });
    expect(app.openPage.mock.calls).toEqual([[NEW], [NEW]]);
    expect(app.cover()).toBe(en.newPageAfterPublish);
    await app.patch({ frameLoads: 4, path: NEW, renderedPath: NEW });
    expect(app.cover()).toBeUndefined();
  });

  it('does not ask again for a page of the same build, however often it loads', async () => {
    const app = mount({ required: ['title'] });
    await app.create();
    await app.patch(ELSEWHERE);
    await app.patch({ frameLoads: 3 });
    await app.patch({ frameLoads: 4 });
    expect(app.openPage.mock.calls).toEqual([[NEW]]);
    expect(app.cover()).toBe(en.newPageAfterPublish);
  });

  it('asks again from See its page under the line, which stays', async () => {
    const app = mount({ required: ['title'] });
    await app.create();
    await app.patch(ELSEWHERE);
    // The heading offers the document's page from its first save on.
    await act(async () => {
      app.store.saved(
        'walks/long-way',
        'r1',
        app.store.entry('walks/long-way')?.peek().value,
      );
    });
    await app.patch({ updating: false });
    await app.press('.see-page-end button');
    expect(app.openPage.mock.calls).toEqual([[NEW], [NEW]]);
    expect(app.cover()).toBe(en.newPageAfterPublish);
  });

  it('names the new page above the preview while a line stands for it', async () => {
    const app = mount();
    await app.create();
    const address = () => app.root.querySelector('.page-trail');
    expect(address()?.getAttribute('title')).toBe(NEW);
    expect(address()?.textContent).toContain('long-way');
    app.navigate();
    await app.patch({ path: '/club/' });
    expect(address()?.getAttribute('title')).toBe('/club/');
  });

  it('says that a hidden page is hidden, since a publish does not show it', async () => {
    const app = mount({ required: ['title', 'draft'] });
    await app.create();
    await act(async () => app.session.setShown(false));
    await app.patch(ELSEWHERE);
    expect(app.cover()).toBe(en.pageHidden);
  });

  it('keeps "There is no page" out of the way of its own line', async () => {
    const app = mount({ required: ['title'] });
    await app.create();
    await app.patch({ frameLoads: 2, path: NEW, noPage: true });
    expect(app.cover()).toBe(en.newPageAfterPublish);
    // The status bar does not say it; the page list, which also does, is hidden under the form.
    expect(app.root.querySelector('footer')?.textContent).not.toContain(
      en.noPageAt,
    );
  });

  it('takes the fields to fill in from a draft that the preview refuses', async () => {
    const app = mount({ required: ['title'] });
    await app.create();
    await app.patch({
      frameLoads: 2,
      path: NEW,
      lastValid: true,
      draftErrors: [
        { key: 'walks/long-way', path: ['place'], message: 'too short' },
        { key: 'walks/other', path: ['title'], message: 'bad' },
      ],
    });
    expect(app.cover()).toBe(en.newPageFillIn('Place'));
    await app.patch({ draftErrors: [], lastValid: false, renderedPath: NEW });
    expect(app.cover()).toBeUndefined();
  });

  it('leaves the preview to a person who asks for another page', async () => {
    const app = mount();
    await app.create();
    app.navigate();
    await app.patch({ path: '/club/contact' });
    expect(app.cover()).toBeUndefined();
    await app.write('#field-place', 'Gate');
    expect(app.openPage).not.toHaveBeenCalled();
    expect(app.hint()).toBe(en.newPageMenuHint);
  });

  it('keeps the line about menus until the first save, and asks again from See its page', async () => {
    const app = mount({ required: ['title'] });
    await app.create();
    app.navigate();
    await app.patch({ frameLoads: 2 });
    await act(async () => {
      app.store.saved(
        'walks/long-way',
        'r1',
        app.store.entry('walks/long-way')?.peek().value,
      );
    });
    await app.patch({ updating: false });
    expect(app.hint()).toBeUndefined();
    await app.press('.see-page-end button');
    expect(app.openPage.mock.calls).toEqual([[NEW], [NEW]]);
    expect(app.showPage).not.toHaveBeenCalled();
  });
});

describe('New page for a kind with no permalink', () => {
  const PAGE = '/club/routes/long-way';
  const pause = () =>
    act(async () => {
      await new Promise((resolve) =>
        setTimeout(resolve, ADDRESS_PAUSE_MS + 50),
      );
    });

  function requestsOf(
    address: NewPageRequests['address'] = async () => ({
      ok: true,
      body: { path: '/routes/long-way' },
    }),
    collections = ['walks'],
  ) {
    return {
      kinds: vi.fn<NewPageRequests['kinds']>(async () => ({
        ok: true,
        body: { collections },
      })),
      address: vi.fn<NewPageRequests['address']>(address),
    };
  }

  it('has no row when none of its entries has a page', async () => {
    const app = mount({ permalink: null, requests: requestsOf(undefined, []) });
    await settle();
    await app.press('.page-button');
    expect(app.root.querySelector('.page-action')).toBeNull();
  });

  it('asks where the filled draft shows, and takes the preview there', async () => {
    const requests = requestsOf();
    const app = mount({ permalink: null, requests });
    await app.create();
    expect(app.cover()).toBe(en.newPageFillIn('Place'));
    await pause();
    expect(requests.address).not.toHaveBeenCalled();
    await app.write('#field-place', 'Gate');
    await pause();
    expect(requests.address.mock.calls).toEqual([
      [
        'walks/long-way',
        expect.objectContaining({ title: 'Long way', place: 'Gate' }),
      ],
    ]);
    expect(app.openPage.mock.calls).toEqual([[PAGE]]);
    await app.patch({ frameLoads: 2, path: PAGE, renderedPath: PAGE });
    expect(app.cover()).toBeUndefined();
  });

  it('says that a publish comes first while no address is told, and asks again after a change', async () => {
    let path: string | undefined;
    const requests = requestsOf(async () => ({
      ok: true,
      body: path === undefined ? {} : { path },
    }));
    const app = mount({ permalink: null, required: ['title'], requests });
    await app.create();
    await pause();
    expect(app.cover()).toBe(en.newPageAfterPublish);
    expect(app.openPage).not.toHaveBeenCalled();
    // The address above the preview stays that of the page on screen.
    expect(app.root.querySelector('.page-trail')?.getAttribute('title')).toBe(
      '/club/',
    );
    path = '/routes/long-way';
    await app.write('#field-place', 'Gate');
    await pause();
    expect(app.openPage.mock.calls).toEqual([[PAGE]]);
  });

  it('names the fields that keep the site from reading the draft', async () => {
    const requests = requestsOf(async () => ({
      ok: true,
      body: { errors: [['place']] },
    }));
    const app = mount({ permalink: null, required: ['title'], requests });
    await app.create();
    await pause();
    expect(app.cover()).toBe(en.newPageFillIn('Place'));
  });

  it('forgets the page of a new document that is discarded', async () => {
    const app = mount({ required: ['title'] });
    await app.create();
    app.navigate();
    await app.patch({ path: NEW, pageReads: ['walks/long-way'] });
    await app.patch({ pageMissing: true });
    await app.press('.preview-cover-actions button');
    expect(app.documentGone).toHaveBeenCalledWith(
      'walks/long-way',
      '/walks/long-way',
    );
  });

  const told = { ok: true, body: { path: '/routes/long-way' } } as const;

  it('asks again by itself after a request that failed, with no line meanwhile', async () => {
    let failed = false;
    const requests = requestsOf(async () => {
      if (failed) return told;
      failed = true;
      return {
        ok: false,
        failure: { kind: 'network', status: 0, text: 'down' },
      };
    });
    const app = mount({ permalink: null, required: ['title'], requests });
    await app.create();
    await pause();
    expect(app.cover()).toBeUndefined();
    expect(app.openPage).not.toHaveBeenCalled();
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, ASK_AGAIN_MS + 50));
    });
    expect(app.openPage.mock.calls).toEqual([[PAGE]]);
  }, 15_000);

  it('asks once at a time, and then for the newest draft', async () => {
    const answers: ((
      answer: Awaited<ReturnType<NewPageRequests['address']>>,
    ) => void)[] = [];
    const requests = requestsOf(
      () => new Promise((resolve) => answers.push(resolve)),
    );
    const app = mount({ permalink: null, required: ['title'], requests });
    await app.create();
    await pause();
    await app.write('#field-place', 'Gate');
    await pause();
    await app.write('#field-place', 'Gatehouse');
    await pause();
    expect(requests.address).toHaveBeenCalledTimes(1);
    // The first answer is of a draft that has changed since.
    await act(async () => answers[0]?.(told));
    await settle();
    expect(app.openPage).not.toHaveBeenCalled();
    expect(requests.address.mock.calls[1]).toEqual([
      'walks/long-way',
      expect.objectContaining({ place: 'Gatehouse' }),
    ]);
    await act(async () => answers[1]?.(told));
    await settle();
    expect(requests.address).toHaveBeenCalledTimes(2);
    expect(app.openPage.mock.calls).toEqual([[PAGE]]);
  });
});
