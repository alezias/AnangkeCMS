// @vitest-environment happy-dom
import { signal } from '@preact/signals';
import { createRef, render } from 'preact';
import { act } from 'preact/test-utils';
import type { ClickMessage } from 'preview-protocol';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ShownFields } from '../model/field-map.ts';
import { NO_IMAGE_STATE } from '../model/image-marks.ts';
import type { PreviewSettings } from '../model/preview-width.ts';
import type { Shell, ShellView } from '../shell/shell.ts';
import { en } from '../strings/en.ts';
import { Frame, type PreviewControl } from './frame.tsx';

const EMPTY: ShellView = {
  originOnly: false,
  frameSrc: undefined,
  frameText: undefined,
  unanswered: false,
  path: undefined,
  documents: [],
  collections: [],
  lastValid: false,
  draftErrors: [],
  placeholder: undefined,
  markdownPlugins: undefined,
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
  } = {},
) {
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
  const root = document.createElement('div');
  const toggleRef = createRef<HTMLButtonElement>();
  const panelProps = {
    hidden: panel.hidden ?? false,
    toggle: panel.toggle ?? vi.fn(),
    toggleRef,
  };
  render(
    <Frame
      view={view}
      shell={shell}
      strings={en}
      panel={panelProps}
      {...(panel.preview === undefined ? {} : { preview: panel.preview })}
    />,
    root,
  );
  return { root, shell, toggleRef, panelProps };
}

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
    iframe?.dispatchEvent(new Event('load'));
    expect(shell.frameLoaded).toHaveBeenCalledOnce();
  });

  it('shows why the frame is not loaded, and no 9.4 message while it is not', () => {
    const { root } = mount({
      ...EMPTY,
      frameText: 'The preview node is starting.',
    });
    expect(root.querySelector('[role="status"]')?.textContent).toBe(
      'The preview node is starting.',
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

  it('has the Reload preview button, which asks the shell to reload', () => {
    const { root, shell } = mount(EMPTY);
    const button = [...root.querySelectorAll('button')].find(
      (item) => item.textContent === en.reloadPreview,
    );
    expect(button?.textContent).toBe('Reload preview');
    button?.click();
    expect(shell.reload).toHaveBeenCalledOnce();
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

  it('has the Click to edit toggle, which reports its state and asks the shell to toggle it', async () => {
    const { root, shell } = mount(EMPTY);
    const button = [...root.querySelectorAll('button')].find(
      (item) => item.textContent === en.clickToField,
    );
    if (button === undefined) throw new Error('no Click to edit button');
    expect(button.textContent).toBe('Click to edit');
    expect(button.getAttribute('aria-pressed')).toBe('false');
    button.click();
    expect(shell.setClickToField).toHaveBeenCalledExactlyOnceWith(true);
    render(
      <Frame
        view={EMPTY}
        shell={{ ...shell, clickToField: signal(true) }}
        strings={en}
        panel={{ hidden: false, toggle: vi.fn(), toggleRef: createRef() }}
      />,
      root,
    );
    expect(
      [...root.querySelectorAll('button')]
        .find((item) => item.textContent === en.clickToField)
        ?.getAttribute('aria-pressed'),
    ).toBe('true');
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
  return { preview: { initial, onChange }, onChange };
}

describe('the preview toolbar', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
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

  it('has the Fit toggle on by default, with its hint, and keeps it before Reload and Click to edit', () => {
    const { root } = mount(EMPTY);
    const fit = buttonNamed(root, 'Fit');
    expect(fit.getAttribute('aria-pressed')).toBe('true');
    expect(fit.getAttribute('title')).toBe(en.previewFitHint);
    expect(
      [...root.querySelectorAll('button')].map((item) => item.textContent),
    ).toStrictEqual(['Hide panel', 'Fit', 'Reload preview', 'Click to edit']);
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

  it('shows the page path as a chip, with its name for assistive technology, and none without a path', () => {
    const { root } = mount({ ...EMPTY, path: '/blog/post-1' });
    const chip = root.querySelector('.preview-tools .crumb-page');
    expect(chip?.textContent).toBe('/blog/post-1');
    expect(chip?.closest('.preview-page')?.getAttribute('title')).toBe(
      '/blog/post-1',
    );
    expect(root.querySelector('.preview-page')?.textContent).toBe(
      'Page /blog/post-1',
    );
    expect(mount(EMPTY).root.querySelector('.preview-page')).toBeNull();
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
