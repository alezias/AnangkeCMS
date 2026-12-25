// The box the bridge draws around an element of the previewed page: a teal line with a thin white edge, and a brief fill
// when what the element shows changes. It is one element outside <body> that takes no pointer events, so the site's
// elements stay as they are and the recorded positions do not shift. Loaded on the first highlight the editor asks for.

/** The edges of a box in the viewport. */
export interface Box {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}

/** From the element to the outer side of the line. */
const GAP = 6;
/** The width of the white edge, which stays in the view. */
const EDGE = 2;
const STYLE =
  'all:initial;position:fixed;display:none;box-sizing:border-box;pointer-events:none;z-index:2147483647;' +
  `border:2px solid #1d5c63;border-radius:3px;box-shadow:0 0 0 ${EDGE}px #fff`;
const FILL = 'rgb(29 92 99/.45)';
/** Changes closer together than this are one burst, as typing is, and flash once: at its start. */
const BURST_MS = 1500;
const FLASH: Keyframe[] = [
  { backgroundColor: FILL },
  { backgroundColor: FILL, offset: 0.35 },
  { backgroundColor: 'transparent' },
];

/** The box around the visible part of an element: its rectangle cut to each clip, then grown by the gap and kept inside
 *  the sides of the view. Undefined when no part of the element is left. */
export function outlineBox(
  target: Box,
  clips: readonly Box[],
  viewWidth: number,
): Box | undefined {
  let { left, top, right, bottom } = target;
  for (const clip of clips) {
    left = Math.max(left, clip.left);
    top = Math.max(top, clip.top);
    right = Math.min(right, clip.right);
    bottom = Math.min(bottom, clip.bottom);
  }
  if (right <= left || bottom <= top) return undefined;
  return {
    left: Math.max(left - GAP, EDGE),
    top: top - GAP,
    right: Math.min(right + GAP, viewWidth - EDGE),
    bottom: bottom + GAP,
  };
}

export interface Outline {
  /** Draws the box around `next`, after a render unless `why` says otherwise. `field` starts over, for another field.
   *  Else the box keeps its element when `next` is undefined and the element is still in the page. A render flashes when
   *  what the element shows is not what it showed; `positions`, new ones for the same page, never does. */
  show(next: Element | undefined, why?: 'field' | 'positions'): void;
}

export function createOutline(win: Window & typeof globalThis): Outline {
  const doc = win.document;
  const box = doc.createElement('avc-outline');
  box.style.cssText = STYLE;
  let element: Element | undefined;
  /** The ancestors that cut off what overflows them. */
  let cutters: { node: Element; x: boolean; y: boolean }[] = [];
  let shown = '';
  /** When what the element shows last changed, by the page's clock. */
  let changedAt = -Infinity;
  let frame = 0;

  const cuttersOf = (target: Element): typeof cutters => {
    const found: typeof cutters = [];
    for (let node = target; win.getComputedStyle(node).position !== 'fixed'; ) {
      const parent = node.parentElement;
      if (parent === null || parent === doc.body) break;
      node = parent;
      const { overflowX, overflowY } = win.getComputedStyle(node);
      const x = overflowX !== '' && overflowX !== 'visible';
      const y = overflowY !== '' && overflowY !== 'visible';
      if (x || y) found.push({ node, x, y });
    }
    return found;
  };

  /** Puts the box where its element is now. */
  const place = (): void => {
    const at =
      element?.isConnected === true
        ? outlineBox(
            element.getBoundingClientRect(),
            cutters.map(({ node, x, y }) => {
              const rect = node.getBoundingClientRect();
              return {
                left: x ? rect.left : -Infinity,
                right: x ? rect.right : Infinity,
                top: y ? rect.top : -Infinity,
                bottom: y ? rect.bottom : Infinity,
              };
            }),
            doc.documentElement.clientWidth || win.innerWidth,
          )
        : undefined;
    const { style } = box;
    style.display = at ? 'block' : 'none';
    if (at === undefined) return;
    style.left = `${at.left}px`;
    style.top = `${at.top}px`;
    style.width = `${at.right - at.left}px`;
    style.height = `${at.bottom - at.top}px`;
  };

  // Each frame, so that the box follows a scroll, a resize, a patch and the site's own moving parts alike.
  const follow = (): void => {
    place();
    frame = element ? win.requestAnimationFrame(follow) : 0;
  };

  return {
    show(next, why) {
      if (why === 'field') {
        element = undefined;
        shown = '';
        changedAt = -Infinity;
      }
      element = next ?? (element?.isConnected ? element : undefined);
      if (element !== undefined) {
        cutters = cuttersOf(element);
        // A navigation that swaps the document takes the box with it.
        if (!box.isConnected) doc.documentElement.append(box);
        const now = element.outerHTML;
        if (why !== 'positions' && shown !== '' && now !== shown) {
          const at = win.performance.now();
          // A flash that runs is left to finish: started again at each change, it would stay over the text being typed.
          // For a visitor who prefers reduced motion the line stays as it is.
          if (
            at - changedAt >= BURST_MS &&
            !win.matchMedia('(prefers-reduced-motion: reduce)').matches
          )
            box.animate?.(FLASH, { duration: 1400, easing: 'ease-out' });
          changedAt = at;
        }
        shown = now;
      }
      win.cancelAnimationFrame(frame);
      follow();
    },
  };
}
