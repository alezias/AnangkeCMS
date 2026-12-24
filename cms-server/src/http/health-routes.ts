// GET /healthz and GET /readyz, for the health checks of a container. /healthz says the process answers.
// /readyz says the CMS can be used: the server listens only once the clone is there, so what is left is the
// preview node serving a bundle. Neither says why, and neither counts as editor activity.
import type { Hono } from 'hono';

export interface HealthRouteDeps {
  /** True while the preview node serves a bundle. */
  readonly ready: () => boolean;
}

// The request target as it arrives: a path that only normalises to one of the two does not match.
const HEALTH_TARGET = /^\/(?:healthz|readyz)(?:\?|$)/;
const LOOPBACK_HOST = /^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/i;

/** Whether a request asks for a health route under a loopback name, as a check inside the container does. */
export function isLoopbackHealthRequest(host: string, target: string): boolean {
  return LOOPBACK_HOST.test(host) && HEALTH_TARGET.test(target);
}

/** Registers GET /healthz and GET /readyz on `app`. */
export function registerHealthRoutes(app: Hono, deps: HealthRouteDeps): void {
  app.get('/healthz', (c) => c.json({ status: 'ok' }));
  app.get('/readyz', (c) =>
    deps.ready()
      ? c.json({ status: 'ready' })
      : c.json({ status: 'not-ready' }, 503),
  );
}
