// @vitest-environment happy-dom
import { signal } from '@preact/signals';
import type { ChangedDocument, DocumentListBody } from 'cms-contract';
import { fieldTree } from 'cms-contract';
import { type ComponentProps, render } from 'preact';
import { act } from 'preact/test-utils';
import type { ClickMessage } from 'preview-protocol';
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import {
  type ApiResult,
  type FetchLike,
  getCollection,
  getSchema,
} from '../api/api.ts';
import type { ActionPhase } from '../model/action-states.ts';
import { conflictFieldOf } from '../model/conflict-fields.ts';
import {
  createDocumentSession,
  type DocumentSession,
  type OpenDocument,
} from '../model/document-session.ts';
import { createDraftStore } from '../model/draft-store.ts';
import { createExpandState } from '../model/expand-state.ts';
import { type ShownFields, shownFieldsOf } from '../model/field-map.ts';
import { NO_IMAGE_STATE } from '../model/image-marks.ts';
import {
  createDraftPersister,
  type DraftStorage,
  readStoredDrafts,
} from '../model/persist.ts';
import {
  createDraftRestoration,
  type DraftRestoration,
} from '../model/restore-drafts.ts';
import {
  createSaveWorkflow,
  type PublishBlock,
  type PublishedNote,
} from '../model/save-workflow.ts';
import type { Shell, ShellView } from '../shell/shell.ts';
import { en } from '../strings/en.ts';
import { App, type AppProps } from './app.tsx';
import type { FieldServices } from './fields/field-props.ts';

