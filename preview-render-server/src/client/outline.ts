// What the bridge draws over the previewed page: a box around an element (an orange line with a thin dark edge, and a brief
// fill when what the element shows changes), a tint with an arrow on a block that was moved, a light tint on a list item
// added since the last save, and a soft teal box with the field's name under a resting mouse pointer. Each is one element
// outside <body> that takes no pointer events, so the site's elements stay as they are and the recorded positions do not
// shift. Loaded on the first highlight that draws, or on the first movement of a mouse in Edit.

import type { AddedItem } from 'preview-protocol';
/** The edges of a box in the viewport. */
export interface Box {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}

/** From the element to the outer side of the line. */
const GAP = 7;
/** The room the box keeps from the sides of the view, so that its dark edge stays in sight. */
const EDGE = 3;
/** The width of the dark edge round the line: thin, so that the orange is the main colour. */
const LINE_EDGE_WIDTH = 1;
/** The palette, named once: the bright orange (#f28c28, as channels so that the tint and the flash can be translucent) and
 *  the dark (#1f2a2c) of the edges and of the tag's text. Each box takes its colours from its own constants below. */
const ORANGE = '242 140 40';
const INK = '#1f2a2c';
/** The line of the field being edited, its edge, and the gaps of a broken line, which are see-through. */
const LINE_COLOR = `rgb(${ORANGE})`;
const LINE_EDGE = INK;
const LINE_GAP = 'transparent';
/** The tint of a moved block, and the flash of an item as it arrives, which fades into the light tint of the item. */
const TINT_COLOR = `rgb(${ORANGE}/.4)`;
const FLASH_COLOR = `rgb(${ORANGE}/.45)`;
/** The arrow of a moved block: its inside and its edge. */
const ARROW_COLOR = `rgb(${ORANGE})`;
const ARROW_EDGE = INK;
/** The tag: its ground, its text and its edge. */
const TAG_GROUND = `rgb(${ORANGE})`;
const TAG_TEXT = INK;
const TAG_EDGE = INK;
/** The box under a resting pointer (teal, #1d5c63, since orange means "being edited"): a soft line and its tag. */
const TEAL = '29 92 99';
const HOVER_LINE = `rgb(${TEAL}/.6)`;
const HOVER_EDGE = 'rgb(255 255 255/.6)';
const HOVER_TAG_GROUND = `rgb(${TEAL})`;
const HOVER_TAG_TEXT = '#fff';
const HOVER_TAG_EDGE = '#fff';
/** How long the pointer rests before the page asks what a click there would open. */
const REST_MS = 100;
const LAYER_BASE =
  'all:initial;position:fixed;display:none;box-sizing:border-box;pointer-events:none;';
/** The edit line, the teal box and a tag on the corner of the view, above everything else the bridge draws. */
const LAYER = `${LAYER_BASE}z-index:2147483647;`;
/** The tints, under the edit line and the teal box, so that both show over them. */
const UNDER = `${LAYER_BASE}z-index:2147483646;`;
const STYLE = `${LAYER}border:3px solid ${LINE_COLOR};border-radius:3px;box-shadow:0 0 0 ${LINE_EDGE_WIDTH}px ${LINE_EDGE}`;
const BROKEN = `;border-color:${LINE_GAP};outline:3px dashed ${LINE_COLOR};outline-offset:-3px`;
/** How long the tint of a moved block takes to fade. */
const TINT_MS = 1500;
const TINT_STYLE = `${UNDER}border-radius:5px;background:${TINT_COLOR};place-items:center`;
const ARROW =
  'd="M12 20V4M5 11l7-7 7 7" style="fill:none;stroke-linecap:round;stroke-linejoin:round;stroke:';
