import type { ServerResponse } from 'node:http';
import { describe, expect, it } from 'vitest';
import { createReloadMarks, KEPT_MS, type ReloadMarks } from './marks.ts';

const BUILT =
  '<html><head><title>Built</title></head><body><h1>Built</h1><script type="module" src="/_astro/page.js"></script></body></html>';
const OVERLAY_EMPTY = '{"documents":{},"media":{}}';
const OVERLAY_DRAFT = '{"documents":{"landing/home-v2":{}},"media":{}}';
const OVERLAY_OTHER = '{"documents":{"landing/home-v2":{"x":1}},"media":{}}';
const COOKIE_A = '__Host-preview=token-a';
const COOKIE_B = '__Host-preview=token-b';

function answerBody(html: string, _status = 200): Uint8Array {
  return new TextEncoder().encode(
    JSON.stringify({
      html,
      head: { meta: [] },
      documents: [],
      limits: [],
      placeholders: [],
      renderMs: 1,
    }),
  );
}

function renderOf(body: Uint8Array): Record<string, unknown> {
  return JSON.parse(new TextDecoder().decode(body)) as Record<string, unknown>;
}

interface Captured {
  status?: number;
  headers?: Record<string, unknown>;
  body?: string;
}

function fakeResponse(): { res: ServerResponse; captured: Captured } {
  const captured: Captured = {};
  const res = {
    writeHead(status: number, headers: Record<string, unknown>) {
      captured.status = status;
      captured.headers = headers;
      return this;
    },
    end(body: string) {
      captured.body = body;
    },
  };
  return { res: res as unknown as ServerResponse, captured };
}

function getRequest(url: string, cookie?: string) {
  return {
    method: 'GET',
    url,
    headers: cookie === undefined ? {} : { cookie },
  };
}

/** Marks a render request as the server does: takes its ticket when it is accepted, then marks its answer. */
function markAs(
  marks: ReloadMarks,
  input: {
    cookie: string | undefined;
    frame?: string;
    path: string;
    request: string;
    status: number;
    body: Uint8Array;
  },
): Uint8Array {
  const frame = input.frame ?? '';
  const ticket = marks.begin({ cookie: input.cookie, frame, path: input.path });
  return marks.mark({ ...input, frame, ticket });
}

/** Marks a render of `path` for `cookie`, with the overlay `request`, and returns the answer as an object. */
function render(
  marks: ReloadMarks,
  path: string,
  html: string,
  request: string,
  cookie: string | undefined = COOKIE_A,
): Record<string, unknown> {
  return renderOf(
    markAs(marks, {
      cookie,
      path,
      request,
      status: 200,
      body: answerBody(html),
    }),
  );
}

