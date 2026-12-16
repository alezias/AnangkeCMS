// Where `reveal` puts the focus: the control of the field the request names, in the form it was made for. A field
// that has no control of its own (a group that is shown as json, a list that holds no row) is answered by the nearest control
// that stands for it. Reads the DOM only; the form owns the root.

import type { FieldSegment } from 'cms-contract';
import { pathKeyOf, type RevealRequest } from '../model/expand-state.ts';
import { idOfBody, idOfPath } from '../model/field-ids.ts';

const CONTROLS = 'input, select, textarea, button, summary';

/** The element in `root` with this id (a form is looked up in its own tree, not in the page). */
function byId(root: HTMLElement, id: string): HTMLElement | undefined {
  return [...root.querySelectorAll<HTMLElement>('[id]')].find(
    (item) => item.id === id,
  );
}

/** Whether a control can take the focus now: enabled, and not inside a group that is closed (a closed group's summary can). */
function isReachable(control: HTMLElement, container: HTMLElement): boolean {
  if (control.matches(':disabled') || control.closest('fieldset[disabled]'))
    return false;
  for (
    let node: HTMLElement | null = control;
    node !== null && node !== container.parentElement;
    node = node.parentElement
  ) {
    if (
      node instanceof HTMLDetailsElement &&
      !node.open &&
      !(control.tagName === 'SUMMARY' && control.parentElement === node)
    )
      return false;
  }
  return true;
}

/** The first control of a container that can take the focus; else its own summary or legend, which takes it by script. */
function firstControlOf(container: HTMLElement): HTMLElement | undefined {
  const found = [...container.querySelectorAll<HTMLElement>(CONTROLS)].find(
    (control) =>
      control.parentElement !== container || control.tagName !== 'SUMMARY'
        ? isReachable(control, container)
        : false,
  );
  if (found !== undefined) return found;
  const head = container.querySelector<HTMLElement>(
    ':scope > summary, :scope > legend',
  );
  if (head !== null) head.tabIndex = -1;
  return head ?? undefined;
}

/** What a request is answered with: the element to scroll to, and the control to focus (none when no control there can take
 *  it, as for a disabled field with nothing usable around it). */
export interface RevealTarget {
  readonly scrollTo: HTMLElement;
  readonly focusOn: HTMLElement | undefined;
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

/** The element a request is answered with, or undefined when the form shows nothing that stands for it. A field is found by
 *  its own control, else as a container by its rendered path, else by the nearest field above it that the form shows as one
 *  json text (the path is read from the marker the json control carries, never from an id). */
export function targetOf(
  root: HTMLElement,
  request: RevealRequest,
): RevealTarget | undefined {
  if (request.kind === 'body') {
    const body = byId(root, idOfBody());
    return body === undefined ? undefined : answerOf(root, body);
  }
  const path: readonly FieldSegment[] = request.path;
  // The empty path is no field: only a json text that stands for the whole document answers it.
  const own = path.length === 0 ? undefined : byId(root, idOfPath(path));
  if (own !== undefined) return answerOf(root, own);
  const key = pathKeyOf(path);
  const container = [...root.querySelectorAll<HTMLElement>('[data-path]')].find(
    (item) => item.getAttribute('data-path') === key,
  );
  if (container !== undefined) {
    const first = firstControlOf(container);
    return first === undefined
      ? undefined
      : { scrollTo: first, focusOn: first };
  }
  const row = [...root.querySelectorAll<HTMLElement>('[data-field-path]')].find(
    (item) => item.getAttribute('data-field-path') === key,
  );
  if (row !== undefined) {
    const control = row.querySelector<HTMLElement>(CONTROLS);
    if (control !== null) return answerOf(root, control);
  }
  const standIns = [...root.querySelectorAll<HTMLElement>('[data-json-path]')];
  for (let length = path.length; length >= 0; length -= 1) {
    const above = pathKeyOf(path.slice(0, length));
    const found = standIns.find(
      (item) => item.getAttribute('data-json-path') === above,
    );
    if (found !== undefined) return answerOf(root, found);
  }
  return undefined;
}
