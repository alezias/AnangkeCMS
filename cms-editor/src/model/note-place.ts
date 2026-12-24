// Where the note of a click goes over the frame: under the click, its arrow on it, or over the click where there is no room
// under it, and never past the sides of the frame. Pure, in the pixels of the frame's box.

/** The space between the click and the note. */
const NOTE_GAP = 12;
/** The arrow's distance from the note's left end where the note has room, and the least it ever is. */
const ARROW_INSET = 14;
const ARROW_MINIMUM = 8;

export interface NotePlace {
  readonly left: number;
  readonly top: number;
  /** The arrow's distance from the note's left end. */
  readonly arrow: number;
  readonly side: 'below' | 'above';
}

export function notePlaceOf(
  point: { readonly x: number; readonly y: number },
  box: { readonly width: number; readonly height: number },
  note: { readonly width: number; readonly height: number },
): NotePlace {
  const left = Math.max(
    0,
    Math.min(point.x - ARROW_INSET, box.width - note.width),
  );
  const above = point.y + NOTE_GAP + note.height > box.height;
  return {
    left,
    top: above ? point.y - NOTE_GAP - note.height : point.y + NOTE_GAP,
    arrow: Math.max(ARROW_MINIMUM, point.x - left),
    side: above ? 'above' : 'below',
  };
}