describe('createReloadMarks: mark', () => {
  it('leaves the answer of a page that is not marked as it is', () => {
    const marks = createReloadMarks({
      paths: ['/landing/home-v2'],
      builtPage: () => BUILT,
    });
    const body = answerBody('<html><body>x</body></html>');
    expect(
      markAs(marks, {
        cookie: COOKIE_A,
        path: '/contact',
        request: OVERLAY_DRAFT,
        status: 200,
        body,
      }),
    ).toBe(body);
  });

  it('leaves the answer of an error as it is, and keeps nothing', () => {
    const marks = createReloadMarks({
      paths: ['/landing/home-v2'],
      builtPage: () => BUILT,
    });
    const body = answerBody('<html><body>x</body></html>');
    expect(
      markAs(marks, {
        cookie: COOKIE_A,
        path: '/landing/home-v2',
        request: OVERLAY_DRAFT,
        status: 422,
        body,
      }),
    ).toBe(body);
    const { res, captured } = fakeResponse();
    expect(marks.serve(getRequest('/landing/home-v2', COOKIE_A), res)).toBe(
      false,
    );
    expect(captured.status).toBeUndefined();
  });

  it('answers a render without a mode when the page has no built page to compose, so the frame patches it', () => {
    const marks = createReloadMarks({
      paths: ['/landing/home-v2'],
      builtPage: () => undefined,
    });
    const answer = renderOf(
      markAs(marks, {
        cookie: COOKIE_A,
        frame: 'f1',
        path: '/landing/home-v2',
        request: OVERLAY_DRAFT,
        status: 200,
        body: answerBody('<body><h1>Draft</h1></body>'),
      }),
    );
    expect(answer.mode).toBeUndefined();
    expect(answer.html).toContain('<h1>Draft</h1>');
    expect(
      marks.serve(
        getRequest('/landing/home-v2?__frame=f1', COOKIE_A),
        fakeResponse().res,
      ),
    ).toBe(false);
  });

  it('keeps no reload loop over repeated renders and gets of a page with no built page', () => {
    const marks = createReloadMarks({
      paths: ['/landing/home-v2'],
      builtPage: () => undefined,
    });
    for (let cycle = 0; cycle < 3; cycle++) {
      expect(
        render(marks, '/landing/home-v2', '<body>x</body>', OVERLAY_DRAFT).mode,
      ).toBeUndefined();
      expect(
        marks.serve(
          getRequest('/landing/home-v2', COOKIE_A),
          fakeResponse().res,
        ),
      ).toBe(false);
    }
  });

  it('keeps no reload loop over repeated renders and gets of a render with no body to compose', () => {
    const marks = createReloadMarks({
      paths: ['/landing/home-v2'],
      builtPage: () => BUILT,
    });
    for (let cycle = 0; cycle < 3; cycle++) {
      expect(
        render(marks, '/landing/home-v2', '<p>fragment</p>', OVERLAY_DRAFT)
          .mode,
      ).toBeUndefined();
      expect(
        marks.serve(
          getRequest('/landing/home-v2', COOKIE_A),
          fakeResponse().res,
        ),
      ).toBe(false);
    }
  });

  it('leaves an answer that is not a render as it is', () => {
    const marks = createReloadMarks({
      paths: ['/landing/home-v2'],
      builtPage: () => BUILT,
    });
    const body = new TextEncoder().encode('{"html":3}');
    expect(
      markAs(marks, {
        cookie: COOKIE_A,
        path: '/landing/home-v2',
        request: OVERLAY_DRAFT,
        status: 200,
        body,
      }),
    ).toBe(body);
  });

  it('answers the mode same for an empty overlay before any draft was loaded, since the built page is the saved content', () => {
    const marks = createReloadMarks({
      paths: ['/landing/home-v2'],
      builtPage: () => BUILT,
    });
    expect(
      render(
        marks,
        '/landing/home-v2',
        '<html><body>saved</body></html>',
        OVERLAY_EMPTY,
      ),
    ).toEqual({
      html: '<html><body>saved</body></html>',
      head: { meta: [] },
      documents: [],
      limits: [],
      placeholders: [],
      renderMs: 1,
      mode: 'same',
    });
  });

  it('answers the mode reload for a draft before any draft was loaded', () => {
    const marks = createReloadMarks({
      paths: ['/landing/home-v2'],
      builtPage: () => BUILT,
    });
    expect(
      render(marks, '/landing/home-v2?x=1', '<body>draft</body>', OVERLAY_DRAFT)
        .mode,
    ).toBe('reload');
  });

  it('answers same for the overlay the frame loaded, even when the HTML differs, and reload for another overlay', () => {
    const marks = createReloadMarks({
      paths: ['/landing/home-v2'],
      builtPage: () => BUILT,
    });
    render(marks, '/landing/home-v2', '<body>one</body>', OVERLAY_DRAFT);
    const { res } = fakeResponse();
    marks.serve(getRequest('/landing/home-v2', COOKIE_A), res);
    expect(
      render(marks, '/landing/home-v2', '<body>one again</body>', OVERLAY_DRAFT)
        .mode,
    ).toBe('same');
    expect(
      render(marks, '/landing/home-v2', '<body>two</body>', OVERLAY_OTHER).mode,
    ).toBe('reload');
  });

  it('takes the keys of an overlay in any order as the same overlay', () => {
    const marks = createReloadMarks({
      paths: ['/landing/home-v2'],
      builtPage: () => BUILT,
    });
    render(
      marks,
      '/landing/home-v2',
      '<body>x</body>',
      '{"documents":{"a":{"x":1,"y":[2,{"p":1,"q":2}]}},"media":{}}',
    );
    const { res } = fakeResponse();
    marks.serve(getRequest('/landing/home-v2', COOKIE_A), res);
    expect(
      render(
        marks,
        '/landing/home-v2',
        '<body>x</body>',
        '{"media":{},"documents":{"a":{"y":[2,{"q":2,"p":1}],"x":1}}}',
      ).mode,
    ).toBe('same');
  });

  it('answers reload for an empty overlay once a draft was loaded, so the discarded draft goes', () => {
    const marks = createReloadMarks({
      paths: ['/landing/home-v2'],
      builtPage: () => BUILT,
    });
    render(marks, '/landing/home-v2', '<body>draft</body>', OVERLAY_DRAFT);
    const { res } = fakeResponse();
    marks.serve(getRequest('/landing/home-v2', COOKIE_A), res);
    expect(
      render(marks, '/landing/home-v2', '<body>saved</body>', OVERLAY_EMPTY)
        .mode,
    ).toBe('reload');
  });

  it('keeps the other fields of the answer', () => {
    const marks = createReloadMarks({
      paths: ['/landing/home-v2'],
      builtPage: () => BUILT,
    });
    const body = markAs(marks, {
      cookie: COOKIE_A,
      path: '/landing/home-v2',
      request: OVERLAY_DRAFT,
      status: 200,
      body: answerBody('<body>d</body>'),
    });
    expect(renderOf(body)).toEqual({
      html: '<body>d</body>',
      head: { meta: [] },
      documents: [],
      limits: [],
      placeholders: [],
      renderMs: 1,
      mode: 'reload',
    });
  });

  it('treats an overlay that is not JSON as a draft', () => {
    const marks = createReloadMarks({
      paths: ['/landing/home-v2'],
      builtPage: () => BUILT,
    });
    expect(
      render(marks, '/landing/home-v2', '<body>x</body>', 'not json').mode,
    ).toBe('reload');
  });

  it('treats an overlay whose documents are not an object as a draft', () => {
    const marks = createReloadMarks({
      paths: ['/landing/home-v2'],
      builtPage: () => BUILT,
    });
    expect(
      render(
        marks,
        '/landing/home-v2',
        '<body>x</body>',
        '{"documents":null,"media":{}}',
      ).mode,
    ).toBe('reload');
  });

  it('refuses a path that is not a URL, leaving the answer as it is', () => {
    const marks = createReloadMarks({
      paths: ['/landing/home-v2'],
      builtPage: () => BUILT,
    });
    const body = answerBody('<body>x</body>');
    expect(
      markAs(marks, {
        cookie: COOKIE_A,
        path: 'http://[',
        request: OVERLAY_DRAFT,
        status: 200,
        body,
      }),
    ).toBe(body);
  });
});

