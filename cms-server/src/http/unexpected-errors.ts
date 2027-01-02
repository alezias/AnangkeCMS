// An error that no route gave a meaning: it is logged once and redacted, and the answer holds nothing of it.
import { apiError } from 'cms-contract';
import type { ErrorHandler, MiddlewareHandler } from 'hono';
import { redactText } from '../diagnostics/redact-text.ts';
import {
  HIDDEN,
  remoteWithoutSignIn,
  withoutSignIn,
} from '../diagnostics/remote.ts';
import type { DiagnosticsInput } from '../diagnostics/report.ts';
import { GitError } from '../git/exec.ts';
import { RepoError } from '../git/repo.ts';
import type { Logger } from '../log.ts';
import { errorJson } from './errors.ts';
import { requestIdOf, routeOf } from './requests.ts';

// How many causes under an error are logged. A cause can name itself.
const CAUSES = 3;
// The end of what git printed says why it failed, and the whole of it can be long.
const GIT_STDERR_CHARS = 1_000;

type Clean = (text: string) => string;

// A property of an object, or undefined: a getter can throw.
function propertyOf(value: object, name: string): unknown {
  try {
    return Reflect.get(value, name);
  } catch {
    return undefined;
  }
}

// What names an object that is not an Error: its kind, and its message and code when they are text.
function nameOf(value: object): string {
  const maker = propertyOf(value, 'constructor');
  const kind =
    typeof maker === 'function' ? propertyOf(maker, 'name') : undefined;
  const parts = ['message', 'code'].flatMap((name) => {
    const part = propertyOf(value, name);
    return typeof part === 'string' ? [`${name}: ${part}`] : [];
  });
  return [`[${typeof kind === 'string' ? kind : 'Object'}]`, ...parts].join(
    ' ',
  );
}

// Of an Error the stack, of another object what names it, and the same for each cause under it. No other property is
// read, but what git printed: one can hold headers, the claims of a token or document text.
function textOf(thrown: unknown, git: Clean, causes = CAUSES): string {
  if (
    thrown === null ||
    (typeof thrown !== 'object' && typeof thrown !== 'function')
  )
    return String(thrown);
  const stack =
    thrown instanceof Error ? propertyOf(thrown, 'stack') : undefined;
  let own = typeof stack === 'string' ? stack : nameOf(thrown);
  // Cleaned before it is cut: a cut through a secret would leave a part that no longer matches it.
  if (
    (thrown instanceof GitError || thrown instanceof RepoError) &&
    thrown.stderr !== ''
  )
    own += `\nstderr: ${git(thrown.stderr).slice(-GIT_STDERR_CHARS)}`;
  const cause = propertyOf(thrown, 'cause');
  if (cause === undefined || causes === 0) return own;
  return `${own}\nCause: ${textOf(cause, git, causes - 1)}`;
}

/** Writes the one line of an unexpected error. */
export type ReportError = (
  thrown: unknown,
  request: { readonly requestId: string; readonly route: string },
) => void;

/** The line goes to `log`, cleaned of the server's secrets and of the remote's sign-in as the diagnostics report is. */
export function errorReporterOf(
  log: Logger,
  diagnostics: DiagnosticsInput | undefined,
): ReportError {
  const remote = diagnostics?.remote;
  const secrets = diagnostics?.secrets ?? [];
  const plain: Clean = (text) => redactText(text, secrets);
  let clean = plain;
  let git = plain;
  if (remote !== undefined) {
    if (remoteWithoutSignIn(remote) !== undefined) {
      clean = (text) => withoutSignIn(text, remote, secrets);
      git = clean;
    } else {
      // No part of such a remote can be told to be its sign-in, so what git printed about it does not show.
      git = () => HIDDEN;
    }
  }
  return (thrown, { requestId, route }) =>
    log.error('Unexpected error', {
      requestId,
      route,
      error: clean(textOf(thrown, git)),
    });
}

/** The app's `onError`: 500 `internal_error`. An error that carries its own answer, as Hono's HTTPException, keeps it. */
export function answerUnexpected(report: ReportError): ErrorHandler {
  return (error, c) => {
    if ('getResponse' in error) {
      const response = error.getResponse();
      return c.newResponse(response.body, response);
    }
    report(error, { requestId: requestIdOf(c), route: routeOf(c) });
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