const EMPTY: ShellView = {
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

function shellWith(view: ShellView, evidence?: ShownFields) {
  const state = signal(view);
  const shownState = signal<ShownFields | undefined>(undefined);
  const evidenceState = signal<ShownFields | undefined>(evidence);
  const clickState = signal<ClickMessage | undefined>(undefined);
  const shell: Shell = {
    view: state,
    imageState: signal(NO_IMAGE_STATE),
    shown: shownState,
    evidence: evidenceState,
    click: clickState,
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
  return { shell, state };
}

/** Whether a button refuses a press: `disabled`, or `aria-disabled` on the Save and Publish buttons. */
function blocked(button: HTMLButtonElement): boolean {
  return button.disabled || button.getAttribute('aria-disabled') === 'true';
}

/** The App with the save phases and the build given: returns its Save, Discard changes and Publish buttons and every live region. */
function actionsOf(
  phases: { save?: ActionPhase; publish?: ActionPhase; waits?: boolean },
  build: { updating?: boolean; building?: boolean } = {},
) {
  const { shell } = shellWith({
    ...EMPTY,
    updating: build.updating ?? false,
    status: {
      build: undefined,
      sync: undefined,
      syncDetail: undefined,
      buildsOff: undefined,
      building: build.building ?? false,
    },
  });
  const base = createSaveWorkflow({
    fetchImpl: async () => Response.json({}),
    store: createDraftStore(),
    ready: signal(true),
    persist: vi.fn(),
    refresh: vi.fn(async () => undefined),
  });
  const workflow = {
    ...base,
    canSave: signal(false),
    canPublish: signal(false),
    saveState: signal<ActionPhase>(phases.save ?? 'idle'),
    publishState: signal<ActionPhase>(phases.publish ?? 'idle'),
    waitsForPreview: signal(phases.waits ?? false),
  };
  const root = document.createElement('div');
  render(
    <App
      shell={shell}
      session={sessionStub()}
      services={servicesStub()}
      workflow={workflow}
      siteName={signal('site')}
      strings={en}
    />,
    root,
  );
  const buttons = root.querySelectorAll<HTMLButtonElement>(
    '.save-actions > button',
  );
  return {
    save: buttons[0],
    publish: buttons[1],
    waitLine: root.querySelector('footer [role="status"]')?.textContent,
    // The frame's own regions, which announce a click's note and another page opening, are not the bar's lines.
    live: [
      ...root.querySelectorAll<HTMLElement>(
        '[aria-live]:not(.click-notes):not(.opening-said)',
      ),
    ],
  };
}

/** Opens a drawer of the bar by its line, when it is not open yet. */
async function openDrawer(
  root: HTMLElement,
  id: 'unsaved' | 'saved',
): Promise<HTMLElement> {
  const drawer = must(root.querySelector<HTMLElement>(`.drawer-${id}`));
  if (drawer.querySelector('.drawer-row') === null)
    await act(() => {
      must(drawer.querySelector<HTMLButtonElement>('.drawer-toggle')).click();
    });
  return drawer;
}

/** Presses a row's Discard in the drawer of unsaved changes, and confirms when it is asked. */
async function discardFromDrawer(
  root: HTMLElement,
  key: string,
): Promise<void> {
  const drawer = await openDrawer(root, 'unsaved');
  await act(() => {
    must(
      drawer.querySelector<HTMLButtonElement>(
        `li[data-key="${key}"] .drawer-link`,
      ),
    ).click();
  });
  await act(async () => {
    drawer.querySelector<HTMLButtonElement>('.btn-danger-filled')?.click();
  });
}

/** The requests of the form's widgets, each answered with a network failure: no test here makes one. */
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

/** The answer of a collection list with these document keys. */
function listOf(...keys: string[]): ApiResult<DocumentListBody> {
  return {
    ok: true,
    body: {
      documents: keys.map((key) => ({
        key,
        revision: 'r',
        format: 'json' as const,
        editable: true,
        buildTime: false,
        title: key,
      })),
    },
  };
}

/** The notes at the top of the page list. */
function notesOf(root: HTMLElement): (string | null)[] {
  return [...root.querySelectorAll('aside p.note')].map(
    (note) => note.textContent,
  );
}

/** A session that opens nothing: the form is empty, and the open is a spy. */
function sessionStub(open?: OpenDocument) {
  const session: DocumentSession = {
    current: signal<OpenDocument | undefined>(open),
    value: signal<unknown>(undefined),
    failure: signal(undefined),
    expand: createExpandState(),
    dirty: signal(false),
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
  };
  return session;
}

async function mounted(
  view: ShellView,
  siteName = 'Acme',
  session = sessionStub(),
) {
  const { shell, state } = shellWith(view);
  const root = document.createElement('div');
  render(
    <App
      shell={shell}
      session={session}
      services={servicesStub()}
      strings={en}
      siteName={signal(siteName)}
    />,
    root,
  );
  return { root, state, session };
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

/** The App with the content tree on: a `blog` collection of one document, `blog/a`. `ready` is the draft restoration's state. */
function mountedWithTree(
  view: ShellView,
  ready?: boolean,
  creatable = false,
  session: DocumentSession = sessionStub(),
) {
  const { shell } = shellWith(view);
  const root = document.createElement('div');
  render(
    <App
      shell={shell}
      session={session}
      services={servicesStub()}
      strings={en}
      siteName={signal('Acme')}
      contentTree={{
        readSchema: async () => ({
          ok: true,
          body: {
            collections: [
              creatable
                ? { name: 'blog', loader: { kind: 'glob', pattern: '**/*.md' } }
                : { name: 'blog' },
            ],
          },
        }),
        listCollection: async () => listOf('blog/a'),
      }}
      {...(ready === undefined
        ? {}
        : {
            restoration: {
              ready: signal(ready),
              pending: signal(false),
              errors: signal([]),
              missing: signal([]),
              restore: vi.fn(async () => undefined),
              discard: vi.fn(),
            },
          })}
    />,
    root,
  );
  return { root, session, shell };
}

/** Shows the All site content tab and opens the collection `blog` in it. */
async function openBlogInTree(root: HTMLElement): Promise<void> {
  must(root.querySelector<HTMLButtonElement>('#list-tab-all')).click();
  await settle();
  must(
    root.querySelector<HTMLElement>('[data-tree-id="collection:blog"]'),
  ).click();
  await settle();
}

function must<T>(value: T | null | undefined): T {
  if (value === null || value === undefined) throw new Error('not found');
  return value;
}

describe('App with the content tree', () => {
  it('opens a document from its row pinned, and shows its draft errors on the row', async () => {
    const { root, session, shell } = mountedWithTree({
      ...EMPTY,
      draftErrors: [{ key: 'blog/a', path: [], message: 'bad' }],
    });
    await openBlogInTree(root);
    const row = must(
      root.querySelector<HTMLElement>('[data-tree-id="document:blog/a"]'),
    );
    expect(row.querySelector('[data-badge="error"]')?.textContent).toBe(
      'Error',
    );
    row.click();
    await settle();
    expect(session.open).toHaveBeenCalledWith('blog/a', { pinned: true });
    expect(shell.noteOpened).not.toHaveBeenCalled();
  });

  it('waits for the draft restoration before a tree row opens its document', async () => {
    const waiting = mountedWithTree(EMPTY, false);
    await openBlogInTree(waiting.root);
    must(
      waiting.root.querySelector<HTMLElement>(
        '[data-tree-id="document:blog/a"]',
      ),
    ).click();
    await settle();
    expect(waiting.session.open).not.toHaveBeenCalled();

    const restored = mountedWithTree(EMPTY, true);
    await openBlogInTree(restored.root);
    must(
      restored.root.querySelector<HTMLElement>(
        '[data-tree-id="document:blog/a"]',
      ),
    ).click();
    await settle();
    expect(restored.session.open).toHaveBeenCalledWith('blog/a', {
      pinned: true,
    });
  });

  it('waits for the draft restoration before a new document is created', async () => {
    const waiting = mountedWithTree(EMPTY, false, true);
    await openBlogInTree(waiting.root);
    await createFromTree(waiting.root, 'Notes');
    expect(waiting.session.create).not.toHaveBeenCalled();

    const restored = mountedWithTree(EMPTY, true, true);
    await openBlogInTree(restored.root);
    await createFromTree(restored.root, 'Notes');
    expect(restored.session.create).toHaveBeenCalledWith(
      'blog/notes',
      'Notes',
      undefined,
    );
  });
});

/** Opens the form of a new document from the tree, types its title, and submits it. */
async function createFromTree(root: HTMLElement, title: string): Promise<void> {
  must(
    [...root.querySelectorAll<HTMLButtonElement>('button')].find(
      (button) => button.textContent === en.newDocument,
    ),
  ).click();
  await settle();
  const input = must(
    root.querySelector<HTMLInputElement>(
      'form.content-create input[type="text"]',
    ),
  );
  input.value = title;
  input.dispatchEvent(new Event('input'));
  await settle();
  must(
    root.querySelector<HTMLFormElement>('form.content-create'),
  ).dispatchEvent(new Event('submit', { cancelable: true }));
  await settle();
}

/** A fake server for a real session: the schema of `blog`, and `blog/a` with a title. */
const formFetch: FetchLike = async (url) => {
  if (url === '/api/schema')
    return Response.json({
      collections: [
        {
          name: 'blog',
          schema: { type: 'object', properties: { title: { type: 'string' } } },
        },
      ],
    });
  return Response.json({
    key: 'blog/a',
    format: 'json',
    editable: true,
    revision: 'r1',
    buildTime: false,
    value: { title: 'Hello' },
  });
};

/** A workflow of the real kind over these drafts. */
function workflowOver(store: ReturnType<typeof createDraftStore>) {
  return createSaveWorkflow({
    fetchImpl: async () => Response.json({}),
    store,
    ready: signal(true),
    persist: vi.fn(),
    refresh: vi.fn(async () => undefined),
  });
}

/** A workflow of the real kind, with the phases, busy and conflicts given. Its methods are the real ones unless replaced. */
function workflowWith(
  options: {
    save?: ActionPhase;
    publish?: ActionPhase;
    busy?: boolean;
    conflicts?: readonly string[];
    resolve?: (key: string, choice: 'keep' | 'discard') => Promise<void>;
  } = {},
) {
  const base = createSaveWorkflow({
    fetchImpl: async () => Response.json({}),
    store: createDraftStore(),
    ready: signal(true),
    persist: vi.fn(),
    refresh: vi.fn(async () => undefined),
  });
  const conflicts = signal(
    (options.conflicts ?? []).map((key) => ({ key, revision: 'r', value: {} })),
  );
  return {
    ...base,
    canSave: signal(false),
    canPublish: signal(false),
    saveState: signal<ActionPhase>(options.save ?? 'idle'),
    publishState: signal<ActionPhase>(options.publish ?? 'idle'),
    busy: signal(options.busy ?? false),
    conflicts,
    resolve:
      options.resolve ??
      vi.fn(async (key: string) => {
        conflicts.value = conflicts.peek().filter((item) => item.key !== key);
      }),
  };
}

/** The App attached to the document (so focus moves), with the given view, session, workflow and drafts. */
function attachedApp(
  options: {
    view?: ShellView;
    session?: DocumentSession;
    workflow?: ReturnType<typeof workflowWith>;
    drafts?: Parameters<typeof App>[0]['drafts'];
    services?: FieldServices;
    evidence?: ShownFields;
    panelHidden?: boolean;
    onPanelHidden?: (hidden: boolean) => void;
    props?: Partial<
      Pick<
        AppProps,
        | 'fixedPages'
        | 'pageDocuments'
        | 'permalinks'
        | 'entries'
        | 'contentTree'
      >
    >;
  } = {},
) {
  const { shell, state } = shellWith(options.view ?? EMPTY, options.evidence);
  const session = options.session ?? sessionStub();
  const root = document.createElement('div');
  document.body.append(root);
  render(
    <App
      panelHidden={options.panelHidden ?? false}
      {...(options.onPanelHidden === undefined
        ? {}
        : { onPanelHidden: options.onPanelHidden })}
      shell={shell}
      session={session}
      services={options.services ?? servicesStub()}
      strings={en}
      siteName={signal('Acme')}
      {...(options.workflow === undefined
        ? {}
        : { workflow: options.workflow })}
      {...(options.drafts === undefined ? {} : { drafts: options.drafts })}
      {...options.props}
    />,
    root,
  );
  return { root, shell, state, session };
}

/** The note on the body of the saved MDX document `blog/a`, open, when the page in view does not show the text of
 *  `unshown`. */
async function bodyNoteWith(unshown: string): Promise<string | undefined> {
  const session = createDocumentSession({
    fetchImpl: async (url) =>
      url === '/api/schema'
        ? formFetch(url)
        : Response.json({
            key: 'blog/a',
            file: 'src/content/blog/a.mdx',
            format: 'mdx',
            editable: true,
            buildTime: false,
            revision: 'r',
            value: { data: { title: 'A' }, body: 'Text' },
          }),
    store: createDraftStore(),
    changed: vi.fn(),
  });
  await session.open('blog/a');
  const { root } = attachedApp({
    session,
    view: { ...EMPTY, documents: ['blog/a'], unshownText: [unshown] },
  });
  await settle();
  return root
    .querySelector('[id="body-field"]')
    ?.closest('.field')
    ?.querySelector('.note')?.textContent;
}

/** A session with `blog/a` open, and the App that shows its form. */
async function appWithOpenForm() {
  const session = createDocumentSession({
    fetchImpl: formFetch,
    store: createDraftStore(),
    changed: vi.fn(),
  });
  await session.open('blog/a');
  return attachedApp({ session, view: { ...EMPTY, documents: ['blog/a'] } });
}

/** Where the focus goes when the form closes and no row opened it: the page list's first row, as the App has no tabs. */
function listEntryOf(): Element | null {
  return document.querySelector('#list-view li button');
}

describe('App: focus when the form closes', () => {
  afterEach(() => {
    document.body.replaceChildren();
  });

  it('moves focus to the list when the open form closes with focus in it', async () => {
    const { root, session } = await appWithOpenForm();
    must(root.querySelector<HTMLInputElement>('section.form input')).focus();
    session.close();
    await settle();
    expect(document.activeElement).toBe(listEntryOf());
  });

  it('keeps focus on the page list when the form closes with focus there', async () => {
    const { root, session } = await appWithOpenForm();
    must(root.querySelector<HTMLInputElement>('section.form input')).focus();
    const listButton = must(
      root.querySelector<HTMLButtonElement>('aside li button'),
    );
    listButton.focus();
    session.close();
    await settle();
    expect(document.activeElement).toBe(listButton);
  });

  it('does not move focus to the list entry when focus has left the form for the page list and then nothing', async () => {
    const { root, session } = await appWithOpenForm();
    must(root.querySelector<HTMLInputElement>('section.form input')).focus();
    const listButton = must(
      root.querySelector<HTMLButtonElement>('aside li button'),
    );
    listButton.focus();
    listButton.blur();
    session.close();
    await settle();
    expect(document.activeElement).not.toBe(listEntryOf());
  });

  it('closes a form whose App has left the document, without an error', async () => {
    const { root, session } = await appWithOpenForm();
    must(root.querySelector<HTMLInputElement>('section.form input')).focus();
    root.remove();
    session.close();
    await settle();
    expect(root.querySelector('section.form h2')).toBeNull();
  });

  it('keeps focus outside the app when the form closes with focus there', async () => {
    const { root, session } = await appWithOpenForm();
    must(root.querySelector<HTMLInputElement>('section.form input')).focus();
    const outside = document.createElement('button');
    document.body.append(outside);
    outside.focus();
    session.close();
    await settle();
    expect(document.activeElement).toBe(outside);
  });

  it('does not move focus when the page renders with no form open', async () => {
    attachedApp();
    await settle();
    expect(document.activeElement).not.toBe(listEntryOf());
  });

  it('moves focus again when a later form closes with focus lost, because opening it put the focus in its heading', async () => {
    const { root, session } = await appWithOpenForm();
    must(root.querySelector<HTMLInputElement>('section.form input')).focus();
    session.close();
    await settle();
    expect(document.activeElement).toBe(listEntryOf());
    await session.open('blog/a');
    await settle();
    expect(document.activeElement?.hasAttribute('data-document-heading')).toBe(
      true,
    );
    (document.activeElement as HTMLElement).blur();
    session.close();
    await settle();
    expect(document.activeElement).toBe(listEntryOf());
  });
});

describe('App: the workflow, the actions and the discard', () => {
  afterEach(() => {
    document.body.replaceChildren();
  });

  it('disposes the workflow it replaces, and the last one when it unmounts', async () => {
    const first = workflowWith();
    const second = workflowWith();
    const firstDispose = vi.spyOn(first, 'dispose');
    const secondDispose = vi.spyOn(second, 'dispose');
    const { shell } = shellWith(EMPTY);
    const root = document.createElement('div');
    const mount = (workflow: typeof first) =>
      render(
        <App
          shell={shell}
          session={sessionStub()}
          services={servicesStub()}
          workflow={workflow}
          strings={en}
          siteName={signal('Acme')}
        />,
        root,
      );
    mount(first);
    mount(second);
    await settle();
    expect(firstDispose).toHaveBeenCalledTimes(1);
    expect(secondDispose).not.toHaveBeenCalled();
    render(null, root);
    await settle();
    expect(secondDispose).toHaveBeenCalledTimes(1);
  });

  it('unmounts an App with no workflow without an error', async () => {
    const { root } = attachedApp();
    await settle();
    expect(() => render(null, root)).not.toThrow();
  });

  it('shows the progress mark on a save or publish in flight, and on neither when idle', () => {
    const idle = actionsOf({});
    const idleSave = must(idle.save);
    const idlePublish = must(idle.publish);
    expect(idleSave.getAttribute('aria-busy')).toBeNull();
    expect(idlePublish.getAttribute('aria-busy')).toBeNull();
    expect(idleSave.querySelector('.progress-mark')).toBeNull();
    expect(idlePublish.querySelector('.progress-mark')).toBeNull();
    const running = actionsOf({ save: 'running', publish: 'running' });
    const runningSave = must(running.save);
    const runningPublish = must(running.publish);
    expect(runningSave.getAttribute('aria-busy')).toBe('true');
    expect(runningSave.querySelector('.progress-mark')).not.toBeNull();
    expect(runningPublish.querySelector('.progress-mark')).not.toBeNull();
  });

  it('says a publish is publishing, not waiting, when the preview has not reported a build', () => {
    const { root } = attachedApp({
      workflow: workflowWith({ publish: 'running' }),
    });
    expect(root.querySelector('.action-line')?.textContent).toBe(
      'Publishing. This can take a few minutes…',
    );
  });

  it('keeps the publish texts beside the buttons, not in the status bar', () => {
    const { root } = attachedApp({
      workflow: workflowWith({ publish: 'running' }),
    });
    expect(root.querySelector('.action-line')?.textContent).toBe(
      'Publishing. This can take a few minutes…',
    );
    expect(root.querySelectorAll('footer > ul > li')).toHaveLength(0);
  });

  it('shows the time of a publish under the buttons, with the commit as its tooltip, and nothing in the strip', () => {
    const at = new Date(2026, 11, 6, 17, 40, 9).toISOString();
    const { root } = attachedApp({
      workflow: {
        ...workflowWith({ publish: 'done' }),
        published: signal<PublishedNote | undefined>({
          commit: 'abcdef012345',
          at,
        }),
      },
    });
    const line = root.querySelector('.action-line');
    expect(line?.textContent).toBe('Published at 17:40.');
    expect(line?.getAttribute('title')).toBe('Published abcdef0.');
    expect(root.querySelector('.bar-messages p')).toBeNull();
  });

  it('says Nothing to publish in the same place, with no tooltip', () => {
    const { root } = attachedApp({
      workflow: {
        ...workflowWith(),
        published: signal<PublishedNote | undefined>({
          commit: null,
          at: new Date().toISOString(),
        }),
      },
    });
    const line = root.querySelector('.action-line');
    expect(line?.textContent).toBe(en.publishNothing);
    expect(line?.hasAttribute('title')).toBe(false);
  });

  it('keeps the line under the buttons once the button is Publish again, and reads it out once', async () => {
    const published = signal<PublishedNote | undefined>({
      commit: 'abcdef012345',
      at: new Date(2026, 11, 6, 17, 40, 9).toISOString(),
    });
    const { root } = attachedApp({
      workflow: { ...workflowWith({ publish: 'idle' }), published },
    });
    const line = () => must(root.querySelector<HTMLElement>('.action-line'));
    expect(line().textContent).toBe('Published at 17:40.');
    expect(line().getAttribute('aria-live')).toBe('polite');
    const note = published.peek();
    await act(() => {
      published.value = undefined;
    });
    expect(line().className).toContain('visually-hidden');
    await act(() => {
      published.value = note;
    });
    expect(line().textContent).toBe('Published at 17:40.');
    expect(line().getAttribute('aria-live')).toBe('off');
  });

  it('keeps a publish error in the strip, and the line under the buttons says nothing', () => {
    const { root } = attachedApp({
      workflow: {
        ...workflowWith({ publish: 'error' }),
        messages: signal([
          { level: 'error' as const, text: 'The publish failed.' },
        ]),
      },
    });
    expect(
      root.querySelector('.bar-messages [role="alert"]')?.textContent,
    ).toBe('The publish failed.');
    expect(root.querySelector('.action-line')?.className).toContain(
      'visually-hidden',
    );
  });

  it('notes a document opened from the page list', () => {
    const { root, shell } = attachedApp({
      view: { ...EMPTY, documents: ['blog/a'] },
    });
    must(root.querySelector<HTMLButtonElement>('aside li button')).click();
    expect(shell.noteOpened).toHaveBeenCalledWith('blog/a');
  });

  it('ignores a discard while a save is busy', async () => {
    const drafts = {
      dirtyKeysChanged: () => signal(['blog/a']),
      entry: () => undefined,
      discard: vi.fn(),
    };
    const { root } = attachedApp({
      view: { ...EMPTY, documents: ['blog/a'] },
      workflow: workflowWith({ busy: true }),
      drafts,
    });
    await discardFromDrawer(root, 'blog/a');
    expect(drafts.discard).not.toHaveBeenCalled();
  });

  it('discards a draft without a conflict at once, and a conflicted draft once its conflict is resolved', async () => {
    const drafts = {
      dirtyKeysChanged: () => signal(['blog/a']),
      entry: () => undefined,
      discard: vi.fn(),
    };
    const { root, shell } = attachedApp({
      view: { ...EMPTY, documents: ['blog/a'] },
      workflow: workflowWith(),
      drafts,
    });
    await discardFromDrawer(root, 'blog/a');
    expect(drafts.discard).toHaveBeenCalledWith('blog/a');
    expect(shell.draftDiscarded).toHaveBeenCalledWith('blog/a');
  });

  it('reports a conflicted draft discarded only when the conflict is gone', async () => {
    const drafts = {
      dirtyKeysChanged: () => signal(['blog/a']),
      entry: () => undefined,
      discard: vi.fn(),
    };
    const resolved = workflowWith({ conflicts: ['blog/a'] });
    const { root, shell } = attachedApp({
      view: { ...EMPTY, documents: ['blog/a'] },
      workflow: resolved,
      drafts,
    });
    await discardFromDrawer(root, 'blog/a');
    await settle();
    expect(resolved.resolve).toHaveBeenCalledWith('blog/a', 'drop');
    expect(shell.draftDiscarded).toHaveBeenCalledWith('blog/a');
    expect(drafts.discard).not.toHaveBeenCalled();
  });

  it('does not report a conflicted draft discarded while its conflict stays', async () => {
    const drafts = {
      dirtyKeysChanged: () => signal(['blog/a']),
      entry: () => undefined,
      discard: vi.fn(),
    };
    const kept = workflowWith({
      conflicts: ['blog/a'],
      resolve: vi.fn(async () => undefined),
    });
    const { root, shell } = attachedApp({
      view: { ...EMPTY, documents: ['blog/a'] },
      workflow: kept,
      drafts,
    });
    await discardFromDrawer(root, 'blog/a');
    await settle();
    expect(kept.resolve).toHaveBeenCalledWith('blog/a', 'drop');
    expect(shell.draftDiscarded).not.toHaveBeenCalled();
  });

  it('treats a draft as conflicted when any conflict names it, and resolves it', async () => {
    const drafts = {
      dirtyKeysChanged: () => signal(['blog/a']),
      entry: () => undefined,
      discard: vi.fn(),
    };
    const both = workflowWith({ conflicts: ['blog/b', 'blog/a'] });
    const { root, shell } = attachedApp({
      view: { ...EMPTY, documents: ['blog/a'] },
      workflow: both,
      drafts,
    });
    await discardFromDrawer(root, 'blog/a');
    await settle();
    // The conflict of blog/b stays, but the draft's own conflict is gone: the draft is reported discarded.
    expect(shell.draftDiscarded).toHaveBeenCalledWith('blog/a');
    await settle();
    expect(both.resolve).toHaveBeenCalledWith('blog/a', 'drop');
  });

  it('does not treat a draft as conflicted when a conflict names another document', async () => {
    const drafts = {
      dirtyKeysChanged: () => signal(['blog/a']),
      entry: () => undefined,
      discard: vi.fn(),
    };
    const other = workflowWith({ conflicts: ['blog/b'] });
    const { root, shell } = attachedApp({
      view: { ...EMPTY, documents: ['blog/a'] },
      workflow: other,
      drafts,
    });
    await discardFromDrawer(root, 'blog/a');
    expect(other.resolve).not.toHaveBeenCalled();
    expect(shell.draftDiscarded).toHaveBeenCalledWith('blog/a');
  });
});

describe('App: the cover of a page the changes remove', () => {
  afterEach(() => {
    document.body.replaceChildren();
  });

  /** A removed page whose last render read `blog/a`, the document the tests open. */
  const MISSING: ShellView = {
    ...EMPTY,
    pageMissing: true,
    pageReads: ['blog/a'],
  };

  /** A session with `blog/a` open, whose changes are `dirty` or not. */
  function openWith(dirty: boolean) {
    const open: OpenDocument = {
      key: 'blog/a',
      generation: 1,
      format: 'json',
      tree: { fields: [] },
    };
    return { ...sessionStub(open), dirty: signal(dirty) };
  }

  function coverOf(root: HTMLElement): HTMLElement {
    return must(root.querySelector<HTMLElement>('.preview-cover'));
  }

  function coverButtonsOf(cover: HTMLElement): (string | null)[] {
    return [...cover.querySelectorAll('button')].map(
      (button) => button.textContent,
    );
  }

  function coverTextsOf(cover: HTMLElement): (string | null)[] {
    return [...cover.querySelectorAll('p')].map((item) => item.textContent);
  }

  function coverButton(root: HTMLElement, text: string): HTMLButtonElement {
    return must(
      [...coverOf(root).querySelectorAll('button')].find(
        (button) => button.textContent === text,
      ),
    );
  }

  it('offers Discard changes and the way home when the open document has changes that the page reads', () => {
    const { root } = attachedApp({ view: MISSING, session: openWith(true) });
    const cover = coverOf(root);
    expect(coverTextsOf(cover)).toEqual([
      en.pageMissing,
      en.pageMissingDiscard,
    ]);
    expect(coverButtonsOf(cover)).toEqual([en.discardChanges, en.goHomePage]);
  });

  it('offers only the way home, with the help for undoing, when the open document has changes that the page does not read', () => {
    const view: ShellView = {
      ...EMPTY,
      pageMissing: true,
      documents: ['blog/a', 'blog/b'],
      pageReads: ['blog/b'],
    };
    const { root } = attachedApp({ view, session: openWith(true) });
    const cover = coverOf(root);
    expect(coverTextsOf(cover)).toEqual([en.pageMissing, en.pageMissingUndo]);
    expect(coverButtonsOf(cover)).toEqual([en.goHomePage]);
  });

  it('offers only the way home, with the help for undoing, when the page has not rendered since the editor opened', () => {
    const view: ShellView = {
      ...EMPTY,
      pageMissing: true,
      documents: ['blog/a'],
    };
    const { root } = attachedApp({ view, session: openWith(true) });
    const cover = coverOf(root);
    expect(coverTextsOf(cover)).toEqual([en.pageMissing, en.pageMissingUndo]);
    expect(coverButtonsOf(cover)).toEqual([en.goHomePage]);
  });

  it('offers only the way home, with the help for undoing, when the open document has no changes', () => {
    const { root } = attachedApp({ view: MISSING, session: openWith(false) });
    const cover = coverOf(root);
    expect(coverTextsOf(cover)).toEqual([en.pageMissing, en.pageMissingUndo]);
    expect(coverButtonsOf(cover)).toEqual([en.goHomePage]);
  });

  it('names no change when nothing is unsaved and nothing waits to be published, and keeps the way home', () => {
    const workflow = {
      ...workflowWith(),
      changes: signal([]),
      changesState: signal('known' as const),
    };
    const { root } = attachedApp({ view: MISSING, workflow });
    const cover = coverOf(root);
    expect(coverTextsOf(cover)).toEqual([en.pageMissingQuiet]);
    expect(coverButtonsOf(cover)).toEqual([en.goHomePage]);
  });

  it('keeps the wording with the change when a saved change waits to be published', () => {
    const workflow = {
      ...workflowWith(),
      changes: signal([
        {
          key: 'blog/b',
          status: 'created' as const,
          baseRevision: null,
          revision: 'rev',
        },
      ]),
      changesState: signal('known' as const),
    };
    const { root } = attachedApp({ view: MISSING, workflow });
    expect(coverTextsOf(coverOf(root))).toEqual([
      en.pageMissing,
      en.pageMissingUndo,
    ]);
  });

  it('offers only the way home, with the help for undoing, when no document is open', () => {
    const { root } = attachedApp({ view: MISSING });
    const cover = coverOf(root);
    expect(coverTextsOf(cover)).toEqual([en.pageMissing, en.pageMissingUndo]);
    expect(coverButtonsOf(cover)).toEqual([en.goHomePage]);
  });

  it('discards the open document when its Discard changes on the cover is pressed', () => {
    const drafts = {
      dirtyKeysChanged: () => signal(['blog/a']),
      entry: () => undefined,
      discard: vi.fn(),
    };
    const { root } = attachedApp({
      view: MISSING,
      session: openWith(true),
      drafts,
    });
    coverButton(root, en.discardChanges).click();
    expect(drafts.discard).toHaveBeenCalledExactlyOnceWith('blog/a');
  });

  it('shows a hidden panel when Discard changes on the cover is pressed, because the Undo is in the panel', async () => {
    const drafts = {
      dirtyKeysChanged: () => signal(['blog/a']),
      entry: () => undefined,
      discard: vi.fn(),
    };
    const onPanelHidden = vi.fn();
    const { root } = attachedApp({
      view: MISSING,
      session: openWith(true),
      drafts,
      panelHidden: true,
      onPanelHidden,
    });
    const main = must(root.querySelector('main'));
    expect(main.getAttribute('data-panel')).toBe('hidden');
    await act(() => coverButton(root, en.discardChanges).click());
    expect(main.hasAttribute('data-panel')).toBe(false);
    expect(onPanelHidden).toHaveBeenCalledExactlyOnceWith(false);
    expect(drafts.discard).toHaveBeenCalledExactlyOnceWith('blog/a');
  });

  it('refuses Discard changes on the cover while a save is busy', () => {
    const drafts = {
      dirtyKeysChanged: () => signal(['blog/a']),
      entry: () => undefined,
      discard: vi.fn(),
    };
    const { root } = attachedApp({
      view: MISSING,
      session: openWith(true),
      workflow: workflowWith({ busy: true }),
      drafts,
    });
    const discard = coverButton(root, en.discardChanges);
    expect(discard.getAttribute('aria-disabled')).toBe('true');
    discard.click();
    expect(drafts.discard).not.toHaveBeenCalled();
  });
});

describe('App: the side panel split', () => {
  afterEach(() => {
    document.body.replaceChildren();
  });

  it('lists the open document in the main list, though the probe does not show it', () => {
    const session = sessionStub({
      key: 'blog/b',
      generation: 1,
      format: 'json',
      tree: { fields: [] },
    });
    const { root } = attachedApp({
      view: { ...EMPTY, path: '/blog', documents: ['blog/a', 'blog/b'] },
      session,
      evidence: shownFieldsOf(
        '/blog',
        {
          'blog/a': { body: [['title']], head: [], allocated: [['title']] },
          'blog/b': { body: [], head: [], allocated: [['title']] },
        },
        true,
      ),
    });
    expect(
      [
        ...root.querySelectorAll(
          'section[aria-labelledby="list-group-this-page"] > ul > li',
        ),
      ].map((item) => item.getAttribute('data-key')),
    ).toStrictEqual(['blog/a', 'blog/b']);
    expect(root.querySelectorAll('aside details')).toHaveLength(0);
  });
});

/** The collections of a schema for the App's `entries`: the fields the side panel reads, by collection name. */
function entriesOf(
  collections: Record<
    string,
    { readonly label?: string; readonly shared?: boolean }
  >,
): NonNullable<AppProps['entries']> {
  return signal(new Map(Object.entries(collections))) as unknown as NonNullable<
    AppProps['entries']
  >;
}

/** The keys of the rows under the side panel's element matching `selector`, in order. */
function rowKeysOf(root: HTMLElement, selector: string): (string | null)[] {
  return [...root.querySelectorAll(`${selector} li[data-key]`)].map((item) =>
    item.getAttribute('data-key'),
  );
}

describe('App: the site schema in the side panel', () => {
  afterEach(() => {
    document.body.replaceChildren();
  });

  it('lists the documents of a collection the settings file shares under the shared group', () => {
    const { root } = attachedApp({
      view: {
        ...EMPTY,
        path: '/blog',
        documents: ['authors/ana', 'blog/a'],
        pageNamed: ['authors/ana', 'blog/a'],
      },
      props: {
        entries: entriesOf({
          authors: { shared: true },
          blog: { shared: false },
        }),
      },
    });
    expect(rowKeysOf(root, '.list-group-shared')).toStrictEqual([
      'authors/ana',
    ]);
    expect(
      rowKeysOf(root, 'section[aria-labelledby="list-group-this-page"]'),
    ).toStrictEqual(['blog/a']);
  });

  it("does not list a document the settings file's pages name for another address as shared by its collection", () => {
    const { root } = attachedApp({
      view: {
        ...EMPTY,
        path: '/blog',
        documents: ['authors/ana', 'blog/a'],
        pageNamed: ['authors/ana', 'blog/a'],
      },
      props: {
        entries: entriesOf({ authors: { shared: true } }),
        pageDocuments: signal(new Map([['/about', 'authors/ana']])),
      },
    });
    expect(root.querySelector('[data-key="authors/ana"]')).toBeNull();
    expect(
      rowKeysOf(root, 'section[aria-labelledby="list-group-this-page"]'),
    ).toStrictEqual(['blog/a']);
  });

  it('gives an address the settings file names no guess from the names: its document is a row of this page', () => {
    const { root } = attachedApp({
      view: {
        ...EMPTY,
        path: '/blog',
        documents: ['pages/about', 'pages/legal'],
        pageNamed: ['pages/about', 'pages/legal'],
      },
      props: {
        fixedPages: signal(['/blog', '/about']),
        permalinks: signal(new Map([['pages', '/{id}']])),
        pageDocuments: signal(new Map([['/about', 'pages/legal']])),
      },
    });
    expect(
      rowKeysOf(root, 'section[aria-labelledby="list-group-this-page"]'),
    ).toStrictEqual(['pages/about']);
    expect(root.querySelector('[data-key="pages/legal"]')).toBeNull();
  });

  it('lists a guessed document of a collection the site shares as shared, when the probe has not answered', () => {
    const { root } = attachedApp({
      view: {
        ...EMPTY,
        path: '/blog',
        documents: ['settings/contact', 'blog/a'],
        pageNamed: ['settings/contact', 'blog/a'],
      },
      props: {
        entries: entriesOf({ settings: { shared: true } }),
        fixedPages: signal(['/blog', '/contact']),
        permalinks: signal(new Map([['settings', '/{id}']])),
      },
    });
    expect(rowKeysOf(root, '.list-group-shared')).toStrictEqual([
      'settings/contact',
    ]);
  });

  it.each([
    [
      'the label the schema gives it',
      { journal: { label: 'Articles' } },
      'Articles (13)',
    ],
    ['its readable name, with no label', {}, 'Journal (13)'],
  ])('names the line of 13 entries by %s', (_name, collections, text) => {
    const keys = Array.from(
      { length: 13 },
      (_, index) => `journal/entry-${index}`,
    );
    const { root } = attachedApp({
      view: { ...EMPTY, path: '/blog', documents: keys, pageNamed: keys },
      props: { entries: entriesOf(collections) },
    });
    expect(
      [...root.querySelectorAll('.collection-line button')].map(
        (button) => button.textContent,
      ),
    ).toStrictEqual([text]);
  });

  it("does not list another fixed page's own document, which the page reads and does not show", () => {
    const { root } = attachedApp({
      view: {
        ...EMPTY,
        path: '/blog',
        documents: ['pages/about'],
        pageReads: ['pages/about'],
      },
      props: {
        fixedPages: signal(['/blog', '/about']),
        permalinks: signal(new Map([['pages', '/{id}']])),
      },
    });
    expect(root.querySelector('[data-key="pages/about"]')).toBeNull();
    expect(root.querySelector('#list-view details')).toBeNull();
  });

  it('draws one line for the collection the page reads without names, until the probe answers', () => {
    const keys = Array.from(
      { length: 13 },
      (_, index) => `journal/entry-${index}`,
    );
    const { root } = attachedApp({
      view: { ...EMPTY, path: '/blog', documents: keys, pageNamed: [] },
      props: { entries: entriesOf({ journal: { label: 'Articles' } }) },
    });
    expect(root.querySelectorAll('li[data-key]')).toHaveLength(0);
    expect(
      [...root.querySelectorAll('.collection-line button')].map(
        (button) => button.textContent,
      ),
    ).toStrictEqual(['Articles (13)']);
  });

  it('opens All site content on the collection of a line, with the search of that tree cleared', async () => {
    const keys = Array.from(
      { length: 13 },
      (_, index) => `journal/entry-${index}`,
    );
    const { root } = attachedApp({
      view: { ...EMPTY, path: '/blog', documents: keys, pageNamed: keys },
      props: {
        entries: entriesOf({ journal: { label: 'Articles' } }),
        contentTree: {
          readSchema: async () => ({
            ok: true,
            body: { collections: [{ name: 'journal' }] },
          }),
          listCollection: async () => listOf(...keys),
        },
      },
    });
    must(root.querySelector<HTMLButtonElement>('#list-tab-all')).click();
    await settle();
    const search = must(
      root.querySelector<HTMLInputElement>('input[type="search"]'),
    );
    search.value = 'no document has this text';
    search.dispatchEvent(new Event('input', { bubbles: true }));
    await settle();
    must(root.querySelector<HTMLButtonElement>('#list-tab-page')).click();
    await settle();
    must(
      root.querySelector<HTMLButtonElement>('.collection-line button'),
    ).click();
    await settle();
    expect(
      must(root.querySelector<HTMLButtonElement>('#list-tab-all')).getAttribute(
        'aria-selected',
      ),
    ).toBe('true');
    expect(search.value).toBe('');
    expect(
      root.querySelector('[data-tree-id="document:journal/entry-0"]'),
    ).not.toBeNull();

    // A repeat click on the line reveals the collection again, with the search cleared again.
    search.value = 'typed again';
    search.dispatchEvent(new Event('input', { bubbles: true }));
    await settle();
    must(root.querySelector<HTMLButtonElement>('#list-tab-page')).click();
    await settle();
    must(
      root.querySelector<HTMLButtonElement>('.collection-line button'),
    ).click();
    await settle();
    expect(search.value).toBe('');
  });
});

describe('App: the side panel has no note above its list', () => {
  afterEach(() => {
    document.body.replaceChildren();
  });

  it('shows no note when the page reads no documents, from the first render on', async () => {
    const { root } = attachedApp();
    expect(notesOf(root)).toStrictEqual([]);
    await settle();
    expect(notesOf(root)).toStrictEqual([]);
  });

  it('shows no note when the render reports a collection read whole', async () => {
    const { root } = attachedApp({
      view: {
        ...EMPTY,
        documents: ['blog/a', 'blog/b', 'news/x'],
        collections: ['blog'],
      },
    });
    await settle();
    expect(notesOf(root)).toStrictEqual([]);
  });
});

describe('App', () => {
  it('hides the persistence warning and missing section when storage is kept and no drafts are missing', () => {
    const { shell } = shellWith(EMPTY);
    const restoration = {
      ready: signal(true),
      pending: signal(false),
      errors: signal([]),
      missing: signal([]),
      restore: vi.fn(async () => undefined),
      discard: vi.fn(),
    };
    const root = document.createElement('div');
    render(
      <App
        shell={shell}
        session={sessionStub()}
        services={servicesStub()}
        restoration={restoration}
        persistence={signal('kept')}
        siteName={signal('site')}
        strings={en}
      />,
      root,
    );
    expect(root.textContent).not.toContain(en.draftsNotKept);
    expect(root.textContent).not.toContain(en.missingDrafts);
    expect(root.textContent).not.toContain(en.retryDrafts);
  });
  it('shows restore errors by document and retries, but blocks opening while restoration is pending', () => {
    const { shell } = shellWith({ ...EMPTY, documents: ['blog/a'] });
    const session = sessionStub();
    const restore = vi.fn(async () => undefined);
    const restoration = {
      ready: signal(false),
      pending: signal(false),
      errors: signal([
        { level: 'error' as const, text: 'offline', field: 'blog/b' },
      ]),
      missing: signal([]),
      restore,
      discard: vi.fn(),
    };
    const root = document.createElement('div');
    render(
      <App
        shell={shell}
        session={session}
        services={servicesStub()}
        restoration={restoration}
        siteName={signal('site')}
        strings={en}
      />,
      root,
    );
    expect(root.querySelector('[role="alert"]')?.textContent).toBe(
      'blog/b: offline',
    );
    [...root.querySelectorAll('button')]
      .find((button) => button.textContent === en.retryDrafts)
      ?.click();
    expect(restore).toHaveBeenCalledOnce();
    root.querySelector<HTMLButtonElement>('aside li button')?.click();
    expect(session.open).not.toHaveBeenCalled();
  });
  it('shows the restored-draft warning on the open form', () => {
    const { shell } = shellWith(EMPTY);
    const session: DocumentSession = {
      ...sessionStub(),
      current: signal<OpenDocument | undefined>({
        key: 'a',
        generation: 1,
        format: 'json',
        tree: { fields: [] },
        restoredChanged: true,
      }),
    };
    const root = document.createElement('div');
    render(
      <App
        shell={shell}
        session={session}
        services={servicesStub()}
        siteName={signal('site')}
        strings={en}
      />,
      root,
    );
    expect(root.querySelector('section.form [role="alert"]')?.textContent).toBe(
      en.draftChanged,
    );
  });
  it('offers recovery for a missing draft and removes it only on discard', () => {
    const { shell } = shellWith(EMPTY);
    const discard = vi.fn();
    const restoration = {
      ready: signal(true),
      pending: signal(false),
      errors: signal([]),
      missing: signal([
        { documentKey: 'gone/a', baseRevision: 'r', value: { title: 'kept' } },
      ]),
      restore: vi.fn(async () => undefined),
      discard,
    };
    const root = document.createElement('div');
    render(
      <App
        shell={shell}
        session={sessionStub()}
        services={servicesStub()}
        restoration={restoration}
        siteName={signal('site')}
        strings={en}
      />,
      root,
    );
    expect(root.querySelector('textarea')?.value).toBe(
      '{\n  "title": "kept"\n}',
    );
    expect(
      [...root.querySelectorAll('button')].map((button) => button.textContent),
    ).toEqual([
      en.copyDraft,
      en.discardDraft,
      // The page picker.
      en.breadcrumbPage,
      en.hidePanel,
      en.previewFit,
      en.previousPage,
      en.reloadPreview,
    ]);
    const button = [...root.querySelectorAll('button')].find(
      (item) => item.textContent === en.discardDraft,
    );
    button?.click();
    expect(discard).toHaveBeenCalledExactlyOnceWith('gone/a');
  });
  it('copies a missing draft as JSON', () => {
    const descriptor = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
    const writeText = vi.fn(async () => undefined);
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    });
    try {
      const { shell } = shellWith(EMPTY);
      const restoration = {
        ready: signal(true),
        pending: signal(false),
        errors: signal([]),
        missing: signal([
          { documentKey: 'gone/a', baseRevision: 'r', value: { text: 'mine' } },
        ]),
        restore: vi.fn(async () => undefined),
        discard: vi.fn(),
      };
      const root = document.createElement('div');
      render(
        <App
          shell={shell}
          session={sessionStub()}
          services={servicesStub()}
          restoration={restoration}
          siteName={signal('site')}
          strings={en}
        />,
        root,
      );
      [...root.querySelectorAll('button')]
        .find((item) => item.textContent === en.copyDraft)
        ?.click();
      expect(writeText).toHaveBeenCalledExactlyOnceWith(
        '{\n  "text": "mine"\n}',
      );
    } finally {
      if (descriptor === undefined)
        Reflect.deleteProperty(navigator, 'clipboard');
      else Object.defineProperty(navigator, 'clipboard', descriptor);
    }
  });
  it('copies nothing and raises no error when the page has no clipboard', () => {
    const descriptor = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: undefined,
    });
    const errors: unknown[] = [];
    const onError = (event: ErrorEvent) => {
      errors.push(event.error);
    };
    window.addEventListener('error', onError);
    try {
      const { shell } = shellWith(EMPTY);
      const restoration = {
        ready: signal(true),
        pending: signal(false),
        errors: signal([]),
        missing: signal([
          { documentKey: 'gone/a', baseRevision: 'r', value: { text: 'mine' } },
        ]),
        restore: vi.fn(async () => undefined),
        discard: vi.fn(),
      };
      const root = document.createElement('div');
      render(
        <App
          shell={shell}
          session={sessionStub()}
          services={servicesStub()}
          restoration={restoration}
          siteName={signal('site')}
          strings={en}
        />,
        root,
      );
      [...root.querySelectorAll('button')]
        .find((item) => item.textContent === en.copyDraft)
        ?.click();
      expect(errors).toEqual([]);
    } finally {
      window.removeEventListener('error', onError);
      if (descriptor === undefined)
        Reflect.deleteProperty(navigator, 'clipboard');
      else Object.defineProperty(navigator, 'clipboard', descriptor);
    }
  });
  it('shows storage failure, names each document error, and uses translated change states', async () => {
    const persister = createDraftPersister('site', { storage: null });
    persister.schedule('a', { baseRevision: 'r', value: 1 });
    persister.flush();
    const { shell } = shellWith(EMPTY);
    const base = createSaveWorkflow({
      fetchImpl: async () => Response.json({}),
      store: createDraftStore(),
      ready: signal(true),
      persist: vi.fn(),
      refresh: vi.fn(async () => undefined),
    });
    const workflow = {
      ...base,
      messages: signal([
        { level: 'error' as const, text: 'title: Required', field: 'blog/a' },
        { level: 'error' as const, text: 'title: Required', field: 'blog/b' },
        { level: 'ok' as const, text: 'Saved.' },
      ]),
      changes: signal([
        {
          key: 'blog/a',
          status: 'created' as const,
          baseRevision: null,
          revision: 'rev',
        },
      ]),
      changesState: signal('known' as const),
    };
    const root = document.createElement('div');
    render(
      <App
        shell={shell}
        session={sessionStub()}
        services={servicesStub()}
        workflow={workflow}
        persistence={persister.status}
        siteName={signal('site')}
        strings={{
          ...en,
          changeStates: { created: 'uno', modified: 'dos', deleted: 'tres' },
        }}
      />,
      root,
    );
    expect(
      [...root.querySelectorAll('[role="alert"]')].map((p) => p.textContent),
    ).toEqual([en.draftsNotKept, 'A: title: Required', 'B: title: Required']);
    expect(
      root.querySelector('.bar-messages [role="status"]')?.textContent,
    ).toBe('Saved.');
    const drawer = await openDrawer(root, 'saved');
    expect(drawer.querySelector('li .drawer-open')?.textContent).toBe('blog/a');
    expect(drawer.querySelector('li .drawer-tag')?.textContent).toBe('uno');
    persister.dispose();
  });

  it('wires save, publish and both conflict buttons with the document key', () => {
    const { shell } = shellWith(EMPTY);
    const base = createSaveWorkflow({
      fetchImpl: async () => Response.json({}),
      store: createDraftStore(),
      ready: signal(true),
      persist: vi.fn(),
      refresh: vi.fn(async () => undefined),
    });
    const save = vi.fn(async () => undefined);
    const publish = vi.fn(async () => undefined);
    const resolve = vi.fn(async () => undefined);
    const workflow = {
      ...base,
      save,
      publish,
      resolve,
      canSave: signal(true),
      canPublish: signal(true),
      conflicts: signal([{ key: 'blog/a', revision: 'r', value: {} }]),
    };
    const root = document.createElement('div');
    render(
      <App
        shell={shell}
        session={sessionStub()}
        services={servicesStub()}
        workflow={workflow}
        siteName={signal('site')}
        strings={en}
      />,
      root,
    );
    const buttons = [
      ...root.querySelectorAll<HTMLButtonElement>(
        'section[aria-label="Save and publish"] button',
      ),
      ...root.querySelectorAll<HTMLButtonElement>(
        '.pane-scroll > .conflict button',
      ),
    ];
    // Save, Publish and the two conflict choices.
    expect(buttons.map(blocked)).toEqual([false, false, false, false]);
    for (const button of buttons) button.click();
    expect(save).toHaveBeenCalledOnce();
    expect(publish).toHaveBeenCalledOnce();
    expect(resolve.mock.calls).toEqual([
      ['blog/a', 'keep'],
      ['blog/a', 'discard'],
    ]);
  });
  it('says what the other side holds under each field, and no line under a list', async () => {
    const { shell } = shellWith(EMPTY);
    const tree = fieldTree({
      document: { format: 'json' },
      entry: {
        schema: {
          type: 'object',
          properties: {
            a: { type: 'string' },
            b: { type: 'string', cms: 'reference', collection: 'authors' },
            c: { type: 'string', cms: 'reference', collection: 'authors' },
            d: { type: 'array', items: { type: 'string' } },
          },
        },
      },
      value: {},
    });
    const saved = { a: '', b: 'ada', c: 'gone', d: [] };
    const fields = ['a', 'b', 'c', 'd'].map((key) =>
      conflictFieldOf(tree, 'json', saved, [key]),
    );
    const workflow = workflowWith();
    // The second was deleted elsewhere: it is named too, while its name is still known.
    workflow.conflicts.value = [
      { key: 'blog/a', revision: 'r', value: {}, fields },
      { key: 'authors/ada', revision: null },
    ] as unknown as typeof workflow.conflicts.value;
    const ensure = vi.fn();
    const root = document.createElement('div');
    render(
      <App
        shell={shell}
        session={sessionStub()}
        services={servicesStub()}
        workflow={workflow}
        names={{
          nameOf: (key) => (key === 'authors/ada' ? 'Ada Byron' : undefined),
          itemOf: () => undefined,
          ensure,
          refresh: vi.fn(),
          list: async () => listOf('blog/a'),
          known: async () => [],
          reload: async () => listOf('blog/a'),
        }}
        siteName={signal('site')}
        strings={en}
      />,
      root,
    );
    await settle();
    expect(
      [...root.querySelectorAll('.conflict li')].map(
        (item) => item.querySelector('p')?.textContent,
      ),
    ).toStrictEqual([
      en.otherVersion(en.emptyValue),
      en.otherVersion('Ada Byron'),
      en.otherVersion('gone'),
      undefined,
    ]);
    expect(
      root.querySelectorAll('.conflict p[role="alert"]')[1]?.textContent,
    ).toBe(`Ada Byron: ${en.draftChanged}`);
    expect(ensure).toHaveBeenCalledWith(['authors/gone']);
    render(null, root);
  });

  it('disables save, publish and conflict choices when the workflow cannot run', () => {
    const { shell } = shellWith(EMPTY);
    const base = createSaveWorkflow({
      fetchImpl: async () => Response.json({}),
      store: createDraftStore(),
      ready: signal(false),
      persist: vi.fn(),
      refresh: vi.fn(async () => undefined),
    });
    const workflow = {
      ...base,
      busy: signal(true),
      canSave: signal(false),
      canPublish: signal(false),
      conflicts: signal([{ key: 'a', revision: 'r', value: 1 }]),
    };
    const root = document.createElement('div');
    render(
      <App
        shell={shell}
        session={sessionStub()}
        services={servicesStub()}
        workflow={workflow}
        siteName={signal('site')}
        strings={en}
      />,
      root,
    );
    expect(
      [
        ...root.querySelectorAll<HTMLButtonElement>(
          'section[aria-label="Save and publish"] button',
        ),
        ...root.querySelectorAll<HTMLButtonElement>(
          '.pane-scroll > .conflict button',
        ),
      ].map(blocked),
    ).toEqual([true, true, true, true]);
  });
  it.each<[ActionPhase, string]>([
    ['idle', en.save],
    ['running', en.saving],
    ['done', en.saved],
    ['error', en.save],
  ])('labels Save in the %s phase as %s', (phase, text) => {
    expect(actionsOf({ save: phase }).save?.textContent).toBe(text);
  });
  it.each<[ActionPhase, string]>([
    ['idle', en.publish],
    ['running', en.publishing],
    ['done', en.published],
    ['error', en.publish],
  ])('labels Publish in the %s phase as %s', (phase, text) => {
    expect(actionsOf({ publish: phase }).publish?.textContent).toBe(text);
  });
  it('marks a busy Save with a decorative mark and aria-busy, and keeps it focusable', () => {
    const { save, publish } = actionsOf({ save: 'running' });
    expect(
      save?.querySelector('.progress-mark')?.getAttribute('aria-hidden'),
    ).toBe('true');
    expect(save?.getAttribute('aria-busy')).toBe('true');
    expect(save?.getAttribute('aria-disabled')).toBe('true');
    expect(save?.disabled).toBe(false);
    expect(publish?.querySelector('.progress-mark')).toBeNull();
    expect(publish?.hasAttribute('aria-busy')).toBe(false);
  });
  it.each<[ActionPhase, boolean, string | undefined]>([
    ['idle', false, undefined],
    ['idle', true, undefined],
    ['running', false, ''],
    ['running', true, en.saveWaitsForPreview],
  ])(
    'says in the status bar that a save %s, waiting %s, waits: %s',
    (save, waits, text) => {
      expect(actionsOf({ save, waits }).waitLine).toBe(text);
    },
  );
  it.each<[ActionPhase, ActionPhase, boolean, boolean, string, boolean]>([
    // The save phase, the publish phase, whether a save's build is still running, whether a build runs now.
    ['idle', 'idle', false, false, '', false],
    ['running', 'idle', false, false, en.savingLine, false],
    ['done', 'idle', false, false, en.savedLine, false],
    ['done', 'idle', true, true, en.savedUpdatingLine, true],
    ['idle', 'running', false, false, en.publishingLine, true],
    ['idle', 'running', false, true, en.waitingForPreview, true],
    ['idle', 'running', true, false, en.waitingForPreview, true],
  ])(
    'has one live line for save %s, publish %s, updating %s, building %s: %s',
    (save, publish, updating, building, text, shown) => {
      const { live } = actionsOf({ save, publish }, { updating, building });
      expect(live).toHaveLength(1);
      expect(live[0]?.textContent).toBe(text);
      expect(live[0]?.className).toBe(
        shown ? 'action-line' : 'action-line visually-hidden',
      );
    },
  );
  it('ends the confirmation timers when the App is torn down', async () => {
    const timers: { stopped: boolean }[] = [];
    const { shell } = shellWith(EMPTY);
    const fetchImpl = vi.fn<FetchLike>(async (_url, init) =>
      init === undefined
        ? Response.json({ documents: [], createdRecords: [], fileErrors: [] })
        : Response.json({
            commit: 'abcdef012345',
            overwritten: [],
            renamed: [],
          }),
    );
    const workflow = createSaveWorkflow({
      fetchImpl,
      store: createDraftStore(),
      ready: signal(true),
      persist: vi.fn(),
      refresh: vi.fn(async () => undefined),
      schedule: (_run, _ms) => {
        const timer = { stopped: false };
        timers.push(timer);
        return () => {
          timer.stopped = true;
        };
      },
    });
    await workflow.publish();
    expect(workflow.publishState.value).toBe('done');
    const root = document.createElement('div');
    await act(async () => {
      render(
        <App
          shell={shell}
          session={sessionStub()}
          services={servicesStub()}
          workflow={workflow}
          siteName={signal('site')}
          strings={en}
        />,
        root,
      );
    });
    await act(async () => {
      render(null, root);
    });
    expect(timers.map((timer) => timer.stopped)).toStrictEqual([true]);
    expect(workflow.publishState.value).toBe('idle');
  });
  it('puts the save bar last in the panel, the messages and the chip above its buttons, and the conflicts at the top of the scroll area', () => {
    const { shell } = shellWith(EMPTY);
    const base = createSaveWorkflow({
      fetchImpl: async () => Response.json({}),
      store: createDraftStore(),
      ready: signal(true),
      persist: vi.fn(),
      refresh: vi.fn(async () => undefined),
    });
    const workflow = {
      ...base,
      messages: signal([{ level: 'error' as const, text: 'Not saved' }]),
      changes: signal<readonly ChangedDocument[]>([
        {
          key: 'blog/a',
          status: 'modified',
          baseRevision: 'r',
          revision: 'rev',
        },
      ]),
      changesState: signal('known' as const),
      conflicts: signal([{ key: 'blog/a', revision: 'r', value: {} }]),
    };
    const root = document.createElement('div');
    render(
      <App
        shell={shell}
        session={sessionStub()}
        services={servicesStub()}
        workflow={workflow}
        siteName={signal('site')}
        version="1.2.3"
        strings={en}
      />,
      root,
    );
    const pane = root.querySelector('.editor-pane');
    const bar = root.querySelector('section[aria-label="Save and publish"]');
    expect(pane?.lastElementChild).toBe(bar);
    expect(bar?.className).toBe('save-bar');
    expect(
      [...(bar?.children ?? [])].map((child) => child.className),
    ).toStrictEqual(['drawers', 'bar-messages', 'bar-body']);
    expect(
      [...(bar?.querySelector('.bar-body')?.children ?? [])].map(
        (child) => child.className,
      ),
    ).toStrictEqual(['save-actions', 'bar-reasons']);
    expect(
      [...(bar?.querySelector('.bar-reasons')?.children ?? [])].map(
        (child) => child.className,
      ),
    ).toStrictEqual(['action-line visually-hidden']);
    expect(bar?.querySelector('.bar-messages')?.textContent).toBe('Not saved');
    expect(
      bar?.querySelector('.drawer-saved .drawer-heading')?.textContent,
    ).toBe('Saved, not published (1)');
    const scroll = root.querySelector('.pane-scroll');
    expect(scroll?.parentElement).toBe(pane);
    expect(scroll?.children[0]?.tagName).toBe('HEADER');
    expect(scroll?.children[1]?.className).toBe('conflict');
    expect(bar?.querySelector('.conflict')).toBeNull();
    expect(root.querySelector('footer .product-line')?.textContent).toBe(
      'AnangkeCMS 1.2.3',
    );
  });

  it('brings a conflict notice into view once, when it arrives, and not again on a later render', async () => {
    const { shell } = shellWith(EMPTY);
    const workflow = {
      ...workflowWith(),
      messages: signal([{ level: 'ok' as const, text: 'Saved.' }]),
    };
    // happy-dom has no layout: the spy records which element is asked to scroll, and how.
    const scrollIntoView = vi.spyOn(Element.prototype, 'scrollIntoView');
    onTestFinished(() => scrollIntoView.mockRestore());
    const root = document.createElement('div');
    const renderApp = () =>
      render(
        <App
          shell={shell}
          session={sessionStub()}
          services={servicesStub()}
          workflow={workflow}
          siteName={signal('site')}
          strings={en}
        />,
        root,
      );
    await act(async () => {
      renderApp();
    });
    expect(scrollIntoView).not.toHaveBeenCalled();
    await act(async () => {
      workflow.conflicts.value = [{ key: 'blog/a', revision: 'r', value: {} }];
    });
    const notice = root.querySelector('.pane-scroll > .conflict');
    expect(scrollIntoView).toHaveBeenCalledOnce();
    expect(scrollIntoView.mock.contexts).toStrictEqual([notice]);
    expect(scrollIntoView).toHaveBeenCalledWith({ block: 'nearest' });
    // Another change of the workflow, and a render of the same tree, draw the notice again without a new arrival.
    await act(async () => {
      workflow.messages.value = [
        { level: 'ok' as const, text: 'Saved again.' },
      ];
    });
    await act(async () => {
      renderApp();
    });
    expect(root.querySelector('.pane-scroll > .conflict')).toBe(notice);
    expect(scrollIntoView).toHaveBeenCalledOnce();
  });

  it('shows two quiet lines and no messages in the bar while nothing is known to be saved and nothing is said', () => {
    const { shell } = shellWith(EMPTY);
    const workflow = createSaveWorkflow({
      fetchImpl: async () => Response.json({}),
      store: createDraftStore(),
      ready: signal(true),
      persist: vi.fn(),
      refresh: vi.fn(async () => undefined),
    });
    const root = document.createElement('div');
    render(
      <App
        shell={shell}
        session={sessionStub()}
        services={servicesStub()}
        workflow={workflow}
        siteName={signal('site')}
        strings={en}
      />,
      root,
    );
    const bar = root.querySelector('section[aria-label="Save and publish"]');
    expect(
      [...(bar?.querySelectorAll('.drawer-heading') ?? [])].map(
        (line) => line.textContent,
      ),
    ).toStrictEqual([en.noUnsaved, en.lookingForSaved]);
    expect(bar?.querySelectorAll('.drawers button')).toHaveLength(0);
    expect(bar?.querySelector('.bar-messages')).toBeNull();
  });

  it('takes save controls and the draft warning from the strings supplied to it', () => {
    const { shell } = shellWith(EMPTY);
    const workflow = createSaveWorkflow({
      fetchImpl: async () => Response.json({}),
      store: createDraftStore(),
      ready: signal(true),
      persist: vi.fn(),
      refresh: vi.fn(async () => undefined),
    });
    workflow.addConflict({ key: 'blog/a', revision: 'r', value: {} });
    const root = document.createElement('div');
    render(
      <App
        shell={shell}
        session={sessionStub()}
        services={servicesStub()}
        workflow={workflow}
        siteName={signal('site')}
        strings={{
          ...en,
          savePublishLabel: 'controls',
          save: 'save-label',
          publish: 'publish-label',
          publishNeedsConflicts: 'reason-label',
          keepMine: 'keep-label',
          discardMine: 'discard-label',
          draftChanged: 'warning-label',
        }}
      />,
      root,
    );
    const controls = root.querySelector(
      'section[aria-label="controls"] > .bar-body',
    );
    expect(controls?.textContent).toBe('save-labelpublish-labelreason-label');
    // The conflict is not in the bar: it sits at the top of the scroll area.
    expect(root.querySelector('.pane-scroll > .conflict')?.textContent).toBe(
      'A: warning-labelkeep-labeldiscard-label',
    );
  });
  it('shows the title, the site name, the side panel, the frame and the status bar', async () => {
    const { root } = await mounted({
      ...EMPTY,
      frameSrc: 'http://preview.localhost/?preview_token=t',
      documents: ['blog/a'],
      status: {
        build: undefined,
        sync: 'Synced 10:05',
        syncDetail: undefined,
        buildsOff: undefined,
        building: false,
      },
    });
    expect(root.querySelector('h1')?.textContent).toBe('Acme');
    expect(
      root.querySelector('h1 .product-mark')?.getAttribute('aria-hidden'),
    ).toBe('true');
    expect(root.querySelector('[data-testid="site-name"]')?.textContent).toBe(
      'Acme',
    );
    expect(root.querySelector('aside')?.getAttribute('aria-label')).toBe(
      'Documents on this page',
    );
    expect(root.querySelector('iframe')?.getAttribute('src')).toBe(
      'http://preview.localhost/?preview_token=t',
    );
    expect(root.querySelector('footer')?.textContent).toContain('Synced 10:05');
  });

  it('opens a document in the form when its button in the side panel is pressed', async () => {
    const { root, session } = await mounted({
      ...EMPTY,
      documents: ['blog/a'],
    });
    root.querySelector<HTMLButtonElement>('li button')?.click();
    expect(session.open).toHaveBeenCalledExactlyOnceWith('blog/a');
  });

  it('lists a dirty document the render did not read in the drawer, and discards its draft from there', async () => {
    const drafts = createDraftStore();
    drafts.open('landing/product', { revision: 'r', value: { title: 'A' } });
    drafts.set('landing/product', ['title'], 'B');
    const { shell } = shellWith(EMPTY);
    const restoration = {
      ready: signal(true),
      pending: signal(false),
      errors: signal([]),
      missing: signal([]),
      restore: vi.fn(async () => undefined),
      discard: vi.fn(),
    };
    const root = document.createElement('div');
    render(
      <App
        shell={shell}
        drafts={drafts}
        restoration={restoration}
        workflow={workflowOver(drafts)}
        session={sessionStub()}
        services={servicesStub()}
        siteName={signal('site')}
        strings={en}
      />,
      root,
    );
    const drawer = await openDrawer(root, 'unsaved');
    expect(drawer.querySelector('li')?.textContent).toBe(
      `landing/product${en.discardDraft}`,
    );
    await discardFromDrawer(root, 'landing/product');
    expect(drafts.dirtyKeys()).toEqual([]);
    expect(restoration.discard).toHaveBeenCalledExactlyOnceWith(
      'landing/product',
    );
    expect(shell.draftsChanged).toHaveBeenCalledOnce();
  });

  it('lists a document that becomes dirty after the first render', async () => {
    const drafts = createDraftStore();
    drafts.open('landing/product', { revision: 'r', value: { title: 'A' } });
    drafts.set('landing/product', ['title'], 'B');
    const { shell } = shellWith(EMPTY);
    const root = document.createElement('div');
    render(
      <App
        shell={shell}
        drafts={drafts}
        workflow={workflowOver(drafts)}
        session={sessionStub()}
        services={servicesStub()}
        siteName={signal('site')}
        strings={en}
      />,
      root,
    );
    drafts.open('blog/a', { revision: 'r', value: { title: 'A' } });
    drafts.set('blog/a', ['title'], 'B');
    await new Promise((resolve) => setTimeout(resolve, 0));
    const drawer = await openDrawer(root, 'unsaved');
    expect(drawer.querySelector('li[data-key="blog/a"]')?.textContent).toBe(
      `blog/a${en.discardDraft}`,
    );
  });

  it('discards a conflicted draft through the save workflow', async () => {
    const drafts = createDraftStore();
    drafts.open('landing/product', { revision: 'r', value: { title: 'A' } });
    drafts.set('landing/product', ['title'], 'B');
    const { shell } = shellWith(EMPTY);
    const restoration = {
      ready: signal(true),
      pending: signal(false),
      errors: signal([]),
      missing: signal([]),
      restore: vi.fn(async () => undefined),
      discard: vi.fn(),
    };
    const base = createSaveWorkflow({
      fetchImpl: async () => Response.json({}),
      store: drafts,
      ready: signal(true),
      persist: vi.fn(),
      refresh: vi.fn(async () => undefined),
    });
    const resolve = vi.fn(async () => undefined);
    const workflow = {
      ...base,
      resolve,
      conflicts: signal([{ key: 'landing/product', revision: 'r', value: {} }]),
    };
    const root = document.createElement('div');
    render(
      <App
        shell={shell}
        drafts={drafts}
        restoration={restoration}
        workflow={workflow}
        session={sessionStub()}
        services={servicesStub()}
        siteName={signal('site')}
        strings={en}
      />,
      root,
    );
    await discardFromDrawer(root, 'landing/product');
    expect(resolve.mock.calls).toEqual([['landing/product', 'drop']]);
    expect(restoration.discard).not.toHaveBeenCalled();
    expect(shell.draftDiscarded).not.toHaveBeenCalled();
  });

  it("clears a conflicted draft's Save marks only once the discard succeeds", async () => {
    const drafts = createDraftStore();
    drafts.open('landing/product', { revision: 'r', value: { title: 'A' } });
    drafts.set('landing/product', ['title'], 'B');
    const { shell } = shellWith(EMPTY);
    const base = createSaveWorkflow({
      fetchImpl: async () => Response.json({}),
      store: drafts,
      ready: signal(true),
      persist: vi.fn(),
      refresh: vi.fn(async () => undefined),
    });
    const conflicts = signal([
      { key: 'landing/product', revision: 'r', value: {} },
    ]);
    const workflow = {
      ...base,
      conflicts,
      resolve: vi.fn(async () => {
        conflicts.value = [];
      }),
    };
    const root = document.createElement('div');
    render(
      <App
        shell={shell}
        drafts={drafts}
        workflow={workflow}
        session={sessionStub()}
        services={servicesStub()}
        siteName={signal('site')}
        strings={en}
      />,
      root,
    );
    await discardFromDrawer(root, 'landing/product');
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(workflow.resolve).toHaveBeenCalledWith('landing/product', 'drop');
    expect(shell.draftDiscarded).toHaveBeenCalledWith('landing/product');
  });

  it('tells the session of a discard, so an upload started before it cannot write back', async () => {
    const drafts = createDraftStore();
    drafts.open('landing/product', { revision: 'r', value: { title: 'A' } });
    drafts.set('landing/product', ['title'], 'B');
    const { shell } = shellWith(EMPTY);
    const discarded = vi.fn();
    const session = { ...sessionStub(), discarded };
    const root = document.createElement('div');
    render(
      <App
        shell={shell}
        drafts={drafts}
        workflow={workflowOver(drafts)}
        session={session}
        services={servicesStub()}
        siteName={signal('site')}
        strings={en}
      />,
      root,
    );
    await discardFromDrawer(root, 'landing/product');
    expect(discarded).toHaveBeenCalledWith('landing/product');
  });

  it('shows its one message alone on another origin, with the CMS address as a link', async () => {
    const happy = window as unknown as {
      happyDOM: { setURL(url: string): void };
    };
    const here = window.location.href;
    happy.happyDOM.setURL('http://localhost:4400/some/path?x=1#y');
    onTestFinished(() => happy.happyDOM.setURL(here));
    const { root } = await mounted({
      ...EMPTY,
      originOnly: true,
      cmsOrigin: 'http://cms.localhost:4400',
      frameText: 'x',
    });
    const alert = root.querySelector('[role="alert"]');
    const link = alert?.querySelector('a');
    expect(link?.getAttribute('href')).toBe(
      'http://cms.localhost:4400/some/path?x=1#y',
    );
    expect(link?.textContent).toBe('http://cms.localhost:4400/');
    expect(alert?.textContent).toBe(
      en.notCmsOrigin('http://cms.localhost:4400/'),
    );
    expect(root.querySelector('iframe')).toBeNull();
    expect(root.querySelector('h1')).toBeNull();
    expect(root.querySelector('button')).toBeNull();
    expect(root.textContent).toBe(
      en.notCmsOrigin('http://cms.localhost:4400/'),
    );
  });

  it.each<[string, string | undefined]>([
    ['missing', undefined],
    ['not a URL', 'not a url'],
    ['javascript', 'javascript:alert(1)'],
    ['data', 'data:text/html,<p>x</p>'],
    ['ftp', 'ftp://cms.localhost:4400'],
  ])(
    'shows the message without a link when the CMS address is %s',
    async (_name, cmsOrigin) => {
      const { root } = await mounted({
        ...EMPTY,
        originOnly: true,
        cmsOrigin,
      });
      expect(root.querySelector('[role="alert"]')?.textContent).toBe(
        en.notCmsOriginNoLink,
      );
      expect(root.querySelector('a')).toBeNull();
    },
  );

  it('shows the message with an https CMS address as a link', async () => {
    const { root } = await mounted({
      ...EMPTY,
      originOnly: true,
      cmsOrigin: 'https://cms.example.com',
    });
    const link = root.querySelector('[role="alert"] a');
    expect(link?.getAttribute('href')).toBe('https://cms.example.com/');
    expect(link?.textContent).toBe('https://cms.example.com/');
  });

  it('follows the shell view when it changes', async () => {
    const { root, state } = await mounted({ ...EMPTY, documents: ['blog/a'] });
    expect(root.querySelectorAll('li')).toHaveLength(1);
    state.value = { ...EMPTY, documents: ['blog/a', 'blog/b'] };
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(root.querySelectorAll('li')).toHaveLength(2);
  });

  it('gives an image path the thumbnail on the origin of the frame, and none without a usable address', async () => {
    const session: DocumentSession = {
      ...sessionStub(),
      current: signal<OpenDocument | undefined>({
        key: 'blog/a',
        generation: 1,
        format: 'json',
        tree: {
          fields: [
            {
              kind: 'image',
              path: 'image',
              key: 'image',
              label: 'Image',
              hidden: false,
            },
          ],
        },
      }),
      value: signal<unknown>({ image: '/images/a.png' }),
    };
    const framed = await mounted(
      { ...EMPTY, frameSrc: 'http://preview.localhost:4401/?preview_token=t' },
      'Acme',
      session,
    );
    expect(
      framed.root.querySelector('img.thumbnail')?.getAttribute('src'),
    ).toBe('http://preview.localhost:4401/images/a.png');
    const notUrl = await mounted(
      { ...EMPTY, frameSrc: 'not a url' },
      'Acme',
      session,
    );
    expect(notUrl.root.querySelector('img.thumbnail')).toBeNull();
    const unframed = await mounted({ ...EMPTY }, 'Acme', session);
    expect(unframed.root.querySelector('img.thumbnail')).toBeNull();
  });

  describe('when the form closes', () => {
    const OPEN: OpenDocument = {
      key: 'blog/a',
      generation: 1,
      format: 'json',
      tree: { fields: [] },
    };

    /** An App on the page, with a session whose close empties the form, as the real one does. */
    function attached() {
      const current = signal<OpenDocument | undefined>(OPEN);
      const session: DocumentSession = {
        ...sessionStub(),
        current,
        close: vi.fn(() => {
          current.value = undefined;
        }),
      };
      const { shell } = shellWith(EMPTY);
      const root = document.createElement('div');
      render(
        <App
          shell={shell}
          session={session}
          services={servicesStub()}
          strings={en}
          siteName={signal('site')}
        />,
        root,
      );
      // Connected for focus, but without the frame: happy-dom cannot load an iframe.
      root.querySelector('iframe')?.remove();
      document.body.append(root);
      return { root, session, current };
    }

    it('moves focus to the list when focus was inside the form', async () => {
      const { root, current } = attached();
      const heading = root.querySelector(
        'section.form [data-document-heading]',
      ) as HTMLElement;
      heading.focus();
      expect(document.activeElement).toBe(heading);
      await act(() => {
        current.value = undefined;
      });
      expect(root.querySelector('section.form h2')).toBeNull();
      expect(document.activeElement).toBe(root.querySelector('#list-view'));
      root.remove();
    });

    it('leaves focus where it is when it was outside the form', async () => {
      const { root, current } = attached();
      const outside = root.querySelector('aside') as HTMLElement;
      const button = document.createElement('button');
      document.body.append(button);
      button.focus();
      await act(() => {
        current.value = undefined;
      });
      expect(document.activeElement).toBe(button);
      expect(document.activeElement).not.toBe(outside);
      button.remove();
      root.remove();
    });
  });
});