describe('createReloadMarks: ordering and frames', () => {
  const PAGE = '/landing/home-v2';

  it('keeps the newest accepted request: a completion of an older one writes nothing', () => {
    const marks = createReloadMarks({ paths: [PAGE], builtPage: () => BUILT });
    // A is accepted first and held; B is accepted, then finishes first.
    const ticketA = marks.begin({ cookie: COOKIE_A, frame: 'f1', path: PAGE });
    const ticketB = marks.begin({ cookie: COOKIE_A, frame: 'f1', path: PAGE });
    const answerB = marks.mark({
      ticket: ticketB,
      cookie: COOKIE_A,
      frame: 'f1',
      path: PAGE,
      request: OVERLAY_OTHER,
      status: 200,
      body: answerBody('<body><h1>B</h1></body>'),
    });
    expect(renderOf(answerB).mode).toBe('reload');
    // A finishes last: it is answered `same` and the kept render stays B.
    const answerA = marks.mark({
      ticket: ticketA,
      cookie: COOKIE_A,
      frame: 'f1',
      path: PAGE,
      request: OVERLAY_DRAFT,
      status: 200,
      body: answerBody('<body><h1>A</h1></body>'),
    });
    expect(renderOf(answerA).mode).toBe('same');
    const { res, captured } = fakeResponse();
    expect(marks.serve(getRequest(`${PAGE}?__frame=f1`, COOKIE_A), res)).toBe(
      true,
    );
    expect(captured.body).toContain('<h1>B</h1>');
    expect(captured.body).not.toContain('<h1>A</h1>');
  });

  it('answers a completion of an older request `same` even when the page is not yet kept', () => {
    const marks = createReloadMarks({ paths: [PAGE], builtPage: () => BUILT });
    const ticketA = marks.begin({ cookie: COOKIE_A, frame: '', path: PAGE });
    marks.begin({ cookie: COOKIE_A, frame: '', path: PAGE });
    const answerA = marks.mark({
      ticket: ticketA,
      cookie: COOKIE_A,
      frame: '',
      path: PAGE,
      request: OVERLAY_DRAFT,
      status: 200,
      body: answerBody('<body><h1>A</h1></body>'),
    });
    expect(renderOf(answerA).mode).toBe('same');
    const { res } = fakeResponse();
    expect(marks.serve(getRequest(PAGE, COOKIE_A), res)).toBe(false);
  });

  it('takes no ticket for a page that is not marked', () => {
    const marks = createReloadMarks({ paths: [PAGE], builtPage: () => BUILT });
    expect(
      marks.begin({ cookie: COOKIE_A, frame: 'f1', path: '/contact' }),
    ).toBe(undefined);
  });

  it('keeps each frame of a session apart: its own render, and its own same answer', () => {
    const marks = createReloadMarks({ paths: [PAGE], builtPage: () => BUILT });
    markAs(marks, {
      cookie: COOKIE_A,
      frame: 'one',
      path: PAGE,
      request: OVERLAY_DRAFT,
      status: 200,
      body: answerBody('<body><h1>one</h1></body>'),
    });
    markAs(marks, {
      cookie: COOKIE_A,
      frame: 'two',
      path: PAGE,
      request: OVERLAY_OTHER,
      status: 200,
      body: answerBody('<body><h1>two</h1></body>'),
    });
    const one = fakeResponse();
    marks.serve(getRequest(`${PAGE}?__frame=one`, COOKIE_A), one.res);
    expect(one.captured.body).toContain('<h1>one</h1>');
    const two = fakeResponse();
    marks.serve(getRequest(`${PAGE}?__frame=two`, COOKIE_A), two.res);
    expect(two.captured.body).toContain('<h1>two</h1>');
    // Each frame has loaded its own overlay: the same overlay is `same` in its own frame only.
    const sameInOne = markAs(marks, {
      cookie: COOKIE_A,
      frame: 'one',
      path: PAGE,
      request: OVERLAY_DRAFT,
      status: 200,
      body: answerBody('<body><h1>one</h1></body>'),
    });
    expect(renderOf(sameInOne).mode).toBe('same');
    const reloadInTwo = markAs(marks, {
      cookie: COOKIE_A,
      frame: 'two',
      path: PAGE,
      request: OVERLAY_DRAFT,
      status: 200,
      body: answerBody('<body><h1>one</h1></body>'),
    });
    expect(renderOf(reloadInTwo).mode).toBe('reload');
  });

  it('serves a frame its kept render on each of its reloads, and no other frame', () => {
    const marks = createReloadMarks({ paths: [PAGE], builtPage: () => BUILT });
    markAs(marks, {
      cookie: COOKIE_A,
      frame: 'one',
      path: PAGE,
      request: OVERLAY_DRAFT,
      status: 200,
      body: answerBody('<body><h1>one</h1></body>'),
    });
    for (let reload = 0; reload < 2; reload++) {
      const { res, captured } = fakeResponse();
      expect(
        marks.serve(getRequest(`${PAGE}?__frame=one`, COOKIE_A), res),
      ).toBe(true);
      expect(captured.body).toContain('<h1>one</h1>');
    }
    const other = fakeResponse();
    expect(
      marks.serve(getRequest(`${PAGE}?__frame=three`, COOKIE_A), other.res),
    ).toBe(false);
  });

  it('reads the frame from the URL without it in the page location, and keeps the other query', () => {
    const marks = createReloadMarks({ paths: [PAGE], builtPage: () => BUILT });
    markAs(marks, {
      cookie: COOKIE_A,
      frame: 'one',
      path: `${PAGE}?x=1`,
      request: OVERLAY_DRAFT,
      status: 200,
      body: answerBody('<body><h1>one</h1></body>'),
    });
    const { res } = fakeResponse();
    expect(
      marks.serve(getRequest(`${PAGE}?__frame=one&x=1`, COOKIE_A), res),
    ).toBe(true);
  });

  it('keys a malformed frame id as no id, so that such a request still works', () => {
    const marks = createReloadMarks({ paths: [PAGE], builtPage: () => BUILT });
    markAs(marks, {
      cookie: COOKIE_A,
      frame: 'not a valid id!',
      path: PAGE,
      request: OVERLAY_DRAFT,
      status: 200,
      body: answerBody('<body><h1>none</h1></body>'),
    });
    const { res, captured } = fakeResponse();
    expect(
      marks.serve(
        getRequest(`${PAGE}?__frame=not%20a%20valid%20id!`, COOKIE_A),
        res,
      ),
    ).toBe(true);
    expect(captured.body).toContain('<h1>none</h1>');
  });
});

