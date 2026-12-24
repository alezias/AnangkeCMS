// A number or a date box writes its value on its change event, which comes when it loses the focus, not on each key.
// Before an action that reads the drafts, or takes the box away, the box is blurred so that what was typed is written.

/** The element when it is such a box, or undefined. */
export function blurCommitOf(
  element: Element | null,
): HTMLInputElement | undefined {
  if (!(element instanceof HTMLInputElement)) return undefined;
  return ['number', 'date', 'datetime-local'].includes(element.type)
    ? element
    : undefined;
}

/** Writes what the focused box holds. */
export function commitFocusedBox(): void {
  blurCommitOf(document.activeElement)?.blur();
}
