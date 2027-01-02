// The `503 busy` answers: a repo lock that stayed busy, and a server that stops. The save route and publish
// call the first; a sync that gives up on the lock skips its tick instead (`syncNow`).
import { type ApiError, apiError } from 'cms-contract';
import { LockTimeoutError } from '../git/mutex.ts';

/**
 * `503 busy` for a `LockTimeoutError`, naming the operation that held the lock; undefined for any other error. The lock
 * waiters give up after 30 s, so this is an answer to try again, not a fault.
 */
export function busyStop(error: unknown): ApiError | undefined {
  if (!(error instanceof LockTimeoutError)) return undefined;
  return apiError('busy', {
    message: `The site is busy with another operation (${error.holder}). Try again in a moment.`,
  });
}

/** `503 busy` for what a stop refuses or cuts short. */
export function stoppingStop(): ApiError {
  return apiError('busy', {
    message: 'The server is stopping. Try again in a moment.',
  });
}
