// The only way a route reads a request body. The bytes are counted as they
// arrive and the read stops at the cap, so an oversized upload is never held in full.
// The rest is left as it is: cancelling it would close the connection before the
// client has the answer. The server throws it away (discard-body.ts).
import { HTTPException } from 'hono/http-exception';

export class BodyTooLargeError extends Error {
  constructor(limit: number) {
    super(`Body is larger than ${limit} bytes`);
    this.name = 'BodyTooLargeError';
  }
}

/**
 * Reads the whole body, or throws BodyTooLargeError as soon as it passes `maxBytes`. A body that cannot be read to its
 * end, as a cancelled upload, is the client's fault and no unexpected error: it throws an HTTPException of status 400.
 */
export async function readBody(
  request: Request,
  maxBytes: number,
): Promise<Uint8Array> {
  const declared = request.headers.get('content-length');
  if (declared !== null && Number(declared) > maxBytes) {
    throw new BodyTooLargeError(maxBytes);
  }
  if (request.body === null) return new Uint8Array(0);

  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read().catch((cause: unknown) => {
      throw new HTTPException(400, { cause });
    });
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) throw new BodyTooLargeError(maxBytes);
    chunks.push(value);
  }
  return Buffer.concat(chunks);
}
