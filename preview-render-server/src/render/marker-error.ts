// What a failed marker render leaves behind. Site code that computes with a value of the page (a currency code, a date)
// can fail on the value with its marker, and its error then quotes the marker. Site code that keeps a value from such a
// render shows its marker in a later one.
import type { ProbeToken } from 'preview-protocol';
import type { ProbeState } from '../overlay/probe.ts';

/** How deep a `cause` chain is read. Astro may wrap what a page throws. */
const MAX_CAUSES = 5;

/** The messages of the error and of its causes, in lower case: site code may change the case of a value before it
 *  quotes it, and a marker is lower case. */
function messagesOf(error: unknown): string {
  const messages: string[] = [];
  for (let depth = 0; error && depth < MAX_CAUSES; depth++) {
    const { message, cause } = error as { message?: unknown; cause?: unknown };
    messages.push(String(typeof error === 'string' ? error : (message ?? '')));
    error = cause;
  }
  return messages.join('\n').toLowerCase();
}

/** The field of a marker the error quotes, or undefined when it quotes none of this render. */
export function fieldNamedBy(
  error: unknown,
  probe: ProbeState,
): ProbeToken | undefined {
  const text = messagesOf(error);
  // The longest first: a marker can be the start of a longer one.
  const quoted = [...probe.entries.keys()]
    .filter((token) => text.includes(token))
    .sort((a, b) => b.length - a.length);
  return probe.entries.get(quoted[0] ?? '');
}

/** The markers of earlier renders of one request that the page shows, each with its field. All renders of a request show
 *  the same documents, so such a marker still stands where its field is. Case is ignored, as the page's search does. */
export function keptMarkers(
  earlier: ReadonlyMap<string, ProbeToken>,
  html: string,
): Record<string, ProbeToken> {
  const shown = (html.match(/xcms[0-9a-z]+x/gi) ?? []).map((marker) =>
    marker.toLowerCase(),
  );
  return Object.fromEntries(
    shown.flatMap((marker) => {
      const field = earlier.get(marker);
      return field === undefined ? [] : [[marker, field]];
    }),
  );
}
