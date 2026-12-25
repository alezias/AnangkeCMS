// The texts of a failed render, as the bridge passes it on (`preview:error`). The bridge sends the render route's answer as
// text, a JSON body with a `message`; a 503 names the site's first error line, a 504 is a timeout. The 409 `superseded`
// answer is not a failure: the shell does not show it. Pure.

import { unanswered } from '../preview/render-retry.ts';
import type { Strings } from '../strings/strings.ts';
import { firstLine } from './status-view.ts';

/** The `message` of a JSON answer body, or the body trimmed when it is not one. */
export function messageOf(body: string): string {
  try {
    const parsed: unknown = JSON.parse(body);
    if (typeof parsed === 'object' && parsed !== null) {
      const message = (parsed as { readonly message?: unknown }).message;
      if (typeof message === 'string') return message;
    }
  } catch {
    // Not JSON: the body itself is the message.
  }
  return body.trim();
}

/** The first line of a failed render's error, without the node's own opening words. */
export function errorLineOf(body: string): string {
  return firstLine(messageOf(body).replace(/^Page render failed: /, ''));
}

/** The text the status bar shows for a failed render of `path`. A render that got no answer from the node says so, whatever
 *  the cause: the request reached nothing, or the CMS in front of the node answered without the node's body. */
export function renderFailureText(
  strings: Strings,
  path: string,
  status: number,
  body: string,
): string {
  if (unanswered(status, body)) return strings.previewNotAnswering;
  if (status === 504) return strings.renderTimeout;
  if (status === 503) return strings.renderWorkerFailed(errorLineOf(body));
  return strings.renderFailed(path, errorLineOf(body));
}