describe('createReloadMarks: serve', () => {
  it('a page load without a frame id forgets the overlay each frame shows, so the same draft asks for a reload', () => {
    const marks = createReloadMarks({
      paths: ['/landing/home-v2'],
      builtPage: () => BUILT,
    });
    const draft = {
      cookie: COOKIE_A,
      path: '/landing/home-v2',
      request: OVERLAY_DRAFT,
      status: 200,
      body: answerBody('<body><h1>Draft</h1></body>'),
    };
    expect(renderOf(markAs(marks, { ...draft, frame: 'f1' })).mode).toBe(
      'reload',
    );
    const { res, captured } = fakeResponse();
    expect(
      marks.serve(getRequest('/landing/home-v2?__frame=f1', COOKIE_A), res),
    ).toBe(true);
    expect(captured.body).toContain('<h1>Draft</h1>');
    // The frame goes to the page without its id: the built file answers, so the frame shows the saved content.
    expect(
      marks.serve(getRequest('/landing/home-v2', COOKIE_A), fakeResponse().res),
    ).toBe(false);
    // The same draft again: the frame no longer shows it, so it must reload.
    expect(renderOf(markAs(marks, { ...draft, frame: 'f1' })).mode).toBe(
      'reload',
    );
  });

  it('serves the kept render composed with the built page, with no-store', () => {
    const marks = createReloadMarks({
      paths: ['/landing/home-v2'],
      builtPage: () => BUILT,
    });
    render(
      marks,
      '/landing/home-v2',
      '<body><h1>Draft</h1></body>',
      OVERLAY_DRAFT,
    );
    const { res, captured } = fakeResponse();
    expect(marks.serve(getRequest('/landing/home-v2', COOKIE_A), res)).toBe(
      true,
    );
    expect(captured).toEqual({
      status: 200,
      headers: {
        'content-type': 'text/html; charset=utf-8',
        'cache-control': 'no-store',
        'content-length': Buffer.byteLength(captured.body ?? ''),
      },
      body: '<html><head><title>Built</title></head><body><h1>Draft</h1><script type="module" src="/_astro/page.js"></script></body></html>',
    });
  });

  it('keeps the newest render, not the first', () => {
    const marks = createReloadMarks({
      paths: ['/landing/home-v2'],
      builtPage: () => BUILT,
    });
    render(marks, '/landing/home-v2', '<body>first</body>', OVERLAY_DRAFT);
    render(marks, '/landing/home-v2', '<body>second</body>', OVERLAY_DRAFT);
    const { res, captured } = fakeResponse();
    marks.serve(getRequest('/landing/home-v2', COOKIE_A), res);
    expect(captured.body).toContain('<body>second<script');
    expect(captured.body).not.toContain('first');
  });

  it('serves nothing for a page with no kept render, and the built file goes on', () => {
    const marks = createReloadMarks({
      paths: ['/landing/home-v2'],
      builtPage: () => BUILT,
    });
    const { res, captured } = fakeResponse();
    expect(marks.serve(getRequest('/landing/home-v2', COOKIE_A), res)).toBe(
      false,
    );
    expect(captured).toEqual({});
  });

  it('serves nothing for a page that is not marked, even with a render of the same path', () => {
    const marks = createReloadMarks({
      paths: ['/landing/home-v2'],
      builtPage: () => BUILT,
    });
    render(marks, '/contact', '<body>x</body>', OVERLAY_DRAFT);
    const { res } = fakeResponse();
    expect(marks.serve(getRequest('/contact', COOKIE_A), res)).toBe(false);
  });

  it('serves nothing to a request that is not a GET', () => {
    const marks = createReloadMarks({
      paths: ['/landing/home-v2'],
      builtPage: () => BUILT,
    });
    render(marks, '/landing/home-v2', '<body>x</body>', OVERLAY_DRAFT);
    const { res, captured } = fakeResponse();
    expect(
      marks.serve(
        {
          method: 'POST',
          url: '/landing/home-v2',
          headers: { cookie: COOKIE_A },
        },
        res,
      ),
    ).toBe(false);
    expect(captured).toEqual({});
  });

  it('serves nothing for a target URL cannot parse', () => {
    const marks = createReloadMarks({
      paths: ['/landing/home-v2'],
      builtPage: () => BUILT,
    });
    const { res } = fakeResponse();
    expect(marks.serve(getRequest('http://[', COOKIE_A), res)).toBe(false);
  });

  it('keeps the query of the path apart: a render with a query is not served for another query', () => {
    const marks = createReloadMarks({
      paths: ['/landing/home-v2'],
      builtPage: () => BUILT,
    });
    render(marks, '/landing/home-v2?page=2', '<body>two</body>', OVERLAY_DRAFT);
    const { res } = fakeResponse();
    expect(marks.serve(getRequest('/landing/home-v2', COOKIE_A), res)).toBe(
      false,
    );
    const again = fakeResponse();
    expect(
      marks.serve(getRequest('/landing/home-v2?page=2', COOKIE_A), again.res),
    ).toBe(true);
  });

  it('keeps sessions apart: another preview cookie gets no render of this one', () => {
    const marks = createReloadMarks({
      paths: ['/landing/home-v2'],
      builtPage: () => BUILT,
    });
    render(
      marks,
      '/landing/home-v2',
      '<body>a</body>',
      OVERLAY_DRAFT,
      COOKIE_A,
    );
    const { res } = fakeResponse();
    expect(marks.serve(getRequest('/landing/home-v2', COOKIE_B), res)).toBe(
      false,
    );
    expect(
      marks.serve(getRequest('/landing/home-v2'), fakeResponse().res),
    ).toBe(false);
  });

  it('finds the preview cookie among others, and keeps the session of a request with no cookie apart', () => {
    const marks = createReloadMarks({
      paths: ['/landing/home-v2'],
      builtPage: () => BUILT,
    });
    render(
      marks,
      '/landing/home-v2',
      '<body>a</body>',
      OVERLAY_DRAFT,
      `theme=dark; ${COOKIE_A}; other=1`,
    );
    const found = fakeResponse();
    expect(
      marks.serve(
        getRequest('/landing/home-v2', `theme=dark; ${COOKIE_A}; other=1`),
        found.res,
      ),
    ).toBe(true);
    const none = fakeResponse();
    expect(
      marks.serve(getRequest('/landing/home-v2', 'theme=dark'), none.res),
    ).toBe(false);
  });

  it('serves nothing once the kept render is older than its time to live', () => {
    let clock = 1_000;
    const marks = createReloadMarks({
      paths: ['/landing/home-v2'],
      builtPage: () => BUILT,
      now: () => clock,
    });
    render(marks, '/landing/home-v2', '<body>x</body>', OVERLAY_DRAFT);
    clock += KEPT_MS - 1;
    const kept = fakeResponse();
    expect(
      marks.serve(getRequest('/landing/home-v2', COOKIE_A), kept.res),
    ).toBe(true);
    clock += KEPT_MS;
    const expired = fakeResponse();
    expect(
      marks.serve(getRequest('/landing/home-v2', COOKIE_A), expired.res),
    ).toBe(false);
  });

  it('uses the time to live it is given', () => {
    let clock = 0;
    const marks = createReloadMarks({
      paths: ['/landing/home-v2'],
      builtPage: () => BUILT,
      now: () => clock,
      keptMs: 100,
    });
    render(marks, '/landing/home-v2', '<body>x</body>', OVERLAY_DRAFT);
    clock = 100;
    const { res } = fakeResponse();
    expect(marks.serve(getRequest('/landing/home-v2', COOKIE_A), res)).toBe(
      false,
    );
  });

  it('answers a render without a mode while the build has no page to compose with, and reloads once it has one', () => {
    let built: string | undefined;
    const marks = createReloadMarks({
      paths: ['/landing/home-v2'],
      builtPage: () => built,
    });
    expect(
      render(marks, '/landing/home-v2', '<body>x</body>', OVERLAY_DRAFT).mode,
    ).toBeUndefined();
    built = BUILT;
    expect(
      render(marks, '/landing/home-v2', '<body>x</body>', OVERLAY_DRAFT).mode,
    ).toBe('reload');
  });

  it('forgets what the frame showed once the kept render has gone, so an equal draft reloads', () => {
    let clock = 0;
    const marks = createReloadMarks({
      paths: ['/landing/home-v2'],
      builtPage: () => BUILT,
      now: () => clock,
      keptMs: 100,
    });
    render(marks, '/landing/home-v2', '<body>x</body>', OVERLAY_DRAFT);
    const first = fakeResponse();
    marks.serve(getRequest('/landing/home-v2', COOKIE_A), first.res);
    clock = 500;
    const expired = fakeResponse();
    expect(
      marks.serve(getRequest('/landing/home-v2', COOKIE_A), expired.res),
    ).toBe(false);
    expect(
      render(marks, '/landing/home-v2', '<body>x</body>', OVERLAY_DRAFT).mode,
    ).toBe('reload');
  });

  it('keeps at most 64 pages, dropping the least recently used', () => {
    const marks = createReloadMarks({
      paths: ['/landing/home-v2'],
      builtPage: () => BUILT,
    });
    for (let index = 0; index < 65; index++) {
      render(
        marks,
        '/landing/home-v2',
        '<body>x</body>',
        OVERLAY_DRAFT,
        `__Host-preview=session-${index}`,
      );
    }
    const first = fakeResponse();
    expect(
      marks.serve(
        getRequest('/landing/home-v2', '__Host-preview=session-0'),
        first.res,
      ),
    ).toBe(false);
    const last = fakeResponse();
    expect(
      marks.serve(
        getRequest('/landing/home-v2', '__Host-preview=session-64'),
        last.res,
      ),
    ).toBe(true);
  });
});

