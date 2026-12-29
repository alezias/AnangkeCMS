// @vitest-environment happy-dom
// A click on an item somebody chose for its place: the bubble and its two choices, and what opens at once.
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
import type { SiteSchema } from '../model/site-schema.ts';
import type { Shell, ShellView } from '../shell/shell.ts';
import { en } from '../strings/en.ts';
import { App, type AppProps } from './app.tsx';
import type { FieldServices } from './fields/field-props.ts';

const PRODUCT = {
  type: 'string',
  cms: 'reference',
  collection: 'products',
} as const;

const FIELDS = {
  title: { type: 'string' },
  best: { type: 'array', items: PRODUCT },
  featured: PRODUCT,
};

const object = (properties: unknown) => ({ type: 'object', properties });

const DOCUMENTS: Record<string, unknown> = {
  'pages/home': {
    title: 'Home',
    best: ['mint', 'green', 'chai'],
    featured: 'black',
  },
  'pages/aside': { title: 'Aside', best: ['chai'], featured: 'oolong' },
  'products/mint': { name: 'Mint tea' },
  'products/green': { name: 'Green tea' },
  'products/black': { name: 'Black tea' },
  'products/oolong': { name: 'Oolong' },
  'products/loose': { name: 'Loose' },
  'products/chai': { name: 'Chai' },
};

