// The memory budget of cms-server, as measure-cms-memory.mjs reads and judges it: the commit charge after every
// READ_EVERY saves. One reading is not reliable, because the garbage collector can give back tens of MB just before it.
// So each side of the comparison is the highest reading of a window of saves, and a dropped reading changes nothing.

export const SAVES = 200;
export const READ_EVERY = 10;
/** Both windows are late: before them, the heap of a healthy server is still growing to its size. */
const EARLY = { from: 60, to: 100 };
const LATE = { from: 160, to: SAVES };
export const GROWTH_LIMIT_MB = 15;
export const CEILING_MB = 450;

interface Window {
  readonly from: number;
  readonly to: number;
}

export interface MemoryVerdict {
  /** The highest reading of each window, in MB, and their difference. */
  readonly earlyMb: number;
  readonly lateMb: number;
  readonly growthMb: number;
  /** What is over the budget. Empty when the run passes. */
  readonly failures: readonly string[];
}

/**
 * Judges `readings`: the commit charge in MB by the number of saves made before it was read.
 * @throws {Error} when a reading of a window is missing.
 */
export function judgeMemory(
  readings: ReadonlyMap<number, number>,
): MemoryVerdict {
  const earlyMb = highest(readings, EARLY);
  const lateMb = highest(readings, LATE);
  const growthMb = lateMb - earlyMb;
  const failures: string[] = [];
  if (growthMb > GROWTH_LIMIT_MB)
    failures.push(
      `commit charge grew ${growthMb.toFixed(1)} MB from ${named(EARLY)} to ${named(LATE)}, over the ${GROWTH_LIMIT_MB} MB limit`,
    );
  if (lateMb > CEILING_MB)
    failures.push(
      `commit charge ${lateMb.toFixed(1)} MB at ${named(LATE)} is over the ${CEILING_MB} MB ceiling`,
    );
  return { earlyMb, lateMb, growthMb, failures };
}

/** One line that says what was compared. */
export function summaryOf({
  earlyMb,
  lateMb,
  growthMb,
}: MemoryVerdict): string {
  return `highest commit charge: ${earlyMb.toFixed(1)} MB at ${named(EARLY)}, ${lateMb.toFixed(1)} MB at ${named(LATE)}; growth ${growthMb.toFixed(1)} MB (limit ${GROWTH_LIMIT_MB} MB), ceiling ${CEILING_MB} MB`;
}

const named = ({ from, to }: Window): string => `saves ${from} to ${to}`;

function highest(
  readings: ReadonlyMap<number, number>,
  { from, to }: Window,
): number {
  let max = 0;
  for (let saves = from; saves <= to; saves += READ_EVERY) {
    const value = readings.get(saves);
    if (value === undefined)
      throw new Error(`no commit charge after ${saves} saves`);
    max = Math.max(max, value);
  }
  return max;
}
