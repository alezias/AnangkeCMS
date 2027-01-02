// An error that no route gave a meaning: it is logged once and redacted, and the answer holds nothing of it.
import { inspect } from 'node:util';
import { apiError } from 'cms-contract';
import type { ErrorHandler, MiddlewareHandler } from 'hono';
import { redactText } from '../diagnostics/redact-text.ts';
import type { Logger } from '../log.ts';
import { errorJson } from './errors.ts';
import { requestIdOf, routeOf } from './requests.ts';

// How many causes under an error are logged. A cause can name itself.
const CAUSES = 3;

// Of an Error only the stack, and the stacks of its causes: its other properties can hold headers or document text.
function textOf(thrown: unknown, causes = CAUSES): string {
  if (!(thrown instanceof Error)) return inspect(thrown);
  const own = thrown.stack ?? String(thrown);
  if (thrown.cause === undefined || causes === 0) return own;
  return `${own}\nCause: ${textOf(thrown.cause, causes - 1)}`;
}

/** The one line of an unexpected error. `secrets` are values that must not show, beside what a URL holds. */
export function logUnexpected(
  log: Logger,
  thrown: unknown,
  request: { readonly requestId: string; readonly route: string },
  secrets: readonly string[],
): void {
  log.error('Unexpected error', {
    requestId: request.requestId,
    route: request.route,
    error: redactText(textOf(thrown), secrets),
  });
}

/** The app's `onError`: 500 `internal_error`. An error that carries its own answer, as Hono's HTTPException, keeps it. */
export function answerUnexpected(
  log: Logger,
  secrets: readonly string[],
): ErrorHandler {
  return (error, c) => {
    if ('getResponse' in error) {
      const response = error.getResponse();
      return c.newResponse(response.body, response);
    }
    logUnexpected(
      log,
      error,
      { requestId: requestIdOf(c), route: routeOf(c) },
      secrets,
    );
    return errorJson(c, apiError('internal_error', {}));
  };
}

// Hono hands only an Error to `onError`. Anything else thrown would pass every middleware by, the request line too.
export const errorsOnly: MiddlewareHandler = async (_c, next) => {
  try {
    await next();
  } catch (thrown) {
    throw new Error('Something that is not an Error was thrown', {
      cause: thrown,
    });
  }
};
