// The preview frame: the site, in an iframe on the preview origin, under a toolbar (panel toggle, width, Fit, Reload, the Edit
// or Browse choice, the page path). The buttons are icons: each keeps its words (hidden, so its name is what it always was) and
// shows them in a tooltip. Until the node is ready the frame shows why it is not loaded, on a line under the toolbar.
// A change of width or of the pane only changes the iframe's style: it is the same element, so it never reloads.
import type { ComponentChildren, RefObject } from 'preact';
import { useLayoutEffect, useRef, useState } from 'preact/hooks';
import { type PaneSize, previewBoxOf } from '../model/preview-fit.ts';
import {
  DEFAULT_PREVIEW_SETTINGS,
  PREVIEW_PIXELS,
  PREVIEW_SIZES,
  type PreviewSettings,
  previewSizeOf,
} from '../model/preview-width.ts';
import {
  isApplePlatform,
  keyshortcutsOf,
  panelShortcutLabel,
} from '../model/shortcuts.ts';
import type { Shell, ShellView } from '../shell/shell.ts';
import type { Strings } from '../strings/strings.ts';
import { Icon } from './icons.tsx';

/** The preview's width and Fit settings as the browser kept them, and the action that keeps a new choice. */
export interface PreviewControl {
  readonly initial: PreviewSettings;
  readonly onChange: (settings: PreviewSettings) => void;
}

export interface FrameProps {
  readonly view: ShellView;
  readonly shell: Shell;
  readonly strings: Strings;
  /** The editing panel's toggle: it hides or shows the panel, and App keeps the ref to move the focus to it. */
  readonly panel: {
    readonly hidden: boolean;
    readonly toggle: () => void;
    readonly toggleRef: RefObject<HTMLButtonElement | null>;
  };
  /** Without it the frame starts at the defaults and keeps no choice. */
  readonly preview?: PreviewControl;
}

const NO_PREVIEW_CONTROL: PreviewControl = {
  initial: DEFAULT_PREVIEW_SETTINGS,
  onChange: () => undefined,
};

/** The names of the three widths, in the order of PREVIEW_SIZES. */
function widthNames(strings: Strings) {
  return {
    desktop: strings.previewWidthDesktop,
    tablet: strings.previewWidthTablet,
    mobile: strings.previewWidthMobile,
  };
}

/** The editor's own layer over the preview, for a page that is not there with the changes. It takes its messages and actions as
 *  children and is announced as a status; it holds no focus. */
function PreviewCover({ children }: { readonly children: ComponentChildren }) {
  return (
    <div class="preview-cover" role="status">
      {children}
    </div>
  );
}

