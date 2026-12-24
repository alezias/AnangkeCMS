// The arrival pulse: when a click in Edit, a match or a reveal brings the user to a field, the field's card is washed with the
// accent, which fades. The wash is an attribute on the card, set for 1.4 s; the stylesheet draws it (nothing moves) and fades
// it, or draws a steady outline under reduced motion. It reads and writes the card only: it never moves the focus.

/** How long the wash stays: the stylesheet holds it for half a second and then fades it. */
export const PULSE_MS = 1400;

/** The attribute the stylesheet draws the wash for. */
export const PULSE_ATTRIBUTE = 'data-arrival';

const timers = new WeakMap<HTMLElement, ReturnType<typeof setTimeout>>();

/** The card of a control: its field, else the group, list or row it stands for. Null when the control is in no card. */
export function cardOf(control: HTMLElement): HTMLElement | null {
  return control.closest<HTMLElement>('.field, details, fieldset, .list-row');
}

/** Shows the wash on a card for 1.4 s. A card that is still showing it starts again, so a second arrival is seen. */
export function pulseArrival(card: HTMLElement): void {
  const running = timers.get(card);
  if (running !== undefined) {
    clearTimeout(running);
    // Taking the attribute off and reading a size makes the browser start the fade again, not go on with the old one.
    card.removeAttribute(PULSE_ATTRIBUTE);
    void card.offsetWidth;
  }
  card.setAttribute(PULSE_ATTRIBUTE, '');
  timers.set(
    card,
    setTimeout(() => {
      card.removeAttribute(PULSE_ATTRIBUTE);
      timers.delete(card);
    }, PULSE_MS),
  );
}
