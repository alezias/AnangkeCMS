// @vitest-environment happy-dom
// The shell around the form: Save's shortcut, the panel's toggle and its remembered state, and the panel's version line.
import { signal } from '@preact/signals';
import { type ComponentChild, render } from 'preact';
import { act } from 'preact/test-utils';
import type { ClickMessage } from 'preview-protocol';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type {
  DocumentSession,
  OpenDocument,
} from '../model/document-session.ts';
import { createDraftStore } from '../model/draft-store.ts';
import { createExpandState } from '../model/expand-state.ts';
import type { ShownFields } from '../model/field-map.ts';
import { NO_IMAGE_STATE } from '../model/image-marks.ts';
import { createSaveWorkflow } from '../model/save-workflow.ts';
import type { Shell, ShellView } from '../shell/shell.ts';
import { en } from '../strings/en.ts';
import { App, type AppProps } from './app.tsx';
import type { FieldProps, FieldServices } from './fields/field-props.ts';
import { DateField } from './fields/scalar-fields.tsx';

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

function shellOf(view: ShellView): Shell {
  return {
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
}

function sessionStub(): DocumentSession {
  return {
    current: signal<OpenDocument | undefined>(undefined),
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

/** A real workflow with its Save and `canSave` replaced, so a test sets whether Save is enabled and counts the calls. */
function workflowWith(canSave: boolean) {
  const base = createSaveWorkflow({
    fetchImpl: async () => Response.json({}),
    store: createDraftStore(),
    ready: signal(true),
    persist: vi.fn(),
    refresh: vi.fn(async () => undefined),
  });
  const save = vi.fn(async () => undefined);
  return { ...base, save, canSave: signal(canSave) };
}

const mounted: HTMLElement[] = [];

async function mount(props: Partial<AppProps> = {}) {
  const root = document.createElement('div');
  mounted.push(root);
  // act runs the effects, so the key listener is set when the test presses a key.
  await act(() => {
    render(
      <App
        shell={shellOf(EMPTY)}
        session={sessionStub()}
        services={servicesStub()}
        strings={en}
        siteName={signal('Acme')}
        {...props}
      />,
      root,
    );
  });
  // Attached only for focus, and without the frame: happy-dom cannot load an iframe.
  root.querySelector('iframe')?.remove();
  document.body.append(root);
  return root;
}

async function press(
  init: KeyboardEventInit,
  target: EventTarget = document,
): Promise<KeyboardEvent> {
  const event = new KeyboardEvent('keydown', {
    bubbles: true,
    cancelable: true,
    ...init,
  });
  await act(() => {
    target.dispatchEvent(event);
  });
  return event;
}

/** The props of a field's widget, for a widget mounted beside the App. */
function fieldPropsOf(overrides: Partial<FieldProps> = {}): FieldProps {
  return {
    id: 'field',
    label: 'Field',
    value: undefined,
    required: false,
    nullable: false,
    disabled: false,
    note: undefined,
    error: undefined,
    options: [],
    dateTime: false,
    collection: undefined,
    thumbnail: undefined,
    services: servicesStub(),
    strings: en,
    onChange: vi.fn(),
    ...overrides,
  };
}

/** Mounts a widget in its own root, the way the form draws one, and returns its box. */
async function mountWidget(widget: ComponentChild): Promise<HTMLInputElement> {
  const root = document.createElement('div');
  mounted.push(root);
  await act(() => {
    render(widget, root);
  });
  document.body.append(root);
  const box = root.querySelector('input');
  if (box === null) throw new Error('no input');
  return box;
}

function toggleOf(root: HTMLElement): HTMLButtonElement {
  const button = root.querySelector<HTMLButtonElement>('.panel-toggle');
  if (button === null) throw new Error('no panel toggle');
  return button;
}

afterEach(async () => {
  for (const root of mounted.splice(0)) {
    await act(() => {
      render(null, root);
    });
    root.remove();
  }
  vi.unstubAllGlobals();
});

describe('Ctrl or Command with S', () => {
  it.each([{ ctrlKey: true }, { metaKey: true }])(
    'saves once when Save is enabled, and stops the browser dialog (%j)',
    async (modifier) => {
      const workflow = workflowWith(true);
      await mount({ workflow });
      const event = await press({ key: 's', ...modifier });
      expect(workflow.save).toHaveBeenCalledOnce();
      expect(event.defaultPrevented).toBe(true);
    },
  );

  it('does nothing when Save is disabled, and still stops the browser dialog', async () => {
    const workflow = workflowWith(false);
    await mount({ workflow });
    const event = await press({ key: 's', ctrlKey: true });
    expect(workflow.save).not.toHaveBeenCalled();
    expect(event.defaultPrevented).toBe(true);
  });

  it('stops the browser dialog when there is no workflow at all', async () => {
    await mount();
    expect((await press({ key: 's', ctrlKey: true })).defaultPrevented).toBe(
      true,
    );
  });

  it('follows Save as it changes, without a new listener', async () => {
    const workflow = workflowWith(false);
    await mount({ workflow });
    await press({ key: 's', ctrlKey: true });
    workflow.canSave.value = true;
    await press({ key: 's', ctrlKey: true });
    expect(workflow.save).toHaveBeenCalledOnce();
  });

  it.each([
    { key: 's' },
    { key: 's', ctrlKey: true, shiftKey: true },
    { key: 's', ctrlKey: true, altKey: true },
    { key: 'a', ctrlKey: true },
  ])('leaves %j alone', async (init) => {
    const workflow = workflowWith(true);
    await mount({ workflow });
    const event = await press(init);
    expect(workflow.save).not.toHaveBeenCalled();
    expect(event.defaultPrevented).toBe(false);
  });

  it('stops listening when the App goes away', async () => {
    const workflow = workflowWith(true);
    const root = await mount({ workflow });
    await act(() => {
      render(null, root);
    });
    const event = await press({ key: 's', ctrlKey: true });
    expect(workflow.save).not.toHaveBeenCalled();
    expect(event.defaultPrevented).toBe(false);
  });
});

describe('Ctrl or Command with S from a box that writes on blur', () => {
  it.each([
    {
      kind: 'a date',
      type: 'date',
      widget: (props: FieldProps) => <DateField {...props} />,
      field: { value: '2025-04-04' },
      typed: '2026-01-15',
      written: '2026-01-15',
    },
    {
      kind: 'a date-time',
      type: 'datetime-local',
      widget: (props: FieldProps) => <DateField {...props} />,
      field: { value: '2025-04-04T05:00:00Z', dateTime: true },
      typed: '2026-01-15T10:30:00',
      written: '2026-01-15T10:30:00Z',
    },
  ])(
    'writes $kind before Save, and keeps the focus in the box',
    async ({ type, widget, field, typed, written }) => {
      const log: string[] = [];
      const workflow = workflowWith(false);
      workflow.save.mockImplementation(async () => {
        log.push('save');
        return undefined;
      });
      // The field's change writes the draft, and a draft turns Save on.
      const onChange = vi.fn(() => {
        log.push('change');
        workflow.canSave.value = true;
      });
      await mount({ workflow });
      const box = await mountWidget(
        widget(fieldPropsOf({ ...field, onChange })),
      );
      expect(box.type).toBe(type);
      // happy-dom does not send the change a browser sends when a changed box loses the focus, so the test sends it.
      box.addEventListener('blur', () => {
        log.push('blur');
        box.dispatchEvent(new Event('change'));
      });
      box.focus();
      box.value = typed;
      box.dispatchEvent(new Event('input', { bubbles: true }));
      const event = await press({ key: 's', ctrlKey: true }, box);
      expect(log).toEqual(['blur', 'change', 'save']);
      expect(onChange).toHaveBeenCalledWith(written);
      expect(event.defaultPrevented).toBe(true);
      expect(document.activeElement).toBe(box);
    },
  );

  it('leaves the focus in a text box alone, because its text is written on each key', async () => {
    const workflow = workflowWith(true);
    await mount({ workflow });
    const box = await mountWidget(<input type="text" value="Typed" />);
    const blur = vi.fn();
    box.addEventListener('blur', blur);
    box.focus();
    await press({ key: 's', ctrlKey: true }, box);
    expect(blur).not.toHaveBeenCalled();
    expect(workflow.save).toHaveBeenCalledOnce();
    expect(document.activeElement).toBe(box);
  });
});

describe('the Save button', () => {
  it('shows the shortcut and declares it', async () => {
    vi.stubGlobal('navigator', { ...navigator, platform: 'Win32' });
    const root = await mount({ workflow: workflowWith(true) });
    const save = root.querySelector('.save-actions > button');
    expect(save?.getAttribute('data-shortcut')).toBe('Ctrl+S');
    expect(save?.getAttribute('aria-keyshortcuts')).toBe('Control+S Meta+S');
    expect(save?.textContent).toBe('Save');
  });

  it('shows Command S on an Apple platform', async () => {
    vi.stubGlobal('navigator', { ...navigator, platform: 'MacIntel' });
    const root = await mount({ workflow: workflowWith(true) });
    expect(
      root
        .querySelector('.save-actions > button')
        ?.getAttribute('data-shortcut'),
    ).toBe('⌘S');
  });

  it('draws Save as the filled call to action, and Publish as an outlined one', async () => {
    const root = await mount({ workflow: workflowWith(true) });
    expect(
      [...root.querySelectorAll('.save-actions > button')].map(
        (button) => button.className,
      ),
    ).toStrictEqual(['btn-cta btn-filled', 'btn-cta btn-outlined']);
  });

  it('keeps the line under the buttons in a block of its own, so a reason going leaves the bar as tall as it was', async () => {
    const root = await mount({ workflow: workflowWith(true) });
    const reasons = root.querySelector('.save-actions + .bar-reasons');
    expect(reasons).not.toBeNull();
    expect(
      [...(reasons?.children ?? [])].map((line) =>
        line.getAttribute('aria-live'),
      ),
    ).toStrictEqual(['polite']);
  });

  it('does not give Publish a shortcut', async () => {
    const root = await mount({ workflow: workflowWith(true) });
    const publish = root.querySelectorAll('.save-actions > button')[1];
    expect(publish?.hasAttribute('data-shortcut')).toBe(false);
    expect(publish?.hasAttribute('aria-keyshortcuts')).toBe(false);
  });
});

describe('the panel', () => {
  it('is shown by default, and the toggle names what it does', async () => {
    const root = await mount();
    expect(root.querySelector('main')?.hasAttribute('data-panel')).toBe(false);
    expect(root.querySelector('.editor-pane')?.id).toBe('editor-pane');
    expect(toggleOf(root).textContent).toBe('Hide panel');
  });

  it('starts hidden when the remembered choice says so', async () => {
    const root = await mount({ panelHidden: true });
    expect(root.querySelector('main')?.getAttribute('data-panel')).toBe(
      'hidden',
    );
    expect(toggleOf(root).textContent).toBe('Show panel');
    expect(toggleOf(root).getAttribute('aria-expanded')).toBe('false');
  });

  it('hides and shows by the button, reports each choice, and keeps the focus on the toggle', async () => {
    const onPanelHidden = vi.fn();
    const root = await mount({ onPanelHidden });
    const toggle = toggleOf(root);
    await act(() => toggle.click());
    expect(root.querySelector('main')?.getAttribute('data-panel')).toBe(
      'hidden',
    );
    expect(onPanelHidden).toHaveBeenLastCalledWith(true);
    expect(document.activeElement).toBe(toggle);
    await act(() => toggle.click());
    expect(root.querySelector('main')?.hasAttribute('data-panel')).toBe(false);
    expect(onPanelHidden).toHaveBeenLastCalledWith(false);
    expect(onPanelHidden).toHaveBeenCalledTimes(2);
  });

  it.each([{ ctrlKey: true }, { metaKey: true }])(
    'hides and shows by the shortcut (%j), moves the focus to the toggle and stops the browser',
    async (modifier) => {
      const onPanelHidden = vi.fn();
      const root = await mount({ onPanelHidden });
      const first = await press({ key: '\\', ...modifier });
      expect(first.defaultPrevented).toBe(true);
      expect(root.querySelector('main')?.getAttribute('data-panel')).toBe(
        'hidden',
      );
      expect(document.activeElement).toBe(toggleOf(root));
      await press({ key: '\\', ...modifier });
      expect(root.querySelector('main')?.hasAttribute('data-panel')).toBe(
        false,
      );
      expect(onPanelHidden.mock.calls).toEqual([[true], [false]]);
    },
  );

  it('does the same for a shortcut typed in the preview, and stops listening with the App', async () => {
    const stop = vi.fn();
    let typed: ((shortcut: 'save' | 'panel') => void) | undefined;
    const shell: Shell = {
      ...shellOf(EMPTY),
      onShortcut: (run) => {
        typed = run;
        return stop;
      },
    };
    const workflow = workflowWith(true);
    const onPanelHidden = vi.fn();
    const root = await mount({ shell, workflow, onPanelHidden });
    await act(() => typed?.('save'));
    expect(workflow.save).toHaveBeenCalledTimes(1);
    await act(() => typed?.('panel'));
    expect(onPanelHidden.mock.calls).toEqual([[true]]);
    expect(document.activeElement).toBe(toggleOf(root));
    await act(() => typed?.('panel'));
    expect(onPanelHidden.mock.calls).toEqual([[true], [false]]);
    expect(stop).not.toHaveBeenCalled();
    await act(() => render(null, root));
    expect(stop).toHaveBeenCalledTimes(1);
  });

  it('toggles without a listener for the choice', async () => {
    const root = await mount();
    await act(() => toggleOf(root).click());
    expect(root.querySelector('main')?.getAttribute('data-panel')).toBe(
      'hidden',
    );
  });

  it('shows the product and its version in the status bar, and nothing without a version', async () => {
    const root = await mount({ version: '1.2.3' });
    expect(root.querySelector('footer .product-line')?.textContent).toBe(
      'AnangkeCMS 1.2.3',
    );
    expect(root.querySelector('.pane-scroll')?.textContent).not.toContain(
      'AnangkeCMS',
    );
    const bare = await mount();
    expect(bare.querySelector('.product-line')).toBeNull();
    expect(bare.querySelector('.theme-toggle')).toBeNull();
  });

  it('gives the status bar the theme button with the names of the language', async () => {
    const toggle = vi.fn();
    const root = await mount({
      theme: { current: signal<'light' | 'dark'>('light'), toggle },
    });
    const button = root.querySelector<HTMLButtonElement>('.theme-toggle');
    expect(button?.getAttribute('aria-label')).toBe(en.darkMode);
    await act(() => button?.click());
    expect(toggle).toHaveBeenCalledTimes(1);
  });
});

describe('the panel width', () => {
  it('starts at the remembered width, reports a keyboard change, and is out of the page with the panel', async () => {
    const onPanelWidth = vi.fn();
    const root = await mount({ panelWidth: 480, onPanelWidth });
    const separator = root.querySelector<HTMLElement>('[role="separator"]');
    expect(separator?.getAttribute('aria-label')).toBe(en.panelSeparator);
    expect(separator?.getAttribute('aria-valuenow')).toBe('480');
    expect(
      document.documentElement.style.getPropertyValue('--panel-width'),
    ).toBe('480px');
    await act(() => {
      separator?.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }),
      );
    });
    expect(onPanelWidth).toHaveBeenCalledWith(496);
    await act(() => toggleOf(root).click());
    expect(separator?.hidden).toBe(true);
  });

  it('starts at the default width with no remembered one', async () => {
    const root = await mount();
    expect(
      root.querySelector('[role="separator"]')?.getAttribute('aria-valuenow'),
    ).toBe('416');
  });
});

