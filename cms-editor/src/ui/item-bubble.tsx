// The bubble of a click that lands on an item somebody chose for that place: the item's name and kind over two equal choices,
// drawn over the frame where the click was. It is a small dialog: the focus goes to its first choice, Escape and a press
// elsewhere close it and open nothing, and so does the focus leaving it.
import type { RefObject } from 'preact';
import { useLayoutEffect, useRef } from 'preact/hooks';
import { notePlaceOf } from '../model/note-place.ts';
import { Icon, type IconName } from './icons.tsx';

interface BubbleChoice {
  readonly label: string;
  readonly hint: string;
  /** Which place the choice changes, as the form names it: there when several hold the item. */
  readonly where?: string;
  readonly run: () => void;
}

/** What the bubble asks: where the click was, in the frame's viewport coordinates, and its choices: two, or one more for
 *  each further place that holds the item. `id` tells two
 *  clicks at one place apart. */
export interface ItemQuestion {
  readonly x: number;
  readonly y: number;
  readonly id: number;
  /** The item's name, and its collection's name for one. */
  readonly title: string;
  readonly kind: string;
  readonly edit: BubbleChoice;
  readonly change: BubbleChoice;
  readonly more?: readonly BubbleChoice[];
  readonly close: () => void;
}

interface Point {
  readonly x: number;
  readonly y: number;
}

interface Box {
  readonly width: number;
  readonly height: number;
}

/** Puts an element drawn over the frame at a click's place, once it has its size. */
export function usePlacedAt(
  element: RefObject<HTMLElement | null>,
  point: Point,
  box: Box,
): void {
  useLayoutEffect(() => {
    const note = element.current;
    if (note === null) return;
    const place = notePlaceOf(point, box, {
      width: note.offsetWidth,
      height: note.offsetHeight,
    });
    note.style.left = `${place.left}px`;
    note.style.top = `${place.top}px`;
    note.style.setProperty('--arrow', `${place.arrow}px`);
    note.dataset.side = place.side;
  });
}

export function ItemBubble({
  question,
  point,
  box,
}: {
  readonly question: ItemQuestion;
  readonly point: Point;
  readonly box: Box;
}) {
  const element = useRef<HTMLDivElement>(null);
  const close = useRef(question.close);
  close.current = question.close;
  const leaving = useRef<ReturnType<typeof setTimeout>>(undefined);
  // Placed before it takes the focus.
  usePlacedAt(element, point, box);
  useLayoutEffect(() => {
    const bubble = element.current;
    if (bubble === null) return;
    const before = document.activeElement;
    bubble.querySelector('button')?.focus({ preventScroll: true });
    // Heard first, so the Escape that closes the bubble closes nothing else.
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      if (before instanceof HTMLElement) before.focus();
      close.current();
    };
    const onPointerDown = (event: Event): void => {
      if (!bubble.contains(event.target as Node)) close.current();
    };
    document.addEventListener('keydown', onKeyDown, true);
    document.addEventListener('pointerdown', onPointerDown, true);
    return () => {
      clearTimeout(leaving.current);
      document.removeEventListener('keydown', onKeyDown, true);
      document.removeEventListener('pointerdown', onPointerDown, true);
    };
  }, []);
  const choices = [
    { ...question.edit, id: 'pencil', icon: 'pencil' },
    { ...question.change, id: 'swap', icon: 'swap' },
    ...(question.more ?? []).map((choice, index) => ({
      ...choice,
      id: `swap-${index + 2}`,
      icon: 'swap' as const,
    })),
  ] satisfies readonly (BubbleChoice & {
    readonly id: string;
    readonly icon: IconName;
  })[];
  return (
    <div
      class="item-bubble"
      ref={element}
      role="dialog"
      aria-labelledby="item-bubble-title"
      // A press on its title or padding keeps the focus inside.
      tabIndex={-1}
      onFocusOut={(event) => {
        const bubble = event.currentTarget;
        // Where the focus ends up is read after the move: a move into the preview frame, which is of another origin, names
        // no element. A window that loses the focus leaves it where it was.
        clearTimeout(leaving.current);
        leaving.current = setTimeout(() => {
          if (!bubble.contains(document.activeElement)) close.current();
        });
      }}
    >
      <p id="item-bubble-title">
        <b>{question.title}</b> <span>· {question.kind}</span>
      </p>
      <div class={question.more ? 'item-choices places' : 'item-choices'}>
        {choices.map(({ id, label, where, hint, icon, run }) => (
          <button
            key={id}
            type="button"
            aria-labelledby={
              where ? `item-${id} item-${id}-where` : `item-${id}`
            }
            aria-describedby={`item-${id}-hint`}
            onClick={run}
          >
            <Icon name={icon} />
            <b id={`item-${id}`}>{label}</b>
            {where && (
              <span class="item-where" id={`item-${id}-where`}>
                {where}
              </span>
            )}
            <small id={`item-${id}-hint`}>{hint}</small>
          </button>
        ))}
      </div>
    </div>
  );
}
