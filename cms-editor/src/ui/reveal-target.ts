// Where `reveal` puts the focus: the control of the field the request names, in the form it was made for. A field
// that has no control of its own (a group that is shown as json, a list that holds no row) is answered by the nearest control
// that stands for it. Reads the DOM, and scrolls the form to bring a field into its band; the form owns the root.

import type { FieldSegment } from 'cms-contract';
import { pathKeyOf, type RevealRequest } from '../model/expand-state.ts';
import { idOfBody } from '../model/field-ids.ts';
import { type Extent, fitsBand, landingShift } from '../model/landing.ts';

const CONTROLS = 'input, select, textarea, button, summary';

/** What is not a field's own control: its Undo, the button that opens a folded help text, and the icons of an image's path
 *  line (its copy and its Clear). The focus is never put on one of them: what is typed next would be lost, and a press of
 *  Enter would clear the image. */
export const NOT_A_FIELD_CONTROL =
  '.undo, .field-description-toggle, .image-icon';

/** The element in `root` with this id (a form is looked up in its own tree, not in the page). */
function byId(root: HTMLElement, id: string): HTMLElement | undefined {
  return [...root.querySelectorAll<HTMLElement>('[id]')].find(
    (item) => item.id === id,
  );
}

/** Whether a control can take the focus now: enabled, and not inside a group or a row that is closed (a closed group's summary can). */
function isReachable(control: HTMLElement, container: HTMLElement): boolean {
  if (control.matches(':disabled') || control.closest('fieldset[disabled]'))
    return false;
  for (
    let node: HTMLElement | null = control;
    node !== null && node !== container.parentElement;
    node = node.parentElement
  ) {
    if (node.hidden) return false;
    if (
      node instanceof HTMLDetailsElement &&
      !node.open &&
      !(control.tagName === 'SUMMARY' && control.parentElement === node)
    )
      return false;
  }
  return true;
}

/** The first control of a container that can take the focus, not counting the buttons of a list row, nor the field's Undo, the
 *  toggle of its help text or the icons of an image, which a press of Enter would use; else its own summary, legend or row
 *  toggle, which takes it by script. */
function firstControlOf(container: HTMLElement): HTMLElement | undefined {
  const found = [...container.querySelectorAll<HTMLElement>(CONTROLS)].find(
    (control) =>
      control.closest(`.row-head, ${NOT_A_FIELD_CONTROL}`) === null &&
      (control.parentElement !== container || control.tagName !== 'SUMMARY')
        ? isReachable(control, container)
        : false,
  );
  return found ?? headOf(container);
}

/** The control of a container's heading row, which takes the focus by script. */
function headOf(container: HTMLElement): HTMLElement | undefined {
  const head = container.querySelector<HTMLElement>(
    ':scope > summary, :scope > legend, :scope > .row-head > .row-toggle',
  );
  // A toggle is a button: it takes the focus as it is, and keeps its place in the tab order.
  if (head !== null && head.tagName !== 'BUTTON') head.tabIndex = -1;
  return head ?? undefined;
}

/** What a request is answered with: the element to scroll to, and the control to focus (none when no control there can take
 *  it, as for a disabled field with nothing usable around it). */
export interface RevealTarget {
  readonly scrollTo: HTMLElement;
  readonly focusOn: HTMLElement | undefined;
}

/** The control to land for a target: the one that takes the focus, unless it is outside the card the pulse shows on. A
 *  disabled field is answered by a neighbor that can take the focus, and the field itself is what the user asked to see. */
export function landedControlOf(
  { scrollTo, focusOn }: RevealTarget,
  card: HTMLElement | null,
): HTMLElement {
  if (focusOn === undefined) return scrollTo;
  return card === null || card.contains(focusOn) ? focusOn : scrollTo;
}

/** A control the request names, answered only if it can take the focus; else its container's first control that can. */
function answerOf(root: HTMLElement, control: HTMLElement): RevealTarget {
  if (isReachable(control, root))
    return { scrollTo: control, focusOn: control };
  const container = control.closest<HTMLElement>('[data-path]');
  return {
    scrollTo: control,
    focusOn: container === null ? undefined : firstControlOf(container),
  };
}

/** The element a request is answered with, or undefined when the form shows nothing that stands for it. A field or group
 *  is identified by the exact marker of its draft-value path; no id is guessed. When no exact control is shown for the
 *  path, it falls back to the nearest ancestor json control (and only a json control). */
