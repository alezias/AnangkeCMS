// Where a scroll request lands an element in the preview page. It is the band the editor's form uses
// (cms-editor/src/model/landing.ts), with the section heading above a short element landing with it. A copy, kept in
// step by hand: the client bundle must not import the editor.

/** The comfort band of a view, as fractions of its visible height. */
const BAND_TOP = 0.15;
const BAND_BOTTOM = 0.75;
/** The ancestors that hold the section heading of an element. */
const SECTION = 'section, article, main, header, footer, li';
const HEADING = 'h1, h2, h3, h4, h5, h6';

/** A vertical extent: the same coordinate space for the target and the view. */
export interface Extent {
  readonly top: number;
  readonly height: number;
}

/** A horizontal extent: the same coordinate space for the target and the view. */
export interface Span {
  readonly left: number;
  readonly width: number;
}

/** How far the content of a view must scroll (positive: down) so that a target lands in the band of the view. Nothing moves
 *  when the target is in the band already, even when its heading is out of it. Else, when `headingTop` (the top of the section
 *  heading) is less than one band above the target and the target still fits below it in the band, the heading's top goes to
 *  the band's top. Else a target that fits the band is centered in it, and a taller one has its top at the band's top. */
export function verticalShift(
  target: Extent,
  view: Extent,
  headingTop?: number,
): number {
  const bandTop = view.top + view.height * BAND_TOP;
  const bandHeight = view.height * (BAND_BOTTOM - BAND_TOP);
  if (
    target.top >= bandTop &&
    target.top + target.height <= bandTop + bandHeight
  )
    return 0;
  if (headingTop !== undefined) {
    const above = target.top - headingTop;
    if (above > 0 && above < bandHeight && above + target.height <= bandHeight)
      return headingTop - bandTop;
  }
  if (target.height > bandHeight) return target.top - bandTop;
  return target.top - (bandTop + (bandHeight - target.height) / 2);
}

/** How far the content of a view must scroll (positive: right) so that a span is inside the view: 0 when it is inside already.
 *  A span that is wider than the view, or starts before it, lands its left edge at the view's left edge. */
export function horizontalShift(target: Span, view: Span): number {
  if (
    target.left >= view.left &&
    target.left + target.width <= view.left + view.width
  )
    return 0;
  if (target.width > view.width || target.left < view.left)
    return target.left - view.left;
  return target.left + target.width - (view.left + view.width);
}

/** The parts of a window that a scroll reads. */
type ScrollWindow = Pick<
  Window,
  'getComputedStyle' | 'innerHeight' | 'innerWidth' | 'matchMedia'
>;

/** The offset of a scroll within its limits. */
function clamp(offset: number, min: number, max: number): number {
  return Math.max(min, Math.min(offset, max));
}

/** The nearest earlier heading (h1 to h6) of an element, within its nearest section, article, main, header, footer or li
 *  ancestor. A heading that holds the element is not earlier, so it is skipped. */
function headingOf(element: Element): Element | undefined {
  const section = element.parentElement?.closest(SECTION);
  let found: Element | undefined;
  for (const heading of section?.querySelectorAll(HEADING) ?? []) {
    if (
      !heading.contains(element) &&
      (heading.compareDocumentPosition(element) &
        Node.DOCUMENT_POSITION_FOLLOWING) !==
        0
    )
      found = heading;
  }
  return found;
}

/** A scroll container around an element. `still`: it does not scroll down or up for an element in view in it, because the
 *  element is in a sticky box, which can stay in place while the container scrolls, or because the container hides its
 *  overflow, so a visitor cannot scroll it back. */
interface Scroller {
  readonly node: Element;
  readonly still: boolean;
}

/** Whether an overflow other than visible or clip lets a box scroll (hidden too, as scrollIntoView scrolled it). */
function canScroll(style: CSSStyleDeclaration): boolean {
  return [style.overflowX, style.overflowY].some(
    (value) => value !== 'visible' && value !== 'clip',
  );
}

/** The scroll containers around an element, innermost first, the page last. One with no overflow to show has nothing to move.
 *  The overflow of the body belongs to the window, not to the body, unless the root element has its own. Nothing outside a
 *  fixed box moves what is in it, so the list ends there, without the page; but a fixed box with an offset parent is held by
 *  an ancestor (one with a transform, for example) and moves with it. */
function scrollersOf(element: Element, win: ScrollWindow): Scroller[] {
  const { body, documentElement: page } = element.ownerDocument;
  const found: Scroller[] = [];
  let sticky = false;
  for (
    let node: Element | null = element;
    node !== null && node !== page;
    node = node.parentElement
  ) {
    const style = win.getComputedStyle(node);
    if (
      node !== element &&
      canScroll(style) &&
      (node !== body || canScroll(win.getComputedStyle(page))) &&
      (node.scrollHeight > node.clientHeight ||
        node.scrollWidth > node.clientWidth)
    )
      found.push({ node, still: sticky || style.overflowY === 'hidden' });
    if (
      style.position === 'fixed' &&
      (node as Partial<HTMLElement>).offsetParent === null
    )
      return found;
    if (style.position === 'sticky') sticky = true;
  }
  found.push({ node: page, still: sticky });
  return found;
}

