// @vitest-environment happy-dom
import { signal } from '@preact/signals';
import { createRef, render } from 'preact';
import { act } from 'preact/test-utils';
import type { ClickMessage } from 'preview-protocol';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ShownFields } from '../model/field-map.ts';
import { NO_IMAGE_STATE } from '../model/image-marks.ts';
import {
  createPreviewControl,
  type PreviewControl,
  type PreviewSettings,
} from '../model/preview-width.ts';
import type { Shell, ShellView } from '../shell/shell.ts';
import { en } from '../strings/en.ts';
import { es } from '../strings/es.ts';
import type { Strings } from '../strings/strings.ts';
import {
  type ClickPoint,
  Frame,
  type FrameProps,
  keepPlaceShown,
  type OpenDocumentControl,
} from './frame.tsx';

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

function mount(
  view: ShellView,
  panel: {
    hidden?: boolean;
    toggle?: () => void;
    preview?: PreviewControl;
    openDocument?: OpenDocumentControl;
    edit?: boolean;
    note?: ClickPoint;
    address?: FrameProps['address'];
    quietMissing?: boolean;
    strings?: Strings;
    hiddenPage?: boolean;
    newPageLine?: string;
  } = {},
) {
  const preview = panel.preview ?? createPreviewControl();
  const shell: Shell = {
    view: signal(view),
    imageState: signal(NO_IMAGE_STATE),
    shown: signal<ShownFields | undefined>(undefined),
    evidence: signal<ShownFields | undefined>(undefined),
    click: signal<ClickMessage | undefined>(undefined),
    clickToField: signal(panel.edit ?? true),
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
  // Attached to the page, so that focus can move in it as it does in the editor.
  const root = document.createElement('div');
  document.body.append(root);
  const toggleRef = createRef<HTMLButtonElement>();
  const panelProps = {
    hidden: panel.hidden ?? false,
    toggle: panel.toggle ?? vi.fn(),
    toggleRef,
  };
  /** Draws the frame again, as the app does when the view or the open document changes. */
  const draw = (
    next: ShellView,
    control?: OpenDocumentControl,
    hidden = panel.hiddenPage,
  ) =>
    render(
      <Frame
        view={next}
        shell={shell}
        strings={panel.strings ?? en}
        panel={panelProps}
        preview={preview}
        {...(control === undefined ? {} : { openDocument: control })}
        note={panel.note}
        address={panel.address}
        firstBuild={next.firstBuild}
        quietMissing={panel.quietMissing}
        hiddenPage={hidden}
        newPageLine={panel.newPageLine}
      />,
      root,
    );
  draw(view, panel.openDocument);
  return { root, shell, toggleRef, panelProps, draw };
}

afterEach(() => {
  document.body.replaceChildren();
});

describe('Frame', () => {
  it('holds the site in an iframe, and reports its load to the shell', () => {
    const { root, shell } = mount({
      ...EMPTY,
      frameSrc: 'http://preview.localhost/',
    });
    const iframe = root.querySelector('iframe');
    expect(iframe?.id).toBe('preview');
    expect(iframe?.title).toBe('Site preview');
    expect(iframe?.getAttribute('src')).toBe('http://preview.localhost/');
    expect(iframe?.getAttribute('allow')).toBe(
      "focus-without-user-activation 'none'",
    );
    iframe?.dispatchEvent(new Event('load'));
    expect(shell.frameLoaded).toHaveBeenCalledOnce();
  });

  it('loads the URL again for a new answer that repeats it, and once for a new URL, in the same iframe', () => {
    const writes = vi.spyOn(HTMLIFrameElement.prototype, 'src', 'set');
    const first = 'http://preview.localhost/?preview_token=t1';
    const second = 'http://preview.localhost/?preview_token=t2';
    const loaded = { ...EMPTY, frameSrc: first, frameLoads: 1 };
    const { root, draw } = mount(loaded);
    const iframe = root.querySelector('iframe');
    expect(writes.mock.calls).toEqual([[first]]);

    // A change of the view with no new answer writes nothing.
    draw({ ...loaded, path: '/blog' });
    expect(writes.mock.calls).toEqual([[first]]);

    draw({ ...loaded, frameLoads: 2 });
    expect(writes.mock.calls).toEqual([[first], [first]]);

    draw({ ...loaded, frameSrc: second, frameLoads: 3 });
    expect(writes.mock.calls).toEqual([[first], [first], [second]]);
    expect(root.querySelector('iframe')).toBe(iframe);
    writes.mockRestore();
  });

  it('covers the page area with a status layer while the page is missing, and keeps focus out of the frame under it', () => {
    const { root } = mount({
      ...EMPTY,
      frameSrc: 'http://preview.localhost/',
      pageMissing: true,
    });
    const box = root.querySelector('.preview-box');
    const cover = box?.querySelector('.preview-cover');
    expect(cover?.querySelector('[role="status"]')?.textContent).toBe(
      'This page does not exist with your changes.',
    );
    expect(cover?.getAttribute('tabindex')).toBeNull();
    expect(box?.querySelector('iframe')?.getAttribute('src')).toBe(
      'http://preview.localhost/',
    );
    expect(box?.querySelector('iframe')?.inert).toBe(true);
  });

  it('shows no cover while the page exists', () => {
    const { root } = mount({
      ...EMPTY,
      frameSrc: 'http://preview.localhost/',
      path: '/',
    });
    expect(root.querySelector('.preview-cover')).toBeNull();
    expect(root.querySelector('iframe')?.inert).toBe(false);
  });

  it('shows the wait in place of the node line while the node starts, and no 9.4 message', () => {
    const { root } = mount({ ...EMPTY, frameText: en.nodeStarting });
    expect(root.querySelector('.preview-status')).toBeNull();
    expect(root.querySelector('.starting-pill')?.textContent).toBe(
      en.openingSite,
    );
    expect(root.querySelector('[role="alert"]')).toBeNull();
  });

  it('shows the 9.4 message when the bridge did not answer', () => {
    const { root } = mount({ ...EMPTY, unanswered: true });
    expect(root.querySelector('[role="alert"]')?.textContent).toBe(
      en.previewUnanswered,
    );
    expect(root.querySelector('[role="status"]')).toBeNull();
  });

  it('draws the note of a click over the frame, at the place of the click in the box', () => {
    const { root } = mount(EMPTY, { note: { x: 40, y: 20, id: 1 } });
    const note = root.querySelector<HTMLElement>(
      '.preview-box > [aria-live="polite"] > .click-note',
    );
    expect(note?.textContent).toBe(en.nothingToEdit);
    // The click is at (40, 20) of the page, and the box starts at the page's corner. With no measured pane the box has no height,
    // so the note, which has no size here, goes over the click.
    expect(note?.style.left).toBe('26px');
    expect(note?.style.top).toBe('8px');
    expect(note?.dataset.side).toBe('above');
  });

  it('draws no note over the cover of a missing page', () => {
    const { root } = mount(
      { ...EMPTY, pageMissing: true },
      { note: { x: 40, y: 20, id: 1 } },
    );
    expect(root.querySelector('.click-note')).toBeNull();
  });

  it('has the Reload preview button, which asks the shell to reload', () => {
    const { root, shell } = mount(EMPTY);
    const button = [...root.querySelectorAll('button')].find(
      (item) => item.textContent === en.reloadPreview,
    );
    expect(button?.textContent).toBe('Reload preview');
    button?.click();
    expect(shell.reload).toHaveBeenCalledOnce();
  });

  it('marks Reload preview busy while the preview loads, keeps its focus and stays usable', () => {
    const { root, shell, draw } = mount(EMPTY);
    const reload = () =>
      [...root.querySelectorAll('button')].find(
        (item) => item.textContent === en.reloadPreview,
      ) as HTMLButtonElement;
    expect(reload().hasAttribute('aria-busy')).toBe(false);
    reload().focus();
    draw({ ...EMPTY, loading: true });
    expect(reload().getAttribute('aria-busy')).toBe('true');
    expect(reload().disabled).toBe(false);
    expect(document.activeElement).toBe(reload());
    reload().click();
    expect(shell.reload).toHaveBeenCalledOnce();
    draw(EMPTY);
    expect(reload().hasAttribute('aria-busy')).toBe(false);
  });

  it('has the panel toggle first, named for what it does, with its state and shortcut', () => {
    const toggle = vi.fn();
    const { root, toggleRef } = mount(EMPTY, { toggle });
    const button = root.querySelector('button');
    expect(button).toBe(toggleRef.current);
    expect(button?.textContent).toBe('Hide panel');
    expect(button?.getAttribute('aria-expanded')).toBe('true');
    expect(button?.getAttribute('aria-controls')).toBe('editor-pane');
    expect(button?.getAttribute('aria-keyshortcuts')).toBe(
      'Control+\\ Meta+\\',
    );
    button?.click();
    expect(toggle).toHaveBeenCalledOnce();
  });

  it('names the toggle Show panel, and not expanded, while the panel is hidden', () => {
    const { root } = mount(EMPTY, { hidden: true });
    const button = root.querySelector('button');
    expect(button?.textContent).toBe('Show panel');
    expect(button?.getAttribute('aria-expanded')).toBe('false');
  });

  it('has the Edit or Browse choice: a radio group named for it, with Edit and Browse in that order', () => {
    const { root } = mount(EMPTY);
    expect(
      root.querySelector('[role="radiogroup"]')?.getAttribute('aria-label'),
    ).toBe('Clicks on the page');
    const radios = [
      ...root.querySelectorAll<HTMLInputElement>('input[type="radio"]'),
    ];
    expect(
      radios.map((radio) => radio.closest('label')?.textContent),
    ).toStrictEqual(['Edit', 'Browse']);
  });

  it.each([
    { edit: true, chosen: 'Edit', frame: 'edit' },
    { edit: false, chosen: 'Browse', frame: 'browse' },
  ])(
    'shows $chosen as the chosen option, and marks the frame as $frame',
    ({ edit, chosen, frame }) => {
      const { root } = mount(EMPTY, { edit });
      const checked = [
        ...root.querySelectorAll<HTMLInputElement>('input[type="radio"]'),
      ]
        .filter((radio) => radio.checked)
        .map((radio) => radio.closest('label')?.textContent);
      expect(checked).toStrictEqual([chosen]);
      expect(
        root.querySelector('.preview-box')?.getAttribute('data-clicks'),
      ).toBe(frame);
    },
  );

  it('asks the shell to switch when the other option is chosen', () => {
    const { root, shell } = mount(EMPTY);
    const [edit, browse] = root.querySelectorAll<HTMLInputElement>(
      'input[type="radio"]',
    );
    browse?.dispatchEvent(new Event('change', { bubbles: true }));
    expect(shell.setClickToField).toHaveBeenLastCalledWith(false);
    edit?.dispatchEvent(new Event('change', { bubbles: true }));
    expect(shell.setClickToField).toHaveBeenLastCalledWith(true);
    expect(shell.setClickToField).toHaveBeenCalledTimes(2);
  });

  it('shows the last valid note only while the frame shows the last valid version', () => {
    const plain = mount({ ...EMPTY, frameSrc: 'http://preview.localhost/' });
    expect(plain.root.textContent).not.toContain(en.lastValidVersion);
    const lastValid = mount({
      ...EMPTY,
      frameSrc: 'http://preview.localhost/',
      lastValid: true,
    });
    expect(lastValid.root.querySelector('p[role="status"]')?.textContent).toBe(
      en.lastValidVersion,
    );
  });
});

/** A ResizeObserver the test drives: `resize` reports a new size of the pane's scroll area. */
function stubResizeObserver() {
  const state = { callback: (() => undefined) as ResizeObserverCallback };
  const observed = vi.fn();
  const disconnect = vi.fn();
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(callback: ResizeObserverCallback) {
        state.callback = callback;
      }
      observe(target: Element) {
        observed(target.className);
      }
      unobserve() {}
      disconnect() {
        disconnect();
      }
    },
  );
  const resize = (width: number, height: number) =>
    act(async () => {
      state.callback(
        [{ contentRect: { width, height } } as ResizeObserverEntry],
        {} as ResizeObserver,
      );
    });
  return { resize, observed, disconnect };
}