describe('a page that could not be rendered', () => {
  const warned = async (
    reads: readonly string[] | undefined,
    dirty: readonly string[],
  ) => {
    const drafts = createDraftStore();
    for (const key of dirty) {
      drafts.open(key, { revision: 'r', value: 1 });
      drafts.set(key, [], 2);
    }
    const shell = shellOf({ ...EMPTY, renderFailure: 'boom' });
    const root = await mount({
      shell: {
        ...shell,
        failedPages: signal(
          new Map(reads === undefined ? [] : [['/blog', reads]]),
        ),
      },
      drafts,
      workflow: workflowWith(true),
    });
    return root;
  };

  it('is said in the list of the page, with the error, in place of "no documents"', async () => {
    const root = await warned(undefined, []);
    const note = root.querySelector('aside .render-warning');
    expect([...(note?.children ?? [])].map((p) => p.textContent)).toEqual([
      en.pageNotRendered,
      'boom',
    ]);
    expect(root.querySelector('aside')?.textContent).not.toContain(
      en.noDocuments,
    );
  });

  it('has no empty line when the error is not known', async () => {
    const root = await mount({
      shell: shellOf({ ...EMPTY, renderFailure: '' }),
    });
    const note = root.querySelector('aside .render-warning');
    expect([...(note?.children ?? [])].map((p) => p.textContent)).toEqual([
      en.pageNotRendered,
    ]);
  });

  it('warns beside Save and Publish while it reads a change', async () => {
    const root = await warned(['blog/a'], ['blog/a']);
    expect(root.querySelector('.save-bar .render-warning')?.textContent).toBe(
      en.renderWarning('/blog'),
    );
  });

  it.each([
    ['nothing is changed', [], []],
    ['it does not read the change', ['blog/a'], ['blog/b']],
  ])('does not warn there while %s', async (_name, reads, dirty) => {
    const root = await warned(reads, dirty);
    expect(root.querySelector('.save-bar')).not.toBeNull();
    expect(root.querySelector('.save-bar .render-warning')).toBeNull();
  });
});

describe('the hidden-page tag in the app', () => {
  const RENDERED: ShellView = {
    ...EMPTY,
    frameWaits: false,
    frameSrc: 'http://localhost:4330/blog/blog-1',
    path: '/blog/blog-1',
    pageOwn: { document: 'blog/blog-1', rule: 'props' },
    documents: ['blog/blog-1', 'blog/blog-2'],
    pageReads: ['blog/blog-1', 'blog/blog-2'],
  };

  it("shows the tag when the page's own document is hidden", async () => {
    const root = await mount({
      shell: shellOf(RENDERED),
      hiddenOf: (key) => key === 'blog/blog-1',
    });
    expect(
      root.querySelector('.page-trail .preview-hidden-tag')?.textContent,
    ).toBe(en.hiddenPageTag);
  });

  it('shows no tag when only another document that the page reads is hidden', async () => {
    const root = await mount({
      shell: shellOf(RENDERED),
      hiddenOf: (key) => key === 'blog/blog-2',
    });
    expect(root.querySelector('.preview-hidden-tag')).toBeNull();
  });
});