/** An arrow with a thin dark edge, so that it shows on a light block and on a dark one. */
const ARROW_SVG = `<svg viewBox="0 0 24 24" style="all:initial;width:44px;height:44px"><path ${ARROW}${ARROW_EDGE};stroke-width:6.5"/><path ${ARROW}${ARROW_COLOR};stroke-width:3.5"/></svg>`;
/** How long the flash of a change runs. */
const FLASH_MS = 1400;
/** Changes closer together than this are one burst, as typing is, and flash once: at its start. */
const BURST_MS = 1500;
const FLASH: Keyframe[] = [
  { backgroundColor: FLASH_COLOR },
  { backgroundColor: FLASH_COLOR, offset: 0.35 },
  { backgroundColor: 'transparent' },
];
/** The fill of one block that changed, inside the box of a body, and how far it reaches past the block. */
const FLASH_STYLE =
  'all:initial;position:absolute;display:none;pointer-events:none;border-radius:3px';
const FLASH_GAP = 3;
/** A list item added since the last save: a light tint over its element until the save, with its tag while something is to
 *  fill in; left out, a line where it would go. */
const NEW_BORDER = 'border:3px solid transparent';
const ADDED_TINT = `rgb(${ORANGE} / .18)`;
const LINE_HEIGHT = 5;
/** A tag: a line of text on the top left corner of a box. Its offsets are set by `placeTag`, from the padding edge. */
const TAG_STYLE = `all:initial;position:absolute;display:none;box-sizing:border-box;pointer-events:none;white-space:nowrap;background:${TAG_GROUND};color:${TAG_TEXT};font:600 12px/16px system-ui,sans-serif;padding:2px 6px 3px;border:2px solid ${TAG_EDGE};border-bottom:0;border-radius:5px 5px 0 0`;
const ADDED_STYLES = {
  none: `${UNDER}${NEW_BORDER}`,
  open: `${UNDER}background-color:${ADDED_TINT}`,
  line: `${LAYER}background:${LINE_COLOR};border-radius:3px;box-shadow:0 0 0 1px ${LINE_EDGE}`,
};
const HOVER_STYLE = `${LAYER}border:2px solid ${HOVER_LINE};border-radius:3px;box-shadow:0 0 0 1px ${HOVER_EDGE}`;
const HOVER_TAG_STYLE = `${TAG_STYLE};background:${HOVER_TAG_GROUND};color:${HOVER_TAG_TEXT};border-color:${HOVER_TAG_EDGE};opacity:.85`;
/** The room a tag needs above its box: its height and the box's dark edge. Without it, the tag goes inside the corner. */
const TAG_ROOM = 26;
/** A tag with no box: fixed on the top left corner of the view, so that it stays there while the page scrolls. */
const CORNER_STYLE = `${TAG_STYLE};position:fixed;left:0;top:0;border:0;border-radius:0 0 5px 0;z-index:2147483647`;

/** The box around the visible part of an element: its rectangle cut to each clip, then grown by the gap and kept inside
 *  the sides of the view. A line keeps its edge in sight there; a tint, with no gap, reaches the sides. Undefined when no
 *  part of the element is left. */
export function outlineBox(
  target: Box,
  clips: readonly Box[],
  viewWidth: number,
  gap = GAP,
): Box | undefined {
  let { left, top, right, bottom } = target;
  for (const clip of clips) {
    left = Math.max(left, clip.left);
    top = Math.max(top, clip.top);
    right = Math.min(right, clip.right);
    bottom = Math.min(bottom, clip.bottom);
  }
  if (right <= left || bottom <= top) return undefined;
  const room = gap === 0 ? 0 : EDGE;
  return {
    left: Math.max(left - gap, room),
    top: top - gap,
    right: Math.min(right + gap, viewWidth - room),
    bottom: bottom + gap,
  };
}

/** Whether two boxes share a part of the view. */
function overlaps(one: Box, other: Box): boolean {
  return (
    one.left < other.right &&
    other.left < one.right &&
    one.top < other.bottom &&
    other.top < one.bottom
  );
}

/** The smallest box around the ones of these that have a size. */
function around(boxes: readonly Box[]): Box {
  const seen = boxes.filter(
    (one) => one.right > one.left || one.bottom > one.top,
  );
  return {
    left: Math.min(...seen.map((one) => one.left)),
    top: Math.min(...seen.map((one) => one.top)),
    right: Math.max(...seen.map((one) => one.right)),
    bottom: Math.max(...seen.map((one) => one.bottom)),
  };
}

/** How many child indexes two places share, from the start. */
function shared(a: readonly number[], b: readonly number[]): number {
  let length = 0;
  while (length < a.length && a[length] === b[length]) length++;
  return length;
}

