import { describe, expect, it, vi } from 'vitest';
import {
  type FetchLike,
  getDocument,
  getOverlay,
  getStatus,
  publishChanges,
  saveChanges,
  undoChanges,
  uploadMedia,
} from './api.ts';
import { createSignInState, signOut } from './sign-in.ts';

const signedOutAnswer = () =>
  Response.json(
    { error: 'signed-out', message: 'You are signed out.' },
    { status: 401 },
  );

/** A fetch whose answers are given one by one, by the test. */
function held() {
  const answers: Array<(response: Response) => void> = [];
  const fetch: FetchLike = () =>
    new Promise<Response>((resolve) => answers.push(resolve));
  return { fetch, answers };
}

describe('the signed-out state', () => {
  it.each([
    ['a read', (fetch: FetchLike) => getDocument(fetch, 'blog/one')],
    ['the status poll', (fetch: FetchLike) => getStatus(fetch)],
    ['the preview overlay', (fetch: FetchLike) => getOverlay(fetch)],
    ['a save', (fetch: FetchLike) => saveChanges(fetch, { changes: [] })],
    ['a publish', (fetch: FetchLike) => publishChanges(fetch)],
    ['an upload', (fetch: FetchLike) => uploadMedia(fetch, new Blob(['x']))],
    ['an undo', (fetch: FetchLike) => undoChanges(fetch, { documents: [] })],
  ])('is set by %s, which still reads its answer', async (_name, ask) => {
    const state = createSignInState(async () => signedOutAnswer());
    expect(state.signedOut.value).toBe(false);
    const result = await ask(state.fetch);
    expect(state.signedOut.value).toBe(true);
    expect(result.ok ? undefined : result.failure).toMatchObject({
      status: 401,
      code: 'signed-out',
      text: 'You are signed out.',
    });
  });

  it('changes once for several refused requests', async () => {
    const state = createSignInState(async () => signedOutAnswer());
    const seen: boolean[] = [];
    state.signedOut.subscribe((value) => seen.push(value));
    await Promise.all([
      getStatus(state.fetch),
      getOverlay(state.fetch),
      publishChanges(state.fetch),
    ]);
    expect(seen).toEqual([false, true]);
  });

  it('ends when a request succeeds', async () => {
    let answer = signedOutAnswer;
    const state = createSignInState(async () => answer());
    await getStatus(state.fetch);
    answer = () => Response.json({ bundle: null });
    await getStatus(state.fetch);
    expect(state.signedOut.value).toBe(false);
  });

  it.each([
    ['another code', () => Response.json({ error: 'x' }, { status: 401 })],
    ['a body that is no JSON', () => new Response('no', { status: 401 })],
    ['a null body', () => new Response('null', { status: 401 })],
    [
      'the code with another status',
      () => Response.json({ error: 'signed-out' }, { status: 403 }),
    ],
  ])('is not set by %s', async (_name, answer) => {
    const state = createSignInState(async () => answer());
    await getStatus(state.fetch);
    expect(state.signedOut.value).toBe(false);
  });

  it('stays through a failure that is not about the session', async () => {
    let answer = signedOutAnswer;
    const state = createSignInState(async () => answer());
    await getStatus(state.fetch);
    answer = () => new Response('down', { status: 502 });
    await getStatus(state.fetch);
    answer = () => new Response('no', { status: 401 });
    await getStatus(state.fetch);
    expect(state.signedOut.value).toBe(true);
  });

  it('does not take the answer of an older request over that of a newer one', async () => {
    const { fetch, answers } = held();
    const state = createSignInState(fetch);
    const old = state.fetch('/api/media');
    const newer = state.fetch('/api/status');
    answers[1]?.(signedOutAnswer());
    await newer;
    answers[0]?.(Response.json({}));
    await old;
    expect(state.signedOut.value).toBe(true);
  });

  it('passes the request on as it came', async () => {
    const fetch = vi.fn<FetchLike>(async () => Response.json({}));
    const state = createSignInState(fetch);
    const init = { method: 'POST' as const, headers: {}, body: 'b' };
    await state.fetch('/a');
    await state.fetch('/b', init);
    expect(fetch.mock.calls).toEqual([['/a'], ['/b', init]]);
  });
});

describe('signOut', () => {
  const run = async (fetch: FetchLike) => {
    const leave = vi.fn();
    const failed = vi.fn();
    await signOut(fetch, { keep: () => undefined, leave, failed });
    return { leave, failed };
  };

  it('asks with a POST and goes to the sign-in page', async () => {
    const fetch = vi.fn<FetchLike>(async () => new Response('page'));
    const { leave, failed } = await run(fetch);
    expect(fetch.mock.calls).toEqual([
      ['/sign-out', { method: 'POST', headers: {}, body: '' }],
    ]);
    expect(leave).toHaveBeenCalledOnce();
    expect(failed).not.toHaveBeenCalled();
  });

  it('writes the waiting drafts before it asks', async () => {
    const done: string[] = [];
    await signOut(
      async () => {
        done.push('ask');
        return new Response('page');
      },
      {
        keep: () => done.push('keep'),
        leave: () => done.push('leave'),
        failed: () => undefined,
      },
    );
    expect(done).toEqual(['keep', 'ask', 'leave']);
  });

  it('goes there too when there is no session left', async () => {
    const { leave } = await run(async () => signedOutAnswer());
    expect(leave).toHaveBeenCalledOnce();
  });

  it('stays, and says what the server answered, when the session did not end', async () => {
    const { leave, failed } = await run(
      async () => new Response(' broken ', { status: 500 }),
    );
    expect(leave).not.toHaveBeenCalled();
    expect(failed.mock.calls).toEqual([
      [{ kind: 'http', status: 500, text: 'broken' }],
    ]);
  });

  it('stays when no answer came', async () => {
    const { leave, failed } = await run(() => Promise.reject(new Error('off')));
    expect(leave).not.toHaveBeenCalled();
    expect(failed.mock.calls).toEqual([[undefined]]);
  });
});

describe('a refused answer', () => {
  it('gives its body back to the caller that asks for JSON', async () => {
    const state = createSignInState(async () => signedOutAnswer());
    const response = await state.fetch('/api/site');
    expect(await response.json()).toEqual({
      error: 'signed-out',
      message: 'You are signed out.',
    });
  });
});