describe('createReloadMarks: a site with a base', () => {
  it('marks a path written without the base, for renders and page loads under it', () => {
    const asked: string[] = [];
    const marks = createReloadMarks({
      paths: ['/landing/home-v2'],
      base: '/docs',
      builtPage: (pathname) => {
        asked.push(pathname);
        return BUILT;
      },
    });
    expect(
      render(
        marks,
        '/docs/landing/home-v2',
        '<html><body>draft</body></html>',
        OVERLAY_DRAFT,
      ).mode,
    ).toBe('reload');

    const { res, captured } = fakeResponse();
    expect(
      marks.serve(getRequest('/docs/landing/home-v2', COOKIE_A), res),
    ).toBe(true);
    expect(captured.body).toContain('draft');
    expect(asked).toContain('/docs/landing/home-v2');
  });
});

describe('createReloadMarks: one trailing slash', () => {
  const marksOf = (path: string) =>
    createReloadMarks({ paths: [path], builtPage: () => BUILT });

  it.each([
    ['/landing/home-v2', '/landing/home-v2/'],
    ['/landing/home-v2/', '/landing/home-v2'],
  ])('reloads for the marked path %s asked as %s', (marked, asked) => {
    expect(
      render(marksOf(marked), asked, '<body>x</body>', OVERLAY_DRAFT).mode,
    ).toBe('reload');
  });

  it.each([
    ['/landing/home-v2', '/landing/home-v2//'],
    ['/', '/landing/'],
  ])('does not mark %s asked as %s', (marked, asked) => {
    expect(
      render(marksOf(marked), asked, '<body>x</body>', OVERLAY_DRAFT).mode,
    ).toBeUndefined();
  });

  it('keeps the root marked', () => {
    expect(
      render(marksOf('/'), '/', '<body>x</body>', OVERLAY_DRAFT).mode,
    ).toBe('reload');
  });
});