function iframeOf(root: HTMLElement): HTMLIFrameElement {
  const iframe = root.querySelector('iframe');
  if (iframe === null) throw new Error('no iframe');
  return iframe;
}

function buttonNamed(root: HTMLElement, name: string): HTMLButtonElement {
  const button = [...root.querySelectorAll('button')].find(
    (item) => item.textContent === name,
  );
  if (button === undefined) throw new Error(`no ${name} button`);
  return button;
}

function control(initial: PreviewSettings) {
  const onChange = vi.fn();
  return { preview: createPreviewControl(initial, onChange), onChange };
}

describe('the preview toolbar', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('draws the four buttons as icons that keep their words, hidden, and show them in a tooltip with no title', () => {
    const { root } = mount(EMPTY);
    const buttons = [...root.querySelectorAll<HTMLButtonElement>('button')];
    expect(
      buttons.map((button) => [
        button.className,
        button.getAttribute('data-tip'),
        button.querySelectorAll('svg').length,
        button.querySelector('.visually-hidden')?.textContent,
        button.hasAttribute('title'),
      ]),
    ).toStrictEqual([
      ['panel-toggle btn-icon', 'Hide panel (Ctrl+\\)', 1, 'Hide panel', false],
      ['btn-icon', 'Fit', 1, 'Fit', false],
      ['btn-icon', 'Previous page', 1, 'Previous page', false],
      ['btn-icon', 'Reload preview', 1, 'Reload preview', false],
    ]);
  });

  it('shows the icon of each button, drawn by its name', () => {
    const { root } = mount(EMPTY);
    const first = (name: string) =>
      buttonNamed(root, name).querySelector('svg')?.innerHTML;
    const icons = ['Hide panel', 'Fit', 'Reload preview'].map(first);
    expect(new Set(icons).size).toBe(3);
    expect(icons[0]).toContain('<rect');
    expect(icons[1]).toContain('M4 9V5');
    expect(icons[2]).toContain('M20 11');
  });

  it('puts the shortcut in the panel toggle tooltip, as Command on Apple, and follows the panel state', () => {
    const apple = vi
      .spyOn(navigator, 'platform', 'get')
      .mockReturnValue('MacIntel');
    try {
      expect(
        mount(EMPTY).root.querySelector('button')?.getAttribute('data-tip'),
      ).toBe('Hide panel (⌘\\)');
      expect(
        mount(EMPTY, { hidden: true })
          .root.querySelector('button')
          ?.getAttribute('data-tip'),
      ).toBe('Show panel (⌘\\)');
    } finally {
      apple.mockRestore();
    }
    expect(
      mount(EMPTY, { hidden: true })
        .root.querySelector('button')
        ?.getAttribute('data-tip'),
    ).toBe('Show panel (Ctrl+\\)');
  });

  it('marks the width select with a monitor and a caret, and reads its label out without drawing it', () => {
    const { root } = mount(EMPTY);
    const label = root.querySelector('label.preview-width');
    expect(label?.firstElementChild?.className).toBe('visually-hidden');
    expect(label?.firstElementChild?.textContent).toBe('Width');
    expect(
      [...(label?.children ?? [])].map((child) => child.tagName),
    ).toStrictEqual(['SPAN', 'svg', 'SELECT', 'svg']);
    expect(label?.querySelector('svg.width-icon')).not.toBeNull();
    expect(label?.querySelector('svg.width-caret')).not.toBeNull();
    expect(label?.querySelector('svg.width-icon')?.nextElementSibling).toBe(
      label?.querySelector('select'),
    );
  });

  it('separates the groups of the toolbar with rules that are not read out', () => {
    const { root } = mount(EMPTY);
    const classes = (of: string) =>
      [...(root.querySelector(of)?.children ?? [])].map(
        (child) => child.className || child.tagName,
      );
    expect(classes('.preview-tools')).toStrictEqual([
      'preview-controls',
      'preview-nav',
      'preview-balance',
    ]);
    expect(classes('.preview-controls')).toStrictEqual([
      'panel-toggle btn-icon',
      'tool-separator',
      'preview-width',
      'btn-icon',
      'tool-separator',
      'preview-clicks',
    ]);
    expect(classes('.preview-nav')).toStrictEqual(['btn-icon', 'btn-icon']);
    expect(
      root.querySelector('.preview-balance')?.getAttribute('aria-hidden'),
    ).toBe('true');
    for (const rule of root.querySelectorAll('.tool-separator'))
      expect(rule.getAttribute('aria-hidden')).toBe('true');
  });

  it('has a width select with the three widths in order, Desktop first and chosen', () => {
    const { root } = mount(EMPTY);
    const select = root.querySelector('select');
    expect(select?.closest('label')?.textContent).toContain('Width');
    expect(
      [...(select?.querySelectorAll('option') ?? [])].map((option) => [
        option.value,
        option.textContent,
      ]),
    ).toStrictEqual([
      ['desktop', 'Desktop (1024 px)'],
      ['tablet', 'Tablet (768 px)'],
      ['mobile', 'Mobile (390 px)'],
    ]);
    expect(select?.value).toBe('desktop');
  });

  it('has the Fit toggle on by default, with its hint as a description, and keeps it before Reload', () => {
    const { root } = mount(EMPTY);
    const fit = buttonNamed(root, 'Fit');
    expect(fit.getAttribute('aria-pressed')).toBe('true');
    expect(fit.getAttribute('aria-description')).toBe(en.previewFitHint);
    expect(fit.hasAttribute('title')).toBe(false);
    expect(
      [...root.querySelectorAll('button')].map((item) => item.textContent),
    ).toStrictEqual(['Hide panel', 'Fit', 'Previous page', 'Reload preview']);
  });

  it('starts from the settings the browser kept', () => {
    const { preview } = control({ size: 'mobile', fit: false });
    const { root } = mount(EMPTY, { preview });
    expect(root.querySelector('select')?.value).toBe('mobile');
    expect(buttonNamed(root, 'Fit').getAttribute('aria-pressed')).toBe('false');
    expect(iframeOf(root).style.width).toBe('390px');
  });

  it('keeps the width choice, and resizes the same iframe without loading it again', async () => {
    const { preview, onChange } = control({ size: 'desktop', fit: true });
    const { root, shell } = mount(
      { ...EMPTY, frameSrc: 'http://preview.localhost/' },
      { preview },
    );
    const iframe = iframeOf(root);
    expect(iframe.style.width).toBe('1024px');
    const select = root.querySelector('select');
    if (select === null) throw new Error('no select');
    await act(async () => {
      select.value = 'tablet';
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(onChange).toHaveBeenCalledExactlyOnceWith({
      size: 'tablet',
      fit: true,
    });
    expect(iframeOf(root)).toBe(iframe);
    expect(iframe.style.width).toBe('768px');
    expect(iframe.getAttribute('src')).toBe('http://preview.localhost/');
    expect(shell.frameLoaded).not.toHaveBeenCalled();
    expect(select.value).toBe('tablet');
  });

  it('ignores a width that is none of the three', async () => {
    const { preview, onChange } = control({ size: 'desktop', fit: true });
    const { root } = mount(EMPTY, { preview });
    const select = root.querySelector('select');
    if (select === null) throw new Error('no select');
    const option = document.createElement('option');
    option.value = 'constructor';
    select.append(option);
    await act(async () => {
      select.value = 'constructor';
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(onChange).not.toHaveBeenCalled();
    expect(iframeOf(root).style.width).toBe('1024px');
  });

  it('toggles Fit, keeps the choice with the width, and reports the state', async () => {
    const { preview, onChange } = control({ size: 'tablet', fit: true });
    const { root } = mount(EMPTY, { preview });
    await act(async () => {
      buttonNamed(root, 'Fit').click();
    });
    expect(onChange).toHaveBeenLastCalledWith({ size: 'tablet', fit: false });
    expect(buttonNamed(root, 'Fit').getAttribute('aria-pressed')).toBe('false');
    await act(async () => {
      buttonNamed(root, 'Fit').click();
    });
    expect(onChange).toHaveBeenLastCalledWith({ size: 'tablet', fit: true });
    expect(buttonNamed(root, 'Fit').getAttribute('aria-pressed')).toBe('true');
  });

  it('changes nothing when no choice is kept (no control given)', async () => {
    const { root } = mount(EMPTY);
    await act(async () => {
      buttonNamed(root, 'Fit').click();
    });
    expect(buttonNamed(root, 'Fit').getAttribute('aria-pressed')).toBe('false');
  });

  it('scales a frame wider than its pane from the top left, and fills the pane height', async () => {
    const { resize, observed } = stubResizeObserver();
    const { root } = mount(EMPTY);
    expect(observed).toHaveBeenCalledExactlyOnceWith('preview-stage');
    await resize(512, 400);
    const iframe = iframeOf(root);
    expect(iframe.style.width).toBe('1024px');
    expect(iframe.style.height).toBe('800px');
    expect(iframe.style.transform).toBe('scale(0.5)');
    const box = root.querySelector<HTMLElement>('.preview-box');
    expect(box?.style.width).toBe('512px');
    expect(box?.style.height).toBe('400px');
    expect(iframe.parentElement).toBe(box);
  });

  it('takes the room of the Edit edge out of the first measure, as the observer does', async () => {
    stubResizeObserver();
    // The stage's client size counts its 5 px of padding on each side; the frame fits the 512 x 400 inside it.
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(522);
    vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(410);
    const { root } = mount(EMPTY);
    await act(async () => undefined);
    expect(iframeOf(root).style.transform).toBe('scale(0.5)');
    const box = root.querySelector<HTMLElement>('.preview-box');
    expect(box?.style.width).toBe('512px');
    expect(box?.style.height).toBe('400px');
    vi.restoreAllMocks();
  });

  it('never scales up, and shows the frame at its real size when Fit is off', async () => {
    const { resize } = stubResizeObserver();
    const { preview } = control({ size: 'desktop', fit: true });
    const { root } = mount(EMPTY, { preview });
    await resize(2000, 500);
    expect(iframeOf(root).style.transform).toBe('none');
    expect(iframeOf(root).style.width).toBe('1024px');
    expect(iframeOf(root).style.height).toBe('500px');
    await resize(512, 500);
    expect(iframeOf(root).style.transform).toBe('scale(0.5)');
    await act(async () => {
      buttonNamed(root, 'Fit').click();
    });
    expect(iframeOf(root).style.transform).toBe('none');
    expect(iframeOf(root).style.height).toBe('500px');
    expect(root.querySelector<HTMLElement>('.preview-box')?.style.width).toBe(
      '1024px',
    );
  });

  it('refits when the pane changes, as it does when the panel is hidden', async () => {
    const { resize } = stubResizeObserver();
    const { root } = mount(EMPTY);
    await resize(992, 600);
    expect(iframeOf(root).style.transform).toBe(`scale(${992 / 1024})`);
    await resize(1408, 600);
    expect(iframeOf(root).style.transform).toBe('none');
    await resize(512, 600);
    expect(iframeOf(root).style.transform).toBe('scale(0.5)');
  });

  it('refits to the new width at once when the width changes in a scaled pane', async () => {
    const { resize } = stubResizeObserver();
    const { root } = mount(EMPTY);
    await resize(600, 300);
    const select = root.querySelector('select');
    if (select === null) throw new Error('no select');
    await act(async () => {
      select.value = 'mobile';
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(iframeOf(root).style.width).toBe('390px');
    expect(iframeOf(root).style.transform).toBe('none');
    await act(async () => {
      select.value = 'tablet';
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(iframeOf(root).style.transform).toBe(`scale(${600 / 768})`);
  });

  it('stops watching the pane when the frame goes away, and works without a ResizeObserver', () => {
    const { disconnect } = stubResizeObserver();
    const { root } = mount(EMPTY);
    expect(disconnect).not.toHaveBeenCalled();
    render(null, root);
    expect(disconnect).toHaveBeenCalledOnce();
    vi.stubGlobal('ResizeObserver', undefined);
    const bare = mount(EMPTY);
    expect(iframeOf(bare.root).style.width).toBe('1024px');
  });

  it('puts the status messages on a line under the toolbar, and no line when there are none', () => {
    const none = mount(EMPTY);
    expect(none.root.querySelector('.preview-status')).toBeNull();
    const all = mount({
      ...EMPTY,
      frameText: 'The preview node is starting.',
      unanswered: true,
      lastValid: true,
    });
    const status = all.root.querySelector('.preview-status');
    expect(status?.previousElementSibling?.className).toBe('preview-tools');
    expect(
      [...(status?.children ?? [])].map((item) => [
        item.getAttribute('role'),
        item.textContent,
      ]),
    ).toStrictEqual([
      ['status', 'The preview node is starting.'],
      ['alert', en.previewUnanswered],
      ['status', en.lastValidVersion],
    ]);
    expect(all.root.querySelector('.preview-tools p')).toBeNull();
  });
});

describe('Frame, the cover of a page the changes remove', () => {
  const MISSING: ShellView = {
    ...EMPTY,
    pageMissing: true,
  };

  function coverOf(root: HTMLElement): HTMLElement {
    const cover = root.querySelector<HTMLElement>('.preview-cover');
    if (cover === null) throw new Error('no cover');
    return cover;
  }

  function buttonsOf(cover: HTMLElement): (string | null)[] {
    return [...cover.querySelectorAll('button')].map(
      (button) => button.textContent,
    );
  }

  it('offers Discard changes and the way home while the open document has changes, and announces only the first line', () => {
    const { root } = mount(MISSING, {
      openDocument: { offersDiscard: true, busy: false, discard: vi.fn() },
    });
    const cover = coverOf(root);
    expect(cover.querySelector('[role="status"]')?.textContent).toBe(
      en.pageMissing,
    );
    expect(
      [...cover.querySelectorAll('p')].map((item) => item.textContent),
    ).toEqual([en.pageMissing, en.pageMissingDiscard]);
    expect(buttonsOf(cover)).toEqual([en.discardChanges, en.goHomePage]);
  });

  it('offers only the way home, with the help for undoing the change, when the open document has no changes', () => {
    const { root } = mount(MISSING, {
      openDocument: { offersDiscard: false, busy: false, discard: vi.fn() },
    });
    const cover = coverOf(root);
    expect(
      [...cover.querySelectorAll('p')].map((item) => item.textContent),
    ).toEqual([en.pageMissing, en.pageMissingUndo]);
    expect(buttonsOf(cover)).toEqual([en.goHomePage]);
  });

  it('offers only the way home when no document is open', () => {
    const { root } = mount(MISSING);
    expect(buttonsOf(coverOf(root))).toEqual([en.goHomePage]);
  });

  it('names no change, and offers only the way home, when nothing is unsaved or waiting to be published', () => {
    const { root } = mount(MISSING, { quietMissing: true });
    const cover = coverOf(root);
    expect(cover.querySelector('[role="status"]')?.textContent).toBe(
      en.pageMissingQuiet,
    );
    expect(
      [...cover.querySelectorAll('p')].map((item) => item.textContent),
    ).toEqual([en.pageMissingQuiet]);
    expect(buttonsOf(cover)).toEqual([en.goHomePage]);
  });

  it('keeps the wording of a change when the change is unsaved, even with no document open', () => {
    const { root } = mount(MISSING, { quietMissing: false });
    expect(
      [...coverOf(root).querySelectorAll('p')].map((item) => item.textContent),
    ).toEqual([en.pageMissing, en.pageMissingUndo]);
  });

  it('keeps the page-hidden wording when the open document is the hidden one, even with nothing changed', () => {
    const { root } = mount(MISSING, {
      quietMissing: true,
      openDocument: {
        offersDiscard: false,
        busy: false,
        discard: vi.fn(),
        showAgain: vi.fn(),
      },
    });
    expect(coverOf(root).querySelector('[role="status"]')?.textContent).toBe(
      en.pageHidden,
    );
  });

  it('opens the home page of the preview, and keeps the changes', () => {
    const control = { offersDiscard: true, busy: false, discard: vi.fn() };
    const { root, shell } = mount(MISSING, { openDocument: control });
    buttonNamed(root, en.goHomePage).click();
    expect(shell.openPage).toHaveBeenCalledWith('/');
    expect(control.discard).not.toHaveBeenCalled();
  });

  it("drops the open document's changes once when Discard changes is pressed", () => {
    const control = { offersDiscard: true, busy: false, discard: vi.fn() };
    const { root } = mount(MISSING, { openDocument: control });
    buttonNamed(root, en.discardChanges).click();
    expect(control.discard).toHaveBeenCalledOnce();
  });

  it('refuses Discard changes while a save runs, and says so to the assistive technology', () => {
    const control = { offersDiscard: true, busy: true, discard: vi.fn() };
    const { root } = mount(MISSING, { openDocument: control });
    const button = buttonNamed(root, en.discardChanges);
    expect(button.getAttribute('aria-disabled')).toBe('true');
    button.click();
    expect(control.discard).not.toHaveBeenCalled();
  });

  it('keeps the cover with the way home when the discard does not bring the page back, and keeps the focus on that button', () => {
    const control = { offersDiscard: true, busy: false, discard: vi.fn() };
    const { root, draw } = mount(MISSING, { openDocument: control });
    const discard = buttonNamed(root, en.discardChanges);
    discard.focus();
    discard.click();
    // The discard has dropped the changes, and the page is still missing: the cover now offers only the way home.
    draw(MISSING, { offersDiscard: false, busy: false, discard: vi.fn() });
    const cover = coverOf(root);
    expect(buttonsOf(cover)).toEqual([en.goHomePage]);
    expect(cover.querySelectorAll('p')[1]?.textContent).toBe(
      en.pageMissingUndo,
    );
    expect(document.activeElement).toBe(buttonNamed(root, en.goHomePage));
  });

  it('moves the focus to Reload preview when the page is back after the way home', () => {
    const { root, draw } = mount(MISSING);
    const home = buttonNamed(root, en.goHomePage);
    home.focus();
    home.click();
    draw({ ...MISSING, pageMissing: false });
    expect(root.querySelector('.preview-cover')).toBeNull();
    expect(document.activeElement).toBe(buttonNamed(root, en.reloadPreview));
  });

  it('moves the focus to Reload preview when Discard changes brings the page back', () => {
    const control = { offersDiscard: true, busy: false, discard: vi.fn() };
    const { root, draw } = mount(MISSING, { openDocument: control });
    const discard = buttonNamed(root, en.discardChanges);
    discard.focus();
    discard.click();
    draw(
      { ...MISSING, pageMissing: false },
      { offersDiscard: false, busy: false, discard: vi.fn() },
    );
    expect(root.querySelector('.preview-cover')).toBeNull();
    expect(document.activeElement).toBe(buttonNamed(root, en.reloadPreview));
  });

  it('does not move the focus into the cover when it appears', () => {
    const { root } = mount(MISSING, {
      openDocument: { offersDiscard: true, busy: false, discard: vi.fn() },
    });
    expect(root.contains(document.activeElement)).toBe(false);
  });

  it('does not take the focus from a field the user is in when the cover goes by itself', () => {
    const { root, draw } = mount(EMPTY);
    const field = document.createElement('input');
    document.body.append(field);
    field.focus();
    draw(MISSING);
    expect(root.querySelector('.preview-cover')).not.toBeNull();
    draw({ ...MISSING, pageMissing: false });
    expect(root.querySelector('.preview-cover')).toBeNull();
    expect(document.activeElement).toBe(field);
  });

  it('leaves the focus in a field when the page comes back after a discard that did not bring it back', () => {
    const control = { offersDiscard: true, busy: false, discard: vi.fn() };
    const { root, draw } = mount(MISSING, { openDocument: control });
    const discard = buttonNamed(root, en.discardChanges);
    discard.focus();
    discard.click();
    const undone = { offersDiscard: false, busy: false, discard: vi.fn() };
    draw(MISSING, undone);
    const field = document.createElement('input');
    document.body.append(field);
    field.focus();
    draw({ ...MISSING, pageMissing: false }, undone);
    expect(root.querySelector('.preview-cover')).toBeNull();
    expect(document.activeElement).toBe(field);
  });

  it('leaves the focus in a field when the page comes back by itself after a discard refused during a save', () => {
    const control = { offersDiscard: true, busy: true, discard: vi.fn() };
    const { root, draw } = mount(MISSING, { openDocument: control });
    buttonNamed(root, en.discardChanges).click();
    const field = document.createElement('input');
    document.body.append(field);
    field.focus();
    draw({ ...MISSING, pageMissing: false }, control);
    expect(root.querySelector('.preview-cover')).toBeNull();
    expect(document.activeElement).toBe(field);
  });

  it('does not take the focus when a second cover goes by itself, after the first one was used', () => {
    const { root, draw } = mount(MISSING);
    const home = buttonNamed(root, en.goHomePage);
    home.focus();
    home.click();
    draw({ ...MISSING, pageMissing: false });
    expect(document.activeElement).toBe(buttonNamed(root, en.reloadPreview));
    const field = document.createElement('input');
    document.body.append(field);
    field.focus();
    draw(MISSING);
    expect(root.querySelector('.preview-cover')).not.toBeNull();
    draw({ ...MISSING, pageMissing: false });
    expect(root.querySelector('.preview-cover')).toBeNull();
    expect(document.activeElement).toBe(field);
  });
});

describe('Frame, the cover of a page whose document is switched off', () => {
  const MISSING: ShellView = { ...EMPTY, pageMissing: true };

  it('says the page is hidden and offers to show it again, with no Discard', () => {
    const showAgain = vi.fn();
    const discard = vi.fn();
    const { root } = mount(MISSING, {
      openDocument: {
        offersDiscard: true,
        busy: false,
        discard,
        showAgain,
      },
    });
    const cover = root.querySelector('.preview-cover');
    expect(
      [...(cover?.querySelectorAll('p') ?? [])].map((p) => p.textContent),
    ).toEqual(['This page is now hidden on the site.']);
    expect(cover?.querySelector('[role="status"]')?.textContent).toBe(
      en.pageHidden,
    );
    expect(
      [...(cover?.querySelectorAll('button') ?? [])].map((b) => b.textContent),
    ).toEqual(['Show it again', en.goHomePage]);
    buttonNamed(root, en.showAgain).click();
    expect(showAgain).toHaveBeenCalledOnce();
    expect(discard).not.toHaveBeenCalled();
  });
});

describe('Frame, the wait while the site opens', () => {
  const READY = 'http://preview.localhost/';

  /** Mounts inside act, so the effects of the first paint (the 20 s timer) run before the clock moves. */
  const mountInAct = async (
    view: ShellView,
    panel?: Parameters<typeof mount>[1],
  ) => {
    let mounted: ReturnType<typeof mount> | undefined;
    await act(() => {
      mounted = mount(view, panel);
    });
    return mounted as ReturnType<typeof mount>;
  };

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('shows the page shape and the opening pill from the first paint, hidden from assistive technology', () => {
    const { root } = mount({ ...EMPTY, frameText: en.frameWaiting });
    const wait = root.querySelector('.preview-box > .preview-starting');
    expect(
      wait?.querySelector('.starting-shape')?.getAttribute('aria-hidden'),
    ).toBe('true');
    expect(wait?.querySelector('[role="status"]')?.textContent).toBe(
      en.openingSite,
    );
    expect(root.querySelector('.preview-status')).toBeNull();
    expect(root.querySelector('iframe')?.inert).toBe(true);
  });

  it('shows the same pill while the node restarts, and says the start is slow after 20 s', async () => {
    const { root } = await mountInAct({
      ...EMPTY,
      frameText: en.nodeRestarting,
    });
    const pill = () => root.querySelector('.starting-pill')?.textContent;
    expect(pill()).toBe(en.openingSite);
    await act(() => {
      vi.advanceTimersByTime(19_999);
    });
    expect(pill()).toBe(en.openingSite);
    await act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(pill()).toBe(en.slowStart);
  });

  it('says the first build instead, and does not say the start is slow', async () => {
    const { root } = await mountInAct({
      ...EMPTY,
      frameText: en.nodeStarting,
      firstBuild: true,
    });
    await act(() => {
      vi.advanceTimersByTime(20_000);
    });
    expect(root.querySelector('.starting-pill')?.textContent).toBe(
      en.firstBuildStart,
    );
  });

  it('counts the 20 s from the end of a first build, not from its start', async () => {
    const { root, draw } = await mountInAct({
      ...EMPTY,
      frameText: en.nodeStopped,
      frameWaits: true,
      firstBuild: true,
    });
    const pill = () => root.querySelector('.starting-pill')?.textContent;
    await act(() => {
      vi.advanceTimersByTime(25_000);
    });
    expect(pill()).toBe(en.firstBuildStart);
    await act(() => {
      draw({ ...EMPTY, frameText: en.nodeStarting, frameWaits: true });
    });
    expect(pill()).toBe(en.openingSite);
    await act(() => {
      vi.advanceTimersByTime(19_999);
    });
    expect(pill()).toBe(en.openingSite);
    await act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(pill()).toBe(en.slowStart);
  });

  it('keeps the node line, with no shape, when the node failed or stopped', () => {
    for (const frameText of [en.nodeStopped, en.nodeFailed('boom')]) {
      const { root } = mount({ ...EMPTY, frameText, frameWaits: false });
      expect(root.querySelector('.preview-starting')).toBeNull();
      expect(
        root.querySelector('.preview-status [role="status"]')?.textContent,
      ).toBe(frameText);
    }
  });

  it('shows no wait when the preview does not answer', () => {
    const { root } = mount({
      ...EMPTY,
      frameText: en.nodeStarting,
      unanswered: true,
    });
    expect(root.querySelector('.preview-starting')).toBeNull();
    expect(root.querySelector('[role="alert"]')?.textContent).toBe(
      en.previewUnanswered,
    );
  });

  it('does not take the load of an empty frame for the page being drawn', async () => {
    const { root } = mount(EMPTY);
    await act(() => {
      root.querySelector('iframe')?.dispatchEvent(new Event('load'));
    });
    expect(root.querySelector('.preview-starting')?.className).toBe(
      'preview-starting',
    );
  });

  it('stays faded out once the frame loads the page, and does not show the wait again after a restart', async () => {
    const { root, draw } = mount({ ...EMPTY, frameSrc: READY });
    expect(root.querySelector('.starting-pill')?.textContent).toBe(
      en.openingSite,
    );
    await act(() => {
      root.querySelector('iframe')?.dispatchEvent(new Event('load'));
    });
    expect(root.querySelector('.preview-starting')?.className).toBe(
      'preview-starting leaving',
    );
    expect(root.querySelector('.starting-pill')).toBeNull();
    await act(() => {
      draw({ ...EMPTY, frameSrc: READY, frameText: en.nodeRestarting });
    });
    expect(root.querySelector('.starting-pill')).toBeNull();
    expect(
      root.querySelector('.preview-status [role="status"]')?.textContent,
    ).toBe(en.nodeRestarting);
  });

  it('stays faded out at the first ready of the page', async () => {
    const { root, draw } = mount({ ...EMPTY, frameSrc: READY });
    await act(() => {
      draw({ ...EMPTY, frameSrc: READY, path: '/' });
    });
    expect(root.querySelector('.preview-starting')?.className).toBe(
      'preview-starting leaving',
    );
  });

  it('leaves the frame once the fade is over, so the Edit edge of the box shows again', async () => {
    const { root } = await mountInAct({ ...EMPTY, frameSrc: READY });
    await act(() => {
      root.querySelector('iframe')?.dispatchEvent(new Event('load'));
    });
    expect(root.querySelector('.preview-starting')).not.toBeNull();
    await act(() => {
      vi.advanceTimersByTime(299);
    });
    expect(root.querySelector('.preview-starting')).not.toBeNull();
    await act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(root.querySelector('.preview-starting')).toBeNull();
    expect(root.querySelector('.preview-box')).not.toBeNull();
  });

  it('shows no wait for a page that is drawn, though its node is starting again', async () => {
    const { root, draw } = await mountInAct({ ...EMPTY, path: '/' });
    await act(() => {
      vi.advanceTimersByTime(300);
    });
    await act(() => {
      draw({ ...EMPTY, path: '/', frameText: en.nodeStarting });
    });
    expect(root.querySelector('.preview-starting')).toBeNull();
    expect(
      root.querySelector('.preview-status [role="status"]')?.textContent,
    ).toBe(en.nodeStarting);
  });
});

describe('keepPlaceShown', () => {
  /** A pane 400 wide, scrolled to 100: it shows the stage from 100 to 500, and a place needs 64 of room on both sides. */
  const paneAt = (x: number): number => {
    const stage = document.createElement('div');
    Object.defineProperty(stage, 'clientWidth', { value: 400 });
    stage.scrollLeft = 100;
    // The place as the stage has it: its 5 px of room come before the page.
    keepPlaceShown(stage, x - 5);
    return stage.scrollLeft;
  };

  it.each([164, 300, 436])(
    'leaves the pane alone for a place well shown at %i',
    (at) => {
      expect(paneAt(at)).toBe(100);
    },
  );

  it.each([
    [163, -37],
    [437, 237],
    [900, 700],
  ])('brings the place at %i to the middle', (at, scrolled) => {
    // A browser holds a place left of the middle at 0; this environment keeps the number as set.
    expect(paneAt(at)).toBe(scrolled);
  });
});

describe('the address above the preview', () => {
  const parts = [
    { name: 'Home', page: '/', current: false },
    { name: 'blog', page: '/blog', current: false },
    { name: 'page', current: false },
    { name: '2', current: true },
  ];
  const addressOf = (root: HTMLElement) => {
    const nav = root.querySelector('nav.page-trail');
    if (nav === null) throw new Error('no address');
    return nav;
  };

  it('is a named navigation with the path as its title, after the back arrow and Reload', () => {
    const { root } = mount(
      { ...EMPTY, path: '/blog/page/2' },
      { address: { parts, onPage: vi.fn() } },
    );
    const nav = addressOf(root);
    expect(nav.getAttribute('aria-label')).toBe('Page');
    expect(nav.getAttribute('title')).toBe('/blog/page/2');
    expect(nav.parentElement?.className).toBe('preview-nav');
    expect(nav.previousElementSibling?.textContent).toBe('Reload preview');
    expect(nav.textContent).toBe('Home/blog/page/2');
  });

  it('keeps the first part, the parts between and the last part apart, with separators that are not read out', () => {
    const { root } = mount(EMPTY, { address: { parts, onPage: vi.fn() } });
    expect(
      [...addressOf(root).children].map((child) => [
        child.className,
        child.textContent,
      ]),
    ).toStrictEqual([
      ['trail-first', 'Home'],
      ['trail-middle', '/blog/page'],
      ['trail-last', '/2'],
    ]);
    const separators = root.querySelectorAll('.trail-separator');
    expect(separators).toHaveLength(3);
    for (const separator of separators)
      expect(separator.getAttribute('aria-hidden')).toBe('true');
  });

  it('makes a button of each part with a page, plain words of the rest, and marks the page on screen', () => {
    const { root } = mount(EMPTY, { address: { parts, onPage: vi.fn() } });
    const words = [
      ...addressOf(root).querySelectorAll(
        ':is(button, span):not(.trail-separator):not([class*="trail-first"], [class*="trail-middle"], [class*="trail-last"])',
      ),
    ];
    expect(
      words.map((word) => [
        word.tagName,
        word.className,
        word.getAttribute('aria-current'),
        word.textContent,
      ]),
    ).toStrictEqual([
      ['BUTTON', 'trail-link', null, 'Home'],
      ['BUTTON', 'trail-link', null, 'blog'],
      ['SPAN', 'trail-text', null, 'page'],
      ['SPAN', 'trail-current', 'page', '2'],
    ]);
  });

  it('shows the home page as its one part, current', () => {
    const { root } = mount(EMPTY, {
      address: { parts: [{ name: 'Home', current: true }], onPage: vi.fn() },
    });
    expect(addressOf(root).children).toHaveLength(1);
    expect(root.querySelector('.trail-current')?.textContent).toBe('Home');
    expect(root.querySelector('.trail-separator')).toBeNull();
  });

  it('asks for the page of a link, and not while the node is away', () => {
    const onPage = vi.fn();
    const { root } = mount(EMPTY, { address: { parts, onPage } });
    buttonNamed(root, 'blog').click();
    expect(onPage.mock.calls).toStrictEqual([['/blog']]);
    expect(buttonNamed(root, 'blog').hasAttribute('aria-disabled')).toBe(false);
    const away = mount(
      { ...EMPTY, frameText: 'The preview node is starting.' },
      { address: { parts, onPage } },
    );
    const link = buttonNamed(away.root, 'blog');
    expect(link.getAttribute('aria-disabled')).toBe('true');
    link.click();
    expect(onPage).toHaveBeenCalledOnce();
  });

  it.each([
    ['the keyboard', true, [[{ block: 'nearest', inline: 'nearest' }]]],
    ['a press of the pointer', false, []],
  ])(
    'brings a link whole into view when %s gives it the focus',
    (_name, keyboard, calls) => {
      const { root } = mount(EMPTY, { address: { parts, onPage: vi.fn() } });
      const link = buttonNamed(root, 'blog');
      const scroll = vi.fn();
      link.scrollIntoView = scroll;
      link.matches = ((selector: string) =>
        keyboard && selector === ':focus-visible') as typeof link.matches;
      link.dispatchEvent(new FocusEvent('focus'));
      expect(scroll.mock.calls).toStrictEqual(calls);
    },
  );

  it('draws no address before the first page', () => {
    expect(mount(EMPTY).root.querySelector('.page-trail')).toBeNull();
  });

  const back = (view: ShellView) => {
    const { root, shell } = mount(view);
    const button = buttonNamed(root, 'Previous page');
    button.click();
    return [
      button.getAttribute('aria-disabled'),
      vi.mocked(shell.back).mock.calls.length,
      button.getAttribute('data-tip'),
    ];
  };
  const history = { trail: ['/', '/faq'], seen: ['/', '/faq'] };

  it('has a back arrow that asks the shell for the page before', () => {
    expect(back({ ...EMPTY, path: '/faq', history })).toStrictEqual([
      null,
      1,
      'Previous page',
    ]);
  });

  it.each<[string, ShellView]>([
    ['no page has been shown', EMPTY],
    [
      'the page on screen is the only one',
      { ...EMPTY, path: '/', history: { trail: ['/'], seen: ['/'] } },
    ],
    [
      'the node is away',
      { ...EMPTY, path: '/faq', history, frameText: 'Starting.' },
    ],
  ])('greys the back arrow out when %s', (_name, view) => {
    expect(back(view)).toStrictEqual(['true', 0, 'Previous page']);
  });

  it('keeps the back arrow on an address with no page, when a page was shown before it', () => {
    const view = {
      ...EMPTY,
      path: '/nothing',
      history: { trail: ['/'], seen: ['/'] },
    };
    expect(back(view)[0]).toBeNull();
  });
});

describe('Frame, the tag of a hidden page that renders', () => {
  const RENDERED: ShellView = {
    ...EMPTY,
    frameWaits: false,
    frameSrc: 'https://preview.test/blog/blog-1',
    path: '/blog/blog-1',
  };

  const ADDRESS = {
    parts: [
      { name: 'Home', page: '/', current: false },
      { name: 'blog', page: '/blog', current: false },
      { name: 'blog-1', current: true },
    ],
    onPage: vi.fn(),
  };

  function tagOf(root: HTMLElement): HTMLElement | null {
    return root.querySelector<HTMLElement>('.preview-hidden-tag');
  }

  it.each([
    ['English', en, 'Hidden page'],
    ['Spanish', es, 'Página oculta'],
  ])(
    'shows the tag after the name of the page in the address, in the %s words',
    (_language, strings, words) => {
      const { root } = mount(RENDERED, {
        hiddenPage: true,
        strings,
        address: ADDRESS,
      });
      const tag = tagOf(root);
      expect(tag?.textContent).toBe(words);
      expect(tag?.parentElement?.className).toBe('page-trail');
      expect(tag?.previousElementSibling?.className).toBe('trail-last');
      expect(tag?.closest('iframe')).toBeNull();
    },
  );

  it('shows no tag when the site does not hide the page', () => {
    const { root } = mount(RENDERED, { hiddenPage: false, address: ADDRESS });
    expect(root.querySelector('.trail-last')).not.toBeNull();
    expect(tagOf(root)).toBeNull();
  });

  it('shows no tag on the cover of a page that does not render', () => {
    const { root } = mount(
      { ...RENDERED, pageMissing: true },
      { hiddenPage: true, address: ADDRESS },
    );
    expect(root.querySelector('.preview-cover')).not.toBeNull();
    expect(tagOf(root)).toBeNull();
  });

  it('shows no tag before any page is drawn', () => {
    const { root } = mount(EMPTY, { hiddenPage: true, address: ADDRESS });
    expect(tagOf(root)).toBeNull();
  });

  it('shows no tag while a line takes the place of a new page', () => {
    const { root } = mount(RENDERED, {
      hiddenPage: true,
      address: ADDRESS,
      newPageLine: 'Fill in the fields first.',
    });
    expect(tagOf(root)).toBeNull();
  });

  it('goes when the page is no longer hidden, and comes back with the switch', () => {
    const { root, draw } = mount(RENDERED, {
      hiddenPage: true,
      address: ADDRESS,
    });
    expect(tagOf(root)?.textContent).toBe(en.hiddenPageTag);
    draw(RENDERED, undefined, false);
    expect(tagOf(root)).toBeNull();
    draw(RENDERED, undefined, true);
    expect(tagOf(root)?.textContent).toBe(en.hiddenPageTag);
  });
});

describe('Frame while another page is opening', () => {
  const loaded: ShellView = {
    ...EMPTY,
    frameSrc: 'http://preview.localhost/',
    path: '/',
    frameWaits: false,
  };
  const said = (root: Element) =>
    root.querySelector('.preview-pane > [aria-live]')?.textContent;

  it('covers the page with a ring and no words, says it to a screen reader, and keeps Tab out', () => {
    const { root, draw } = mount(loaded);
    const live = root.querySelector('.preview-pane > [aria-live]');
    expect(live?.textContent).toBe('');
    expect(root.querySelector('.preview-opening')).toBeNull();

    draw({ ...loaded, opening: true });
    const veil = root.querySelector('.preview-box > .preview-opening');
    expect(veil?.textContent).toBe('');
    expect(
      veil?.querySelector('.preview-wheel')?.getAttribute('aria-hidden'),
    ).toBe('true');
    expect(veil?.querySelector('[tabindex], button, a')).toBeNull();
    // The same region as before: one that appears with its text is not always read.
    expect(root.querySelector('.preview-pane > [aria-live]')).toBe(live);
    expect(live?.textContent).toBe(en.openingSite);
    expect(root.querySelector('iframe')?.inert).toBe(true);

    draw(loaded);
    expect(root.querySelector('.preview-opening')).toBeNull();
    expect(said(root)).toBe('');
    expect(root.querySelector('iframe')?.inert).toBe(false);
  });

  it('shows no veil before the first page, where the wait already says it, and one from then on', () => {
    const { root, draw } = mount({ ...EMPTY, opening: true });
    expect(root.querySelector('.preview-starting')).not.toBeNull();
    expect(root.querySelector('.preview-opening')).toBeNull();
    expect(said(root)).toBe('');
    draw({ ...loaded, opening: true });
    expect(root.querySelector('.preview-opening')).not.toBeNull();
  });
});
