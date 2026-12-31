// One row of a list. A row of fields has a header and a body: the header is a toggle that names the item (its title, then the
// tag of its block, and the dot for a change) with the Move up, Move down and Remove buttons beside it, and the body holds the item's fields
// and is hidden while the row is closed; the body is a fieldset that is disabled with the list. The state of the row is the form's shared one, by path, so reveal, a click in Edit, the
// breadcrumbs and the opening of a row after an add all open it the same way. A row of one value (a list of texts) has no body:
// its control is drawn in place, and its frame draws the buttons at its end (after the change dot and Undo). A list of lists
// has no frame, so its row draws the buttons after the list.
import type { ReadonlySignal } from '@preact/signals';
import type { FieldNode, FieldSegment } from 'cms-contract';
import type { ComponentChildren } from 'preact';
import { useLayoutEffect, useMemo, useRef } from 'preact/hooks';
import { type ExpandState, pathKeyOf } from '../model/expand-state.ts';
import { idOfRowBody } from '../model/field-ids.ts';
import type { FieldPath } from '../model/paths.ts';
import { positionNameOf, sameNameOf } from '../model/row-title.ts';
import type { Strings } from '../strings/strings.ts';
import { type MarkSource, useChangedMark } from './draft-mark.tsx';
import { Icon } from './icons.tsx';
import { holdMove } from './repeat-move.ts';
import { scrollerOf } from './reveal-target.ts';

/** What a row needs of the form besides the dot's source: the title of the item at a path, as a signal of the draft, so a
 *  keystroke draws again the one text and not the row. */
export interface RowSource extends MarkSource {
  readonly titleAt: (
    path: FieldPath,
    item: FieldNode,
  ) => ReadonlySignal<string>;
}

interface RowTitleProps {
  readonly title: ReadonlySignal<string>;
  readonly item: FieldNode;
  readonly position: number;
  readonly count: number;
  /** The words of the row's block, when it holds one. */
  readonly tag: string | undefined;
  readonly chip: string | undefined;
  readonly strings: Pick<Strings, 'itemTitle'>;
}

/** The name of a row, then its tag and its chip, which wrap together under a name that leaves them no room. It reads the
 *  signal itself, so a change of the title draws this text only. A row with no text is named by its block's words, or when it
 *  holds no block, after its item or by its position. The tag is left out when it reads as the name. */
function RowTitle(props: RowTitleProps) {
  const { title, item, position, count, tag, chip, strings } = props;
  const text = title.value;
  const name =
    text === ''
      ? (tag ?? positionNameOf(item, position, count, strings.itemTitle))
      : text;
  const block = tag !== undefined && !sameNameOf(name, tag) ? tag : undefined;
  return (
    <span class="row-text">
      <span class="row-title">{name}</span>
      {(block !== undefined || chip !== undefined) && (
        <span class="row-extras">
          {block !== undefined && <span class="row-block">{block}</span>}
          {chip !== undefined && <span class="row-chip">{chip}</span>}
        </span>
      )}
    </span>
  );
}

export interface ListRowProps {
  readonly source: RowSource;
  readonly expand: ExpandState;
  readonly strings: Strings;
  /** The node of the list's items: the title is read by its fields. */
  readonly item: FieldNode;
  /** The row's path in the draft, and its id in the form. */
  readonly path: readonly FieldSegment[];
  readonly id: string;
  /** The row's place (the first row is 0) and the number of rows in the list. */
  readonly index: number;
  readonly count: number;
  /** The words of the block a union row holds (its tag). */
  readonly blockTag: string | undefined;
  /** The id of the help text the row's body is described by (its group's or block's description); undefined for none. */
  readonly describedBy?: string | undefined;
  /** Whether the row's buttons cannot be used: the document or the list is read-only. */
  readonly disabled: boolean;
  /** Moves the row. False when nothing was written. */
  readonly onMove: (delta: number) => boolean;
  /** Undefined: the row cannot be removed, since its list is at the only length it can have. */
  readonly onRemove: (() => void) | undefined;
  /** A row of one value whose control is drawn by a field frame: the frame draws the row's buttons at its end. False for a
   *  control the form draws without one, so InlineRow draws the buttons beside it. */
  readonly framed?: boolean;
  /** How many fields are to fill in, or that an added item needs a Save: of a row with a body. */
  readonly chip?: string | undefined;
  /** What a refused Save or render says of a field inside, shown under the heading while a row with a body is closed. */
  readonly refusal?: string | undefined;
  /** The row's fields. */
  readonly children: ComponentChildren;
}