describe('createReloadMarks: a page with no built file', () => {
  const PAGE = '/walks/forest';
  const HEAD =
    '<html><head><title>Coast</title><script type="module" src="/_astro/page.a1.js"></script></head>';
  const SIBLING = `${HEAD}<body><h1>Coast</h1></body></html>`;
  const EMPTY = `${HEAD}<body></body></html>`;
  const RENDERED = '<title>Forest</title><body><h1>Forest</h1></body>';
  const COMPOSED = SIBLING.replaceAll('Coast', 'Forest');

  const marksOf = (paths: string[] = []) =>
    createReloadMarks({
      paths,
      builtPage: (pathname) =>
        pathname.startsWith('/walks/') ? SIBLING : undefined,
    });

  /** A frame's load of `url`, by the front server's order: the kept render, then the empty start. */
  function load(
    marks: ReloadMarks,
    url: string,
    cookie = COOKIE_A,
  ): string | undefined {
    const { res, captured } = fakeResponse();
    const answered =
      marks.serve(getRequest(url, cookie), res) ||
      marks.start(getRequest(url, cookie), res);
    if (!answered) {
      expect(captured).toEqual({});
      return undefined;
    }
    expect(captured.status).toBe(200);
    expect(captured.headers).toEqual({
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'no-store',
      'content-length': Buffer.byteLength(captured.body ?? ''),
    });
    return captured.body;
  }

  /** The mode of a frame's render of `path`. */
  const modeOf = (
    marks: ReloadMarks,
    frame = 'f1',
    { path = PAGE, request = OVERLAY_DRAFT, cookie = COOKIE_A } = {},
  ) =>
    renderOf(
      markAs(marks, {
        cookie,
        frame,
        path,
        request,
        status: 200,
        body: answerBody(RENDERED),
      }),
    ).mode;

  /** The answer of a frame's render that found no page. */
  function notFound(marks: ReloadMarks, frame = 'f1', path = PAGE) {
    const asked = { cookie: COOKIE_A, frame, path };
    return marks.missing({ ...asked, ticket: marks.begin(asked) });
  }

  it.each([
    ['a draft', OVERLAY_DRAFT],
    ['no draft', OVERLAY_EMPTY],
  ])(
    'starts empty, is loaded once with its render, and is patched after it: %s',
    (_case, request) => {
      const marks = marksOf();
      expect(load(marks, PAGE)).toBe(EMPTY);
      expect(modeOf(marks, 'f1', { request })).toBe('reload');
      expect(load(marks, `${PAGE}?__frame=f1`)).toBe(COMPOSED);
      expect(modeOf(marks, 'f1', { request })).toBeUndefined();
      expect(modeOf(marks, 'f1', { request: OVERLAY_OTHER })).toBeUndefined();
    },
  );

  it('asks for the load again while the frame has not loaded the render', () => {
    const marks = marksOf();
    load(marks, PAGE);
    expect(modeOf(marks)).toBe('reload');
    expect(modeOf(marks)).toBe('reload');
  });

  it('starts empty again when the frame loads the page anew', () => {
    const marks = marksOf();
    load(marks, PAGE);
    modeOf(marks);
    load(marks, `${PAGE}?__frame=f1`);
    expect(load(marks, PAGE)).toBe(EMPTY);
    expect(modeOf(marks)).toBe('reload');
  });

  it('starts empty again when the kept render is too old, and leaves the other frames as they are', () => {
    let now = 0;
    const marks = createReloadMarks({
      paths: [],
      builtPage: () => SIBLING,
      now: () => now,
    });
    load(marks, PAGE);
    for (const frame of ['f1', 'f2']) modeOf(marks, frame);
    load(marks, `${PAGE}?__frame=f2`);
    now = KEPT_MS;
    expect(load(marks, `${PAGE}?__frame=f1`)).toBe(EMPTY);
    expect(modeOf(marks, 'f1')).toBe('reload');
    expect(modeOf(marks, 'f2')).toBeUndefined();
  });

  it('follows no render of a page that was not started for the session at that address, or that names no frame', () => {
    const marks = marksOf();
    expect(modeOf(marks)).toBeUndefined();
    load(marks, PAGE);
    expect(modeOf(marks, 'f1', { path: `${PAGE}?a=1` })).toBeUndefined();
    expect(modeOf(marks, 'f1', { cookie: COOKIE_B })).toBeUndefined();
    expect(modeOf(marks, '')).toBeUndefined();
    expect(modeOf(marks)).toBe('reload');
  });

  it('follows a page that the site marks as marked once it is loaded', () => {
    const marks = marksOf([PAGE]);
    expect(load(marks, PAGE)).toBe(EMPTY);
    expect(modeOf(marks, 'f1', { request: OVERLAY_EMPTY })).toBe('reload');
    load(marks, `${PAGE}?__frame=f1`);
    expect(modeOf(marks, 'f1', { request: OVERLAY_EMPTY })).toBe('same');
    expect(modeOf(marks)).toBe('reload');
  });

  it('leaves the load after a render that found no page to the missing page, once', () => {
    const marks = marksOf();
    load(marks, PAGE);
    modeOf(marks);
    const answer = notFound(marks);
    expect(answer && renderOf(answer)).toEqual({
      html: '',
      head: { meta: [] },
      documents: [],
      collections: [],
      limits: [],
      placeholders: [],
      renderMs: 0,
      mode: 'reload',
    });
    expect(load(marks, `${PAGE}?__frame=f1`)).toBeUndefined();
    expect(load(marks, `${PAGE}?__frame=f1`)).toBe(EMPTY);
  });

  it('loads the render that came after one that found no page', () => {
    const marks = marksOf();
    load(marks, PAGE);
    notFound(marks);
    modeOf(marks);
    expect(load(marks, `${PAGE}?__frame=f1`)).toBe(COMPOSED);
    // Nothing is left of the first answer.
    expect(load(marks, PAGE)).toBe(EMPTY);
    expect(modeOf(marks)).toBe('reload');
  });

  it('keeps the 404 of a render for a frame that shows the page, or that was given no empty start', () => {
    const marks = marksOf([PAGE]);
    expect(notFound(marks)).toBeUndefined();
    load(marks, PAGE);
    expect(notFound(marks, '')).toBeUndefined();
    modeOf(marks);
    load(marks, `${PAGE}?__frame=f1`);
    expect(notFound(marks)).toBeUndefined();
  });

  it('keeps the 404 of a render that is not the newest, that took no ticket, or whose path is no URL', () => {
    const marks = marksOf();
    load(marks, PAGE);
    const asked = { cookie: COOKIE_A, frame: 'f1', path: PAGE };
    const ticket = marks.begin(asked);
    marks.begin(asked);
    expect(marks.missing({ ...asked, ticket })).toBeUndefined();
    expect(marks.missing({ ...asked, ticket: undefined })).toBeUndefined();
    expect(
      marks.missing({ ...asked, path: 'http://', ticket: 1 }),
    ).toBeUndefined();
    expect(
      marks.missing({ ...asked, frame: 'f2', ticket: undefined }),
    ).toBeUndefined();
  });

  it('starts nothing for a page whose route has no built page, whose built page has no bridge, or for no URL', () => {
    expect(load(marksOf(), '/notices/spring')).toBeUndefined();
    expect(load(marksOf(), 'http://')).toBeUndefined();
    expect(
      load(
        createReloadMarks({
          paths: [],
          builtPage: () => '<head></head><body></body>',
        }),
        PAGE,
      ),
    ).toBeUndefined();
  });

  it('takes a request with no URL as the root', () => {
    const marks = createReloadMarks({
      paths: [],
      builtPage: (pathname) => (pathname === '/' ? SIBLING : undefined),
    });
    const { res, captured } = fakeResponse();
    expect(marks.start({ headers: {} }, res)).toBe(true);
    expect(captured.body).toBe(EMPTY);
  });
});

