// Astro answers a page that throws with an empty 500 and keeps the error to itself. This middleware, added to the preview
// build, notes the error for the front server, which tells the editor its first line. The error goes on as it was.
import type { MiddlewareHandler } from 'astro';
import { RENDER_ERROR } from './render-error.ts';

export const onRequest: MiddlewareHandler = async (context, next) => {
  try {
    return await next();
  } catch (error) {
    (context.locals as { [RENDER_ERROR]?: unknown })[RENDER_ERROR] = error;
    throw error;
  }
};