const fetchImpl: FetchLike = async (url) => {
  if (url === '/api/schema')
    return Response.json({
      collections: [
        { name: 'pages', schema: object(FIELDS) },
        { name: 'products', schema: object({ name: { type: 'string' } }) },
      ],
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

const VIEW: ShellView = {
  originOnly: false,
  frameSrc: undefined,
  frameLoads: 0,
  frameText: undefined,
  frameWaits: true,
  firstBuild: false,
  unanswered: false,
  loading: false,
  path: '/',
  pageOwn: { document: 'pages/home', rule: 'props' },
  documents: Object.keys(DOCUMENTS),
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

const ENTRIES: SiteSchema['entries']['value'] = new Map([
  ['products', { name: 'products', label: 'Products', singular: 'Product' }],
]);

const roots: HTMLElement[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) {
    render(null, root);
    root.remove();
  }
});

function mount(props: Partial<AppProps> = {}) {
  const view = signal<ShellView>(VIEW);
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
    draftsChanged: vi.fn(),
    refreshOverlay: vi.fn(async () => undefined),
    previewStatus: () => undefined,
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
      entries={signal(ENTRIES)}
      {...props}
    />,
    root,
  );
  let at = 0;
  /** A click the page named: on the name of a product, unless `message` says otherwise. */
  const clickOn = async (
    document: string,
    message: {
      readonly mark?: string;
      readonly path?: ClickMessage['path'] | undefined;
      readonly near?: ClickMessage['near'];
      readonly others?: ClickMessage['others'];
    } = {},
  ): Promise<void> => {
    at += 1;
    await act(async () => {
      click.value = {
        type: 'preview:click',
        x: at,
        y: at,
        target: 'text',
        text: 'Tea',
        tag: 'H3',
        document,
        path: ['name'],
        ...message,
      } as ClickMessage;
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
    });
    await settle();
  };
  const bubble = () => root.querySelector('.item-bubble');
  const choice = async (
    name: 'pencil' | 'swap-0' | 'swap-1',
  ): Promise<void> => {
    await act(async () => {
      root
        .querySelector<HTMLButtonElement>(
          `button[aria-labelledby^="item-${name}"]`,
        )
        ?.click();
    });
    await settle();
  };
  return { root, session, view, clickOn, bubble, choice };
}

async function settle(): Promise<void> {
  for (let turn = 0; turn < 5; turn += 1)
    await act(async () => {
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
    });
}

const texts = (root: Element | null): readonly (string | null)[] =>
  [...(root?.querySelectorAll('b, p span, .item-where, small') ?? [])].map(
    (node) => node.textContent,
  );

describe('a click on a chosen item', () => {
  it('asks over the frame, and opens nothing until a choice is made', async () => {
    const { session, clickOn, bubble, root } = mount();
    await clickOn('products/mint');
    expect(texts(bubble())).toStrictEqual([
      'Mint tea',
      '· Product',
      'Edit its content',
      'It will change everywhere it appears.',
      'Change this list',
      'Best',
      'Swap, add, remove or reorder.',
    ]);
    expect(session.current.value).toBeUndefined();
    expect(document.activeElement).toBe(
      root.querySelector('.item-choices button'),
    );
  });

  const best = (document: string, row: number) => ({
    document,
    path: ['best', row],
  });

  // The other page is one of two of its collection, so it counts only when the click is near it.
  it.each([
    ['products/black', 'Featured', 'Only this place will change.'],
    [
      'products/oolong',
      'Aside › Featured',
      'It will change everywhere it appears.',
    ],
  ])('says what changing %s changes: %s', async (item, where, hint) => {
    const { clickOn, bubble } = mount();
    await clickOn(item, { near: [best('pages/aside', 0)] });
    expect(texts(bubble()).slice(-3)).toStrictEqual([
      'Change which one is shown',
      where,
      hint,
    ]);
  });

  it('opens at once an item that only another page holds, away from that page', async () => {
    const { session, clickOn, bubble } = mount();
    await clickOn('products/oolong');
    expect(bubble()).toBeNull();
    expect(session.current.value?.key).toBe('products/oolong');
  });

  it('names one document by the collection’s name when the site gives no singular', async () => {
    const { clickOn, bubble } = mount({ entries: signal(new Map()) });
    await clickOn('products/mint');
    expect(texts(bubble())[1]).toBe('· Products');
  });

  it('opens the item’s form at the clicked field', async () => {
    const { session, clickOn, bubble, choice } = mount();
    await clickOn('products/mint');
    await choice('pencil');
    expect(bubble()).toBeNull();
    expect(session.current.value?.key).toBe('products/mint');
    expect(document.activeElement?.id).toBe('field-name');
  });

  it('opens the holder’s form on the clicked item of its list', async () => {
    const { session, clickOn, choice } = mount();
    await clickOn('products/green');
    await choice('swap-0');
    expect(session.current.value?.key).toBe('pages/home');
    expect(document.activeElement?.id).toContain('best');
    expect(document.activeElement?.id).toContain('1');
  });

  it('asks which place to change when several hold the item and the click does not say', async () => {
    const { session, clickOn, choice, bubble } = mount();
    await clickOn('products/chai', {
      near: [best('pages/home', 2), best('pages/aside', 0)],
    });
    expect(texts(bubble()).slice(2)).toStrictEqual([
      'Edit its content',
      'It will change everywhere it appears.',
      'Change this list',
      'Best',
      'Swap, add, remove or reorder.',
      'Change this list',
      'Aside › Best',
      'Swap, add, remove or reorder.',
    ]);
    await choice('swap-1');
    expect(session.current.value?.key).toBe('pages/aside');
  });

  it.each([
    [
      'each other place has its own copy',
      {
        near: [best('pages/home', 2), best('pages/aside', 0)],
        others: [[best('pages/aside', 0)]],
      },
    ],
    ['a mark of the site names it', { near: [{ mark: 'pages/home#best' }] }],
  ])('opens the clicked place when %s', async (_, message) => {
    const { session, clickOn, choice, bubble } = mount();
    await clickOn('products/chai', message);
    expect(texts(bubble()).slice(4)).toStrictEqual([
      'Change this list',
      'Swap, add, remove or reorder.',
    ]);
    await choice('swap-0');
    expect(session.current.value?.key).toBe('pages/home');
  });

  it('goes straight to the field once the item is open', async () => {
    const { clickOn, bubble, choice } = mount();
    await clickOn('products/mint');
    await choice('pencil');
    await clickOn('products/mint');
    expect(bubble()).toBeNull();
    expect(document.activeElement?.id).toBe('field-name');
  });

  it.each([
    ['an item nobody chose', 'products/loose', {}],
    [
      'the page’s own document, marked on its chosen field',
      'pages/home',
      { mark: 'pages/home#featured', path: undefined },
    ],
    [
      'a marked item nobody chose',
      'products/loose',
      { mark: 'products/loose' },
    ],
  ])('opens at once %s', async (_case, item, message) => {
    const { session, clickOn, bubble } = mount();
    await clickOn(item, message);
    expect(bubble()).toBeNull();
    expect(session.current.value?.key).toBe(item);
  });

  it.each([
    ['a field of', { mark: 'products/mint#name', path: undefined }],
    ['as a whole', { mark: 'products/mint', path: undefined }],
  ])('asks on an item a mark names %s', async (_case, message) => {
    const { session, clickOn, bubble } = mount();
    await clickOn('products/mint', message);
    expect(bubble()).not.toBeNull();
    expect(session.current.value).toBeUndefined();
  });

  it('opens a marked item’s field with the first choice', async () => {
    const { session, clickOn, choice } = mount();
    await clickOn('products/mint', {
      mark: 'products/mint#name',
      path: undefined,
    });
    await choice('pencil');
    expect(session.current.value?.key).toBe('products/mint');
    expect(document.activeElement?.id).toBe('field-name');
  });

  it('opens an item marked as a whole at its top with the first choice', async () => {
    const { root, session, clickOn, choice } = mount();
    const pane = root.querySelector('.pane-scroll');
    if (pane === null) throw new Error('no pane');
    await clickOn('products/mint', { mark: 'products/mint', path: undefined });
    pane.scrollTop = 80;
    await choice('pencil');
    expect(session.current.value?.key).toBe('products/mint');
    expect(pane.scrollTop).toBe(0);
    expect(document.activeElement?.id).not.toBe('field-name');
  });

  it('goes to the top at once on a whole mark of the open item', async () => {
    const { clickOn, bubble, choice } = mount();
    await clickOn('products/mint');
    await choice('pencil');
    await clickOn('products/mint', { mark: 'products/mint', path: undefined });
    expect(bubble()).toBeNull();
  });

  it('asks on a field under a mark of the whole document, which gives way to it', async () => {
    const { clickOn, bubble } = mount();
    await clickOn('products/mint', { mark: 'products/mint' });
    expect(bubble()).not.toBeNull();
  });

  it('leaves with Escape or a new preview path, and nothing opens', async () => {
    const { session, view, clickOn, bubble } = mount();
    await clickOn('products/mint');
    await act(async () => {
      document.activeElement?.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
      );
    });
    expect(bubble()).toBeNull();
    await clickOn('products/mint');
    await act(async () => {
      view.value = { ...VIEW, path: '/other' };
    });
    expect(bubble()).toBeNull();
    expect(session.current.value).toBeUndefined();
  });

  it('gives way to the next click', async () => {
    const { session, clickOn, bubble } = mount();
    await clickOn('products/mint');
    await clickOn('products/loose');
    expect(bubble()).toBeNull();
    expect(session.current.value?.key).toBe('products/loose');
  });
});
