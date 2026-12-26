// @vitest-environment happy-dom
// A click on an item somebody chose for its place: the bubble and its two choices, what opens at once, and the line on top
// of the form of an item from another page.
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
  'pages/home': { title: 'Home', best: ['mint', 'green'], featured: 'black' },
  'pages/aside': { title: 'Aside', featured: 'oolong' },
  'products/mint': { name: 'Mint tea' },
  'products/green': { name: 'Green tea' },
  'products/black': { name: 'Black tea' },
  'products/oolong': { name: 'Oolong' },
  'products/loose': { name: 'Loose' },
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
  unanswered: false,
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
  const openPage = vi.fn();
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
    highlight: vi.fn(),
    moved: vi.fn(),
    noteOpened: vi.fn(),
    start: () => () => undefined,
    frameLoaded: vi.fn(),
    reload: vi.fn(),
    openPage,
    showPage: vi.fn(),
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
      entries={signal(ENTRIES)}
      {...props}
    />,
    root,
  );
  let at = 0;
  /** A click the page named: on the name of a product, unless `message` says otherwise. */
  const clickOn = async (
    document: string,
    message: Partial<ClickMessage> = {},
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
      };
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
    });
    await settle();
  };
  const bubble = () => root.querySelector('.item-bubble');
  const choice = async (name: 'pencil' | 'swap'): Promise<void> => {
    await act(async () => {
      root
        .querySelector<HTMLButtonElement>(
          `button[aria-labelledby="item-${name}"]`,
        )
        ?.click();
    });
    await settle();
  };
  return { root, session, view, openPage, clickOn, bubble, choice };
}

async function settle(): Promise<void> {
  for (let turn = 0; turn < 5; turn += 1)
    await act(async () => {
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
    });
}

const texts = (root: Element | null): readonly (string | null)[] =>
  [...(root?.querySelectorAll('b, p span, small') ?? [])].map(
    (node) => node.textContent,
  );

const PERMALINKS = {
  permalinks: signal(new Map([['products', '/products/{id}/']])),
};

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
      'Swap, add, remove or reorder.',
    ]);
    expect(session.current.value).toBeUndefined();
    expect(document.activeElement).toBe(
      root.querySelector('.item-choices button'),
    );
  });

  it.each([
    ['products/black', 'Only this place will change.'],
    ['products/oolong', 'It will change everywhere it appears.'],
  ])('says what changing %s changes: %s', async (item, hint) => {
    const { clickOn, bubble } = mount();
    await clickOn(item);
    expect(texts(bubble()).slice(-2)).toStrictEqual([
      'Change which one is shown',
      hint,
    ]);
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
    const { session, clickOn, choice, root } = mount(PERMALINKS);
    await clickOn('products/green');
    await choice('swap');
    expect(session.current.value?.key).toBe('pages/home');
    expect(document.activeElement?.id).toContain('best');
    expect(document.activeElement?.id).toContain('1');
    expect(root.querySelector('.doc-elsewhere')).toBeNull();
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
    ['nobody chose', 'products/loose', {}],
    [
      'a mark names a field of',
      'products/mint',
      { mark: 'products/mint#name' },
    ],
    [
      'a mark names as a whole',
      'products/mint',
      { mark: 'products/mint', path: undefined },
    ],
  ])('opens at once an item %s', async (_case, item, message) => {
    const { session, clickOn, bubble } = mount();
    await clickOn(item, message as Partial<ClickMessage>);
    expect(bubble()).toBeNull();
    expect(session.current.value?.key).toBe(item);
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

describe('the line of an item from another page', () => {
  const line = (root: Element) => root.querySelector('.doc-elsewhere');

  it('says so on top of its form, in place of the key line’s link, and shows its page', async () => {
    const { clickOn, choice, root, openPage } = mount(PERMALINKS);
    await clickOn('products/mint');
    await choice('pencil');
    expect(line(root)?.textContent).toBe('From another page. Show its page');
    expect(root.querySelector('.doc-key button')).toBeNull();
    expect(line(root)?.nextElementSibling?.tagName).toBe('H2');
    await act(async () => line(root)?.querySelector('button')?.click());
    expect(openPage).toHaveBeenCalledWith('/products/mint/');
  });

  it('is there for an item that opened at once', async () => {
    const { clickOn, root } = mount(PERMALINKS);
    await clickOn('products/loose');
    expect(line(root)).not.toBeNull();
  });

  it('goes to the address the settings file names for the document', async () => {
    const { clickOn, root, openPage } = mount({
      ...PERMALINKS,
      pageDocuments: signal(
        new Map([
          ['/loose', 'products/loose'],
          ['/second', 'products/loose'],
        ]),
      ),
    });
    await clickOn('products/loose');
    await act(async () => line(root)?.querySelector('button')?.click());
    expect(openPage).toHaveBeenCalledWith('/loose');
  });

  it('is not there for an item with no page', async () => {
    const { clickOn, choice, root } = mount();
    await clickOn('products/mint');
    await choice('pencil');
    expect(line(root)).toBeNull();
  });

  it('is not there on the item’s own page, and leaves when the preview gets there', async () => {
    const { clickOn, root, view } = mount(PERMALINKS);
    await clickOn('products/loose');
    await act(async () => {
      view.value = { ...VIEW, path: '/products/loose/' };
    });
    expect(line(root)).toBeNull();
  });

  it('is not there for the page’s own document', async () => {
    const { clickOn, root } = mount({
      permalinks: signal(new Map([['pages', '/{id}/']])),
    });
    await clickOn('pages/home', { path: ['title'] });
    expect(line(root)).toBeNull();
  });
});
