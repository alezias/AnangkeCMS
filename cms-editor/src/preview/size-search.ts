// The search for a size of the preview at which the page shows a field that it hides at the size it has. It tries the real
// sizes on the page itself, one after the other, and stops at the first that shows the field. The site's CSS or a script of it
// decides what a size shows, so nothing but the page can say it.
import type { PreviewControl, PreviewSize } from '../model/preview-width.ts';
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
  /** Ends the search that runs: the preview goes back to the size the person chose. */
  end(): void;
  /** Notes that a search is wanted, before the page has said that it needs one. Answers whether it is still wanted. */
  want(): () => boolean;
  /** The person went on to something else: the search that runs ends, and one that was wanted does not start. */
  drop(): void;
  /** Whether a search runs: the sizes that change are its own. */
  running(): boolean;
}

export function createSizeSearch(preview: PreviewControl): SizeSearch {
  /** The search that runs. */
  let current: object | undefined;
  /** The search that is wanted and has not started. */
  let wanted: object | undefined;
  const now = (): PreviewSize => preview.settings.peek().size;
  const end = (): void => {
    if (!current) return;
    preview.back();
    current = undefined;
  };
  const pause = (ms: number) =>
    new Promise<void>((resolve) => setTimeout(resolve, ms));
  return {
    async run(ask, first) {
      end();
      const run = {};
      current = run;
      const start = now();
      const order = new Set([...(first ? [first] : []), ...ORDER]);
      order.delete(start);
      for (const next of order) {
        preview.tryOn(next);
        const ended = (): boolean => {
          // A size chosen by hand meanwhile is the one to stay at.
          if (current === run && now() !== next) end();
          return current !== run;
        };
        for (const ms of [LAYOUT_MS, AGAIN_MS]) {
          await pause(ms);
          if (ended()) return undefined;
          const found = await ask();
          if (ended()) return undefined;
          if (found === 'yes') {
            preview.take();
            current = undefined;
            return next;
          }
        }
      }
      preview.back();
      await pause(LAYOUT_MS);
      if (current !== run) return undefined;
      current = undefined;
      return null;
    },
    end,
    want() {
      const mine = {};
      wanted = mine;
      return () => wanted === mine;
    },
    drop() {
      wanted = undefined;
      end();
    },
    running: () => current !== undefined,
  };
}
