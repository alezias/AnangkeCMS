// @vitest-environment happy-dom
// What the shell says about drafts: Save and the drawer's line count the changed documents, a discard from a drawer is asked
// about first, the one of a removed page's cover offers an Undo for five seconds, and the open row of the page list is marked.
import { computed, signal } from '@preact/signals';
import { render } from 'preact';
import { act } from 'preact/test-utils';
import type { ClickMessage } from 'preview-protocol';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { FetchLike } from '../api/api.ts';
import { createDiscardUndo, UNDO_WINDOW_MS } from '../model/discard-undo.ts';
import type {
  DocumentSession,
  OpenDocument,
} from '../model/document-session.ts';
import { createDraftStore, type DraftStore } from '../model/draft-store.ts';
import { createExpandState } from '../model/expand-state.ts';
import type { ShownFields } from '../model/field-map.ts';
import { NO_IMAGE_STATE } from '../model/image-marks.ts';
import {
  createSaveWorkflow,
  type SaveWorkflow,
} from '../model/save-workflow.ts';
import type { Shell, ShellView } from '../shell/shell.ts';
import { en } from '../strings/en.ts';
import { es } from '../strings/es.ts';
import { App, type AppProps } from './app.tsx';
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
  path: undefined,
  documents: ['blog/a', 'blog/b'],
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