/** A place under the pointer whose field is known: the element that stands for it, and the field. */
export interface HoverPlace {
  readonly at: Element;
  readonly document: string;
  readonly path: readonly (string | number)[];
}

/** Asks the editor for the name of the field at a point, and returns the place it asked about: nothing when no position
 *  there is known, and then nothing was sent. */
export type HoverAsk = (
  target: Element,
  x: number,
  y: number,
) => HoverPlace | undefined;

/** What the page shows for a list item added since the last save. `own` and `other` are the places of its fields and of
 *  those of an item beside it, as `itemOf` takes them. For a line they are of the item beside the one that is left out:
 *  the one above it when `under`. */
export interface Spot extends AddedItem {
  readonly own: number[][];
  readonly other: number[][];
  readonly under: boolean;
}

export interface Outline {
  /** Draws the marks of the added items in place of the ones before, and brings into view, once, the one whose `go` is
   *  higher than any before. An `open` item has a light tint over its element, with its tag when it has one; a `line`
   *  has its line. One with no mark draws nothing: it is only gone to. */
  added(spots: readonly Spot[]): void;
  /** Takes a movement of the mouse pointer. Once it rests, `ask` is called for what it is on. The box under the pointer
   *  goes as the pointer leaves its element. */
  point(event: MouseEvent, ask: HoverAsk): void;
  /** Takes a message from the editor: the name of the field under the pointer, which draws the box, or a change of the
   *  Edit mode, which takes it away. */
  hear(data: unknown): void;
  /** Draws the box around `next`, after a render unless `why` says otherwise. `field` starts over, for another field.
   *  Without `next` there is no box. A render flashes when what the element shows is not what it showed; `positions`, new
   *  ones for the same page, never does. An element with no box of its own is drawn on the one inside it that has, or else
   *  on the nearest ancestor with a box. `text` is the tag on the box's top left corner: none without it. With `broken` the
   *  line is broken: the field is in there, and nobody sees it now. With `blocks`, for a Markdown body, the box goes from
   *  the first of them to the last, and only the ones that show something new flash. */
  show(
    next: Element | undefined,
    why?: 'field' | 'positions',
    text?: string,
    broken?: boolean,
    blocks?: readonly Element[],
  ): void;
  /** The place on the page that a list item takes, by the places of its fields and of the fields of another item of the
   *  list, each a chain of child indexes from the body: the child that holds the item's in the element the two share.
   *  The places are the page's, so before the next probe those of an item still say where the item that moved there is.
   *  Undefined when the items have no element of their own. */
  itemOf(
    own: readonly number[][],
    other: readonly number[][],
  ): number[] | undefined;
  /** Tints what stands at `place`, with an arrow that points up or down, and fades both. It takes the place of a tint that
   *  still runs. Without `up`, a tint that still runs moves to `place`. The tint stays with the place, not with the
   *  element: a site that draws a list again can move the elements between places. Returns the element there now, when a
   *  tint is on it: for one with no box, the one inside it that has. With no such single one, nothing is tinted. */
  tint(place: readonly number[], up?: boolean | null): Element | undefined;
  /** Removes a tint that still runs: its place is one of the page that goes. */
  end(): void;
  /** Shows `text` alone on the top left corner of the view, where it stays while the page scrolls: for a field with no
   *  place on the page. Undefined hides it. There is no box, line or icon, and nothing scrolls to it. It shows when `known`
   *  says the positions of the last render are known. A tag that shows keeps its place, and takes a new text, unless
   *  `why` is 'field': a new field waits for the positions before it shows. */
  corner(
    text: string | undefined,
    known: boolean,
    why?: 'field' | 'positions',
  ): void;
}

/** The ancestors that cut off what overflows them. */
type Cutters = { node: Element; x: boolean; y: boolean }[];

/** A tag, for a box to hold: an element with the look of a tag, hidden from assistive technology, which the form already
 *  says. Its text is set by the caller, and `placeTag` puts it on the box. */
function tagOf(doc: Document, style: string): HTMLElement {
  const tag = doc.createElement('avc-tag');
  tag.setAttribute('aria-hidden', 'true');
  tag.style.cssText = style;
  return tag;
}

