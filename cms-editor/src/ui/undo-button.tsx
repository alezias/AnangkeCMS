// The Undo button of a changed field or list, which turns into Redo. `model/undo-button.ts` says which of the two shows.
// The hook makes its element once per field, as the changed mark's: a keystroke draws again only a button whose answer flips.

import { computed, type ReadonlySignal } from '@preact/signals';
import type { ComponentChildren } from 'preact';
import { useLayoutEffect, useMemo, useRef } from 'preact/hooks';
import { sameValue } from '../model/draft-store.ts';
import { pathKeyOf } from '../model/expand-state.ts';
import { type FieldPath, getPath } from '../model/paths.ts';
import {
  type RedoSlot,
  type UndoButtonKind,
  undoButtonOf,
} from '../model/undo-button.ts';
import type { Strings } from '../strings/strings.ts';
import type { MarkSource } from './draft-mark.tsx';
import { Icon } from './icons.tsx';
import { NOT_A_FIELD_CONTROL } from './reveal-target.ts';

/** What the buttons of a form need of the open document. */
export interface UndoSource extends MarkSource {
  /** The draft value of the open document, whole. */
  readonly draft: ReadonlySignal<unknown>;
  /** The saved value, whole; undefined for a document that was never saved. */
  readonly saved: ReadonlySignal<unknown>;
  readonly redo: RedoSlot;
  /** A change was undone: the form says so. */
  readonly undone: () => void;
}

interface UndoButtonProps {
  readonly kind: ReadonlySignal<UndoButtonKind>;
  readonly label: string;
  readonly disabled: boolean;
  /** The id of a field's control, which takes the focus of a button that goes away. Without one the button is a list's, and
   *  the list's first control takes it. */
  readonly controlId: string | undefined;
  readonly redo: RedoSlot;
  readonly owner: object;
  readonly strings: Strings;
  /** Puts the value back, or gives it again. `button` is the one pressed. */
  readonly press: (button: HTMLButtonElement) => void;
}

/** Whether the pointer or the focus is on the form's Redo button: there is one at most. */
export const redoHeld = (): boolean =>
  document.querySelector('[data-redo]:is(:hover,:focus)') !== null;

function UndoButton({
  kind,
  label,
  disabled,
  controlId,
  redo,
  owner,
  strings,
  press,
}: UndoButtonProps) {
  const shown = kind.value;
  const slot = useRef<HTMLSpanElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  // Read before the button is taken away: afterwards the focus is on the body.
  const hadFocus = useRef(false);
  if (shown === 'none' && button.current !== null)
    hadFocus.current = button.current === document.activeElement;
  // A JSON box whose value changed kind draws its field anew: the new button takes the focus the old one had.
  useLayoutEffect(() => {
    const offer = redo.offered.peek();
    if (
      offer?.owner === owner &&
      offer.focused &&
      document.activeElement === document.body
    )
      button.current?.focus();
  }, []);
  useLayoutEffect(() => {
    if (shown !== 'none') return;
    redo.end(owner);
    if (!hadFocus.current) return;
    hadFocus.current = false;
    const target =
      controlId === undefined
        ? slot.current
            ?.closest('fieldset')
            ?.querySelector<HTMLElement>(
              `:is(input,select,textarea,button):not(:disabled, ${NOT_A_FIELD_CONTROL})`,
            )
        : document.getElementById(controlId);
    target?.focus();
  }, [shown]);
  const again = shown === 'redo';
  const list = controlId === undefined;
  const tip = again
    ? strings.redo
    : list
      ? strings.undoListChanges
      : strings.undoThisChange;
  // A field's name says what it undoes; a list's, and every Redo, is the tooltip and the name of the field or list.
  const name = again || list ? `${tip}: ${label}` : strings.undoChangeIn(label);
  return (
    <span class="undo-slot" ref={slot}>
      {shown !== 'none' && (
        <button
          ref={button}
          type="button"
          class="btn-icon undo"
          data-preview-action="undo"
          data-redo={again || undefined}
          disabled={disabled}
          aria-label={name}
          data-tip={tip}
          // The second press of a double click lands on the Redo the first one put there.
          onClick={(event) => {
            if (event.detail <= 1) press(event.currentTarget);
          }}
          onPointerLeave={() => redo.release(owner)}
          onBlur={() => redo.release(owner)}
        >
          <Icon name={again ? 'redo' : 'undo'} />
        </button>
      )}
    </span>
  );
}

export interface UndoButtonOptions {
  readonly source: UndoSource;
  readonly path: FieldPath;
  /** A group has no button, and neither has a block: their fields have theirs. */
  readonly none: boolean;
  /** True while a list above is rearranged. */
  readonly covered: ReadonlySignal<boolean> | undefined;
  /** For a list: true while it is rearranged. */
  readonly rearranged: ReadonlySignal<boolean> | undefined;
  readonly label: string;
  readonly disabled: boolean;
  /** The id of a field's control; a list leaves it out. */
  readonly controlId: string | undefined;
  /** Writes a value through the field's own change. */
  readonly write: (value: unknown) => void;
  readonly strings: Strings;
}

export function useUndoButton({
  source,
  path,
  none,
  covered,
  rearranged,
  label,
  disabled,
  controlId,
  write,
  strings,
}: UndoButtonOptions): ComponentChildren {
  // Stays with the field while its list row moves, so the offer of a Redo does too.
  const owner = useRef({}).current;
  // The newest write: the element below is made once, and a write reads the rows as they are when it runs.
  const writing = useRef(write);
  writing.current = write;
  const pathKey = pathKeyOf(path);
  const { documentKey, generation, redo } = source;
  // A field that moves or goes away has been edited with its list.
  useLayoutEffect(() => () => redo.end(owner), [pathKey]);
  return useMemo(() => {
    if (none) return undefined;
    const value = computed(() => getPath(source.draft.value, path));
    const changed = computed(
      () => !sameValue(value.value, getPath(source.saved.value, path)),
    );
    const offered = (): boolean => {
      const offer = redo.offered.value;
      return offer?.owner === owner && offer.generation === generation;
    };
    const kind = computed(() =>
      undoButtonOf({
        covered: covered?.value === true,
        redo: offered(),
        changed: changed.value,
        stored: source.saved.value !== undefined,
        rearranged: rearranged?.value,
      }),
    );
    const press = (button: HTMLButtonElement): void => {
      const replaced = value.peek();
      if (kind.peek() === 'redo') {
        const offer = redo.offered.peek();
        redo.end(owner);
        writing.current(offer?.replaced);
        return;
      }
      const focused = button === document.activeElement;
      writing.current(getPath(source.saved.peek(), path));
      // A write that was not taken leaves nothing to redo.
      if (Object.is(value.peek(), replaced)) return;
      redo.offer({ owner, generation, replaced, focused }, [
        value,
        source.saved,
      ]);
      source.undone();
    };
    return (
      <UndoButton
        kind={kind}
        label={label}
        disabled={disabled}
        controlId={controlId}
        redo={redo}
        owner={owner}
        strings={strings}
        press={press}
      />
    );
  }, [
    documentKey,
    generation,
    pathKey,
    none,
    covered,
    rearranged,
    label,
    disabled,
    strings,
  ]);
}
