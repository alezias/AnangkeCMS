// The line before Delete of a document that was never saved: nothing keeps it until a Save, which is offered here too. It
// is gone from the first Save on. It reads the typed name only to know that the document was never saved.
import type { ReadonlySignal } from '@preact/signals';
import { useLayoutEffect, useRef } from 'preact/hooks';
import type { Strings } from '../strings/strings.ts';

/** The editor's Save, as the save bar offers it. */
export interface FormSave {
  readonly canSave: ReadonlySignal<boolean>;
  readonly save: () => void;
}

export interface FirstSaveProps {
  /** The typed name of a document that was never saved; undefined once it was. */
  readonly typed: ReadonlySignal<string | undefined>;
  readonly save: FormSave;
  /** A Save is running. */
  readonly saving: boolean;
  readonly strings: Strings;
}

export function FirstSave({ typed, ...line }: FirstSaveProps) {
  return typed.value === undefined ? null : <Line {...line} />;
}

function Line({ save, saving, strings }: Omit<FirstSaveProps, 'typed'>) {
  const button = useRef<HTMLButtonElement>(null);
  // The line goes with the Save: a focus on its button goes to the document's name.
  useLayoutEffect(() => {
    const own = button.current as HTMLButtonElement;
    const form = own.closest('section.form');
    return () => {
      if (document.activeElement === own)
        form
          ?.querySelector<HTMLElement>('[data-document-heading]')
          ?.focus({ preventScroll: true });
    };
  }, []);
  return (
    <div class="first-save">
      <span>
        <span class="drawer-dot" aria-hidden="true" />
        {strings.saveToKeep}
      </span>
      {/* aria-disabled, as on the save bar: a busy button keeps the focus. The handler refuses a Save that is not allowed. */}
      <button
        type="button"
        class="btn-cta btn-filled"
        ref={button}
        aria-disabled={!save.canSave.value}
        aria-busy={saving || undefined}
        onClick={save.save}
      >
        {saving && <span class="progress-mark" aria-hidden="true" />}
        {strings.save}
      </button>
    </div>
  );
}
