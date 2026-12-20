// The saved changes: a chip that says how many documents are saved and not yet published, and opens the list of them above
// the buttons. One line of the list is the document by its readable name (its key while the name is not known), and what
// happened to it. Components of their own so that a name arriving draws this line again and not the whole editor, whose form
// would lose the text of a field being typed in, and so that opening the list draws the chip alone.
import type { ChangedDocument } from 'cms-contract';
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { changeMessage } from '../api/messages.ts';
import type { Strings } from '../strings/strings.ts';

export interface ChangeItemProps {
  readonly change: ChangedDocument;
  readonly nameOf?: ((key: string) => string | undefined) | undefined;
  readonly strings: Strings;
}

export function ChangeItem({ change, nameOf, strings }: ChangeItemProps) {
  return (
    <li>{changeMessage(change, strings.changeStates, nameOf?.(change.key))}</li>
  );
}

export interface SavedChangesProps {
  readonly changes: readonly ChangedDocument[];
  readonly nameOf?: ((key: string) => string | undefined) | undefined;
  readonly strings: Strings;
}

/**
 * The chip "2 saved, not published", shown only when something is saved. It is a button that opens the list above itself, over
 * the content, so opening it never moves the bar. Escape closes the list and returns the focus to the chip, as do a press
 * outside and the focus moving out of the chip and its list.
 */
export function SavedChanges({ changes, nameOf, strings }: SavedChangesProps) {
  const [open, setOpen] = useState(false);
  const chip = useRef<HTMLButtonElement>(null);
  const wrap = useRef<HTMLDivElement>(null);
  const count = changes.length;
  // Nothing saved any more (a publish): the list closes with the chip, and does not come back open.
  useEffect(() => {
    if (count === 0) setOpen(false);
  }, [count]);
  // While the list is open: Escape closes it and returns the focus to the chip, and so do a press outside and the focus moving
  // out of the chip and its list. The listeners are on the wrapper, so the wrapper is no interactive element of its own. A layout
  // effect, so they are on before the browser can show the open list: a passive effect runs after the paint, and an Escape
  // pressed in that gap would be lost and leave the list open.
  useLayoutEffect(() => {
    const element = wrap.current;
    if (!open || element === null) return;
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      setOpen(false);
      chip.current?.focus();
    };
    const onFocusOut = (event: FocusEvent): void => {
      const next = event.relatedTarget;
      if (next instanceof Node && !element.contains(next)) setOpen(false);
    };
    const onPointerDown = (event: PointerEvent): void => {
      if (event.target instanceof Node && !element.contains(event.target))
        setOpen(false);
    };
    element.addEventListener('keydown', onKeyDown);
    element.addEventListener('focusout', onFocusOut);
    document.addEventListener('pointerdown', onPointerDown);
    return () => {
      element.removeEventListener('keydown', onKeyDown);
      element.removeEventListener('focusout', onFocusOut);
      document.removeEventListener('pointerdown', onPointerDown);
    };
  }, [open]);
  if (count === 0) return null;
  return (
    <div class="saved-changes" ref={wrap}>
      <button
        type="button"
        id="saved-changes-chip"
        class="saved-chip"
        ref={chip}
        aria-expanded={open}
        aria-controls="saved-changes-list"
        onClick={() => setOpen(!open)}
      >
        {strings.savedNotPublished(count)}
      </button>
      {/* A list that scrolls takes the keyboard in the browser (a scroll area with nothing to focus is a tab stop), so a long list is
          reachable without a pointer. */}
      <ul
        id="saved-changes-list"
        class="saved-list"
        hidden={!open}
        aria-labelledby="saved-changes-chip"
      >
        {changes.map((change) => (
          <ChangeItem
            key={change.key}
            change={change}
            nameOf={nameOf}
            strings={strings}
          />
        ))}
      </ul>
    </div>
  );
}