/** The width of the view, without its scrollbar. */
const viewWidth = (doc: Document): number =>
  doc.documentElement.clientWidth || (doc.defaultView as Window).innerWidth;

/** Puts a tag on the top left corner of the box at `at`: above the box, or inside its corner when no room is left above,
 *  where it stays in view while the top of the box is above the view, no lower than the box.
 *  A tag that would run out of the right side of the view moves left, no further than the left side.
 *  Hides it for no box. The offsets are from the padding edge, `out` px inside the outer edge: by default 3 px of border
 *  and 3 px of line. */
function placeTag(tag: HTMLElement, at: Box | undefined, out = 6): void {
  const { style } = tag;
  style.display = at === undefined ? 'none' : 'block';
  if (at === undefined) return;
  const inside = at.top < TAG_ROOM;
  /** Where the offsets count from, in the view. */
  const origin = at.left + (tag.parentElement?.clientLeft ?? 0);
  const left = inside ? 0 : -out;
  const room = viewWidth(tag.ownerDocument) - tag.offsetWidth - origin;
  style.left = `${Math.max(Math.min(left, room), Math.min(left, -origin))}px`;
  style.top = inside
    ? `${Math.max(0, Math.min(-at.top, at.bottom - at.top - TAG_ROOM))}px`
    : 'auto';
  style.bottom = inside ? 'auto' : `calc(100% + ${out}px)`;
}

