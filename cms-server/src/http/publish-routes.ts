// POST /api/publish. The body says which pages failed to render, if any (publishRequestSchema). The route has the
// guards of PUT /api/changes (a JSON content type, no `Sec-Fetch-Site: cross-site`), so a page of another site cannot
// start one. The answer is the publish's: 200, 409, 422, 500, 502 or 503 (`busy`, `build-in-progress`, `upstream-changed`).
import {
  type PublishAnswer,
  type PublishRequest,
  publishRequestSchema,
} from 'cms-contract';
import type { Hono } from 'hono';
import type { Identity } from '../git/repo.ts';
import { BodyTooLargeError, readBody } from './body.ts';
import { JSON_CONTENT_TYPE, rejectUnlessContentType } from './guard.ts';
import { refusedSince } from './roles.ts';

/** The largest publish body, in bytes: a list of document keys and collection names. */
const MAX_PUBLISH_BYTES = 256 * 1024;

/** What the route needs: the publish, which takes the commit author. `run.ts` makes it with `createPublish`. */
export interface PublishRouteDeps {
  readonly publish: (
    author: Identity,
    renderFailed?: readonly string[],
  ) => Promise<PublishAnswer>;
}

// What the body says of failed renders. A body that cannot be read says that a page with unknown reads failed, so the
// publish checks the build rather than skip it. An empty body, and one without the field, say that none did.
async function failedRendersOf(
  request: Request,
): Promise<PublishRequest['renderFailed']> {
  try {
    const text = new TextDecoder().decode(
      await readBody(request, MAX_PUBLISH_BYTES),
    );
    if (text === '') return undefined;
    const parsed = publishRequestSchema.safeParse(JSON.parse(text));
    return parsed.success ? parsed.data.renderFailed : [];
  } catch (error: unknown) {
    if (error instanceof BodyTooLargeError || error instanceof SyntaxError)
      return [];
    throw error;
  }
}

/** Registers POST /api/publish on `app`. */
export function registerPublishRoutes(
  app: Hono,
  { publish }: PublishRouteDeps,
): void {
  app.post('/api/publish', async (c) => {
    const rejection = rejectUnlessContentType(c.req.raw, JSON_CONTENT_TYPE);
    if (rejection) return rejection;
    const renderFailed = await failedRendersOf(c.req.raw);
    const refused = refusedSince(c);
    if (refused !== undefined) return refused;
    // The author of the squash is the request's actor (the actor seam, http/actor.ts).
    const answer = await publish(c.get('actor'), renderFailed);
    return c.json(answer.body, answer.status);
  });
}
