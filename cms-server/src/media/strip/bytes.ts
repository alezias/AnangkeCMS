// What the cleaners share. The bytes of an upload are hostile: every read is bounds-checked (Buffer's readers throw a
// RangeError), every slice goes through `take`, and the number of parts of one file is capped.

/** Most blocks (segments, chunks, boxes) one image may have. Real images have far fewer. */
export const MAX_PARTS = 100_000;

/** The file is not laid out as its format says, so it cannot be cleaned. */
export class Unparsable extends Error {}

/** `length` bytes from `start`, without copying. `subarray` alone would cut a short file silently. */
export function take(data: Buffer, start: number, length: number): Buffer {
  if (start + length > data.length) throw new Unparsable();
  return data.subarray(start, start + length);
}

/** Whether the bytes at `start` are exactly these ASCII characters. */
export function hasText(data: Buffer, start: number, text: string): boolean {
  return data.toString('latin1', start, start + text.length) === text;
}

/** Counts one more part, and refuses a file with too many. */
export function counter(): () => void {
  let parts = 0;
  return () => {
    parts += 1;
    if (parts > MAX_PARTS) throw new Unparsable();
  };
}
