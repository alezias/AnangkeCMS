import type { ServerResponse } from 'node:http';
import { reportingPageHtml } from './reporting-page.ts';

/** The 500 page of a page that could not be rendered when it was loaded. `line` is the first line of the error, safe to
 *  send to the browser; an empty one is not sent. */
export function failedPageHtml(
  editorOrigins: readonly string[],
  line: string,
): string {
  return reportingPageHtml(
    {
      title: 'Internal Server Error',
      message: {
        type: 'preview:failed',
        ...(line === '' ? {} : { message: line }),
      },
    },
    editorOrigins,
  );
}

/** Headers that describe a body, which the empty answer does not have. */
const BODY_HEADER =
  /^(content-type|content-length|content-encoding|transfer-encoding)$/i;

type Call = (...args: unknown[]) => unknown;

/**
 * Answers a 500 that ends with no body with `page` instead. Astro answers a page that throws this way when the site has
 * no 500 page. Every other answer goes out as it is written: a 500 with a body is the site's own.
 */
export function answerEmptyFailure(
  res: ServerResponse,
  page: () => string,
): void {
  const { writeHead, write, end } = res;
  const send = (method: unknown, args: unknown[]) =>
    (method as Call).apply(res, args);
  /** The status line of a 500, held until its body shows whether there is one. */
  let held: unknown[] | undefined;
  const release = (): void => {
    res.writeHead = writeHead;
    res.write = write;
    res.end = end;
  };
  res.writeHead = ((...args: unknown[]) => {
    if (args[0] === 500) {
      held = args;
      return res;
    }
    release();
    return send(writeHead, args);
  }) as ServerResponse['writeHead'];
  res.write = ((...args: unknown[]) => {
    release();
    if (held !== undefined) send(writeHead, held);
    return send(write, args);
  }) as ServerResponse['write'];
  res.end = ((...args: unknown[]) => {
    release();
    const chunk = args[0];
    const empty =
      chunk === undefined ||
      chunk === null ||
      typeof chunk === 'function' ||
      (chunk as { length?: number }).length === 0;
    if (!empty || (held?.[0] ?? res.statusCode) !== 500) {
      if (held !== undefined) send(writeHead, held);
      return send(end, args);
    }
    // The headers are the last argument, when it is an object.
    const given = held?.at(-1);
    const kept = Object.entries(
      typeof given === 'object' && given !== null ? given : {},
    ).filter(([name]) => !BODY_HEADER.test(name));
    // Those set on the answer itself would otherwise describe the page: a length of 0 cuts it to nothing.
    for (const name of res.getHeaderNames())
      if (BODY_HEADER.test(name)) res.removeHeader(name);
    send(writeHead, [
      500,
      {
        ...Object.fromEntries(kept),
        'content-type': 'text/html; charset=utf-8',
        'cache-control': 'no-store',
      },
    ]);
    // The callback `end` may be called with runs after the page, as it would after the empty body.
    return send(end, [
      page(),
      ...args.filter((arg) => typeof arg === 'function'),
    ]);
  }) as ServerResponse['end'];
}
