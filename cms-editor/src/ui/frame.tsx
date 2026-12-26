// The preview frame: the site, in an iframe on the preview origin, under a toolbar (panel toggle, width, Fit, Reload, the Edit
// or Browse choice, the page path). The buttons are icons: each keeps its words (hidden, so its name is what it always was) and
// shows them in a tooltip. Until the page is drawn the frame shows a wait over its place, and a node that is not ready shows why it
// is not loaded on a line under the toolbar.
// A change of width or of the pane only changes the iframe's style: it is the same element, so it never reloads.
import type { ComponentChildren, RefObject } from 'preact';
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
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
import { ItemBubble, type ItemQuestion, usePlacedAt } from './item-bubble.tsx';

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
  /** Where the last click that led to no field was: the note is drawn there. */
  readonly note?: ClickPoint | undefined;
  /** The bubble of a click on a chosen item, while it asks. */
  readonly question?: ItemQuestion | undefined;
  /** The open document, for the cover of a page the changes remove: its Discard changes drops the document's changes. */
  readonly openDocument?: OpenDocumentControl;
  /** True while the site has no build yet: its first build can take minutes, and the wait says so. */
  readonly firstBuild?: boolean | undefined;
}

/** A click in the page, in the frame's viewport coordinates. `id` tells two clicks at one place apart. */
export interface ClickPoint {
  readonly x: number;
  readonly y: number;
  readonly id: number;
  /** True when the page's fields were never searched, so nothing is known about the clicked place. */
  readonly unsearched?: boolean | undefined;
  /** True when the site marks the place as worked out by itself. */
  readonly calculated?: boolean | undefined;
  /** True when several documents hold what was clicked, and none is opened. */
  readonly several?: boolean | undefined;
}

/** The width of the frame's border, which its page starts after. */
const FRAME_BORDER = 1;

/** The room the stage gives the Edit edge on each side (its padding in shell.css). clientWidth and clientHeight count it, the
 *  observer's size does not, so the first measure takes it out too. */
const STAGE_ROOM = 5;

/** The wait's pill says the start is slow after this long: the site has not opened yet, which is not yet a fault. */
const SLOW_START_MS = 20_000;
/** How long the wait stays in the frame after the page is drawn, while it fades out (shell.css fades it over 0.25 s). */
const FADE_MS = 300;

/** The note of a click that leads nowhere, drawn over the frame by the editor. `point` is the click's place in the box. */
function ClickNote({
  point,
  box,
  text,
}: {
  readonly point: { readonly x: number; readonly y: number };
  readonly box: { readonly width: number; readonly height: number };
  readonly text: string;
}) {
  const element = useRef<HTMLParagraphElement>(null);
  usePlacedAt(element, point, box);
  return (
    <p class="click-note" ref={element}>
      {text}
    </p>
  );
}

/** The open document as the cover of a removed page needs it: whether the cover offers Discard changes, whether a save runs, and
 *  the discard that drops the document's changes. */
export interface OpenDocumentControl {
  readonly offersDiscard: boolean;
  readonly busy: boolean;
  readonly discard: () => void;
  /** Set while the open document is hidden and its own page is the missing one: shows the document again. */
  readonly showAgain?: (() => void) | undefined;
}

const NO_PREVIEW_CONTROL: PreviewControl = {
  initial: DEFAULT_PREVIEW_SETTINGS,
  onChange: () => undefined,
};

const NO_OPEN_DOCUMENT: OpenDocumentControl = {
  offersDiscard: false,
  busy: false,
  discard: () => undefined,
};

/** The names of the three widths, in the order of PREVIEW_SIZES. */
function widthNames(strings: Strings) {
  return {
    desktop: strings.previewWidthDesktop,
    tablet: strings.previewWidthTablet,
    mobile: strings.previewWidthMobile,
  };
}

/** The editor's own layer over the preview, for a page that is not there with the changes. It takes its texts and buttons as
 *  children; only its first line is a status, so only that line is announced. */
function PreviewCover({ children }: { readonly children: ComponentChildren }) {
  return <div class="preview-cover">{children}</div>;
}