/** The schema of the fake server: one `blog` collection of Markdown files, each its own file. */
const BLOG_SCHEMA = {
  collections: [
    {
      name: 'blog',
      loader: { kind: 'glob', pattern: '**/*.md' },
      schema: { type: 'object', properties: { title: { type: 'string' } } },
    },
  ],
};

/** The fake server's documents at the start of a test: one saved post. */
function serverDocs(): Record<
  string,
  { revision: string | null; value: unknown }
> {
  return {
    'blog/a': {
      revision: 'r1',
      value: { data: { title: 'Hello' }, body: 'Text' },
    },
  };
}

function savedAnswer(): Response {
  return Response.json({ revisions: {}, warnings: [], rebuild: false });
}

/** The editor's API: the schema, the documents by key and by collection, and the answer to each save. */
function serverOf(
  docs: Record<string, { revision: string | null; value: unknown }>,
  save: (body: unknown) => Response,
): ReturnType<typeof vi.fn<FetchLike>> {
  return vi.fn<FetchLike>(async (url, init) => {
    if (init !== undefined) return save(JSON.parse(String(init.body)));
    if (url === '/api/schema') return Response.json(BLOG_SCHEMA);
    if (url === '/api/changes')
      return Response.json({
        documents: [],
        createdRecords: [],
        fileErrors: [],
      });
    const query = new URL(url, 'http://cms.test').searchParams;
    const key = query.get('key');
    if (key !== null) {
      const doc = Object.hasOwn(docs, key) ? docs[key] : undefined;
      if (doc === undefined)
        return Response.json(
          { error: 'unknown-document', message: 'Unknown document' },
          { status: 404 },
        );
      return Response.json({
        key,
        format: 'md',
        editable: true,
        revision: doc.revision,
        buildTime: false,
        value: doc.value,
      });
    }
    const prefix = `${query.get('collection') ?? ''}/`;
    return Response.json({
      documents: Object.keys(docs)
        .filter((key) => key.startsWith(prefix))
        .map((key) => ({
          key,
          revision: docs[key]?.revision ?? null,
          format: 'md',
          editable: true,
          buildTime: false,
          title: key,
        })),
    });
  });
}

