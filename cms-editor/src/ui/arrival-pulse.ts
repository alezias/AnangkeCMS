// The arrival pulse: when a click in Edit, a match or a reveal brings the user to a field, the field's card shows an accent ring
// that fades. The ring is an attribute on the card, set for 400 ms; the stylesheet draws it (an outline, so nothing moves) and
// fades it, or holds it still under reduced motion. It reads and writes the card only: it never moves the focus.

/** How long the ring stays, which is also how long it takes to fade. */
export const PULSE_MS = 400;

/** The attribute the stylesheet draws the ring for. */
export const PULSE_ATTRIBUTE = 'data-arrival';

const timers = new WeakMap<HTMLElement, ReturnType<typeof setTimeout>>();

/** The card of a control: its field, else the group, list or row it stands for. Null when the control is in no card. */
export function cardOf(control: HTMLElement): HTMLElement | null {
  return control.closest<HTMLElement>('.field, details, fieldset, .list-row');
}

/** Shows the ring on a card for 400 ms. A card that is still showing it starts again, so a second arrival is seen. */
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
