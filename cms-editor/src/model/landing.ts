// Who moves when something is shown, and where it lands. Every request to show a field or an element carries the side the
// user acted on: that side stays as it is, and the other side brings the target into its comfort band.

/** The side the user acted on. `page`: a click on the previewed page. `form`: a control of the form or the bar. `navigation`:
 *  the preview went to another page by itself. */
export type Origin = 'page' | 'form' | 'navigation';

/** The comfort band of a side, as fractions of its visible height. */
export const BAND_TOP = 0.15;
export const BAND_BOTTOM = 0.75;

/** A vertical extent in one coordinate space: the same one for the target and the view. */
export interface Extent {
  readonly top: number;
  readonly height: number;
}

/** Whether a focus caused by a request of this origin asks the page to scroll to the field. The page is moved only for what the
 *  user did in the form: a click on the page, or a navigation of it, leaves the page where it is. */
export function pageFollows(origin: Origin): boolean {
  return origin === 'form';
}

/** The band of a view. `cover` is how much of the view's top is under what stays there: the band never starts under it. */
function bandOf(view: Extent, cover: number): Extent {
  const top = Math.max(view.height * BAND_TOP, cover);
  return { top: view.top + top, height: view.height * BAND_BOTTOM - top };
}

/** Whether a target of this height fits in the band of the view. */
export function fitsBand(target: Extent, view: Extent, cover = 0): boolean {
  return target.height <= bandOf(view, cover).height;
}

/** How far the content of a view must scroll (positive: down) to land a target in the view's band. Inside the band, 0. A target
 *  that fits the band is centered in it; a taller one gets its top at the band's start. */
export function landingShift(target: Extent, view: Extent, cover = 0): number {
  const { top: bandTop, height: bandHeight } = bandOf(view, cover);
  const inside =
    target.top >= bandTop && target.top + target.height <= bandTop + bandHeight;
  if (inside) return 0;
  const wanted = fitsBand(target, view, cover)
    ? bandTop + (bandHeight - target.height) / 2
    : bandTop;
  return target.top - wanted;
}
