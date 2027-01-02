// Whether the editor is signed out, read from the answers of its own requests: every request goes through one `fetch`, so
// it is one state, whatever failed. A 401 with the code `signed-out` sets it, and any answer that succeeds ends it (the
// person signed in from another tab). The module names no DOM type, and `fetch` is passed in.
import { type ReadonlySignal, signal } from '@preact/signals';
import { type FetchLike, failureOf } from './api.ts';
import type { FailureWording } from './messages.ts';

export interface SignInState {
  /** The `fetch` the editor's requests go through. */
  readonly fetch: FetchLike;
  readonly signedOut: ReadonlySignal<boolean>;
}

function saysSignedOut(text: string): boolean {
  try {
    const body: unknown = JSON.parse(text);
    return (
      typeof body === 'object' &&
      body !== null &&
      'error' in body &&
      body.error === 'signed-out'
    );
  } catch {
    return false;
  }
}

export function createSignInState(fetchImpl: FetchLike): SignInState {
  const signedOut = signal(false);
  let sent = 0;
  /** The number of the newest request whose answer set the state: an older one that answers late changes nothing. */
  let decided = 0;
  const decide = (request: number, value: boolean): void => {
    if (request < decided) return;
    decided = request;
    signedOut.value = value;
  };
  return {
    signedOut,
    async fetch(url, init) {
      const request = ++sent;
      const response = init ? await fetchImpl(url, init) : await fetchImpl(url);
      if (response.ok) decide(request, false);
      if (response.status !== 401) return response;
      // A body is read once, so the caller gets it back from here.
      const text = await response.text();
      if (saysSignedOut(text)) decide(request, true);
      return {
        ok: false,
        status: 401,
        text: async () => text,
        json: async (): Promise<unknown> => JSON.parse(text),
      };
    },
  };
}

/** What `signOut` does with the answer. */
export interface SignOutDeps {
  /** Writes the drafts still waiting, before anything is asked. */
  readonly keep: () => void;
  /** Goes to the sign-in page. */
  readonly leave: () => void;
  /** The session did not end: `why` is the server's answer, or undefined when no answer came. */
  readonly failed: (why: FailureWording | undefined) => void;
}

/**
 * Ends the session, then goes to the sign-in page. A 401 says there is no session left to end. The request is made with
 * `fetch`: a form from this page would send `Origin: null`, which the server refuses.
 */
export async function signOut(
  fetchImpl: FetchLike,
  { keep, leave, failed }: SignOutDeps,
): Promise<void> {
  keep();
  let why: FailureWording | undefined;
  try {
    const response = await fetchImpl('/sign-out', {
      method: 'POST',
      headers: {},
      body: '',
    });
    if (response.ok || response.status === 401) return leave();
    why = await failureOf(response);
  } catch {
    why = undefined;
  }
  failed(why);
}
