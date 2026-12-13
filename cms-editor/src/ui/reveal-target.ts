// Where `reveal` puts the focus (3.11a): the control of the field the request names, in the form it was made for. A field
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

/** The element a request is answered with, or undefined when the form shows nothing that stands for it. */
export function targetOf(
  root: HTMLElement,
  request: RevealRequest,
): HTMLElement | undefined {
  if (request.kind === 'body') return byId(root, idOfBody());
  const path: readonly FieldSegment[] = request.path;
  // The field's own control, else a container of that path, else the control of the nearest field above that shows the
  // value as one control (json in place of a group, a list or a block).
  const own = byId(root, idOfPath(path));
  if (own !== undefined) return own;
  const key = pathKeyOf(path);
  const container = [...root.querySelectorAll<HTMLElement>('[data-path]')].find(
    (item) => item.getAttribute('data-path') === key,
  );
  if (container !== undefined) return firstControlOf(container);
  for (let length = path.length - 1; length >= 0; length -= 1) {
    const above = byId(root, idOfPath(path.slice(0, length)));
    if (above !== undefined) return above;
  }
  return undefined;
}
