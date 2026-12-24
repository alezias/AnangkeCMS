// @vitest-environment happy-dom
// What the shell says about drafts: Save and the header count the changed documents, Discard changes acts on the open document
// and says why it cannot, the live line offers an Undo for five seconds, and the open row of the page list is marked.
import { computed, type Signal, signal } from '@preact/signals';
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
  frameText: undefined,
  unanswered: false,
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
    saveRefused: vi.fn(),
    saveAccepted: vi.fn(),
    buildAsked: vi.fn(),
    documentEdited: vi.fn(),
    draftDiscarded: vi.fn(),
    noteOpened: vi.fn(),
    start: () => () => undefined,
    frameLoaded: vi.fn(),
    reload: vi.fn(),
    openPage: vi.fn(),
    draftsChanged: vi.fn(),
    refreshOverlay: vi.fn(async () => undefined),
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
    failure: signal<string | undefined>(undefined),
    expand: createExpandState(),
    offPage: signal(false),
    dirty: computed(() => {
      const key = current.value?.key;
      return key !== undefined && store.entry(key)?.value.dirty === true;
    }),
    removing: signal(false),
    changedAt: () => signal(false),
    openCount: () => 0,
    open: vi.fn(async () => undefined),
    create: vi.fn(async () => undefined),
    close: vi.fn(),
    removed: vi.fn(),
    pageMoved: vi.fn(),
    write: vi.fn(),
    treeOf: async () => undefined,
    searchable: async () => undefined,
    savedAt: () => undefined,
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
const discardOf = (root: HTMLElement) =>
  root.querySelector<HTMLButtonElement>('.save-actions > button:nth-child(2)');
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
  it('reads Save with the number of changed documents, and the header says the same', async () => {
    const store = storeOf();
    const { root } = await mount(store);
    expect(saveOf(root)?.textContent).toBe('Save');
    expect(root.querySelector('.draft-count')).toBeNull();
    await edit(store, 'blog/a', 'A!');
    expect(saveOf(root)?.textContent).toBe('Save (1)');
    expect(root.querySelector('.draft-count')?.textContent).toBe(
      '1 changed document',
    );
    await edit(store, 'blog/b', 'B!');
    expect(saveOf(root)?.textContent).toBe('Save (2)');
    expect(root.querySelector('.draft-count')?.textContent).toBe(
      '2 changed documents',
    );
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
    expect(root.querySelector('.draft-count')).toBeNull();
  });

  it('keeps the heading as the site name alone, with the count beside it', async () => {
    const store = storeOf();
    const { root } = await mount(store);
    await edit(store, 'blog/a', 'A!');
    expect(root.querySelector('h1')?.textContent).toBe('Acme');
    expect(root.querySelector('header > h1')).not.toBeNull();
    expect(
      root
        .querySelector('.draft-count > .draft-dot')
        ?.getAttribute('aria-hidden'),
    ).toBe('true');
  });

  it('is said in the language of the strings', async () => {
    const store = storeOf();
    const { root } = await mount(store, { props: { strings: es } });
    await edit(store, 'blog/a', 'A!');
    expect(saveOf(root)?.textContent).toBe('Guardar (1)');
    expect(root.querySelector('.draft-count')?.textContent).toBe(
      '1 documento con cambios',
    );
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
    // The changed document is listed under its page and again under Unsaved changes (the third row); both carry the dot.
    expect(dots.map((list) => list.length)).toEqual([1, 0, 1]);
    expect(dots[0]?.[0]?.getAttribute('role')).toBe('img');
    expect(dots[0]?.[0]?.getAttribute('aria-label')).toBe('unsaved changes');
    await edit(store, 'blog/a', 'A');
    expect(root.querySelectorAll('aside li .draft-dot')).toHaveLength(0);
  });
});