export function Frame({
  view,
  shell,
  strings,
  panel,
  preview = NO_PREVIEW_CONTROL,
  openDocument = NO_OPEN_DOCUMENT,
  firstBuild = false,
  note,
  question,
}: FrameProps) {
  const [settings, setSettings] = useState(preview.initial);
  // The wait shows the page's shape from the first paint until the page is drawn (the frame's load or its first ready), then fades
  // it out and leaves the frame after FADE_MS, so a reduced-motion setting needs no transition end. Once drawn it never comes
  // back, so a page change or a reload shows none.
  const [loaded, setLoaded] = useState(false);
  const drawn = loaded || view.path !== undefined;
  const waiting = !drawn && !view.unanswered && view.frameWaits;
  const [gone, setGone] = useState(false);
  useEffect(() => {
    if (!drawn) return;
    const timer = setTimeout(() => setGone(true), FADE_MS);
    return () => clearTimeout(timer);
  }, [drawn]);
  // The slow text counts from the end of a first build: its minutes are expected, and the count starts when the node does.
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    if (!waiting || firstBuild) return;
    const timer = setTimeout(() => setSlow(true), SLOW_START_MS);
    return () => {
      clearTimeout(timer);
      setSlow(false);
    };
  }, [waiting, firstBuild]);
  // A cover button that leaves the page takes the focus with it. The focus then goes to the cover's remaining button while the
  // page is missing, and to Reload preview once the page is back.
  const reloadButton = useRef<HTMLButtonElement>(null);
  const homeButton = useRef<HTMLButtonElement>(null);
  const coverUsed = useRef(false);
  useLayoutEffect(() => {
    if (!coverUsed.current) return;
    if (!view.pageMissing) coverUsed.current = false;
    // Focus is lost only when the button that had it has left the page; a focus that is somewhere else stays where it is.
    const active = document.activeElement;
    if (active === null || active === document.body || !active.isConnected)
      (view.pageMissing ? homeButton : reloadButton).current?.focus();
  });
  const change = (next: PreviewSettings) => {
    setSettings(next);
    preview.onChange(next);
  };
  // Preact writes `src` only when the URL changes. An answer that carries the URL the frame already has (two asked within one
  // second get the same token) is written here, since the frame may have moved to another page since.
  const frame = useRef<HTMLIFrameElement>(null);
  const given = useRef<string | undefined>(undefined);
  useLayoutEffect(() => {
    const again = given.current === view.frameSrc;
    given.current = view.frameSrc;
    if (again && frame.current !== null && view.frameSrc !== undefined)
      frame.current.src = view.frameSrc;
  }, [view.frameSrc, view.frameLoads]);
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
    measure(
      element.clientWidth - 2 * STAGE_ROOM,
      element.clientHeight - 2 * STAGE_ROOM,
    );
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
  /** A place of the page, in the pixels of the frame's box. */
  const inBox = (point: { readonly x: number; readonly y: number }) => ({
    x: (FRAME_BORDER + point.x) * box.scale,
    y: (FRAME_BORDER + point.y) * box.scale,
  });
  const boxSize = { width: box.boxWidth, height: box.boxHeight };
  const panelName = panel.hidden ? strings.showPanel : strings.hidePanel;
  const messages =
    (view.frameText !== undefined && !waiting) ||
    view.unanswered ||
    view.lastValid;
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
          ref={reloadButton}
          aria-busy={view.loading || undefined}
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
          {view.frameText !== undefined && !waiting && (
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
            ref={frame}
            title={strings.previewTitle}
            src={view.frameSrc}
            // The page whose newest render answered, for the browser tests that wait on a render.
            data-rendered={view.renderedPath}
            // Under the cover nobody sees the page, so Tab must not enter it.
            inert={view.pageMissing || waiting}
            style={{
              width: `${box.frameWidth}px`,
              height: `${box.frameHeight}px`,
              transform: box.scale === 1 ? 'none' : `scale(${box.scale})`,
            }}
            onLoad={() => {
              // An iframe with no address loads an empty page at once: that load does not draw the site.
              if (view.frameSrc !== undefined) setLoaded(true);
              shell.frameLoaded();
            }}
          />
          {/* The live region is always there, so a note put in it is announced. */}
          <div class="click-notes" aria-live="polite" aria-atomic="true">
            {note !== undefined && !view.pageMissing && (
              <ClickNote
                key={note.id}
                point={inBox(note)}
                box={boxSize}
                text={
                  note.calculated
                    ? strings.calculatedBySite
                    : note.several
                      ? strings.severalDocuments
                      : note.unsearched
                        ? strings.pageNotSearched
                        : strings.nothingToEdit
                }
              />
            )}
          </div>
          {question !== undefined && !view.pageMissing && (
            <ItemBubble
              key={question.id}
              question={question}
              point={inBox(question)}
              box={boxSize}
            />
          )}
          {(waiting || (drawn && !gone)) && (
            <div
              class={drawn ? 'preview-starting leaving' : 'preview-starting'}
            >
              <div class="starting-shape" aria-hidden="true">
                <div class="starting-menu">
                  <i />
                  <i />
                  <i />
                </div>
                <i class="starting-title" />
                <i class="starting-text" />
                <i class="starting-button" />
                <div class="starting-cards">
                  <i />
                  <i />
                  <i />
                </div>
              </div>
              {waiting && (
                <p role="status" class="starting-pill">
                  {firstBuild
                    ? strings.firstBuildStart
                    : slow
                      ? strings.slowStart
                      : strings.openingSite}
                </p>
              )}
            </div>
          )}
          {view.pageMissing && (
            <PreviewCover>
              <p role="status">
                {openDocument.showAgain === undefined
                  ? strings.pageMissing
                  : strings.pageHidden}
              </p>
              {openDocument.showAgain === undefined && (
                <p>
                  {openDocument.offersDiscard
                    ? strings.pageMissingDiscard
                    : strings.pageMissingUndo}
                </p>
              )}
              <div class="preview-cover-actions">
                {openDocument.showAgain !== undefined && (
                  <button
                    type="button"
                    class="btn-cta btn-outlined cover-action"
                    onClick={() => {
                      coverUsed.current = true;
                      openDocument.showAgain?.();
                    }}
                  >
                    {strings.showAgain}
                  </button>
                )}
                {openDocument.showAgain === undefined &&
                  openDocument.offersDiscard && (
                    <button
                      type="button"
                      class="btn-cta btn-outlined cover-action"
                      aria-disabled={openDocument.busy}
                      onClick={() => {
                        if (openDocument.busy) return;
                        coverUsed.current = true;
                        openDocument.discard();
                      }}
                    >
                      {strings.discardChanges}
                    </button>
                  )}
                <button
                  type="button"
                  class="btn-text cover-action"
                  ref={homeButton}
                  onClick={() => {
                    coverUsed.current = true;
                    shell.openPage('/');
                  }}
                >
                  {strings.goHomePage}
                </button>
              </div>
            </PreviewCover>
          )}
        </div>
      </div>
    </section>
  );
}