/** Browser storage for the drafts, in memory. */
function memoryStorage(): DraftStorage {
  const items = new Map<string, string>();
  return {
    get length() {
      return items.size;
    },
    key: (index) => [...items.keys()][index] ?? null,
    getItem: (key) => items.get(key) ?? null,
    setItem: (key, value) => {
      items.set(key, value);
    },
    removeItem: (key) => {
      items.delete(key);
    },
  };
}

interface MountedApp {
  readonly root: HTMLElement;
  readonly session: DocumentSession;
  readonly restoration?: DraftRestoration | undefined;
  /** Writes the drafts waiting for storage now. */
  readonly flush: () => void;
}

/**
 * The App wired as the entry point wires it: one draft store, the save workflow and the document session that share it,
 * draft restoration and persistence when `storage` is given, and the content tree reads the fake server.
 */
function mountedApp(
  fetchImpl: FetchLike,
  options: {
    readonly storage?: DraftStorage;
    readonly view?: ShellView;
    readonly withoutWorkflow?: boolean;
  } = {},
): MountedApp {
  const { shell } = shellWith(options.view ?? EMPTY);
  const drafts = createDraftStore();
  // The entry point always has storage and a restoration, even with no stored draft.
  const storage = options.storage ?? memoryStorage();
  const persister = createDraftPersister('sample-site', { storage });
  const persistDraft = (key: string) => {
    const entry = drafts.entry(key)?.peek();
    if (entry?.dirty) persister.schedule(key, entry);
    else persister.remove(key);
  };
  const restoration = createDraftRestoration({
    fetchImpl,
    store: drafts,
    drafts: readStoredDrafts('sample-site', storage),
    remove: (key) => persister.remove(key),
    changed: () => {
      shell.draftsChanged();
      workflow.changed();
    },
    conflict: () => undefined,
  });
  const workflow = createSaveWorkflow({
    store: drafts,
    ready: signal(true),
    ...(restoration === undefined ? {} : { restored: restoration.ready }),
    fetchImpl,
    persist: persistDraft,
    refresh: shell.refreshOverlay,
    resolved: (key) => session.resolved?.(key),
    discarded: (key) => session.discarded?.(key),
    removed: (key) => session.removed(key),
    treeOf: (key, value) => session.treeOf(key, value),
    joined: (key, revision, saved) => session.joined?.(key, revision, saved),
  });
  const session = createDocumentSession({
    fetchImpl,
    store: drafts,
    changed: () => {
      shell.draftsChanged();
      workflow.changed();
    },
    persistDraft,
    removing: workflow.removing,
  });
  const root = document.createElement('div');
  document.body.append(root);
  render(
    <App
      shell={shell}
      session={session}
      {...(options.withoutWorkflow === true ? {} : { workflow })}
      drafts={drafts}
      {...(restoration === undefined ? {} : { restoration })}
      services={servicesStub()}
      strings={en}
      siteName={signal('sample-site')}
      contentTree={{
        readSchema: () => getSchema(fetchImpl),
        listCollection: (collection) => getCollection(fetchImpl, collection),
      }}
    />,
    root,
  );
  return {
    root,
    session,
    restoration,
    flush: () => persister?.flush(),
  };
}