describe('Discard changes', () => {
  it('is off, with the reason under the buttons, while no document is open', async () => {
    const { root } = await mount(storeOf());
    const button = must(discardOf(root));
    expect(button.textContent).toBe('Discard changes');
    expect(button.getAttribute('aria-disabled')).toBe('true');
    expect(button.getAttribute('aria-describedby')).toBe('discard-reason');
    expect(root.querySelector('#discard-reason')?.textContent).toBe(
      'Open a document to discard its changes.',
    );
  });

  it('is off, with its reason, while the open document has no change', async () => {
    const { root } = await mount(storeOf(), { open: 'blog/a' });
    const button = must(discardOf(root));
    expect(button.getAttribute('aria-disabled')).toBe('true');
    expect(button.getAttribute('aria-describedby')).toBe('discard-reason');
    expect(root.querySelector('#discard-reason')?.textContent).toBe(
      'Nothing has changed in this document.',
    );
  });

  it('stays off while only another document has a change', async () => {
    const store = storeOf();
    const { root } = await mount(store, { open: 'blog/a' });
    await edit(store, 'blog/b', 'B!');
    expect(must(discardOf(root)).getAttribute('aria-disabled')).toBe('true');
  });

  it('is on, with no reason line, while the open document has a change, and off again when it is typed back', async () => {
    const store = storeOf();
    const { root } = await mount(store, { open: 'blog/a' });
    await edit(store, 'blog/a', 'A!');
    const button = must(discardOf(root));
    expect(button.getAttribute('aria-disabled')).toBe('false');
    expect(button.hasAttribute('aria-describedby')).toBe(false);
    expect(root.querySelector('#discard-reason')).toBeNull();
    await edit(store, 'blog/a', 'A');
    expect(button.getAttribute('aria-disabled')).toBe('true');
    expect(root.querySelector('#discard-reason')?.textContent).toBe(
      'Nothing has changed in this document.',
    );
  });

  it('does nothing when it is pressed while off', async () => {
    const store = storeOf();
    const { root, session, shell, undo } = await mount(store);
    await act(() => {
      must(discardOf(root)).click();
    });
    expect(session.discarded).not.toHaveBeenCalled();
    expect(shell.draftDiscarded).not.toHaveBeenCalled();
    expect(undo.offered.value).toBeUndefined();
  });

  it('is off while a save is busy', async () => {
    const store = storeOf();
    const { root, workflow } = await mount(store, { open: 'blog/a' });
    await edit(store, 'blog/a', 'A!');
    await act(() => {
      (workflow.busy as Signal<boolean>).value = true;
    });
    expect(must(discardOf(root)).getAttribute('aria-disabled')).toBe('true');
    expect(root.querySelector('#discard-reason')).toBeNull();
  });

  it('returns the open document to its saved value, and tells the preview and the form', async () => {
    const store = storeOf();
    const { root, session, shell } = await mount(store, { open: 'blog/a' });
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
    expect(root.querySelector('.draft-count')).toBeNull();
  });

  it('offers an Undo in the live line, shown while the offer lasts', async () => {
    const store = storeOf();
    const { root } = await mount(store, { open: 'blog/a' });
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
      time,
    });
    await edit(store, 'blog/a', 'A!');
    await act(() => {
      must(discardOf(root)).click();
    });
    expect(lineOf(root)?.textContent).toBe('Changes discarded. Undo');
    time.advance(3000);
    // A conflict on another document takes the one notice: the Undo is hidden, and its window stops.
    await act(() => {
      workflow.addConflict({
        key: 'blog/b',
        revision: 'r2',
        value: { title: 'B2' },
      });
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
      view: { ...VIEW, updating: true },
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

  it('puts back the exact draft on Undo, and focus returns to Discard changes', async () => {
    const store = storeOf();
    const { root, reinstated } = await mount(store, { open: 'blog/a' });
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
    expect(document.activeElement).toBe(discardOf(root));
  });

  it('takes the Undo away after five seconds, and nothing comes back', async () => {
    const store = storeOf();
    const time = clock();
    const { root, reinstated, undo } = await mount(store, {
      open: 'blog/a',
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

  it('offers the Undo for a discard made from a row too', async () => {
    const store = storeOf();
    const { root } = await mount(store);
    await edit(store, 'blog/b', 'B!');
    await act(() => {
      must(
        root.querySelector<HTMLButtonElement>(
          'aside li[data-key="blog/b"] button + button',
        ),
      ).click();
    });
    expect(lineOf(root)?.textContent).toBe('Changes discarded. Undo');
    await act(() => {
      must(lineOf(root)?.querySelector('button')).click();
    });
    expect(store.dirtyKeys()).toEqual(['blog/b']);
  });

  it('takes the error of a failed save off the document it discards, so the Undo shows and brings the edits back', async () => {
    const store = storeOf();
    const { root, undo, workflow, reinstated } = await mount(store, {
      open: 'blog/a',
      fetchImpl: refusingServer('blog/a'),
    });
    await edit(store, 'blog/a', 'A!');
    await refusedSave(workflow);
    expect(errorsOf(root)).toEqual(['blog/a: title: Too long']);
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

  it('keeps the error of another document, and offers the Undo of the one discarded', async () => {
    const store = storeOf();
    const { root, undo, workflow } = await mount(store, {
      fetchImpl: refusingServer('blog/a'),
    });
    await edit(store, 'blog/a', 'A!');
    await refusedSave(workflow);
    await edit(store, 'blog/b', 'B!');
    await act(() => {
      must(
        root.querySelector<HTMLButtonElement>(
          'aside li[data-key="blog/b"] button + button',
        ),
      ).click();
    });
    expect(errorsOf(root)).toEqual(['blog/a: title: Too long']);
    expect(lineOf(root)?.classList.contains('visually-hidden')).toBe(false);
    expect(lineOf(root)?.textContent).toBe('Changes discarded. Undo');
    expect(undo.offered.value?.documentKey).toBe('blog/b');
    expect(store.dirtyKeys()).toEqual(['blog/a']);
    await act(() => {
      must(lineOf(root)?.querySelector('button')).click();
    });
    expect(store.dirtyKeys()).toEqual(['blog/a', 'blog/b']);
    expect(errorsOf(root)).toEqual(['blog/a: title: Too long']);
  });

  it('offers no Undo when the editor gives it no undo', async () => {
    const store = storeOf();
    const { root } = await mount(store, {
      open: 'blog/a',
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
      props: { strings: es },
    });
    expect(must(discardOf(root)).textContent).toBe('Descartar cambios');
    expect(root.querySelector('#discard-reason')?.textContent).toBe(
      'Este documento no tiene cambios.',
    );
    await edit(store, 'blog/a', 'A!');
    await act(() => {
      must(discardOf(root)).click();
    });
    expect(lineOf(root)?.textContent).toBe('Cambios descartados. Deshacer');
  });
});