export function createOutline(
  win: Window & typeof globalThis,
  /** The element with a box that stands for one; `climb` also looks above it. */
  boxOf: (element: Element, climb?: boolean) => Element | undefined,
  /** Scrolls an element into view. */
  reveal: (element: Element, win: Window & typeof globalThis) => void,
  /** The element at a place, by the same count of children that made the place. */
  elementAt: (doc: Document, place: readonly number[]) => Element | undefined,
  /** Whether the page is in Edit now; `hear` says when that changes. The marks of added items show only then. */
  editing = true,
): Outline {
  const doc = win.document;
  const box = doc.createElement('avc-outline');
  box.style.cssText = STYLE;
  const tagEl = tagOf(doc, TAG_STYLE);
  box.append(tagEl);
  /** The tag shown with no box, appended to the page on its first use. */
  const cornerEl = tagOf(doc, CORNER_STYLE);
  let element: Element | undefined;
  /** What the box goes round: the element, or the blocks of a body. */
  let parts: readonly Element[] = [];
  /** The fills of the blocks that flash now, each inside the box. */
  let flashes: { layer: HTMLElement; block: Element }[] = [];
  let flashTimer = 0;
  /** The text of the tag on the box, from the last show. Undefined for no tag. */
  let tagText: string | undefined;
  let cutters: Cutters = [];
  /** The tint of a moved block, while it shows. */
  let tint:
    | {
        layer: HTMLElement;
        place: readonly number[];
        block?: Element | undefined;
        cutters: Cutters;
        timer: number;
      }
    | undefined;
  /** What each of the parts showed at the last show. */
  let shown: string[] = [];
  /** When what the element shows last changed, by the page's clock. */
  let changedAt = -Infinity;
  let frame = 0;
  const hoverBox = doc.createElement('avc-hover');
  hoverBox.style.cssText = HOVER_STYLE;
  const hoverTag = tagOf(doc, HOVER_TAG_STYLE);
  hoverBox.append(hoverTag);
  /** The element under the pointer that shows its box. */
  let hovered: Element | undefined;
  let hoverCutters: Cutters = [];
  /** The marks of the added items: each a layer over its element, or a tag alone on the corner for a line with no
   *  place. */
  let marks: {
    layer: HTMLElement;
    tagEl: HTMLElement;
    target: Element | undefined;
    cutters: Cutters;
    spot: Spot;
  }[] = [];
  /** The highest number of an add the page went to. */
  let went = 0;
  /** The items that had a line: each is tinted when it takes the line's place. */
  const waiting = new Set<string>();
  /** The place that waits for its name, and the element of the place whose box shows. */
  let asked: HoverPlace | undefined;
  let named: Element | undefined;
  let rest = 0;

  const cuttersOf = (target: Element): Cutters => {
    const found: Cutters = [];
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

  /** The rectangles that ancestors cut an element to. */
  const clipsOf = (clipping: Cutters): Box[] =>
    clipping.map(({ node, x, y }) => {
      const rect = node.getBoundingClientRect();
      return {
        left: x ? rect.left : -Infinity,
        right: x ? rect.right : Infinity,
        top: y ? rect.top : -Infinity,
        bottom: y ? rect.bottom : Infinity,
      };
    });

  /** Puts a layer over the visible part of an element, grown by the gap, or hides it. With `inView`, a tint also keeps
   *  inside the top and the bottom of the view, so that its arrow is in sight on a tall block. Returns the box put, if any. */
  const put = (
    layer: HTMLElement,
    target: Element | readonly Element[] | undefined,
    clipping: Cutters,
    gap?: number,
    inView = gap === 0,
  ): Box | undefined => {
    const view = inView
      ? [
          {
            left: -Infinity,
            right: Infinity,
            top: 0,
            bottom: win.innerHeight,
          },
        ]
      : [];
    const connected = ([] as (Element | undefined)[])
      .concat(target as Element | undefined)
      .filter((one): one is Element => one?.isConnected === true);
    const at =
      connected.length > 0
        ? outlineBox(
            connected.length > 1
              ? around(connected.map((one) => one.getBoundingClientRect()))
              : (connected[0] as Element).getBoundingClientRect(),
            clipsOf(clipping).concat(view),
            viewWidth(doc),
            gap,
          )
        : undefined;
    const { style } = layer;
    style.display = at ? (inView ? 'grid' : 'block') : 'none';
    if (at === undefined) return undefined;
    style.left = `${at.left}px`;
    style.top = `${at.top}px`;
    style.width = `${at.right - at.left}px`;
    style.height = `${at.bottom - at.top}px`;
    return at;
  };

  /** The place on the page that a list item takes: see `itemOf` of `Outline`. */
  const itemOf = (
    own: readonly number[][],
    other: readonly number[][],
  ): number[] | undefined => {
    /** The place of the element that holds all of them. */
    const holder = (places: readonly number[][]): number[] | undefined =>
      places.length > 0
        ? places.reduce((a, b) => a.slice(0, shared(a, b)))
        : undefined;
    const place = holder(own);
    const sibling = holder(other);
    if (place === undefined) return undefined;
    let length = place.length;
    if (sibling !== undefined) {
      const common = shared(place, sibling);
      // One holds the other.
      if (common === place.length || common === sibling.length)
        return undefined;
      length = common + 1;
    }
    return length > 0 ? place.slice(0, length) : undefined;
  };

  const putMarks = (): void => {
    // The tags shown over the page now: the field's, the pointer's and the corner's. The tag of a new item that one of
    // them covers is not drawn, and comes back once they no longer overlap.
    const shown = [tagEl, cornerEl].concat(hovered ? [hoverTag] : []);
    const covering = shown
      .filter((one) => one.style.display === 'block')
      .map((one) => one.getBoundingClientRect());
    const hideIfCovered = (one: HTMLElement): void => {
      if (
        one.style.display === 'block' &&
        covering.some((other) => overlaps(one.getBoundingClientRect(), other))
      )
        one.style.display = 'none';
    };
    for (const { layer, tagEl, target, cutters, spot } of marks) {
      if (!target) {
        // A tag alone on the corner of the view.
        layer.style.display = editing ? 'block' : 'none';
        if (spot.tag) hideIfCovered(layer);
        continue;
      }
      // A tint is the box of its element, so that it follows the element's corners; a line goes just outside it.
      const line = spot.mark === 'line';
      // The corners are read at each frame: a radius set after the item came, by a class or a width, changes them too.
      if (spot.mark === 'open')
        layer.style.borderRadius = win.getComputedStyle(target).borderRadius;
      let at = put(
        layer,
        editing ? target : undefined,
        cutters,
        spot.mark === 'open' ? 0 : GAP,
        false,
      );
      if (at && line) {
        const top = (spot.under ? at.bottom : at.top) - LINE_HEIGHT / 2;
        at = { ...at, top, bottom: top + LINE_HEIGHT };
        layer.style.top = `${top}px`;
        layer.style.height = `${LINE_HEIGHT}px`;
      }
      if (spot.tag) {
        placeTag(tagEl, at, 0);
        hideIfCovered(tagEl);
      }
    }
  };

  /** Puts each fill over its block, counted from the padding edge of the box at `at`. */
  const putFlashes = (at: Box | undefined): void => {
    if (flashes.length === 0) return;
    const clips = clipsOf(cutters);
    for (const { layer, block } of flashes) {
      const over =
        at &&
        block.isConnected &&
        outlineBox(
          block.getBoundingClientRect(),
          clips,
          viewWidth(doc),
          FLASH_GAP,
        );
      layer.style.display = over ? 'block' : 'none';
      if (!over) continue;
      layer.style.left = `${over.left - at.left - box.clientLeft}px`;
      layer.style.top = `${over.top - at.top - box.clientTop}px`;
      layer.style.width = `${over.right - over.left}px`;
      layer.style.height = `${over.bottom - over.top}px`;
    }
  };

  const unflash = (): void => {
    win.clearTimeout(flashTimer);
    for (const { layer } of flashes) layer.remove();
    flashes = [];
  };

  const putTint = (): void => {
    if (tint === undefined) return;
    const at = elementAt(doc, tint.place);
    const block = at && boxOf(at);
    if (block !== tint.block) {
      tint.block = block;
      tint.cutters = block ? cuttersOf(block) : [];
      // The tint has the corners of its block.
      if (block)
        tint.layer.style.borderRadius =
          win.getComputedStyle(block).borderRadius;
    }
    put(tint.layer, block, tint.cutters, 0);
  };

  // Each frame, so that the boxes follow a scroll, a resize, a patch and the site's own moving parts alike.
  const follow = (): void => {
    const at = put(box, element && parts, cutters);
    placeTag(tagEl, tagText === undefined ? undefined : at);
    putFlashes(at);
    if (hovered) placeTag(hoverTag, put(hoverBox, hovered, hoverCutters), 3);
    putTint();
    putMarks();
    frame =
      element || tint || hovered || marks.length > 0
        ? win.requestAnimationFrame(follow)
        : 0;
  };
  const restart = (): void => {
    win.cancelAnimationFrame(frame);
    follow();
  };
  const endTint = (): void => {
    if (tint === undefined) return;
    win.clearTimeout(tint.timer);
    tint.layer.remove();
    tint = undefined;
  };

  /** Flashes the box, or for a body of several blocks the ones that changed. */
  const flash = (blocks: readonly Element[] | undefined): void => {
    const timing: KeyframeAnimationOptions = {
      duration: FLASH_MS,
      easing: 'ease-out',
    };
    unflash();
    if (blocks === undefined) {
      box.animate?.(FLASH, timing);
      return;
    }
    flashes = blocks.map((block) => {
      const layer = doc.createElement('avc-flash');
      layer.style.cssText = FLASH_STYLE;
      box.append(layer);
      layer.animate?.(FLASH, timing);
      return { layer, block };
    });
    flashTimer = win.setTimeout(unflash, FLASH_MS);
  };

  const unhover = (): void => {
    hovered = undefined;
    hoverBox.style.display = 'none';
    // A hidden tag keeps no text: it is not text of the page.
    hoverTag.textContent = '';
  };
  /** Takes the box under the pointer away, and whatever question waits for it. */
  const forget = (): void => {
    win.clearTimeout(rest);
    asked = undefined;
    unhover();
  };
  /** A press or a key is about to change what is there, a scroll moves it away from under the pointer, and a
   *  `pointerout` with nowhere it goes to is the pointer leaving the page. */
  const leave = (event: Event): void => {
    if (!(event as PointerEvent).relatedTarget) forget();
  };

  const unmark = (): void => {
    for (const { layer } of marks) layer.remove();
    marks = [];
  };

  return {
    added(spots) {
      unmark();
      for (const spot of spots) {
        const { own, other, mark, tag, go } = spot;
        let place = itemOf(own, other) ?? itemOf(own, []);
        const at = place && elementAt(doc, place);
        let target = at && boxOf(at, true);
        /** The first of the places whose element is in `one`. */
        const held = (one: Element, places: number[][]) =>
          places.find((chain) => {
            const found = elementAt(doc, chain);
            return found && one.contains(found);
          });
        // A box round the items beside it too would mark the whole list, or the page. One element that shows both items is
        // still the item's own. An item of several elements has those children of the box that show it and not the one
        // beside it: the first is marked, or for a line under it the last. With none the item has no mark.
        if (
          target &&
          held(target, other) &&
          !own.some((chain) => elementAt(doc, chain) === target)
        ) {
          const child = [...target.children]
            .filter((one) => held(one, own) && !held(one, other))
            .at(spot.under ? -1 : 0);
          target = child && boxOf(child);
          // The place of the child, for the tint: as much of a place inside it as leads to it.
          let depth = 0;
          for (let node = child; node && node !== doc.body; depth++)
            node = node.parentElement as Element;
          place = child && held(child, own)?.slice(0, depth);
        }
        const line = mark === 'line';
        // With no place, the words of a left-out item still show, alone on the corner of the view.
        if (!target && !line) continue;
        let layer: HTMLElement;
        let tagEl: HTMLElement;
        if (target) {
          layer = doc.createElement('avc-new');
          layer.style.cssText = ADDED_STYLES[mark ?? 'none'];
          tagEl = tagOf(doc, TAG_STYLE);
          if (tag) layer.append(tagEl);
        } else {
          tagEl = layer = tagOf(doc, CORNER_STYLE);
        }
        tagEl.textContent = tag ?? '';
        doc.documentElement.append(layer);
        marks.push({
          layer,
          tagEl,
          target,
          cutters: target ? cuttersOf(target) : [],
          spot,
        });
        // An item is tinted as the page goes to it, and as it takes its line's place; not in Browse.
        const key = `${spot.document} ${spot.path}`;
        if (line) waiting.add(key);
        else if ((waiting.delete(key) || (go as number) > went) && editing)
          this.tint(place as number[], null);
        if (!target || !go || go <= went) continue;
        went = go;
        if (!line) {
          reveal(target, win);
          continue;
        }
        // The line is at one edge of its neighbour, which can be taller than the view: the edge is what is shown.
        const { top, bottom } = target.getBoundingClientRect();
        const edge = spot.under ? bottom : top;
        if (edge < TAG_ROOM || edge > win.innerHeight - LINE_HEIGHT)
          win.scrollBy(0, edge - win.innerHeight / 2);
      }
      restart();
    },
    point({ target, clientX, clientY }, ask) {
      // The same listener is added once, however often it is asked for.
      for (const type of ['pointerdown', 'keydown', 'scroll', 'pointerout'])
        doc.addEventListener(type, leave, true);
      win.clearTimeout(rest);
      // An answer on its way is for where the pointer was.
      asked = undefined;
      // Under a link that covers a card the target is the link all over: the point says whether the element was left.
      const at = hovered?.getBoundingClientRect();
      if (
        at &&
        (clientX < at.left ||
          clientX > at.right ||
          clientY < at.top ||
          clientY > at.bottom)
      )
        unhover();
      // Each rest asks, on the same target too. The box of the same element stays, so that it does not flicker.
      rest = win.setTimeout(() => {
        asked = ask(target as Element, clientX, clientY);
        if (asked?.at !== named) unhover();
      }, REST_MS);
    },
    hear(data) {
      const { type, document, path, name, on } = (data ?? {}) as {
        on?: unknown;
        type?: unknown;
        document?: unknown;
        path?: unknown;
        name?: unknown;
      };
      if (type === 'preview:edit-clicks') {
        editing = !!on;
        return forget();
      }
      // An answer for another place than the one that waits draws nothing.
      if (
        type !== 'preview:hover-name' ||
        !asked ||
        typeof name !== 'string' ||
        document !== asked.document ||
        String(path) !== String(asked.path)
      )
        return;
      const found = boxOf(asked.at, true);
      // None on the element being edited, over its flash, or beside the tint of a moved block. In a body of several
      // blocks each has its box.
      if (
        !found ||
        tint ||
        (parts.length === 1 && found === parts[0]) ||
        (win.performance.now() - changedAt < FLASH_MS &&
          (flashes.length > 0 ? flashes.map((one) => one.block) : parts).some(
            (one) => one.contains(found) || found.contains(one),
          ))
      )
        return;
      named = asked.at;
      hovered = found;
      hoverCutters = cuttersOf(found);
      hoverTag.textContent = name;
      if (!hoverBox.isConnected) doc.documentElement.append(hoverBox);
      restart();
    },
    show(next, why, text, broken, blocks) {
      // A render, another field or new positions: what is under the pointer may no longer be what it was.
      forget();
      if (why === 'field') {
        element = undefined;
        shown = [];
        changedAt = -Infinity;
        unflash();
      }
      element = next && boxOf(next, true);
      parts = blocks?.map((one) => boxOf(one) ?? one) ?? [];
      // One block looks as any element does.
      if (element && parts.length === 0) parts = [element];
      if (!element) {
        parts = [];
        unflash();
      }
      tagText = text;
      tagEl.textContent = text ?? '';
      // The line is drawn broken: its gaps are see-through, and only its thin edge is dark.
      box.style.cssText = STYLE + (broken ? BROKEN : '');
      if (element !== undefined) {
        // Only what is around all the blocks of a body cuts its box: the element of its position is inside the first one.
        cutters = cuttersOf(parts[0] as Element);
        // A navigation that swaps the document takes the box with it.
        if (!box.isConnected) doc.documentElement.append(box);
        const now = parts.map((one) => one.outerHTML);
        // What a block shows is looked for among all that was shown, so one that moved, or that another pushed down, is
        // not new.
        const before = [...shown];
        const changed = parts.filter((_, index) => {
          const found = before.indexOf(now[index] as string);
          if (found < 0) return true;
          before.splice(found, 1);
          return false;
        });
        if (why !== 'positions' && shown.length > 0 && changed.length > 0) {
          const at = win.performance.now();
          // A flash that runs is left to finish: started again at each change, it would stay over the text being typed.
          // For a visitor who prefers reduced motion the line stays as it is.
          if (
            at - changedAt >= BURST_MS &&
            !win.matchMedia('(prefers-reduced-motion: reduce)').matches
          )
            flash(parts.length > 1 ? changed : undefined);
          changedAt = at;
        }
        shown = now;
      }
      restart();
    },
    itemOf,
    tint(place, up) {
      if (up !== undefined) {
        forget();
        endTint();
        const layer = doc.createElement('avc-moved');
        layer.style.cssText = TINT_STYLE;
        // With null, for an item that arrives, there is no arrow.
        if (up !== null) {
          layer.innerHTML = ARROW_SVG;
          if (!up)
            (layer.firstElementChild as SVGElement).style.transform =
              'rotate(180deg)';
        }
        doc.documentElement.append(layer);
        // For a visitor who prefers reduced motion it stays as it is, and goes at once.
        layer.animate?.(
          [{ opacity: 1 }, { opacity: 1, offset: 0.45 }, { opacity: 0 }],
          {
            duration: TINT_MS,
            easing: win.matchMedia('(prefers-reduced-motion: reduce)').matches
              ? 'steps(1,end)'
              : 'ease-out',
            fill: 'forwards',
          },
        );
        tint = {
          layer,
          place,
          cutters: [],
          timer: win.setTimeout(endTint, TINT_MS),
        };
      }
      if (tint === undefined) return undefined;
      tint.place = place;
      restart();
      return tint.block;
    },
    end() {
      waiting.clear();
      endTint();
      unmark();
      forget();
    },
    corner(text, known, why) {
      const showing = cornerEl.style.display === 'block';
      if (text === undefined || !(known || (showing && why !== 'field'))) {
        cornerEl.style.display = 'none';
        // A hidden tag keeps no text: it is not text of the page.
        cornerEl.textContent = '';
        return;
      }
      cornerEl.style.display = 'block';
      cornerEl.textContent = text;
      if (!cornerEl.isConnected) doc.documentElement.append(cornerEl);
    },
  };
}
