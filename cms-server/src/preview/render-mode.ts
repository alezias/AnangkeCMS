// The render isolation mode that GET /api/status shows. The preview node answers its
// render, warm and validate routes with `x-avc-render-mode: fresh|shared`. The browser calls render itself, so cms-server
// learns the mode from the answers to its own warm and validate calls, and keeps the last value it saw.
import type { RenderIsolation } from 'preview-contract';

/** What the status shows: the mode the node last answered in, or `auto (checking)` under `auto` until it has answered. */
export type RenderModeName = 'fresh' | 'shared' | 'auto (checking)';

export interface RenderModeTracker {
  /** Records the headers of one node answer (`x-avc-render-mode`, `x-avc-render-spares`). A mode that is not `fresh` or `shared`, and
   *  spares that are not 0, 1 or 2, are ignored (so is a missing header). */
  record(mode: string | null, spares?: string | null): void;
  /** An answer of the node came without a mode: the node has not decided yet (under `auto` its answers carry no mode until the
   *  check decides, and after a failed check's session end). Under `auto` the mode shows as `auto (checking)`. */
  undecided(): void;
  /** The mode to show. */
  current(): RenderModeName;
  /** The warm spares the node keeps, as it last said, or null before it has answered. */
  spares(): number | null;
}

/** Starts at the configured mode: `fresh` and `shared` show as they are, `auto` shows as `auto (checking)`. */
export function createRenderModeTracker(
  configured: RenderIsolation,
): RenderModeTracker {
  let current: RenderModeName =
    configured === 'auto' ? 'auto (checking)' : configured;
  let spares: number | null = null;
  return {
    record(mode, count = null) {
      if (mode === 'fresh' || mode === 'shared') current = mode;
      if (count === '0' || count === '1' || count === '2')
        spares = Number(count);
    },
    undecided() {
      if (configured === 'auto') current = 'auto (checking)';
    },
    current: () => current,
    spares: () => spares,
  };
}