export function targetOf(
  root: HTMLElement,
  request: RevealRequest,
): RevealTarget | undefined {
  if (request.kind === 'body') {
    const body = byId(root, idOfBody());
    return body === undefined ? undefined : answerOf(root, body);
  }
  const path: readonly FieldSegment[] = request.path;
  if (request.part && path.length === 0) {
    const heading = root.querySelector<HTMLElement>('[data-document-heading]');
    return heading === null
      ? undefined
      : { scrollTo: heading, focusOn: heading };
  }
  const key = pathKeyOf(path);
  const container = [...root.querySelectorAll<HTMLElement>('[data-path]')].find(
    (item) => item.getAttribute('data-path') === key,
  );
  if (container !== undefined) {
    const first = request.part ? headOf(container) : firstControlOf(container);
    return first === undefined
      ? undefined
      : { scrollTo: first, focusOn: first };
  }
  const row = [...root.querySelectorAll<HTMLElement>('[data-field-path]')].find(
    (item) => item.getAttribute('data-field-path') === key,
  );
  if (row !== undefined) {
    const control = row.matches(CONTROLS)
      ? row
      : row.querySelector<HTMLElement>(
          `:is(${CONTROLS}):not(${NOT_A_FIELD_CONTROL})`,
        );
    if (control !== null) return answerOf(root, control);
  }
  const jsonControls = [
    ...root.querySelectorAll<HTMLElement>('[data-json-path]'),
  ];
  const json = jsonControls.find(
    (item) => item.getAttribute('data-json-path') === key,
  );
  if (json !== undefined) return answerOf(root, json);
  for (let length = path.length - 1; length >= 0; length -= 1) {
    const above = pathKeyOf(path.slice(0, length));
    const found = jsonControls.find(
      (item) => item.getAttribute('data-json-path') === above,
    );
    if (found !== undefined) return answerOf(root, found);
  }
  return undefined;
}

/** The outermost row or group of the form that holds the control: a reveal opens each of them on the way to a control that was
 *  in a closed one, so the growing areas it shows are all inside this block. Undefined when no row or group holds the control. */
export function openedBlockOf(
  control: HTMLElement,
  root: HTMLElement,
): HTMLElement | undefined {
  let outermost: HTMLElement | undefined;
  for (
    let node: HTMLElement | null = control;
    node !== null && node !== root;
    node = node.parentElement
  ) {
    if (node.matches('.list-row, details')) outermost = node;
  }
  return outermost;
}

/** The nearest ancestor that scrolls its content (its own height is smaller than its content and it allows scrolling), else the
 *  page of the editor: the form scrolls in its pane, or in the page where the layout is one column. The growing field
 *  typing uses the same scroller. */
export function scrollerOf(element: HTMLElement): HTMLElement {
  for (
    let node = element.parentElement;
    node !== null && node !== element.ownerDocument.documentElement;
    node = node.parentElement
  ) {
    const overflow = getComputedStyle(node).overflowY;
    if (
      (overflow === 'auto' || overflow === 'scroll') &&
      node.scrollHeight > node.clientHeight
    )
      return node;
  }
  return element.ownerDocument.documentElement;
}

/** Scrolls the form's scroller so that a control lands in the band of its visible height, with its whole card when the card
 *  holds the control and fits the band. In a taller card (an open list row, a long list) the control can be far from the
 *  card's top, so the control itself is landed. Nothing moves when the landed element is inside the band. */
export function landInBand(
  control: HTMLElement,
  card: HTMLElement | null = null,
): void {
  const scroller = scrollerOf(control);
  const page = scroller === control.ownerDocument.documentElement;
  const view: Extent = page
    ? { top: 0, height: window.innerHeight }
    : scroller.getBoundingClientRect();
  // What stays at the top of the scroller covers that much of it: the stylesheet says how much.
  const cover =
    Number.parseFloat(getComputedStyle(scroller).scrollPaddingTop) || 0;
  const whole =
    card?.contains(control) === true &&
    fitsBand(card.getBoundingClientRect(), view, cover);
  const landed = whole ? card : control;
  const shift = landingShift(landed.getBoundingClientRect(), view, cover);
  if (shift !== 0) scroller.scrollTop += shift;
}

/** Scrolls so that all of a question at the end of the form shows, its buttons last: above the save bar, which lies over
 *  the end of the page where the layout is one column. The stylesheet says how much room it keeps from the bar. */
export function revealAboveSaveBar(block: HTMLElement): void {
  block.scrollIntoView({ block: 'nearest' });
  const bar = block.ownerDocument.querySelector('section.save-bar');
  if (bar === null) return;
  const gap =
    Number.parseFloat(getComputedStyle(block).scrollMarginBottom) || 0;
  const covered =
    block.getBoundingClientRect().bottom +
    gap -
    bar.getBoundingClientRect().top;
  // Rounded up: a scroll may drop a part of a pixel, which would leave that much of a button covered.
  if (covered > 0) scrollerOf(block).scrollTop += Math.ceil(covered);
}
