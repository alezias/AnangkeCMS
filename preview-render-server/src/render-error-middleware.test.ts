// @ts-nocheck
import { describe, expect, it } from 'vitest';
import { RENDER_ERROR } from './render-error.ts';
import { onRequest } from './render-error-middleware.ts';

describe('the render error middleware', () => {
  it('notes the error on the request and lets it go on', async () => {
    const error = new Error('boom');
    const context = { locals: {} };
    await expect(onRequest(context, () => Promise.reject(error))).rejects.toBe(
      error,
    );
    expect(context.locals[RENDER_ERROR]).toBe(error);
  });

  it('passes an answer through and notes nothing', async () => {
    const answer = new Response('ok');
    const context = { locals: {} };
    expect(await onRequest(context, () => Promise.resolve(answer))).toBe(
      answer,
    );
    expect(Reflect.ownKeys(context.locals)).toStrictEqual([]);
  });
});
