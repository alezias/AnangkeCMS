// The preview frame: the site, in an iframe on the preview origin. Until the node is ready the frame
// shows why it is not loaded. The timeout message and the Reload preview button stay under it.
import type { RefObject } from 'preact';
import { keyshortcutsOf } from '../model/shortcuts.ts';
import type { Shell, ShellView } from '../shell/shell.ts';
import type { Strings } from '../strings/strings.ts';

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
}

export function Frame({ view, shell, strings, panel }: FrameProps) {
  return (
    <section aria-label={strings.previewTitle} className="preview-pane">
      {/* The reload and the messages sit above the site, where they are seen without scrolling past it. */}
      <div className="preview-tools">
        <button
          type="button"
          ref={panel.toggleRef}
          class="panel-toggle"
          aria-controls="editor-pane"
          aria-expanded={!panel.hidden}
          aria-keyshortcuts={keyshortcutsOf('\\')}
          onClick={panel.toggle}
        >
          {panel.hidden ? strings.showPanel : strings.hidePanel}
        </button>
        {view.frameText !== undefined && <p role="status">{view.frameText}</p>}
        {view.unanswered && <p role="alert">{strings.previewUnanswered}</p>}
        {view.lastValid && <p role="status">{strings.lastValidVersion}</p>}
        <button type="button" onClick={() => shell.reload()}>
          {strings.reloadPreview}
        </button>
        <button
          type="button"
          aria-pressed={shell.clickToField.value}
          onClick={() => shell.setClickToField(!shell.clickToField.value)}
        >
          {strings.clickToField}
        </button>
      </div>
      <iframe
        id="preview"
        title={strings.previewTitle}
        src={view.frameSrc}
        onLoad={() => shell.frameLoaded()}
      />
    </section>
  );
}
