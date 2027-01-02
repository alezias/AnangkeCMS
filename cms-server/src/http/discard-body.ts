import type { IncomingMessage } from 'node:http';
import { MAX_UPLOAD_BYTES } from 'cms-contract';

/**
 * Reads what is left of a request body that no route wanted, and throws it away. Without this the next request on the
 * connection waits behind it, and closing the connection at once often loses the answer, as the client is still
 * sending. Nothing is stored. After `limit` bytes the connection is cut, and Node's request timeout ends a slow one.
 *
 * Call it before the answer is ended: Node reads on without a limit when an answer ends and nobody reads the body.
 */
export function discardBody(
  req: IncomingMessage,
  limit = MAX_UPLOAD_BYTES,
): void {
  let seen = 0;
  req.removeAllListeners('data');
  req.on('data', (chunk: Buffer) => {
    seen += chunk.byteLength;
    if (seen > limit) req.destroy();
  });
  req.resume();
}