/** The visible part of a scroll container, inside its borders. */
function innerBox(scroller: Element): Extent & Span {
  const box = scroller.getBoundingClientRect();
  return {
    top: box.top + scroller.clientTop,
    left: box.left + scroller.clientLeft,
    height: scroller.clientHeight,
    width: scroller.clientWidth,
  };
}

/** The elements with a box that stand for `element`: itself, or, for one with none, such as the `display: contents`
 *  wrapper of an island, those inside it. */
const boxed = (element: Element): Element[] =>
  element.getClientRects().length
    ? [element]
    : Array.from(element.children).flatMap(boxed);

/** The one element with a box that stands for `element`, if there is one. With `climb`, an element that has none is
 *  stood in for by the nearest ancestor that has, never the body. */
export function boxOf(element: Element, climb?: boolean): Element | undefined {
  let node: Element | null = element;
  while (node && node !== element.ownerDocument.body) {
    const [first, second] = boxed(node);
    if (first && !second) return first;
    node = climb ? node.parentElement : null;
  }
  return undefined;
}

/** The visible part of a scroll container, or of the window for the page. */
function viewOf(scroller: Element, win: ScrollWindow): Extent & Span {
  return scroller === scroller.ownerDocument.documentElement
    ? { top: 0, left: 0, height: win.innerHeight, width: win.innerWidth }
    : innerBox(scroller);
}

/** Whether any part of an element is in view: inside the window and inside each scroll container around it. */
export function isInView(element: Element, win: ScrollWindow): boolean {
  let { top, right, bottom, left } = element.getBoundingClientRect();
  const window = { node: element.ownerDocument.documentElement };
  // The window too: the scroll containers of a fixed element do not reach it.
  for (const { node } of [window, ...scrollersOf(element, win)]) {
    const view = viewOf(node, win);
    top = Math.max(top, view.top);
    left = Math.max(left, view.left);
    bottom = Math.min(bottom, view.top + view.height);
    right = Math.min(right, view.left + view.width);
  }
  return top < bottom && left < right;
}

/** Brings an element into view: each scroll container around it moves it into the band of its visible height (and the least
 *  horizontal distance), innermost first and the page last. A container that is still leaves an element in its view. Each
 *  container's scroll moves the element by what the container really moved, so the next container sees where the element is. A
 *  visitor who prefers reduced motion gets an instant scroll, also on a page whose CSS asks for smooth scrolling; otherwise the
 *  page's own scroll behavior applies. `whole`, for the box of a list item or group: no heading lands with it, and nothing
 *  moves down or up while its top is in the band. */
export function revealElement(
  element: Element,
  win: ScrollWindow,
  whole?: boolean,
): void {
  const behavior: ScrollBehavior = win.matchMedia(
    '(prefers-reduced-motion: reduce)',
  ).matches
    ? 'instant'
    : 'auto';
  const target = element.getBoundingClientRect();
  const heading = whole ? undefined : headingOf(element);
  const headingBox = heading?.getBoundingClientRect();
  // How far the target and the heading have moved so far: the target with every container, the heading with those that hold it.
  let movedX = 0;
  let movedY = 0;
  let movedHeading = 0;
  for (const { node: scroller, still } of scrollersOf(element, win)) {
    const view = viewOf(scroller, win);
    const holdsHeading = heading !== undefined && scroller.contains(heading);
    const targetTop = target.top - movedY;
    const inView =
      targetTop >= view.top &&
      targetTop + target.height <= view.top + view.height;
    const at = (targetTop - view.top) / view.height;
    const dy =
      (still && inView) || (whole && at >= BAND_TOP && at <= BAND_BOTTOM)
        ? 0
        : verticalShift(
            { top: targetTop, height: target.height },
            view,
            holdsHeading && headingBox !== undefined
              ? headingBox.top - movedHeading
              : undefined,
          );
    const dx = horizontalShift(
      { left: target.left - movedX, width: target.width },
      view,
    );
    const fromTop = scroller.scrollTop;
    const fromLeft = scroller.scrollLeft;
    const limitX = scroller.scrollWidth - scroller.clientWidth;
    const rightToLeft = win.getComputedStyle(scroller).direction === 'rtl';
    // No shift keeps the offset as it is, also one below 0, which a reversed container has.
    const top =
      dy === 0
        ? fromTop
        : clamp(fromTop + dy, 0, scroller.scrollHeight - scroller.clientHeight);
    const left =
      dx === 0
        ? fromLeft
        : clamp(
            fromLeft + dx,
            rightToLeft ? -limitX : 0,
            rightToLeft ? 0 : limitX,
          );
    if (top !== fromTop || left !== fromLeft)
      scroller.scrollTo({ top, left, behavior });
    movedY += top - fromTop;
    movedX += left - fromLeft;
    if (holdsHeading) movedHeading += top - fromTop;
  }
}