export function Frame({
  view,
  shell,
  strings,
  panel,
  preview = NO_PREVIEW_CONTROL,
}: FrameProps) {
  const [settings, setSettings] = useState(preview.initial);
  const change = (next: PreviewSettings) => {
    setSettings(next);
    preview.onChange(next);
  };
  // The pane's scroll area: its size, from a ResizeObserver, decides the scale. Hiding the panel and resizing the window both
  // change it, so the frame refits with no other trigger.
  const stage = useRef<HTMLDivElement>(null);
  const [pane, setPane] = useState<PaneSize>({ width: 0, height: 0 });
  useLayoutEffect(() => {
    const element = stage.current;
    if (element === null) return;
    const measure = (width: number, height: number) =>
      setPane((was) =>
        was.width === width && was.height === height ? was : { width, height },
      );
    measure(element.clientWidth, element.clientHeight);
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver((entries) => {
      const box = entries[0]?.contentRect;
      if (box !== undefined) measure(box.width, box.height);
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  const box = previewBoxOf(PREVIEW_PIXELS[settings.size], settings.fit, pane);
  const names = widthNames(strings);
  const panelName = panel.hidden ? strings.showPanel : strings.hidePanel;
  const messages =
    view.frameText !== undefined || view.unanswered || view.lastValid;
  return (
    <section aria-label={strings.previewTitle} className="preview-pane">
      <div class="preview-tools">
        <button
          type="button"
          ref={panel.toggleRef}
          class="panel-toggle btn-icon"
          aria-controls="editor-pane"
          aria-expanded={!panel.hidden}
          aria-keyshortcuts={keyshortcutsOf('\\')}
          data-tip={`${panelName} (${panelShortcutLabel(isApplePlatform(navigator.platform))})`}
          onClick={panel.toggle}
        >
          <Icon name="panel" />
          <span class="visually-hidden">{panelName}</span>
        </button>
        <span class="tool-separator" aria-hidden="true" />
        <label class="preview-width">
          <span class="visually-hidden">{strings.previewWidth}</span>
          <Icon name="monitor" class="width-icon" />
          <select
            value={settings.size}
            onChange={(event) => {
              const size = previewSizeOf(event.currentTarget.value);
              if (size !== undefined) change({ ...settings, size });
            }}
          >
            {PREVIEW_SIZES.map((size) => (
              <option key={size} value={size}>
                {names[size]}
              </option>
            ))}
          </select>
          <Icon name="caret" class="width-caret" />
        </label>
        <button
          type="button"
          class="btn-icon"
          aria-pressed={settings.fit}
          aria-description={strings.previewFitHint}
          data-tip={strings.previewFit}
          onClick={() => change({ ...settings, fit: !settings.fit })}
        >
          <Icon name="fit" />
          <span class="visually-hidden">{strings.previewFit}</span>
        </button>
        <span class="tool-separator" aria-hidden="true" />
        <button
          type="button"
          class="btn-icon"
          data-tip={strings.reloadPreview}
          onClick={() => shell.reload()}
        >
          <Icon name="reload" />
          <span class="visually-hidden">{strings.reloadPreview}</span>
        </button>
        <div
          class="preview-clicks"
          role="radiogroup"
          aria-label={strings.previewClicks}
          data-tip={strings.previewClicks}
        >
          <label class="preview-clicks-option">
            <input
              type="radio"
              name="preview-clicks"
              class="visually-hidden"
              checked={shell.clickToField.value}
              onChange={() => shell.setClickToField(true)}
            />
            <span>{strings.previewEdit}</span>
          </label>
          <label class="preview-clicks-option">
            <input
              type="radio"
              name="preview-clicks"
              class="visually-hidden"
              checked={!shell.clickToField.value}
              onChange={() => shell.setClickToField(false)}
            />
            <span>{strings.previewBrowse}</span>
          </label>
        </div>
        {view.path !== undefined && (
          <span class="preview-page" title={view.path}>
            <span class="visually-hidden">{strings.breadcrumbPage} </span>
            <span class="crumb-page">{view.path}</span>
          </span>
        )}
      </div>
      {messages && (
        <div class="preview-status">
          {view.frameText !== undefined && (
            <p role="status">{view.frameText}</p>
          )}
          {view.unanswered && <p role="alert">{strings.previewUnanswered}</p>}
          {view.lastValid && <p role="status">{strings.lastValidVersion}</p>}
        </div>
      )}
      <div class="preview-stage" ref={stage}>
        <div
          class="preview-box"
          data-clicks={shell.clickToField.value ? 'edit' : 'browse'}
          style={{ width: `${box.boxWidth}px`, height: `${box.boxHeight}px` }}
        >
          <iframe
            id="preview"
            title={strings.previewTitle}
            src={view.frameSrc}
            // Under the cover nobody sees the page, so Tab must not enter it.
            inert={view.pageMissing}
            style={{
              width: `${box.frameWidth}px`,
              height: `${box.frameHeight}px`,
              transform: box.scale === 1 ? 'none' : `scale(${box.scale})`,
            }}
            onLoad={() => shell.frameLoaded()}
          />
          {view.pageMissing && (
            <PreviewCover>
              <p>{strings.pageMissing}</p>
            </PreviewCover>
          )}
        </div>
      </div>
    </section>
  );
}
