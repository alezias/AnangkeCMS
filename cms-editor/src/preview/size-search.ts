// The search for a size of the preview at which the page shows a field that it hides at the size it has. It tries the real
// sizes on the page itself, one after the other, and stops at the first that shows the field. The site's CSS or a script of it
// decides what a size shows, so nothing but the page can say it.
import type { PreviewSize } from '../model/preview-width.ts';
import type { ScrollOutcome } from './controller.ts';

/** The order the sizes are tried in, without the one the preview has. */
const ORDER: readonly PreviewSize[] = ['mobile', 'desktop', 'tablet'];

/** The page gets this long to take its new width, before it is asked. */
export const LAYOUT_MS = 150;
/** A page that says no is asked once more after this: a script of it may follow the width later than its CSS does. */
export const AGAIN_MS = 250;

export interface SizeSearch {
  /** Tries `first`, when it is given, and then the other sizes. Answers with the size that shows the field, with null when
   *  none does (the preview then has the size it had), and with undefined when the search was ended. */
  run(
    ask: () => Promise<ScrollOutcome>,
    first?: PreviewSize | null,
  ): Promise<PreviewSize | null | undefined>;
  /** Ends the search that runs, and leaves the preview at the size it has. */
  end(): void;
  /** Whether a search runs: the sizes that change are its own. */
  running(): boolean;
}

export function createSizeSearch(size: {
  readonly now: () => PreviewSize;
  readonly set: (size: PreviewSize) => void;
}): SizeSearch {
  /** The search that runs. */
  let current: object | undefined;
  const pause = (ms: number) =>
    new Promise<void>((resolve) => setTimeout(resolve, ms));
  return {
    async run(ask, first) {
      const run = {};
      current = run;
      const ended = () => current !== run;
      const start = size.now();
      const order = new Set([...(first ? [first] : []), ...ORDER]);
      order.delete(start);
      for (const next of order) {
        size.set(next);
        for (const ms of [LAYOUT_MS, AGAIN_MS]) {
          await pause(ms);
          if (ended()) return undefined;
          const found = await ask();
          if (ended()) return undefined;
          if (found === 'yes') {
            current = undefined;
            return next;
          }
        }
      }
      size.set(start);
      await pause(LAYOUT_MS);
      if (ended()) return undefined;
      current = undefined;
      return null;
    },
    end() {
      current = undefined;
    },
    running: () => current !== undefined,
  };
}