/** The three buttons of a row. A row keeps its key when it moves, so a handler made for it finds it by key, not by place. */
export function RowButtons({
  strings,
  index,
  count,
  disabled,
  onMove,
  onRemove,
}: Pick<
  ListRowProps,
  'strings' | 'index' | 'count' | 'disabled' | 'onMove' | 'onRemove'
>) {
  // The button that was pressed to move the row, and where it was.
  const pressed = useRef<{ button: HTMLElement; top: number } | undefined>(
    undefined,
  );
  // Once the row is drawn at its new place, the form scrolls by as far as the row went, so the button stays under the
  // pointer, and the focus stays on it. At an end of the list it goes to the other arrow.
  useLayoutEffect(() => {
    const at = pressed.current;
    if (at === undefined) return;
    pressed.current = undefined;
    const { button } = at;
    scrollerOf(button).scrollTop += button.getBoundingClientRect().top - at.top;
    const next = (button as HTMLButtonElement).disabled
      ? (button.previousElementSibling ?? button.nextElementSibling)
      : button;
    // A button that moved with its row can keep the focus, which then says nothing of the new place to what follows the
    // focus, such as the breadcrumbs: the focus is taken off and put back.
    (next as HTMLElement).blur();
    (next as HTMLElement).focus({ preventScroll: true });
  }, [index]);
  const move = (event: MouseEvent, delta: number) => {
    const button = event.currentTarget as HTMLButtonElement;
    pressed.current = { button, top: button.getBoundingClientRect().top };
    // A row that did not move leaves nothing to follow at a later move from elsewhere.
    if (!onMove(delta)) pressed.current = undefined;
    // A press with no click count is the keyboard's, whose focus is on the row already.
    else if (event.detail > 0) holdMove(button, event);
  };
  return (
    <div class="row-actions">
      <button
        type="button"
        class="row-up btn-icon"
        disabled={disabled || index === 0}
        aria-label={strings.moveUpItem(index + 1)}
        data-tip={strings.moveUpItem(index + 1)}
        onClick={(event) => move(event, -1)}
      >
        <Icon name="up" />
        <span class="visually-hidden">{strings.moveUp}</span>
      </button>
      <button
        type="button"
        class="row-down btn-icon"
        disabled={disabled || index === count - 1}
        aria-label={strings.moveDownItem(index + 1)}
        data-tip={strings.moveDownItem(index + 1)}
        onClick={(event) => move(event, 1)}
      >
        <Icon name="down" />
        <span class="visually-hidden">{strings.moveDown}</span>
      </button>
      {onRemove && (
        <button
          type="button"
          class="row-remove btn-icon-danger"
          disabled={disabled}
          aria-label={strings.removeItemAt(index + 1)}
          data-tip={strings.removeItemAt(index + 1)}
          onClick={onRemove}
        >
          <Icon name="trash" />
          <span class="visually-hidden">{strings.removeItem}</span>
        </button>
      )}
    </div>
  );
}

/** A row that holds one value: its control, drawn in place. A control with a field frame draws the row's end, buttons
 *  included; any other control (a list of lists) is followed by the buttons here. */
export function InlineRow(props: ListRowProps) {
  const { path, children, framed } = props;
  return (
    <div class="list-row inline" data-field-path={pathKeyOf(path)}>
      {children}
      {framed !== true && <RowButtons {...props} />}
    </div>
  );
}

/** A row that holds fields: a header that opens and closes the body. */
export function ListRow(props: ListRowProps) {
  const { source, expand, strings, item, path, id, index, blockTag, disabled } =
    props;
  const { count, chip } = props;
  const pathKey = pathKeyOf(path);
  const { documentKey, generation } = source;
  // The row starts closed. Only the first read decides, so a request to open that came first is kept.
  const open = expand.entryOf(path, false).value.open;
  const mark = useChangedMark(source, path, pathKey, strings);
  // The title element is made once for the row's place, so the form drawing again on a keystroke hands Preact the same element.
  const title = useMemo(
    () => (
      <RowTitle
        title={source.titleAt(path, item)}
        item={item}
        position={index + 1}
        count={count}
        tag={blockTag}
        chip={chip}
        strings={strings}
      />
    ),
    [
      documentKey,
      generation,
      pathKey,
      item,
      index,
      count,
      blockTag,
      chip,
      strings,
    ],
  );
  const bodyId = idOfRowBody(id);
  const refusal = open ? undefined : props.refusal;
  const refusalId = `${bodyId}-refusal`;
  const held = expand.tinted.value;
  const tinted = held !== undefined && pathKeyOf(held) === pathKey;
  return (
    <div
      class={tinted ? 'list-row is-tinted' : 'list-row'}
      data-field-path={pathKey}
      data-path={pathKey}
    >
      <div class="row-head">
        <button
          type="button"
          class="row-toggle"
          aria-expanded={open}
          aria-controls={bodyId}
          aria-describedby={refusal === undefined ? undefined : refusalId}
          onClick={() => expand.set(path, !open)}
        >
          <Icon name="chevron" class="chevron" />
          {title}
          {mark}
        </button>
        <RowButtons {...props} />
      </div>
      {refusal !== undefined && (
        <p class="row-refusal" id={refusalId}>
          {refusal}
        </p>
      )}
      {/* A fieldset, so that a blocked list disables every control in the body, also those of a widget that ignores its own prop. */}
      <fieldset
        class="row-body"
        id={bodyId}
        hidden={!open}
        disabled={disabled}
        aria-describedby={props.describedBy}
      >
        {props.children}
      </fieldset>
    </div>
  );
}