function shellOf(view: ShellView) {
  const shell: Shell = {
    view: signal(view),
    imageState: signal(NO_IMAGE_STATE),
    shown: signal<ShownFields | undefined>(undefined),
    evidence: signal<ShownFields | undefined>(undefined),
    click: signal<ClickMessage | undefined>(undefined),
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
  return shell;
}

const openDocument = (key: string): OpenDocument => ({
  key,
  generation: 1,
  format: 'json',
  tree: { fields: [], readOnly: undefined } as unknown as OpenDocument['tree'],
});

/** A session whose open document is the one the test names, and whose `dirty` follows the store. */
function sessionOf(store: DraftStore, open?: string) {
  const current = signal<OpenDocument | undefined>(
    open === undefined ? undefined : openDocument(open),
  );
  const session: DocumentSession = {
    current,
    value: signal<unknown>(undefined),
    failure: signal(undefined),
    expand: createExpandState(),
    dirty: computed(() => {
      const key = current.value?.key;
      return key !== undefined && store.entry(key)?.value.dirty === true;
    }),
    removing: signal(false),
    hidden: signal(false),
    setShown: vi.fn(),
    changedAt: () => signal(false),
    openCount: () => 0,
    open: vi.fn(async () => undefined),
    create: vi.fn(async () => undefined),
    close: vi.fn(),
    removed: vi.fn(),
    pageMoved: vi.fn(),
    closedByPage: signal(0),
    write: vi.fn(),
    treeOf: async () => undefined,
    searchable: async () => undefined,
    heldValue: () => undefined,
    copiable: () => false,
    listed: async () => false,
    usersOf: async () => undefined,
    savedAt: () => undefined,
    heldText: () => undefined,
    holdText: () => undefined,
    savedValue: () => signal<unknown>(undefined),
    typedName: () => signal<string | undefined>(undefined),
    discarded: vi.fn(),
    resolved: vi.fn(),
  };
  return session;
}

function servicesStub(): FieldServices {
  const failure = {
    ok: false as const,
    failure: { kind: 'network' as const, status: 0, text: 'no server' },
  };
  return {
    uploadImage: () => Promise.resolve(failure),
    listPublicImages: () => Promise.reject(new Error('not used')),
    listCollection: () => Promise.resolve(failure),
  };
}

/** A clock of the test's own: the timers the undo starts, run by `advance`. */
function clock() {
  const timers = new Map<number, { at: number; run: () => void }>();
  let now = 0;
  let next = 0;
  return {
    schedule(run: () => void, ms: number) {
      const id = next++;
      timers.set(id, { at: now + ms, run });
      return () => void timers.delete(id);
    },
    current: () => now,
    advance(ms: number) {
      now += ms;
      for (const [id, timer] of [...timers])
        if (timer.at <= now) {
          timers.delete(id);
          timer.run();
        }
    },
  };
}

/** A store with two open documents, `blog/a` and `blog/b`, both saved. */
function storeOf() {
  const store = createDraftStore();
  store.open('blog/a', { revision: 'r1', value: { title: 'A', n: 1 } });
  store.open('blog/b', { revision: 'r1', value: { title: 'B' } });
  return store;
}

const mounted: HTMLElement[] = [];

async function mount(
  store: DraftStore,
  options: {
    readonly open?: string;
    readonly props?: Partial<AppProps>;
    readonly time?: ReturnType<typeof clock>;
    /** The page the shell shows. */
    readonly view?: ShellView;
    /** Leaves the undo out of the App. */
    readonly withoutUndo?: boolean;
    /** The server the save workflow talks to. The default answers every request with an empty body. */
    readonly fetchImpl?: FetchLike;
  } = {},
) {
  const root = document.createElement('div');
  mounted.push(root);
  const session = sessionOf(store, options.open);
  const reinstated = vi.fn();
  const time = options.time ?? clock();
  const undo = createDiscardUndo({
    store,
    reinstated,
    schedule: time.schedule,
    now: time.current,
  });
  const workflow = createSaveWorkflow({
    fetchImpl: options.fetchImpl ?? (async () => Response.json({})),
    store,
    ready: signal(true),
    persist: vi.fn(),
    refresh: vi.fn(async () => undefined),
  });
  const shell = shellOf(options.view ?? VIEW);
  await act(() => {
    render(
      <App
        shell={shell}
        session={session}
        services={servicesStub()}
        strings={en}
        siteName={signal('Acme')}
        workflow={workflow}
        drafts={store}
        {...(options.withoutUndo === true ? {} : { undo })}
        {...options.props}
      />,
      root,
    );
  });
  root.querySelector('iframe')?.remove();
  document.body.append(root);
  return { root, session, shell, undo, workflow, reinstated };
}

const saveOf = (root: HTMLElement) =>
  root.querySelector<HTMLButtonElement>('.save-actions > button:first-child');
/** The Discard changes button on the cover of a removed page. */
const discardOf = (root: HTMLElement) =>
  [...root.querySelectorAll<HTMLButtonElement>('.preview-pane button')].find(
    (button) =>
      button.textContent === en.discardChanges ||
      button.textContent === es.discardChanges,
  );
const unsavedLine = (root: HTMLElement) =>
  root.querySelector('.drawer-unsaved .drawer-heading')?.textContent;
/** A view whose page was removed and reads these documents, so its cover offers to discard the open one. */
const removed = (...pageReads: string[]): ShellView => ({
  ...VIEW,
  pageMissing: true,
  pageReads,
});
/** Presses a row's Discard in the drawer of unsaved changes, and confirms. */
async function discardFromDrawer(
  root: HTMLElement,
  key: string,
): Promise<void> {
  const drawer = () => must(root.querySelector('.drawer-unsaved'));
  if (drawer().querySelector('.drawer-row') === null)
    await act(() => {
      must(drawer().querySelector<HTMLButtonElement>('.drawer-toggle')).click();
    });
  await act(() => {
    must(
      drawer().querySelector<HTMLButtonElement>(
        `li[data-key="${key}"] .drawer-link`,
      ),
    ).click();
  });
  await act(async () => {
    must(
      drawer().querySelector<HTMLButtonElement>('.btn-danger-filled'),
    ).click();
  });
}
/** Presses a row's Undo in the drawer of saved changes, and confirms. */
async function undoFromDrawer(root: HTMLElement, key: string): Promise<void> {
  const drawer = () => must(root.querySelector('.drawer-saved'));
  if (drawer().querySelector(`li[data-key="${key}"]`) === null)
    await act(() => {
      must(drawer().querySelector<HTMLButtonElement>('.drawer-toggle')).click();
    });
  await act(() => {
    must(
      drawer().querySelector<HTMLButtonElement>(
        `li[data-key="${key}"] .drawer-link`,
      ),
    ).click();
  });
  await act(async () => {
    must(
      root.querySelector<HTMLButtonElement>('.drawer-ask .btn-danger-filled'),
    ).click();
  });
}
/** A server whose saved changes are a new document, blog/b, until an undo of it is answered: the undo is then done, or
 *  refused with a conflict. Other requests get an empty answer, as the default server gives. */
function undoServer(options: { readonly refused?: boolean } = {}): FetchLike {
  let listed = true;
  return async (input) => {
    const url = String(input);
    if (url.startsWith('/api/changes/undo')) {
      if (options.refused === true)
        return Response.json(
          { error: 'conflict', documents: [{ key: 'blog/b', revision: 'r9' }] },
          { status: 409 },
        );
      listed = false;
      return Response.json({ rebuild: false });
    }
    if (!url.startsWith('/api/changes')) return Response.json({});
    return Response.json({
      documents: listed
        ? [
            {
              key: 'blog/b',
              status: 'created',
              baseRevision: null,
              revision: 'r3',
            },
          ]
        : [],
      createdRecords: [],
      fileErrors: [],
    });
  };
}
const lineOf = (root: HTMLElement) =>
  root.querySelector<HTMLElement>('[aria-live]');
const errorsOf = (root: HTMLElement) =>
  [...root.querySelectorAll('.bar-messages [role="alert"]')].map(
    (line) => line.textContent,
  );

/** A server that refuses every save with a validation error on each of the documents given. */
function refusingServer(...keys: readonly string[]): FetchLike {
  return async () =>
    Response.json(
      {
        error: 'invalid',
        errors: keys.map((key) => ({
          key,
          path: ['title'],
          message: 'Too long',
        })),
      },
      { status: 422 },
    );
}

/** Saves the drafts the way the form's edits leave them: the workflow is told of the change, then Save runs and is refused. */
async function refusedSave(workflow: SaveWorkflow): Promise<void> {
  await act(() => {
    workflow.changed();
  });
  await act(() => workflow.save());
}

function must<T>(value: T | null | undefined): T {
  if (value === null || value === undefined) throw new Error('not found');
  return value;
}

/** The change of a document, as a write of its form makes it. */
async function edit(
  store: DraftStore,
  key: string,
  value: unknown,
): Promise<void> {
  await act(() => {
    store.set(key, ['title'], value);
  });
}

afterEach(async () => {
  for (const root of mounted.splice(0)) {
    await act(() => {
      render(null, root);
    });
    root.remove();
  }
});

describe('the count of changed documents', () => {
  it('reads Save with the number of changed documents, and the line of the drawer says the same', async () => {
    const store = storeOf();
    const { root } = await mount(store);
    expect(saveOf(root)?.textContent).toBe('Save');
    expect(unsavedLine(root)).toBe('No unsaved changes');
    await edit(store, 'blog/a', 'A!');
    expect(saveOf(root)?.textContent).toBe('Save (1)');
    expect(unsavedLine(root)).toBe('Unsaved changes (1)');
    await edit(store, 'blog/b', 'B!');
    expect(saveOf(root)?.textContent).toBe('Save (2)');
    expect(unsavedLine(root)).toBe('Unsaved changes (2)');
  });

  it('counts documents, not fields, and drops one that is typed back', async () => {
    const store = storeOf();
    const { root } = await mount(store);
    await edit(store, 'blog/a', 'A!');
    await act(() => {
      store.set('blog/a', ['n'], 2);
    });
    expect(saveOf(root)?.textContent).toBe('Save (1)');
    await edit(store, 'blog/a', 'A');
    expect(saveOf(root)?.textContent).toBe('Save (1)');
    await act(() => {
      store.set('blog/a', ['n'], 1);
    });
    expect(saveOf(root)?.textContent).toBe('Save');
    expect(unsavedLine(root)).toBe('No unsaved changes');
  });

  it('keeps the header as the site name alone', async () => {
    const store = storeOf();
    const { root } = await mount(store);
    await edit(store, 'blog/a', 'A!');
    expect(root.querySelector('header')?.textContent).toBe('Acme');
  });

  it('is said in the language of the strings', async () => {
    const store = storeOf();
    const { root } = await mount(store, { props: { strings: es } });
    await edit(store, 'blog/a', 'A!');
    expect(saveOf(root)?.textContent).toBe('Guardar (1)');
    expect(unsavedLine(root)).toBe('Cambios sin guardar (1)');
  });
});

describe('the rows of the page list', () => {
  it('marks the open row with aria-current, and only that one', async () => {
    const store = storeOf();
    const { root } = await mount(store, { open: 'blog/b' });
    const rows = [...root.querySelectorAll('aside li')];
    expect(rows.map((row) => row.getAttribute('data-key'))).toEqual([
      'blog/a',
      'blog/b',
    ]);
    expect(
      rows.map((row) =>
        row.querySelector('button')?.getAttribute('aria-current'),
      ),
    ).toEqual([null, 'true']);
  });

  it('marks no row when no document is open', async () => {
    const { root } = await mount(storeOf());
    expect(root.querySelectorAll('aside li [aria-current]')).toHaveLength(0);
  });

  it('shows the dot, named changed, on the row of a changed document only', async () => {
    const store = storeOf();
    const { root } = await mount(store);
    await edit(store, 'blog/a', 'A!');
    const dots = [...root.querySelectorAll('aside li')].map((row) =>
      row.querySelectorAll('button:first-child .draft-dot'),
    );
    expect(dots.map((list) => list.length)).toEqual([1, 0]);
    expect(dots[0]?.[0]?.getAttribute('role')).toBe('img');
    expect(dots[0]?.[0]?.getAttribute('aria-label')).toBe('unsaved changes');
    await edit(store, 'blog/a', 'A');
    expect(root.querySelectorAll('aside li .draft-dot')).toHaveLength(0);
  });
});

describe('the discard of a removed page’s cover', () => {
  it('returns the open document to its saved value, and tells the preview and the form', async () => {
    const store = storeOf();
    const { root, session, shell } = await mount(store, {
      open: 'blog/a',
      view: removed('blog/a'),
    });
    await edit(store, 'blog/a', 'A!');
    await act(() => {
      must(discardOf(root)).click();
    });
    expect(store.entry('blog/a')?.peek().value).toStrictEqual({
      title: 'A',
      n: 1,
    });
    expect(store.dirtyKeys()).toEqual([]);
    expect(session.discarded).toHaveBeenCalledExactlyOnceWith('blog/a');
    expect(session.resolved).toHaveBeenCalledExactlyOnceWith('blog/a');
    expect(shell.draftsChanged).toHaveBeenCalledTimes(1);
    expect(shell.draftDiscarded).toHaveBeenCalledExactlyOnceWith('blog/a');
    expect(saveOf(root)?.textContent).toBe('Save');
    expect(unsavedLine(root)).toBe('No unsaved changes');
  });

  it('offers an Undo in the live line, shown while the offer lasts', async () => {
    const store = storeOf();
    const { root } = await mount(store, {
      open: 'blog/a',
      view: removed('blog/a'),
    });
    expect(lineOf(root)?.classList.contains('visually-hidden')).toBe(true);
    await edit(store, 'blog/a', 'A!');
    await act(() => {
      must(discardOf(root)).click();
    });
    const line = must(lineOf(root));
    expect(line.classList.contains('visually-hidden')).toBe(false);
    expect(line.textContent).toBe('Changes discarded. Undo');
    expect(line.querySelector('button')?.textContent).toBe('Undo');
    expect(line.querySelector('button')?.className).toBe(
      'btn-text undo-discard',
    );
  });

  it('holds the Undo while a conflict hides it, and shows it again with the time it had left', async () => {
    const store = storeOf();
    const time = clock();
    const { root, undo, workflow } = await mount(store, {
      open: 'blog/a',
      view: removed('blog/a'),
      time,
    });
    await edit(store, 'blog/a', 'A!');
    await act(() => {
      must(discardOf(root)).click();
    });
    expect(lineOf(root)?.textContent).toBe('Changes discarded. Undo');
    time.advance(3000);
    await edit(store, 'blog/b', 'B!');
    // A conflict on another document takes the one notice: the Undo is hidden, and its window stops.
    await act(async () => {
      workflow.addConflict({
        key: 'blog/b',
        revision: 'r2',
        value: { title: 'B2' },
      });
      // The two changes of the document are compared.
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(lineOf(root)?.classList.contains('visually-hidden')).toBe(true);
    // The live line's text changes with the conflict: the Undo line is gone from it while the conflict shows.
    expect(lineOf(root)?.textContent).not.toContain('Changes discarded. Undo');
    time.advance(UNDO_WINDOW_MS * 10);
    expect(undo.offered.value?.documentKey).toBe('blog/a');
    // The conflict is resolved: the Undo shows again, with the 2 s of its window that were left.
    await act(() => {
      void workflow.resolve('blog/b', 'keep');
    });
    expect(lineOf(root)?.classList.contains('visually-hidden')).toBe(false);
    expect(lineOf(root)?.textContent).toBe('Changes discarded. Undo');
    time.advance(UNDO_WINDOW_MS - 3000 - 1);
    expect(undo.offered.value?.documentKey).toBe('blog/a');
    time.advance(1);
    expect(undo.offered.value).toBeUndefined();
  });

  it('puts the Undo after the line that is already there, with a space between', async () => {
    const store = storeOf();
    const { root } = await mount(store, {
      open: 'blog/a',
      view: { ...removed('blog/a'), updating: true },
    });
    await edit(store, 'blog/a', 'A!');
    expect(lineOf(root)?.textContent).toBe('Saved. The preview is updating.');
    await act(() => {
      must(discardOf(root)).click();
    });
    expect(lineOf(root)?.textContent).toBe(
      'Saved. The preview is updating. Changes discarded. Undo',
    );
  });

  it('puts back the exact draft on Undo, and focus goes to Save', async () => {
    const store = storeOf();
    const { root, reinstated } = await mount(store, {
      open: 'blog/a',
      view: removed('blog/a'),
    });
    await edit(store, 'blog/a', 'A!');
    const before = JSON.stringify(store.entry('blog/a')?.peek());
    await act(() => {
      must(discardOf(root)).click();
    });
    await act(() => {
      must(lineOf(root)?.querySelector('button')).click();
    });
    expect(JSON.stringify(store.entry('blog/a')?.peek())).toBe(before);
    expect(reinstated).toHaveBeenCalledExactlyOnceWith('blog/a');
    expect(lineOf(root)?.querySelector('button')).toBeNull();
    expect(lineOf(root)?.classList.contains('visually-hidden')).toBe(true);
    expect(saveOf(root)?.textContent).toBe('Save (1)');
    expect(document.activeElement).toBe(saveOf(root));
  });

  it('takes the Undo away after five seconds, and nothing comes back', async () => {
    const store = storeOf();
    const time = clock();
    const { root, reinstated, undo } = await mount(store, {
      open: 'blog/a',
      view: removed('blog/a'),
      time,
    });
    await edit(store, 'blog/a', 'A!');
    await act(() => {
      must(discardOf(root)).click();
    });
    await act(() => {
      time.advance(UNDO_WINDOW_MS - 1);
    });
    expect(lineOf(root)?.querySelector('button')).not.toBeNull();
    await act(() => {
      time.advance(1);
    });
    expect(lineOf(root)?.querySelector('button')).toBeNull();
    expect(lineOf(root)?.textContent).toBe('');
    expect(undo.undo()).toBe(false);
    expect(reinstated).not.toHaveBeenCalled();
    expect(store.dirtyKeys()).toEqual([]);
  });

  it('is said in the line of a drawer’s discard too, which offers no Undo and ends an offer still open', async () => {
    const store = storeOf();
    const { root, undo } = await mount(store, {
      open: 'blog/a',
      view: removed('blog/a'),
    });
    await edit(store, 'blog/a', 'A!');
    await edit(store, 'blog/b', 'B!');
    await act(() => {
      must(discardOf(root)).click();
    });
    expect(undo.offered.value?.documentKey).toBe('blog/a');
    await discardFromDrawer(root, 'blog/b');
    expect(undo.offered.value).toBeUndefined();
    expect(store.dirtyKeys()).toEqual([]);
    expect(lineOf(root)?.textContent).toBe('');
    expect(root.querySelector('.drawers [role="status"]')?.textContent).toBe(
      'Changes discarded.',
    );
  });

  it('ends an Undo still offered for a discard when a drawer undoes a saved change', async () => {
    const store = storeOf();
    const { root, undo, workflow } = await mount(store, {
      open: 'blog/a',
      view: removed('blog/a'),
      fetchImpl: undoServer(),
    });
    await act(() => workflow.refreshChanges());
    await edit(store, 'blog/a', 'A!');
    await act(() => {
      must(discardOf(root)).click();
    });
    expect(undo.offered.value?.documentKey).toBe('blog/a');
    await undoFromDrawer(root, 'blog/b');
    await vi.waitFor(() =>
      expect(root.querySelector('.drawers [role="status"]')?.textContent).toBe(
        'Saved changes undone.',
      ),
    );
    expect(undo.offered.value).toBeUndefined();
  });

  it('keeps the Undo still offered for a discard when the drawer undo is refused', async () => {
    const store = storeOf();
    const { root, undo, workflow } = await mount(store, {
      open: 'blog/a',
      view: removed('blog/a'),
      fetchImpl: undoServer({ refused: true }),
    });
    await act(() => workflow.refreshChanges());
    await edit(store, 'blog/a', 'A!');
    await act(() => {
      must(discardOf(root)).click();
    });
    await undoFromDrawer(root, 'blog/b');
    await vi.waitFor(() => expect(errorsOf(root)).toEqual([en.undoStale]));
    expect(undo.offered.value?.documentKey).toBe('blog/a');
  });

  it('discards every unsaved document from a drawer, telling the preview and the form of each', async () => {
    const store = storeOf();
    const { root, session, shell } = await mount(store);
    await edit(store, 'blog/a', 'A!');
    await edit(store, 'blog/b', 'B!');
    await act(() => {
      must(
        root.querySelector<HTMLButtonElement>('.drawer-unsaved .drawer-toggle'),
      ).click();
    });
    await act(() => {
      must(root.querySelector<HTMLButtonElement>('.drawer-all')).click();
    });
    await act(() => {
      must(
        root.querySelector<HTMLButtonElement>('.drawer-ask .btn-danger-filled'),
      ).click();
    });
    expect(store.dirtyKeys()).toEqual([]);
    expect(vi.mocked(session.discarded as () => void).mock.calls).toEqual([
      ['blog/a'],
      ['blog/b'],
    ]);
    expect(vi.mocked(shell.draftDiscarded).mock.calls).toEqual([
      ['blog/a'],
      ['blog/b'],
    ]);
  });

  it('takes the error of a failed save off the document it discards, so the Undo shows and brings the edits back', async () => {
    const store = storeOf();
    const { root, undo, workflow, reinstated } = await mount(store, {
      open: 'blog/a',
      view: removed('blog/a'),
      fetchImpl: refusingServer('blog/a'),
    });
    await edit(store, 'blog/a', 'A!');
    await refusedSave(workflow);
    expect(errorsOf(root)).toEqual(['Too long']);
    expect(lineOf(root)?.classList.contains('visually-hidden')).toBe(true);
    await act(() => {
      must(discardOf(root)).click();
    });
    expect(errorsOf(root)).toEqual([]);
    expect(root.querySelector('.bar-messages')).toBeNull();
    expect(lineOf(root)?.textContent).toBe('Changes discarded. Undo');
    expect(undo.offered.value?.documentKey).toBe('blog/a');
    await act(() => {
      must(lineOf(root)?.querySelector('button')).click();
    });
    expect(reinstated).toHaveBeenCalledExactlyOnceWith('blog/a');
    expect(store.entry('blog/a')?.peek().value).toStrictEqual({
      title: 'A!',
      n: 1,
    });
    expect(store.dirtyKeys()).toEqual(['blog/a']);
    expect(saveOf(root)?.textContent).toBe('Save (1)');
  });

  it('asks before the list of a refused Save discards, offers no Undo after it, and puts the focus on Save', async () => {
    const store = storeOf();
    const { root, undo, workflow } = await mount(store, {
      open: 'blog/a',
      view: removed('blog/a'),
      fetchImpl: refusingServer('blog/a'),
    });
    document.body.append(root);
    await edit(store, 'blog/a', 'A!');
    await refusedSave(workflow);
    await act(() => {
      must(
        root.querySelector<HTMLButtonElement>('.refused-document button'),
      ).click();
    });
    expect(store.dirtyKeys()).toEqual(['blog/a']);
    await act(async () => {
      must(
        root.querySelector<HTMLButtonElement>('.refused .btn-danger-filled'),
      ).click();
    });
    expect(store.dirtyKeys()).toEqual([]);
    expect(root.querySelector('.bar-messages')).toBeNull();
    expect(undo.offered.value).toBeUndefined();
    expect(document.activeElement).toBe(saveOf(root));
  });

  it('keeps the error of another document, and offers the Undo of the one discarded', async () => {
    const store = storeOf();
    const { root, undo, workflow } = await mount(store, {
      open: 'blog/b',
      view: removed('blog/b'),
      fetchImpl: refusingServer('blog/a'),
    });
    await edit(store, 'blog/a', 'A!');
    await refusedSave(workflow);
    await edit(store, 'blog/b', 'B!');
    await act(() => {
      must(discardOf(root)).click();
    });
    expect(errorsOf(root)).toEqual(['Too long']);
    expect(lineOf(root)?.classList.contains('visually-hidden')).toBe(false);
    expect(lineOf(root)?.textContent).toBe('Changes discarded. Undo');
    expect(undo.offered.value?.documentKey).toBe('blog/b');
    expect(store.dirtyKeys()).toEqual(['blog/a']);
    await act(() => {
      must(lineOf(root)?.querySelector('button')).click();
    });
    expect(store.dirtyKeys()).toEqual(['blog/a', 'blog/b']);
    expect(errorsOf(root)).toEqual(['Too long']);
  });

  it('offers no Undo when the editor gives it no undo', async () => {
    const store = storeOf();
    const { root } = await mount(store, {
      open: 'blog/a',
      view: removed('blog/a'),
      withoutUndo: true,
    });
    await edit(store, 'blog/a', 'A!');
    await act(() => {
      must(discardOf(root)).click();
    });
    expect(lineOf(root)?.querySelector('button')).toBeNull();
    expect(store.dirtyKeys()).toEqual([]);
  });

  it('is said in the language of the strings', async () => {
    const store = storeOf();
    const { root } = await mount(store, {
      open: 'blog/a',
      view: removed('blog/a'),
      props: { strings: es },
    });
    await edit(store, 'blog/a', 'A!');
    expect(must(discardOf(root)).textContent).toBe('Descartar cambios');
    await act(() => {
      must(discardOf(root)).click();
    });
    expect(lineOf(root)?.textContent).toBe('Cambios descartados. Deshacer');
  });
});
