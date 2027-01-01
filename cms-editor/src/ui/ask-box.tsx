// A question that takes the place of what it is asked about: its words, the red button and Cancel. It takes the focus on its
// safe answer, and Escape cancels it. The drawers of the bar and the list of what a Save refused ask with it.

import { useLayoutEffect, useRef } from 'preact/hooks';

export interface Question {
  readonly text: string;
  readonly confirmLabel: string;
  readonly cancelLabel: string;
  /** The widest link beside it: Cancel is at least as wide, so no press on a link leaves the red button under the pointer. */
  readonly widestLink: string;
  /** The height of what it takes the place of: the question keeps it, so what is above does not move down. */
  readonly height: number;
  /** True while what was confirmed runs: neither button takes a press. */
  readonly running?: boolean;
  /** True when that wait is long enough to show: the red button, whose label then says so, turns a ring. */
  readonly ring?: boolean;
  readonly confirm: () => void;
  readonly cancel: () => void;
}

export function AskBox({
  id,
  question,
  blocked = false,
}: {
  /** The id of the question's words. */
  readonly id: string;
  readonly question: Question;
  /** True while a save or a publish runs: the red button is off. */
  readonly blocked?: boolean;
}) {
  const cancel = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => cancel.current?.focus(), []);
  return (
    // biome-ignore lint/a11y/useSemanticElements: a fieldset brings its own border and sizing.
    <div
      class="drawer-ask"
      role="group"
      aria-labelledby={id}
      style={{ minHeight: `${question.height}px` }}
    >
      <p id={id}>{question.text}</p>
      <div class="drawer-ask-actions">
        <button
          type="button"
          class="btn-cta btn-danger-filled"
          aria-disabled={blocked || question.running || undefined}
          aria-busy={question.running || undefined}
          onClick={question.confirm}
        >
          {question.ring && <span class="progress-mark" aria-hidden="true" />}
          {question.confirmLabel}
        </button>
        <button
          type="button"
          class="btn-cta btn-outlined drawer-cancel"
          ref={cancel}
          data-widest={question.widestLink}
          aria-disabled={question.running || undefined}
          onClick={question.cancel}
        >
          {question.cancelLabel}
        </button>
      </div>
    </div>
  );
}

/** Escape cancels the question from anywhere in the editor. It moves the focus only from where the question was asked, or
 *  from nowhere: someone who went on to a field of the form keeps it, and the question is only taken away. A dialog, and
 *  whatever took the key before, keep their Escape. The listener is set as the question is drawn: a deferred effect would
 *  miss a key pressed right after. */
export function useEscape(
  asked: unknown,
  holder: { readonly current: Element | null },
  cancel: () => void,
  leave: () => void,
): void {
  useLayoutEffect(() => {
    if (asked === undefined) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      if ((event.target as Element).closest('dialog') !== null) return;
      event.preventDefault();
      const active = document.activeElement;
      if (active === document.body || holder.current?.contains(active))
        cancel();
      else leave();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [asked]);
}
