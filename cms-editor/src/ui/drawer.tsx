// A drawer of the bar: one line that opens and closes a list of documents under it, or the question that takes the list's
// place. With nothing to show the line is quiet text and not a button. It reads the names in its own render, so a name that
// arrives draws the drawer again and not the form.

import type { ComponentChildren } from 'preact';
import { useLayoutEffect, useRef } from 'preact/hooks';
import { documentPathOf } from '../model/document-path.ts';

interface DrawerRow {
  readonly key: string;
  /** A short word after the name, such as "Created". */
  readonly tag?: string | undefined;
  /** False for a document that cannot be opened (a deleted one): its name is plain text. */
  readonly openable: boolean;
}

/** The link each row has, such as "Discard" or "Undo". */
interface RowAction {
  readonly label: string;
  /** The link's name for a screen reader: it carries the document's name. */
  readonly nameFor: (name: string) => string;
  readonly press: (key: string) => void;
}

export interface DrawerQuestion {
  readonly text: string;
  readonly confirmLabel: string;
  readonly cancelLabel: string;
  /** The widest link of the drawer: Cancel is at least as wide, so no press on a link leaves the red button under the pointer. */
  readonly widestLink: string;
  /** The height the rows had: the question keeps it, so the line above does not move down. */
  readonly height: number;
  readonly confirm: () => void;
  readonly cancel: () => void;
}

/** The two drawers: the documents with unsaved changes, and the saved changes that wait for a publish. */
export type DrawerId = 'unsaved' | 'saved';

export interface DrawerProps {
  readonly id: DrawerId;
  /** The line's text when the drawer has rows. */
  readonly title: string;
  /** The line's text instead, when there is nothing to show or the answer is not known. */
  readonly note?: string | undefined;
  /** What stands next to the note, such as "Try again". */
  readonly noteAction?: ComponentChildren;
  readonly rows: readonly DrawerRow[];
  readonly open: boolean;
  readonly onToggle: () => void;
  readonly openDocument?: string | undefined;
  readonly nameOf?: ((key: string) => string | undefined) | undefined;
  readonly onOpen: (key: string) => void;
  /** Without it the rows have no link. */
  readonly action?: RowAction | undefined;
  /** The link at the end of the line, such as "Discard all" or "Undo all": only while the drawer is open. */
  readonly all?: { readonly label: string; readonly press: () => void };
  /** True while a save or a publish runs, or the drafts are restored: the links and the red button are off. */
  readonly blocked?: boolean;
  readonly question?: DrawerQuestion | undefined;
}

export function Drawer({
  id,
  title,
  note,
  noteAction,
  rows,
  open,
  onToggle,
  openDocument,
  nameOf,
  onOpen,
  action,
  all,
  blocked = false,
  question,
}: DrawerProps) {
  const body = useRef<HTMLDivElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  const section = useRef<HTMLElement>(null);
  // Asked before this draw, which can take away the control that has the focus.
  const held = section.current?.contains(document.activeElement) === true;
  const shown = open && note === undefined;
  const asking = shown && question !== undefined;
  // A control that goes with the focus on it (a row, a question, "Try again") leaves the focus on the drawer's line.
  useLayoutEffect(() => {
    if (held && document.activeElement === document.body)
      section.current
        ?.querySelector<HTMLElement>('.drawer-toggle, .drawer-note')
        ?.focus();
  });
  // The open document's row is in view when the drawer opens.
  useLayoutEffect(() => {
    if (!shown) return;
    body.current
      ?.querySelector('[aria-current="true"]')
      ?.closest('li')
      ?.scrollIntoView?.({ block: 'nearest' });
  }, [shown]);
  // The question takes the focus on its safe answer.
  useLayoutEffect(() => {
    if (asking) cancel.current?.focus();
  }, [asking]);
  return (
    <section class={`drawer drawer-${id}`} ref={section}>
      <div class="drawer-line">
        <h2 class="drawer-heading">
          {note === undefined ? (
            <button
              type="button"
              class="drawer-toggle"
              aria-expanded={open}
              aria-controls={`drawer-${id}`}
              onClick={onToggle}
            >
              <span class="drawer-chevron" aria-hidden="true" />
              <span class="drawer-dot" aria-hidden="true" />
              {title}
            </button>
          ) : (
            <span class="drawer-note" id={`drawer-note-${id}`} tabIndex={-1}>
              <span class="drawer-dot is-none" aria-hidden="true" />
              {note}
            </span>
          )}
        </h2>
        {noteAction}
        {shown && all !== undefined && (
          // While the question shows, the link keeps its place, so nothing comes under the pointer there.
          <button
            type="button"
            class={
              asking
                ? 'btn-text drawer-link is-gone'
                : 'btn-text drawer-link drawer-all'
            }
            aria-disabled={blocked || undefined}
            onClick={all.press}
          >
            {all.label}
          </button>
        )}
      </div>
      <div class="drawer-body" id={`drawer-${id}`} ref={body} hidden={!shown}>
        {shown && question !== undefined && (
          // biome-ignore lint/a11y/useSemanticElements: a fieldset brings its own border and sizing.
          <div
            class="drawer-ask"
            role="group"
            aria-labelledby={`drawer-ask-${id}`}
            style={{ minHeight: `${question.height}px` }}
          >
            <p id={`drawer-ask-${id}`}>{question.text}</p>
            <div class="drawer-ask-actions">
              <button
                type="button"
                class="btn-cta btn-danger-filled"
                aria-disabled={blocked || undefined}
                onClick={question.confirm}
              >
                {question.confirmLabel}
              </button>
              <button
                type="button"
                class="btn-cta btn-outlined drawer-cancel"
                ref={cancel}
                data-widest={question.widestLink}
                onClick={question.cancel}
              >
                {question.cancelLabel}
              </button>
            </div>
          </div>
        )}
        {shown && question === undefined && (
          <ul>
            {rows.map(({ key, tag, openable }) => {
              const known = nameOf?.(key);
              const name = known ?? key;
              const label = (
                <>
                  <span class="drawer-name">{name}</span>
                  {name !== key && (
                    <>
                      {' '}
                      <span class="drawer-path">{documentPathOf(key)}</span>
                    </>
                  )}
                </>
              );
              return (
                <li
                  key={key}
                  data-key={key}
                  class={
                    key === openDocument
                      ? 'drawer-row is-current'
                      : 'drawer-row'
                  }
                >
                  {openable ? (
                    <button
                      type="button"
                      class="drawer-open"
                      aria-current={key === openDocument ? 'true' : undefined}
                      onClick={() => onOpen(key)}
                    >
                      {label}
                    </button>
                  ) : (
                    <span class="drawer-open">{label}</span>
                  )}
                  {tag !== undefined && <span class="drawer-tag">{tag}</span>}
                  {action !== undefined && (
                    <button
                      type="button"
                      class="btn-text drawer-link"
                      aria-label={action.nameFor(name)}
                      aria-disabled={blocked || undefined}
                      onClick={() => action.press(key)}
                    >
                      {action.label}
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </section>
  );
}