/** The heading that names the open document, or undefined when no form is open. */
function editingOf(root: HTMLElement): string | undefined {
  return (
    root.querySelector('[data-document-heading]')?.textContent ?? undefined
  );
}

/** The inputs of the open form. */
function formInputs(root: HTMLElement): HTMLInputElement[] {
  return [...root.querySelectorAll<HTMLInputElement>('section.form input')];
}

/** The button whose text is `text`, or undefined. */
function buttonWith(
  root: HTMLElement,
  text: string,
): HTMLButtonElement | undefined {
  return [...root.querySelectorAll<HTMLButtonElement>('button')].find(
    (button) => button.textContent === text,
  );
}

/** Deletes the open document from its form: Delete, then the confirmation. */
async function deleteFromForm(root: HTMLElement): Promise<void> {
  // A refused delete keeps its confirmation on the form: it is then asked for again without the Delete button.
  if (buttonWith(root, en.confirmDeleteAction) === undefined) {
    must(root.querySelector<HTMLButtonElement>('.form-delete button')).click();
    await settle();
  }
  must(buttonWith(root, en.confirmDeleteAction)).click();
  await settle();
}

describe('the new-document paths through the real session and workflow', () => {
  it('says the unsaved changes could not be restored when their read failed', async () => {
    const storage = memoryStorage();
    const server = serverOf(serverDocs(), () => savedAnswer());
    const before = mountedApp(server, { storage });
    await openBlogInTree(before.root);
    must(
      before.root.querySelector<HTMLElement>(
        '[data-tree-id="document:blog/a"]',
      ),
    ).click();
    await settle();
    before.session.write(['data', 'title'], 'Edited');
    before.flush();

    const after = mountedApp(
      async (url, init) =>
        url.startsWith('/api/documents?key=')
          ? new Response('offline', { status: 503 })
          : server(url, init),
      { storage },
    );
    const note = () =>
      after.root.querySelector('#drawer-note-unsaved')?.textContent;
    await after.restoration?.restore();
    await settle();
    expect(note()).toBe(en.unsavedNotRestored);
  });

  it('opens a new draft from the side panel after another document was opened', async () => {
    const app = mountedApp(serverOf(serverDocs(), () => savedAnswer()));
    await openBlogInTree(app.root);
    await createFromTree(app.root, 'New post');
    expect(editingOf(app.root)).toBe('New post');
    must(
      app.root.querySelector<HTMLElement>('[data-tree-id="document:blog/a"]'),
    ).click();
    await settle();
    expect(editingOf(app.root)).toBe('Hello');
    const drawer = await openDrawer(app.root, 'unsaved');
    must(
      drawer.querySelector<HTMLButtonElement>(
        '[data-key="blog/new-post"] button',
      ),
    ).click();
    await settle();
    expect(editingOf(app.root)).toBe('New post');
    expect(formInputs(app.root).map((input) => input.value)).toContain(
      'New post',
    );
  });

  it('offers keep and discard after a delete is answered with a conflict, and a retry after keep sends the current revision', async () => {
    const sent: unknown[] = [];
    const app = mountedApp(
      serverOf(serverDocs(), (body) => {
        sent.push(body);
        return sent.length === 1
          ? Response.json(
              {
                error: 'conflict',
                documents: [
                  {
                    key: 'blog/a',
                    revision: 'r9',
                    value: { data: { title: 'Theirs' }, body: 'Text' },
                  },
                ],
              },
              { status: 409 },
            )
          : savedAnswer();
      }),
    );
    await openBlogInTree(app.root);
    must(
      app.root.querySelector<HTMLElement>('[data-tree-id="document:blog/a"]'),
    ).click();
    await settle();
    // The draft holds another title than the one saved meanwhile, so there is one field to choose between.
    app.session.write(['data', 'title'], 'Mine');
    await settle();
    await deleteFromForm(app.root);
    expect(app.root.querySelector('.conflict p')?.textContent).toBe(
      en.conflictFields('Mine'),
    );
    expect(app.root.querySelector('.conflict li button')).not.toBeNull();
    const line = app.root.querySelector('.conflict li p');
    expect(line?.textContent).toBe(en.otherVersion('Theirs'));
    expect(line?.getAttribute('title')).toBe(en.otherVersion('Theirs'));
    expect(buttonWith(app.root, en.keepMine)).toBeDefined();
    expect(buttonWith(app.root, en.discardMine)).toBeUndefined();
    // Keep mine is tonal (no kind class); Use the others is a text button.
    expect(buttonWith(app.root, en.keepMine)?.className).toBe('');
    expect(buttonWith(app.root, en.useTheirs)?.className).toBe('btn-text');
    must(buttonWith(app.root, en.keepMine)).click();
    await settle();
    await deleteFromForm(app.root);
    expect(sent).toStrictEqual([
      { changes: [{ document: 'blog/a', baseRevision: 'r1', deleted: true }] },
      { changes: [{ document: 'blog/a', baseRevision: 'r9', deleted: true }] },
    ]);
  });

  it('opens a new draft that a reload restored from storage, as an editable document', async () => {
    const storage = memoryStorage();
    const before = mountedApp(
      serverOf(serverDocs(), () => savedAnswer()),
      {
        storage,
      },
    );
    await openBlogInTree(before.root);
    await createFromTree(before.root, 'New post');
    before.session.write(['data', 'title'], 'Edited');
    before.flush();

    const after = mountedApp(
      serverOf(serverDocs(), () => savedAnswer()),
      {
        storage,
      },
    );
    await after.restoration?.restore();
    await settle();
    expect(after.root.textContent).not.toContain(en.missingDrafts);
    const drawer = await openDrawer(after.root, 'unsaved');
    must(
      drawer.querySelector<HTMLButtonElement>(
        '[data-key="blog/new-post"] button',
      ),
    ).click();
    await settle();
    expect(editingOf(after.root)).toBe('Edited');
    expect(formInputs(after.root).map((input) => input.value)).toContain(
      'Edited',
    );
    expect(formInputs(after.root).some((input) => input.disabled)).toBe(false);
  });

  it('closes the form of a document deleted under its draft when its conflict is discarded, and no later edit throws', async () => {
    const app = mountedApp(
      serverOf(serverDocs(), () =>
        Response.json(
          { error: 'conflict', documents: [{ key: 'blog/a', revision: null }] },
          { status: 409 },
        ),
      ),
    );
    await openBlogInTree(app.root);
    must(
      app.root.querySelector<HTMLElement>('[data-tree-id="document:blog/a"]'),
    ).click();
    await settle();
    app.session.write(['data', 'title'], 'Edited');
    must(buttonWith(app.root, en.save)).click();
    await settle();
    must(buttonWith(app.root, en.discardMine)).click();
    await settle();
    expect(editingOf(app.root)).toBeUndefined();
    expect(() => app.session.write(['data', 'title'], 'Later')).not.toThrow();
    expect(app.session.write(['data', 'title'], 'Later')).toBe(false);
  });
});