describe('createReloadMarks: what a draft is', () => {
  const marksOf = () =>
    createReloadMarks({
      paths: ['/landing/home-v2'],
      builtPage: () => BUILT,
    });
  const request = (extra: Record<string, unknown>) =>
    JSON.stringify({
      documents: { 'landing/home-v2': { x: 1 } },
      media: {},
      ...extra,
    });
  const renderTwice = (first: string, second: string) => {
    const marks = marksOf();
    render(marks, '/landing/home-v2', '<body>x</body>', first);
    const { res } = fakeResponse();
    marks.serve(getRequest('/landing/home-v2', COOKIE_A), res);
    return render(marks, '/landing/home-v2', '<body>x</body>', second).mode;
  };

  it('is the same at another send of it, with its count and added items', () => {
    expect(
      renderTwice(
        request({ type: 'preview:draft', draftId: 1, added: [] }),
        request({
          type: 'preview:draft',
          draftId: 2,
          added: [{ document: 'landing/home-v2', path: ['blocks', 1] }],
        }),
      ),
    ).toBe('same');
  });

  it('is another one when only a document moves to another file', () => {
    expect(
      renderTwice(
        request({ draftId: 1 }),
        request({
          draftId: 1,
          files: { 'landing/home-v2': 'src/content/landing/home-v2/index.md' },
        }),
      ),
    ).toBe('reload');
  });
});
