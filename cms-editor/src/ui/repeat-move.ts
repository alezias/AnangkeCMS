// A press of Move up or Move down again with the pointer at rest moves the same row. The form scrolls to keep the pressed
// arrow under the pointer, but where it has no room to scroll, the same arrow of the row beside is left there, and
// pressing it would take the move back.

/** How far the pointer may be from the last press and still count as at rest, in pixels. */
const AT_REST = 3;

let held: AbortController | undefined;

/** Holds `button`, pressed with the pointer: until something else happens, a press on a move arrow at the same point
 *  presses it. A scroll is not watched for: the user's comes with a wheel, a key or a pointer, and the form's own must
 *  not end the hold. */
export function holdMove(button: HTMLButtonElement, press: MouseEvent): void {
  held?.abort();
  const hold = new AbortController();
  held = hold;
  const { clientX, clientY } = press;
  const on = <Type extends keyof DocumentEventMap>(
    type: Type,
    listener: (event: DocumentEventMap[Type]) => void,
  ) =>
    button.ownerDocument.addEventListener(type, listener, {
      capture: true,
      signal: hold.signal,
    });
  const end = () => hold.abort();
  const away = (event: MouseEvent) =>
    Math.hypot(event.clientX - clientX, event.clientY - clientY) > AT_REST;
  /** Whether the press is on the arrow of another row, at the point of the held one. */
  const beside = (event: MouseEvent) =>
    !away(event) &&
    button.isConnected &&
    !button.contains(event.target as Node) &&
    (event.target as Element).closest('.row-up, .row-down') !== null;

  on('wheel', end);
  on('keydown', end);
  on('pointercancel', end);
  on('pointermove', (event) => {
    if (away(event)) end();
  });
  on('pointerdown', (event) => {
    if (event.button !== 0 || away(event)) end();
  });
  // The focus stays with the held row, also when it cannot go further.
  on('mousedown', (event) => {
    if (beside(event)) event.preventDefault();
  });
  on('click', (event) => {
    // The held arrow's own press, and the one made for it below.
    if (button.contains(event.target as Node)) return;
    if (!beside(event)) return end();
    event.stopPropagation();
    // Nothing, when the row cannot go further: the arrow is disabled then.
    button.click();
  });
}