/** A value the test answers when it chooses: `answer` waits for `resolve`. */
function heldAnswer<T>(): {
  readonly answer: Promise<T>;
  readonly resolve: (value: T) => void;
} {
  let resolve: (value: T) => void = () => undefined;
  const answer = new Promise<T>((done) => {
    resolve = done;
  });
  return { answer, resolve: (value) => resolve(value) };
}

/** Opens the form of a new document from the tree and types its title, without submitting it. */
async function typeNewDocument(
  root: HTMLElement,
  title: string,
): Promise<void> {
  must(buttonWith(root, en.newDocument)).click();
  await settle();
  const input = must(
    root.querySelector<HTMLInputElement>(
      'form.content-create input[type="text"]',
    ),
  );
  input.value = title;
  input.dispatchEvent(new Event('input'));
  await settle();
}

/** Submits the new document's form (its list read starts). */
function submitNewDocument(root: HTMLElement): void {
  must(
    root.querySelector<HTMLFormElement>('form.content-create'),
  ).dispatchEvent(new Event('submit', { cancelable: true }));
}

describe('a new document superseded by another open, through the App', () => {
  /** The fake server, with the next collection read of `blog` held until the test answers it. */
  function holdingNextListOf() {
    const held = heldAnswer<Response>();
    let holdNext = false;
    const base = serverOf(serverDocs(), () => savedAnswer());
    const fetchImpl = vi.fn<FetchLike>(async (url, init) => {
      if (holdNext && init === undefined && url.includes('collection=')) {
        holdNext = false;
        return held.answer;
      }
      return base(url, init);
    });
    return {
      fetchImpl,
      held,
      holdNext: () => {
        holdNext = true;
      },
    };
  }

  it('creates nothing when the list read of a new document answers after another document was opened from the tree', async () => {
    const server = holdingNextListOf();
    const app = mountedApp(server.fetchImpl);
    await openBlogInTree(app.root);
    await typeNewDocument(app.root, 'New post');
    server.holdNext();
    submitNewDocument(app.root);
    await settle();
    must(
      app.root.querySelector<HTMLElement>('[data-tree-id="document:blog/a"]'),
    ).click();
    await settle();
    expect(editingOf(app.root)).toBe('Hello');
    server.held.resolve(Response.json({ documents: [] }));
    await settle();
    expect(editingOf(app.root)).toBe('Hello');
    expect(app.session.current.value?.key).toBe('blog/a');
  });

  it('creates nothing when the list read of a new document answers after another document was opened from the page list', async () => {
    const server = holdingNextListOf();
    const app = mountedApp(server.fetchImpl, {
      view: { ...EMPTY, documents: ['blog/a'] },
    });
    await openBlogInTree(app.root);
    await typeNewDocument(app.root, 'New post');
    server.holdNext();
    submitNewDocument(app.root);
    await settle();
    must(
      app.root.querySelector<HTMLButtonElement>('[data-key="blog/a"] button'),
    ).click();
    await settle();
    expect(editingOf(app.root)).toBe('Hello');
    server.held.resolve(Response.json({ documents: [] }));
    await settle();
    expect(editingOf(app.root)).toBe('Hello');
    expect(app.session.current.value?.key).toBe('blog/a');
  });
});

describe('the name of a new document while its first Save ends', () => {
  it('is the saved one as soon as the draft is saved, before the lists are read again', async () => {
    const held = heldAnswer<Response>();
    let saved = false;
    const base = serverOf(serverDocs(), () => {
      saved = true;
      return Response.json({
        revisions: { 'blog/new-post': 'r1' },
        warnings: [],
        rebuild: false,
      });
    });
    const fetchImpl = vi.fn<FetchLike>(async (url, init) =>
      saved && init === undefined && url === '/api/changes'
        ? held.answer
        : base(url, init),
    );
    const app = mountedApp(fetchImpl);
    await openBlogInTree(app.root);
    await typeNewDocument(app.root, 'New post');
    submitNewDocument(app.root);
    await settle();
    app.session.write(['data', 'title'], 'Summer');
    await settle();
    must(
      app.root.querySelector<HTMLButtonElement>('.save-actions > button'),
    ).click();
    await settle();
    expect(app.root.querySelector('.first-save')).toBeNull();
    expect(app.root.querySelector('[data-document-heading]')?.textContent).toBe(
      'Summer',
    );
    expect(app.root.querySelector('.form-delete button')?.textContent).toBe(
      en.deleteDocument('Summer'),
    );
    held.resolve(
      Response.json({ documents: [], createdRecords: [], fileErrors: [] }),
    );
    await settle();
  });
});

