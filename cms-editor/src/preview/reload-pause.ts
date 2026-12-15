// The longer pause before the editor sends a draft on a page the site marks to reload. A marked page cannot be
// patched: its render answers with `mode: reload`, and the frame loads it again after a further wait in the
// bridge. A reload is far more disruptive than a patch, so the editor waits longer after the last change before
// it sends: a run of typing then ends in one reload, instead of one reload per short pause. On a page that is not
// marked the pause stays DRAFT_PAUSE_MS (controller.ts).

/** The pause before a draft is sent on a page marked to reload. Longer than the default so a run of typing ends in one reload. */
export const RELOAD_PAUSE_MS = 1000;

/**
 * True when the page at `path` is marked to reload: its pathname is one of the patterns. A query string is
 * ignored, as the render node ignores it when it decides whether to answer `mode: reload`.
 */
export function isMarkedPage(
  path: string,
  patterns: readonly string[],
): boolean {
  const cut = path.indexOf('?');
  const pathname = cut === -1 ? path : path.slice(0, cut);
  return patterns.includes(pathname);
}
