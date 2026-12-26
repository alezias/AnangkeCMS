// The node's own routes under `__preview`, and how they are reached in a build of a site with `trailingSlash: 'always'`.
// Such a build matches only the slash form of every route, the node's own included, while the editor and cms-server call
// them without one. The slash is added just before the adapter and nowhere else, so outside the node the addresses stay
// exact. Both processes that run the adapter use this: the node (start.ts) and its render workers (pool/worker-core.ts).
import type { IncomingMessage, ServerResponse } from 'node:http';

/** The routes integration.ts injects. */
export const OWN_ROUTES: ReadonlySet<string> = new Set([
  '/__preview/anchor',
  '/__preview/render',
  '/__preview/validate',
  '/__preview/warm',
  '/__preview/addresses',
  '/__preview/config',
]);

/** The adapter's handler in middleware mode (`handler` from the built entry). It calls `next` when no route matches. */
export type AdapterHandler = (
  req: IncomingMessage,
  res: ServerResponse,
  next: () => void,
  locals?: object,
) => Promise<void> | void;

/** The handler to call in place of the adapter's. `trailingSlash` is what bundle.json records: with it, a request whose
 *  path is exactly one of OWN_ROUTES gets the slash, before its query. */
export function ownRoutesHandler(
  handler: AdapterHandler,
  trailingSlash: 'always' | undefined,
): AdapterHandler {
  if (trailingSlash === undefined) return handler;
  return (req, res, next, locals) => {
    const url = req.url ?? '';
    const [pathname = ''] = url.split('?', 1);
    if (OWN_ROUTES.has(pathname))
      req.url = `${pathname}/${url.slice(pathname.length)}`;
    return handler(req, res, next, locals);
  };
}