describe('the App without a save workflow, and without a restoration', () => {
  it('unmounts without a save workflow', async () => {
    const app = mountedWithTree(EMPTY);
    // The effects run after a frame: the unmount is after them, so their cleanup is registered.
    await settle();
    // Replacing the root unmounts the App; render(null) keeps it.
    expect(() => render(<div />, app.root)).not.toThrow();
  });

  it('offers no Delete on a form of an App without a save workflow', async () => {
    const app = mountedApp(
      serverOf(serverDocs(), () => savedAnswer()),
      {
        withoutWorkflow: true,
      },
    );
    await openBlogInTree(app.root);
    must(
      app.root.querySelector<HTMLElement>('[data-tree-id="document:blog/a"]'),
    ).click();
    await settle();
    expect(editingOf(app.root)).toBe('Hello');
    expect(app.root.querySelector('.form-delete')).toBeNull();
  });

  it('creates a new document in an App without a draft restoration', async () => {
    const app = mountedWithTree(EMPTY, undefined, true);
    await openBlogInTree(app.root);
    await createFromTree(app.root, 'New post');
    expect(app.session.create).toHaveBeenCalledWith(
      'blog/new-post',
      'New post',
      undefined,
    );
  });
});

describe('App: the reason under a disabled Publish', () => {
  function reasonApp(
    override: { canPublish: boolean; publishBlock: PublishBlock | undefined },
    seed: (store: ReturnType<typeof createDraftStore>) => void = () => {},
    restore?: { pending: boolean; failed: boolean },
  ) {
    const store = createDraftStore();
    seed(store);
    const restoration =
      restore === undefined
        ? undefined
        : {
            ready: signal(false),
            pending: signal(restore.pending),
            errors: signal(
              restore.failed
                ? [
                    {
                      level: 'error' as const,
                      text: en.unsavedNotRestored,
                      field: 'blog/a',
                    },
                  ]
                : [],
            ),
            missing: signal([]),
            restore: vi.fn(async () => undefined),
            discard: vi.fn(),
          };
    const base = createSaveWorkflow({
      fetchImpl: async () => Response.json({}),
      store,
      ready: signal(true),
      persist: vi.fn(),
      refresh: vi.fn(async () => undefined),
    });
    const workflow = {
      ...base,
      canPublish: signal(override.canPublish),
      publishBlock: signal(override.publishBlock),
    };
    const root = document.createElement('div');
    render(
      <App
        shell={shellWith(EMPTY).shell}
        session={sessionStub()}
        services={servicesStub()}
        workflow={workflow}
        drafts={store}
        siteName={signal('site')}
        {...(restoration === undefined ? {} : { restoration })}
        strings={en}
      />,
      root,
    );
    const publish = must(
      [...root.querySelectorAll('button')].find(
        (button) => button.textContent === en.publish,
      ),
    );
    return { root, publish };
  }

  it.each<[PublishBlock, string]>([
    ['restoring', en.publishNeedsRestore],
    ['conflict', en.publishNeedsConflicts],
    ['unsaved', en.publishNeedsSave],
  ])(
    'shows its own line for the cause %s and ties it to the button',
    (block, text) => {
      const { root, publish } = reasonApp({
        canPublish: false,
        publishBlock: block,
      });
      const line = root.querySelector('#publish-reason');
      expect(line?.textContent).toBe(text);
      expect(publish.getAttribute('aria-describedby')).toBe('publish-reason');
      expect(blocked(publish)).toBe(true);
    },
  );

  it('says how to continue when the restore failed and is not running, and keeps the restoring line while it runs', () => {
    const failed = reasonApp(
      { canPublish: false, publishBlock: 'restoring' },
      undefined,
      { pending: false, failed: true },
    );
    expect(failed.root.querySelector('#publish-reason')?.textContent).toBe(
      'To continue, press "Retry loading your unsaved changes" above.',
    );
    expect(failed.root.querySelector('#publish-reason')?.className).toBe(
      'publish-reason',
    );
    const running = reasonApp(
      { canPublish: false, publishBlock: 'restoring' },
      undefined,
      { pending: true, failed: true },
    );
    expect(running.root.querySelector('#publish-reason')?.textContent).toBe(
      en.publishNeedsRestore,
    );
  });

  it('draws the unsaved line as the one notice under the buttons, and describes Save by the line of the drawer only with nothing unsaved', () => {
    const { root } = reasonApp({
      canPublish: false,
      publishBlock: 'unsaved',
    });
    expect(root.querySelector('#publish-reason')?.className).toBe(
      'publish-reason',
    );
    const save = must(root.querySelector('.save-actions > button:first-child'));
    expect(save.getAttribute('aria-describedby')).toBe('drawer-note-unsaved');
    expect(root.querySelector('#drawer-note-unsaved')?.textContent).toBe(
      en.noUnsaved,
    );
    const dirty = reasonApp(
      { canPublish: false, publishBlock: 'unsaved' },
      (store) => {
        store.open('a', { revision: 'r', value: 1 });
        store.set('a', [], 2);
      },
    );
    expect(
      dirty.root
        .querySelector('.save-actions > button:first-child')
        ?.hasAttribute('aria-describedby'),
    ).toBe(false);
  });

  it('has no line for a publish with nothing to publish: the line of the saved changes describes the button', () => {
    const { root, publish } = reasonApp({
      canPublish: false,
      publishBlock: 'nothing',
    });
    expect(root.querySelector('#publish-reason')).toBeNull();
    expect(publish.getAttribute('aria-describedby')).toBe('drawer-note-saved');
  });

  it('shows no line and no description for the busy cause, which the button shows itself', () => {
    const { root, publish } = reasonApp({
      canPublish: false,
      publishBlock: 'busy',
    });
    expect(root.querySelector('#publish-reason')).toBeNull();
    expect(publish.hasAttribute('aria-describedby')).toBe(false);
    expect(blocked(publish)).toBe(true);
  });

  it('shows no line and no description while Publish is enabled', () => {
    const { root, publish } = reasonApp({
      canPublish: true,
      publishBlock: undefined,
    });
    expect(root.querySelector('#publish-reason')).toBeNull();
    expect(publish.hasAttribute('aria-describedby')).toBe(false);
    expect(blocked(publish)).toBe(false);
  });

  it('shows no line while Publish is enabled, whatever cause is named', () => {
    const { root, publish } = reasonApp({
      canPublish: true,
      publishBlock: 'unsaved',
    });
    expect(root.querySelector('#publish-reason')).toBeNull();
    expect(publish.hasAttribute('aria-describedby')).toBe(false);
  });

  it('shows no line when Publish is disabled with no cause named', () => {
    const { root, publish } = reasonApp({
      canPublish: false,
      publishBlock: undefined,
    });
    expect(root.querySelector('#publish-reason')).toBeNull();
    expect(publish.hasAttribute('aria-describedby')).toBe(false);
  });

  it('follows a real workflow: the unsaved line while a draft is open, none once there is none', async () => {
    const store = createDraftStore();
    store.open('a', { revision: 'r', value: 1 });
    const workflow = createSaveWorkflow({
      fetchImpl: async () => Response.json({}),
      store,
      ready: signal(true),
      persist: vi.fn(),
      refresh: vi.fn(async () => undefined),
    });
    const root = document.createElement('div');
    render(
      <App
        shell={shellWith(EMPTY).shell}
        session={sessionStub()}
        services={servicesStub()}
        workflow={workflow}
        siteName={signal('site')}
        strings={en}
      />,
      root,
    );
    expect(root.querySelector('#publish-reason')).toBeNull();
    await act(() => {
      store.set('a', [], 2);
      workflow.changed();
    });
    expect(root.querySelector('#publish-reason')?.textContent).toBe(
      en.publishNeedsSave,
    );
  });
});

describe('App with readable names', () => {
  afterEach(() => {
    document.body.replaceChildren();
  });

  /** The names of the documents as a table: a key not in it is not known yet. */
  function namesOf(table: Record<string, string>) {
    return {
      nameOf: (key: string) =>
        Object.hasOwn(table, key) ? table[key] : undefined,
      itemOf: () => undefined,
      ensure: vi.fn(),
      refresh: vi.fn(),
      list: vi.fn(),
      known: vi.fn(),
      reload: vi.fn(),
    };
  }

  /** The App over a workflow whose saved changes are `changes`, and over `names`. */
  function namedApp(
    names: ReturnType<typeof namesOf>,
    view: ShellView,
    changes = signal<readonly ChangedDocument[]>([]),
  ) {
    const base = createSaveWorkflow({
      fetchImpl: async () => Response.json({}),
      store: createDraftStore(),
      ready: signal(true),
      persist: vi.fn(),
      refresh: vi.fn(async () => undefined),
    });
    const root = document.createElement('div');
    render(
      <App
        shell={shellWith(view).shell}
        session={sessionStub()}
        services={servicesStub()}
        workflow={{ ...base, changes, changesState: signal('known' as const) }}
        siteName={signal('site')}
        strings={en}
        names={names}
      />,
      root,
    );
    return { root, changes };
  }

  it('shows a row of the page list by its name with its key under it, and by its key alone while the name is not known', () => {
    const { root } = namedApp(namesOf({ 'blog/a': 'First post' }), {
      ...EMPTY,
      documents: ['blog/a', 'blog/b'],
    });
    const rows = [...root.querySelectorAll('aside li[data-key] > button')];
    expect(rows.map((row) => row.textContent)).toStrictEqual([
      'First post blog/a',
      'blog/b',
    ]);
    expect(rows[0]?.querySelector('.doc-name')?.textContent).toBe('First post');
    expect(rows[0]?.querySelector('.doc-id')?.textContent).toBe('blog/a');
    expect(rows[1]?.querySelector('.doc-id')).toBeNull();
  });

  it('names the documents of the saved changes, and uses the key for one it does not know', async () => {
    const { root } = namedApp(
      namesOf({ 'blog/a': 'First post' }),
      EMPTY,
      signal<readonly ChangedDocument[]>([
        {
          key: 'blog/a',
          status: 'modified',
          baseRevision: 'r',
          revision: 'rev',
        },
        {
          key: 'blog/b',
          status: 'created',
          baseRevision: null,
          revision: 'rev',
        },
      ]),
    );
    const drawer = await openDrawer(root, 'saved');
    expect(
      [...drawer.querySelectorAll('li .drawer-open')].map(
        (item) => item.textContent,
      ),
    ).toStrictEqual(['First post blog/a', 'blog/b']);
    expect(
      [...drawer.querySelectorAll('li .drawer-tag')].map(
        (item) => item.textContent,
      ),
    ).toStrictEqual([en.changeStates.created]);
  });

  it('asks for the names of the page, the saved changes, and nothing twice', async () => {
    const names = namesOf({});
    const { changes } = namedApp(
      names,
      { ...EMPTY, documents: ['blog/a'] },
      signal<readonly ChangedDocument[]>([
        {
          key: 'faq/q',
          status: 'created',
          baseRevision: null,
          revision: 'rev',
        },
      ]),
    );
    await settle();
    expect(names.ensure).toHaveBeenCalledTimes(1);
    expect(names.ensure).toHaveBeenCalledWith(['blog/a', 'faq/q']);
    expect(names.refresh).not.toHaveBeenCalled();
    expect(changes.value).toHaveLength(1);
  });

  it('reads the names again when the saved changes change, and not for the first value', async () => {
    const names = namesOf({});
    const { changes } = namedApp(names, EMPTY);
    await settle();
    expect(names.refresh).not.toHaveBeenCalled();
    await act(() => {
      changes.value = [
        {
          key: 'blog/a',
          status: 'modified',
          baseRevision: 'r',
          revision: 'rev',
        },
      ];
    });
    expect(names.refresh).toHaveBeenCalledTimes(1);
    expect(names.ensure).toHaveBeenLastCalledWith(['blog/a']);
  });
});

describe('App: Save and Publish over the two drawers', () => {
  afterEach(() => {
    document.body.replaceChildren();
  });

  function barApp(
    saved: number,
    unsaved: number,
    state: 'known' | 'unknown' = 'known',
  ) {
    const store = createDraftStore();
    for (let index = 0; index < unsaved; index += 1) {
      store.open(`blog/u${index}`, { revision: 'r', value: 1 });
      store.set(`blog/u${index}`, [], 2);
    }
    const workflow = {
      ...workflowOver(store),
      changes: signal<readonly ChangedDocument[]>(
        Array.from({ length: saved }, (_, index) => ({
          key: `blog/s${index}`,
          status: 'modified' as const,
          baseRevision: 'r',
          revision: 'rev',
        })),
      ),
      changesState: signal(state),
    };
    const root = document.createElement('div');
    render(
      <App
        shell={shellWith(EMPTY).shell}
        drafts={store}
        session={sessionStub()}
        services={servicesStub()}
        workflow={workflow}
        siteName={signal('site')}
        strings={en}
      />,
      root,
    );
    return [
      ...root.querySelectorAll<HTMLButtonElement>('.save-actions > button'),
    ].map((button) => [button.textContent, button.className]);
  }

  it.each([
    ['nothing saved', 0, 0, 'known', 'Publish', 'btn-filled', 'btn-outlined'],
    ['only saved', 2, 0, 'known', 'Publish (2)', 'btn-outlined', 'btn-filled'],
    ['both', 2, 1, 'known', 'Publish (2)', 'btn-filled', 'btn-outlined'],
    ['not known', 2, 0, 'unknown', 'Publish', 'btn-filled', 'btn-outlined'],
  ] as const)(
    'with %s, counts Publish and fills the next action',
    (_name, saved, unsaved, state, label, save, publish) => {
      expect(barApp(saved, unsaved, state)).toStrictEqual([
        [unsaved === 0 ? 'Save' : `Save (${unsaved})`, `btn-cta ${save}`],
        [label, `btn-cta ${publish}`],
      ]);
    },
  );
});

describe('the pages of a site with a base', () => {
  afterEach(() => document.body.replaceChildren());

  /** The App on a site under `/docs` whose pages include one at `/docs`, so that its address is `/docs/docs`. */
  async function based() {
    const { shell } = shellWith({
      ...EMPTY,
      frameSrc: 'http://preview.localhost:4321/docs',
      path: '/docs',
    });
    const root = document.createElement('div');
    document.body.append(root);
    render(
      <App
        shell={shell}
        session={sessionStub()}
        services={servicesStub()}
        strings={en}
        siteName={signal('Acme')}
        fixedPages={signal(['/', '/docs'])}
        base={signal<string | undefined>('/docs')}
      />,
      root,
    );
    await settle();
    const open = async () => {
      await settle();
      root.querySelector<HTMLButtonElement>('.page-button')?.click();
      await settle();
    };
    return { root, shell, open };
  }

  it('adds the base to every page of the list, one whose path starts with it too', async () => {
    const { root, shell, open } = await based();
    await open();
    root.querySelector<HTMLButtonElement>('[data-page="/docs"]')?.click();
    expect(shell.openPage).toHaveBeenLastCalledWith('/docs/docs');
    await open();
    root.querySelector<HTMLButtonElement>('[data-page="/"]')?.click();
    expect(shell.openPage).toHaveBeenLastCalledWith('/docs');
  });

  it.each(['/faq', '/docs/faq'])(
    'takes the typed address %s as /docs/faq',
    async (address) => {
      const { root, shell, open } = await based();
      await open();
      const input = root.querySelector('input');
      if (input === null) throw new Error('no address box');
      input.value = address;
      input.dispatchEvent(new Event('input', { bubbles: true }));
      await settle();
      root
        .querySelector('.page-menu form')
        ?.dispatchEvent(
          new Event('submit', { bubbles: true, cancelable: true }),
        );
      expect(shell.openPage).toHaveBeenLastCalledWith('/docs/faq');
    },
  );
});

