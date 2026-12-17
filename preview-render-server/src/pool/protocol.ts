// The messages between the pool (in the preview node) and a render worker, a child process. Internal to the preview node: it
// is not the preview protocol, which only the editor and the bridge speak. They cross IPC with advanced serialization.

export interface WorkerData {
  /** The build's output folder: the worker imports `<outDir>/server/entry.mjs`. */
  readonly outDir: string;
  /** The dev switch (timing.ts): the worker's messages then carry its import time and its resident memory. */
  readonly timing?: boolean;
}

export type ToWorker =
  | {
      readonly type: 'render';
      readonly id: number;
      readonly url: string;
      readonly headers: Readonly<Record<string, string>>;
      readonly body: string;
    }
  | { readonly type: 'warm'; readonly id: number }
  | { readonly type: 'close' };

/** `importMs` (the time the site's entry took to load) and `rss` (the worker's resident memory, in bytes) are sent only with
 *  the dev switch. */
export type FromWorker =
  | {
      readonly type: 'ready';
      readonly importMs?: number;
      readonly rss?: number;
    }
  /** The site's code failed while loading; `message` is the first line of its error. */
  | { readonly type: 'failed'; readonly message: string }
  | {
      readonly type: 'reply';
      readonly id: number;
      readonly status: number;
      readonly headers: Readonly<Record<string, string | string[]>>;
      readonly body: Uint8Array;
      readonly rss?: number;
    }
  | {
      readonly type: 'warmed';
      readonly id: number;
      readonly status: number;
      readonly rss?: number;
    };

/** The header the worker's own server wants on every request: a key the worker made up and told nobody, so no other
 *  process can use the loopback port to reach the render routes without the front server's gate. */
export const WORKER_KEY_HEADER = 'x-avc-worker-key';

/** True for a message of the worker's side of the protocol (checked at the process boundary, as everything read from outside). */
export function isFromWorker(value: unknown): value is FromWorker {
  if (typeof value !== 'object' || value === null) return false;
  const message = value as Record<string, unknown>;
  switch (message.type) {
    case 'ready':
      return (
        isOptionalNumber(message.importMs) && isOptionalNumber(message.rss)
      );
    case 'failed':
      return typeof message.message === 'string';
    case 'reply':
      return (
        typeof message.id === 'number' &&
        typeof message.status === 'number' &&
        message.body instanceof Uint8Array &&
        typeof message.headers === 'object' &&
        message.headers !== null &&
        isOptionalNumber(message.rss)
      );
    case 'warmed':
      return (
        typeof message.id === 'number' &&
        typeof message.status === 'number' &&
        isOptionalNumber(message.rss)
      );
    default:
      return false;
  }
}

/** True when a timing figure is absent or a number: the worker sends the figures only with the dev switch. */
function isOptionalNumber(value: unknown): boolean {
  return value === undefined || typeof value === 'number';
}