describe("a document's page", () => {
  afterEach(() => document.body.replaceChildren());

  const PERMALINKS = signal(new Map([['blog', '/blog/{id}']]));
  const BASE = signal<string | undefined>('/docs');

  /** The App on a site with a base, with `key` open and the preview as `view` says. */
  function opened(
    key: string,
    view: Partial<ShellView>,
    drafts = stored(key),
    visibility?: OpenDocument['visibility'],
  ) {
    const { shell, state } = shellWith({ ...EMPTY, ...view });
    const root = document.createElement('div');
    document.body.append(root);
    render(
      <App
        shell={shell}
        session={sessionStub({
          key,
          generation: 1,
          format: 'json',
          tree: { fields: [] },
          ...(visibility === undefined ? {} : { visibility }),
        })}
        services={servicesStub()}
        strings={en}
        siteName={signal('Acme')}
        drafts={drafts}
        permalinks={PERMALINKS}
        base={BASE}
      />,
      root,
    );
    return { root, shell, state };
  }

  function stored(key: string, revision: string | null = 'r') {
    const drafts = createDraftStore();
    drafts.open(key, { revision, value: {} });
    return drafts;
  }

  it('has the page wording from the start on a new unsaved document', async () => {
    const { root } = opened(
      'blog/new',
      { path: '/docs/' },
      stored('blog/new', null),
      {
        field: 'draft',
        hiddenWhen: true,
        always: true,
        hiddenIfMissing: false,
        writeOnCreate: false,
      },
    );
    await settle();
    expect(root.querySelector('button[role="switch"]')?.textContent).toBe(
      en.showPageOnSite,
    );
  });

  it.each([
    ['asks the preview for the page of a document', '{id}', ['/docs/blog/a']],
    ['asks for nothing for a document with no page', undefined, []],
  ])('opened from the tree, %s', async (_name, permalink, asked) => {
    const { shell } = shellWith(EMPTY);
    const root = document.createElement('div');
    const current = signal<OpenDocument | undefined>(undefined);
    let opens = 0;
    const session: DocumentSession = {
      ...sessionStub(),
      current,
      openCount: () => opens,
      open: vi.fn(async (key: string) => {
        opens += 1;
        current.value = {
          key,
          generation: opens,
          opened: opens,
          format: 'json',
          tree: { fields: [] },
        };
      }),
    };
    render(
      <App
        shell={shell}
        session={session}
        services={servicesStub()}
        strings={en}
        siteName={signal('Acme')}
        permalinks={signal(
          new Map(
            permalink === undefined ? [] : [['blog', `/blog/${permalink}`]],
          ),
        )}
        base={BASE}
        contentTree={{
          readSchema: async () => ({
            ok: true,
            body: { collections: [{ name: 'blog' }] },
          }),
          listCollection: async () => listOf('blog/a'),
        }}
      />,
      root,
    );
    await openBlogInTree(root);
    must(
      root.querySelector<HTMLElement>('[data-tree-id="document:blog/a"]'),
    ).click();
    await settle();
    expect(vi.mocked(shell.showPage).mock.calls.flat()).toStrictEqual(asked);
    expect(shell.openPage).not.toHaveBeenCalled();
  });
});

describe('App: the cover of a page with its own document', () => {
  afterEach(() => {
    document.body.replaceChildren();
  });

  function cover(open: string, reads: string[], hidden = false) {
    const session = {
      ...sessionStub({
        key: open,
        generation: 1,
        format: 'json',
        tree: { fields: [] },
      }),
      dirty: signal(true),
      hidden: signal(hidden),
    };
    const view: ShellView = {
      ...EMPTY,
      path: '/blog/a',
      pageMissing: true,
      documents: ['blog/a', 'blog/b'],
      pageReads: reads,
    };
    const { root } = attachedApp({ view, session });
    const box = must(root.querySelector('.preview-cover'));
    return {
      session,
      texts: [...box.querySelectorAll('p')].map((p) => p.textContent),
      buttons: [...box.querySelectorAll('button')],
    };
  }

  it("offers Discard changes for the page's own document", () => {
    expect(cover('blog/a', ['blog/a']).texts).toEqual([
      en.pageMissing,
      en.pageMissingDiscard,
    ]);
  });

  it('offers no Discard changes for another entry the page reads', () => {
    expect(cover('blog/b', ['blog/a', 'blog/b']).texts).toEqual([
      en.pageMissing,
      en.pageMissingUndo,
    ]);
  });

  it('offers Discard changes for a data file the page reads', () => {
    expect(cover('data:src/a.json', ['data:src/a.json']).texts).toEqual([
      en.pageMissing,
      en.pageMissingDiscard,
    ]);
  });

  it('offers to show a hidden page again', () => {
    const { texts, buttons, session } = cover('blog/a', ['blog/a'], true);
    expect(texts).toEqual([en.pageHidden]);
    must(buttons.find((b) => b.textContent === en.showAgain)).click();
    expect(session.setShown).toHaveBeenCalledExactlyOnceWith(true);
  });

  it('does not offer it for another hidden entry', () => {
    expect(cover('blog/b', ['blog/b'], true).texts).toEqual([
      en.pageMissing,
      en.pageMissingUndo,
    ]);
  });
});

/** A post with the kinds of control that could keep a text of their own. */
const JOIN_SCHEMA = {
  collections: [
    {
      name: 'blog',
      loader: { kind: 'glob', pattern: '**/*.md' },
      schema: {
        type: 'object',
        properties: {
          title: { type: 'string' },
          subtitle: { type: 'string' },
          count: { type: 'number' },
          day: { type: 'string', format: 'date' },
          tags: { type: 'array', items: { type: 'string' } },
          extra: {},
        },
      },
    },
  ],
};

const JOIN_STARTED = {
  title: 'T',
  subtitle: 'one line',
  count: 1,
  day: '2026-01-01',
  tags: ['a', 'b'],
  extra: { a: 1 },
};

/** The form of the post, and a Save that is answered with what `theirs` changed. */
async function joinedPost(theirs: object) {
  const docs = {
    'blog/a': {
      revision: 'r1',
      value: { data: JOIN_STARTED, body: 'Text' },
    },
  };
  let saves = 0;
  const server = serverOf(docs, () => {
    saves += 1;
    return saves > 1
      ? savedAnswer()
      : Response.json(
          {
            error: 'conflict',
            documents: [
              {
                key: 'blog/a',
                revision: 'r2',
                value: { data: { ...JOIN_STARTED, ...theirs }, body: 'Text' },
              },
            ],
          },
          { status: 409 },
        );
  });
  const app = mountedApp(async (url, init) =>
    url === '/api/schema' ? Response.json(JOIN_SCHEMA) : server(url, init),
  );
  await openBlogInTree(app.root);
  must(
    app.root.querySelector<HTMLElement>('[data-tree-id="document:blog/a"]'),
  ).click();
  await settle();
  const control = <T extends HTMLElement = HTMLInputElement>(path: string) =>
    must(app.root.querySelector<T>(`[id="field-${path}"]`));
  const type = async (
    field: HTMLInputElement | HTMLTextAreaElement,
    text: string,
  ) => {
    field.value = text;
    field.dispatchEvent(new Event('input', { bubbles: true }));
    await settle();
  };
  const data = () =>
    (app.session.value.peek() as { data: Record<string, unknown> }).data;
  const save = async () => {
    must(buttonWith(app.root, `${en.save} (1)`)).click();
    await settle();
    await settle();
  };
  return { app, control, type, data, save };
}

describe('a change from elsewhere in the open form', () => {
  it('shows in every control after a join, with the focus where it was', async () => {
    const theirs = {
      subtitle: 'two\nlines',
      count: 2,
      day: '2026-02-02',
      tags: ['theirs', 'b'],
      extra: { a: 2 },
    };
    const { app, control, type, data, save } = await joinedPost(theirs);
    await type(control('title'), 'Mine');
    const tag = control('tags-0');
    tag.focus();
    await save();
    expect(app.root.textContent).toContain(en.joinedElsewhere);
    expect(control('tags-0')).toBe(tag);
    expect(document.activeElement).toBe(tag);
    expect(tag.value).toBe('theirs');
    expect(control('count').value).toBe('2');
    expect(control('day').value).toBe('2026-02-02');
    expect(control('subtitle').value).toBe('two\nlines');
    const json = control<HTMLTextAreaElement>('extra');
    expect(JSON.parse(json.value)).toStrictEqual({ a: 2 });
    await type(json, `${json.value} `);
    await type(control('subtitle'), `${control('subtitle').value}!`);
    expect(data()['extra']).toStrictEqual({ a: 2 });
    expect(data()['subtitle']).toBe('two\nlines!');
    render(null, app.root);
  });

  it('names an item of a list to choose by its position, and a press goes to its field', async () => {
    const { app, control, type, save } = await joinedPost({
      tags: ['theirs', 'b'],
    });
    await type(control('tags-0'), 'mine');
    await save();
    const field = must(
      app.root.querySelector<HTMLButtonElement>('.conflict li button'),
    );
    expect(field.textContent).toBe(
      en.fieldPathLabel(['Tags', en.breadcrumbItem(1)]),
    );
    control('title').focus();
    field.click();
    await settle();
    await settle();
    expect(document.activeElement).toBe(control('tags-0'));
    render(null, app.root);
  });

  it('shows in a control that keeps its own text after Use the others', async () => {
    const { app, control, type, data, save } = await joinedPost({
      extra: { a: 2 },
    });
    await type(control<HTMLTextAreaElement>('extra'), '{"a":3}');
    await save();
    must(buttonWith(app.root, en.useTheirs)).click();
    await settle();
    await settle();
    const json = control<HTMLTextAreaElement>('extra');
    expect(JSON.parse(json.value)).toStrictEqual({ a: 2 });
    await type(json, `${json.value} `);
    expect(data()['extra']).toStrictEqual({ a: 2 });
    render(null, app.root);
  });

  it('redraws the alert, and changes nothing, when a press finds one more field to choose', async () => {
    const { app, control, type, data, save } = await joinedPost({
      title: 'Theirs',
      subtitle: 'their line',
    });
    await type(control('title'), 'Mine');
    await save();
    await type(control('subtitle'), 'my line');
    const alert = () => must(app.root.querySelector('.conflict [role=alert]'));
    const before = alert();
    must(buttonWith(app.root, en.useTheirs)).click();
    await settle();
    await settle();
    expect(app.root.querySelectorAll('.conflict li')).toHaveLength(2);
    expect(alert()).not.toBe(before);
    expect(data()['title']).toBe('Mine');
    expect(data()['subtitle']).toBe('my line');
    render(null, app.root);
  });
});

describe('the App while signed out', () => {
  const draw = (options: {
    signedOut?: boolean;
    panelHidden?: boolean;
    name?: string;
    onSignOut?: () => void;
    restoreFailed?: boolean;
    notKept?: boolean;
    /** The status of the last write and what writes the drafts that wait. */
    drafts?: Pick<ComponentProps<typeof App>, 'persistence' | 'keepDrafts'>;
  }) => {
    const { shell } = shellWith(EMPTY);
    const signedOut = signal(options.signedOut ?? false);
    const workflow = createSaveWorkflow({
      fetchImpl: async () => Response.json({}),
      store: createDraftStore(),
      ready: signal(true),
      signedOut,
      persist: vi.fn(),
      refresh: vi.fn(async () => undefined),
    });
    const restoration: DraftRestoration = {
      ready: signal(true),
      pending: signal(false),
      errors: signal(
        options.restoreFailed
          ? [{ level: 'error', text: 'not restored', field: 'blog/a' }]
          : [],
      ),
      missing: signal([]),
      restore: vi.fn(async () => undefined),
      discard: vi.fn(),
    };
    const root = document.createElement('div');
    document.body.append(root);
    onTestFinished(() => {
      render(null, root);
      root.remove();
    });
    render(
      <App
        shell={shell}
        session={sessionStub()}
        services={servicesStub()}
        workflow={workflow}
        restoration={restoration}
        panelHidden={options.panelHidden ?? false}
        signedOut={signedOut}
        {...(options.notKept && {
          persistence: signal('unavailable' as const),
        })}
        {...options.drafts}
        signedInAs={signal(options.name)}
        {...(options.onSignOut && { onSignOut: options.onSignOut })}
        siteName={signal('Acme')}
        strings={en}
      />,
      root,
    );
    const line = () =>
      root.querySelector('.save-bar > [role="status"].signed-out');
    return { root, signedOut, line };
  };

  it('says it above Save and Publish, in a region that was there before, and stops once signed in', async () => {
    expect(draw({}).line()).toBeNull();
    const { root, signedOut, line } = draw({ name: 'Sam Rivers' });
    const region = line();
    expect(region?.textContent).toBe('');
    const buttons = () => [...root.querySelectorAll('.save-actions > button')];
    const focused = must(root.querySelector('button'));
    focused.focus();
    await act(() => {
      signedOut.value = true;
    });
    expect(line()).toBe(region);
    expect(region?.textContent).toBe(
      'You are signed out. Your changes are kept in this browser. Sign in to save and publish',
    );
    expect(region?.querySelector('a')?.getAttribute('href')).toBe('/sign-in');
    expect(region?.querySelector('a')?.hasAttribute('target')).toBe(false);
    expect(region?.nextElementSibling?.className).toBe('bar-body');
    expect(buttons().map((b) => b.getAttribute('aria-disabled'))).toEqual([
      'true',
      'true',
    ]);
    expect(root.querySelector('#publish-reason')).toBeNull();
    expect(document.activeElement).toBe(focused);
    await act(() => {
      signedOut.value = false;
    });
    expect(line()?.textContent).toBe('');
  });

  it('promises nothing of drafts that are not kept, and signs in beside the page', () => {
    const { line } = draw({ signedOut: true, notKept: true });
    expect(line()?.textContent).toBe(
      'You are signed out. Sign in to save and publish',
    );
    const link = line()?.querySelector('a');
    expect(link?.getAttribute('target')).toBe('_blank');
    expect(link?.getAttribute('rel')).toBe('noopener');
  });

  it.each([
    ['in this tab when the last write is kept', 'kept', ''],
    ['beside the page when the last write fails', 'quota', '_blank'],
  ] as const)('signs in %s', (_, after, target) => {
    const persistence = signal<'kept' | 'quota'>('kept');
    const keepDrafts = vi.fn(() => {
      persistence.value = after;
    });
    const { line } = draw({
      signedOut: true,
      drafts: { persistence, keepDrafts },
    });
    const link = must(line()?.querySelector('a'));
    let opened: string | undefined;
    // Read where the browser would: after the link's own handler, before the page is left.
    link.parentElement?.addEventListener('click', (event) => {
      opened = link.target;
      event.preventDefault();
    });
    link.click();
    expect(keepDrafts).toHaveBeenCalledTimes(1);
    expect(opened).toBe(target);
  });

  it('shows a hidden panel, so the line is seen', async () => {
    const { root, signedOut } = draw({ panelHidden: true });
    expect(root.querySelector('main')?.dataset.panel).toBe('hidden');
    await act(() => {
      signedOut.value = true;
    });
    await settle();
    expect(root.querySelector('main')?.dataset.panel).toBeUndefined();
  });

  it('does not show the drafts that could not be restored beside the line', () => {
    expect(draw({ restoreFailed: true }).root.textContent).toContain(
      'not restored',
    );
    expect(
      draw({ restoreFailed: true, signedOut: true }).root.textContent,
    ).not.toContain('not restored');
  });

  it('names who is signed in, with Sign out, only when there is a sign-in', () => {
    const onSignOut = vi.fn();
    expect(
      draw({ onSignOut }).root.querySelector('footer .account'),
    ).toBeNull();
    const account = draw({ name: 'Sam Rivers', onSignOut }).root.querySelector(
      'footer .account',
    );
    expect(account?.textContent).toBe('Sam Rivers · Sign out');
    account?.querySelector('button')?.click();
    expect(onSignOut).toHaveBeenCalledOnce();
  });
});

describe('the line under an MDX text', () => {
  it('shows for the open document when the page does not show its text', async () => {
    expect(await bodyNoteWith('blog/a')).toBe(en.bodyPreviewAfterPublish);
  });

  it('does not show when it is the text of another document that is not shown', async () => {
    expect(await bodyNoteWith('blog/b')).toBeUndefined();
  });
});
