import { describe, expect, it, vi } from 'vitest';
import { en } from '../strings/en.ts';
import { es } from '../strings/es.ts';
import {
  type ApiFailure,
  type FetchLike,
  publishChanges,
  saveChanges,
  undoChanges,
} from './api.ts';
import {
  deletedMessage,
  deleteFailureMessages,
  existsText,
  failureMessages,
  failureSentenceOf,
  failureText,
  publishFailureMessages,
  publishWarnings,
  renderFailedMessage,
  saveFailureMessages,
  saveMessages,
  undoFailureMessages,
} from './messages.ts';

const CHANGES = {
  changes: [{ document: 'blog/a', baseRevision: 'r1', data: {} }],
};

/** The failure of a save whose request is answered by `answer`, as the API reads it. */
async function failureOf(answer: () => Promise<Response>): Promise<ApiFailure> {
  const result = await saveChanges(vi.fn<FetchLike>(answer), CHANGES);
  if (result.ok) throw new Error('the answer was not a failure');
  return result.failure;
}

/** The failure of a save answered with this status and JSON body. */
const refusedWith = (status: number, body: unknown) =>
  failureOf(async () => Response.json(body, { status }));

describe('renderFailedMessage', () => {
  it('refuses the document next to its form, and says the preview cannot render the page', () => {
    expect(renderFailedMessage('landing/product')).toEqual({
      level: 'error',
      text: "the preview can't render this page with your changes; Save is blocked until it renders",
      field: 'landing/product',
    });
  });
});

describe('saveMessages', () => {
  it('adds no message for a save with no warning, rebuild or not: the button and its line say it', () => {
    expect(
      saveMessages({ revisions: {}, warnings: [], rebuild: false }),
    ).toStrictEqual([]);
    expect(
      saveMessages({ revisions: {}, warnings: [], rebuild: true }),
    ).toStrictEqual([]);
  });

  it('shows a known warning with its path, next to its document', () => {
    expect(
      saveMessages({
        revisions: {},
        warnings: [
          { key: 'blog/a', path: ['image'], code: 'public-image-missing' },
        ],
        rebuild: false,
      }),
    ).toEqual([
      {
        level: 'warning',
        text: 'image: An image this document uses is not in the public folder',
        field: 'blog/a',
      },
    ]);
  });

  it('joins a numeric path with dots', () => {
    const [warning] = saveMessages({
      revisions: {},
      warnings: [
        {
          key: 'blog/a',
          path: ['links', 0, 'url'],
          code: 'public-image-missing',
        },
      ],
      rebuild: false,
    });
    expect(warning).toEqual({
      level: 'warning',
      text: 'links.0.url: An image this document uses is not in the public folder',
      field: 'blog/a',
    });
  });

  it.each([
    ['an unknown code', 'some-code', 'Warning: some-code'],
    ['a prototype key', 'constructor', 'Warning: constructor'],
  ])('shows %s with the code as its text', (_, code, text) => {
    expect(
      saveMessages({
        revisions: {},
        warnings: [{ key: 'blog/b', path: [], code }],
        rebuild: false,
      }),
    ).toEqual([{ level: 'warning', text, field: 'blog/b' }]);
  });
});

describe('failureMessages', () => {
  it('says a request that got no answer may not have been saved', async () => {
    const failure = await failureOf(async () => {
      throw new Error('offline');
    });
    expect(failureMessages(failure)).toEqual([
      {
        level: 'error',
        text: 'Could not reach the server. Reload before you save again.',
      },
    ]);
  });

  it("says an answer that is not the contract's has to be read again", async () => {
    const failure = await failureOf(async () =>
      Response.json({}, { status: 200 }),
    );
    expect(failureMessages(failure)).toEqual([
      {
        level: 'error',
        text: "The server's answer was not understood. Reload before you save again.",
      },
    ]);
  });

  it('shows an answer without a code with its status and text', async () => {
    const failure = await failureOf(
      async () => new Response('boom', { status: 500 }),
    );
    expect(failureMessages(failure)).toEqual([
      { level: 'error', text: 'The save did not happen (500): boom' },
    ]);
  });

  it('says nothing of a 409 conflict, which the page answers itself', async () => {
    const failure = await refusedWith(409, {
      error: 'conflict',
      documents: [
        { key: 'blog/a', revision: 'r2' },
        { key: 'blog/b', revision: null },
      ],
    });
    // The page answers a conflict itself: it joins the two changes, or asks in its own notice.
    expect(failureMessages(failure)).toEqual([]);
  });

  it('puts each 422 issue next to its document, with its path', async () => {
    const failure = await refusedWith(422, {
      error: 'invalid',
      errors: [
        { key: 'blog/a', path: ['links', 0, 'url'], message: 'Invalid url' },
      ],
    });
    expect(failureMessages(failure)).toEqual([
      { level: 'error', text: 'links.0.url: Invalid url', field: 'blog/a' },
    ]);
  });

  it.each([
    [
      'media-collision',
      'Another image already has this name. Pick another image.',
    ],
    ['staged-image-missing', 'The uploaded image is gone. Upload it again.'],
  ])(
    'says what the 422 code %s means, next to its field',
    async (code, text) => {
      const failure = await refusedWith(422, {
        error: 'invalid',
        errors: [{ key: 'blog/a', path: ['image'], message: 'x', code }],
      });
      expect(failureMessages(failure)).toEqual([
        { level: 'error', text: `image: ${text}`, field: 'blog/a' },
      ]);
    },
  );

  it('shows the message of a 422 issue whose code is a prototype key', async () => {
    const failure = await refusedWith(422, {
      error: 'invalid',
      errors: [
        { key: 'blog/a', path: [], message: 'Required', code: 'constructor' },
      ],
    });
    expect(failureMessages(failure)).toEqual([
      { level: 'error', text: 'Required', field: 'blog/a' },
    ]);
  });

  it('keeps a 422 issue without a path as its message alone', async () => {
    const failure = await refusedWith(422, {
      error: 'invalid',
      errors: [{ key: 'blog/a', path: [], message: 'Broken' }],
    });
    expect(failureMessages(failure)).toEqual([
      { level: 'error', text: 'Broken', field: 'blog/a' },
    ]);
  });

  it('says the save did not happen when a 422 has no issues', async () => {
    const failure = await refusedWith(422, { error: 'invalid', errors: [] });
    expect(failureMessages(failure)).toEqual([
      { level: 'error', text: 'The save did not happen: a field is invalid.' },
    ]);
  });

  it.each([
    'file-missing',
    'read-only',
    'unwritable',
    'unreadable',
    'duplicate-key',
    'outside-site',
    'pattern-mismatch',
  ])('shows the message of %s next to its document', async (code) => {
    const failure = await refusedWith(409, {
      error: code,
      key: 'blog/a',
      message: 'The server says so',
    });
    expect(failureMessages(failure)).toEqual([
      { level: 'error', text: 'The server says so', field: 'blog/a' },
    ]);
  });

  it("says in the editor's words that a fixed collection took no change", async () => {
    const failure = await refusedWith(422, {
      error: 'fixed-collection',
      key: 'pages/new',
      message: 'The server says so',
    });
    expect(failureMessages(failure)).toEqual([
      {
        level: 'error',
        text: en.saveFixedCollection('pages/new'),
        field: 'pages/new',
        named: true,
      },
    ]);
    expect(en.saveFixedCollection('pages/new')).toContain('"pages/new"');
  });

  it('names the document that other documents refer to, and what to do', async () => {
    const failure = await refusedWith(409, {
      error: 'referenced-by',
      document: 'authors/ana',
      referrers: ['blog/a', 'blog/b'],
    });
    expect(failureMessages(failure)).toEqual([
      {
        level: 'error',
        text: 'authors/ana is used by blog/a, blog/b. Remove those references, then save again.',
        field: 'authors/ana',
        named: true,
      },
    ]);
  });

  it('says a developer has to change a reference that needs one', async () => {
    const failure = await refusedWith(409, {
      error: 'referenced-by',
      document: 'authors/ana',
      referrers: ['blog/a'],
      needsDeveloper: true,
    });
    expect(failureMessages(failure)).toEqual([
      {
        level: 'error',
        text: 'authors/ana is used by blog/a. A developer has to change those first.',
        field: 'authors/ana',
        named: true,
      },
    ]);
  });

  it('says nothing was kept after save-failed', async () => {
    const failure = await refusedWith(500, {
      error: 'save-failed',
      message: 'git refused',
    });
    expect(failureMessages(failure)).toEqual([
      {
        level: 'error',
        text: 'The save failed, and nothing was kept. Try again.',
      },
    ]);
  });

  it('says the revisions could not be read after save-committed', async () => {
    const failure = await refusedWith(500, {
      error: 'save-committed',
      message: 'no revisions',
    });
    expect(failureMessages(failure)).toEqual([
      {
        level: 'error',
        text: 'The save was written, but the new revisions could not be read. Reload before you save again.',
      },
    ]);
  });

  it.each(['busy', 'preview-unavailable'])(
    'answers %s with a plain "try again"',
    async (code) => {
      const failure = await refusedWith(503, { error: code, message: 'x' });
      expect(failureMessages(failure)).toEqual([
        { level: 'error', text: 'The save did not happen. Try again.' },
      ]);
    },
  );

  it('says the site is not built yet after no-bundle', async () => {
    const failure = await refusedWith(503, { error: 'no-bundle' });
    expect(failureMessages(failure)).toEqual([
      {
        level: 'error',
        text: 'The site is not built yet, so the save did not happen.',
      },
    ]);
  });

  it('says in words that something failed on the server after internal_error, on a save and a delete', async () => {
    const failure = await refusedWith(500, { error: 'internal_error' });
    const said = [{ level: 'error', text: en.internalError }];
    expect(failureMessages(failure)).toEqual(said);
    expect(deleteFailureMessages(failure)).toEqual(said);
    expect(publishFailureMessages(failure, es)).toEqual([
      { level: 'error', text: es.internalError },
    ]);
  });

  it('shows the message of any other code with its status', async () => {
    const failure = await refusedWith(413, {
      error: 'body-too-large',
      message: 'Too big',
    });
    expect(failureMessages(failure)).toEqual([
      { level: 'error', text: 'The save did not happen (413): Too big' },
    ]);
  });
});

describe('failureSentenceOf', () => {
  const sentence = (text: string) => `Could not load: ${text}`;

  it('gives the plain request text alone for a failure with no answer, in the language asked', () => {
    const network: ApiFailure = {
      kind: 'network',
      status: 0,
      text: 'Failed to fetch',
    };
    expect(failureSentenceOf(network, sentence)).toBe(en.requestFailed);
    expect(failureSentenceOf(network, sentence, es)).toBe(es.requestFailed);
  });

  it('gives the sentence of internal_error alone, with nothing of the answer', async () => {
    const failure = await refusedWith(500, { error: 'internal_error' });
    const sentence = (text: string) => `Could not load: ${text}`;
    expect(failureSentenceOf(failure, sentence)).toBe(en.internalError);
    expect(failureSentenceOf(failure, sentence, es)).toBe(es.internalError);
  });

  it('gives the sentence with the text of any other failure', () => {
    const http: ApiFailure = {
      kind: 'http',
      status: 502,
      text: 'The site is down',
    };
    const shape: ApiFailure = {
      kind: 'shape',
      status: 200,
      text: 'the answer has the wrong shape',
    };
    expect(failureSentenceOf(http, sentence)).toBe(
      'Could not load: The site is down',
    );
    expect(
      failureSentenceOf(shape, (text) => `No se pudo abrir: ${text}`, es),
    ).toBe('No se pudo abrir: the answer has the wrong shape');
  });
});

describe('failureText', () => {
  it('puts the status in front of the text of an answer', () => {
    expect(
      failureText('Could not load', {
        kind: 'http',
        status: 404,
        text: 'Unknown document',
      }),
    ).toBe('Could not load (404): Unknown document');
  });

  it('leaves the status out when no answer came', () => {
    expect(
      failureText('Could not load', {
        kind: 'network',
        status: 0,
        text: 'offline',
      }),
    ).toBe('Could not load: offline');
  });

  it("leaves the status out when the answer was not the contract's", () => {
    expect(
      failureText('Upload failed', {
        kind: 'shape',
        status: 201,
        text: 'the answer has the wrong shape',
      }),
    ).toBe('Upload failed: the answer has the wrong shape');
  });
});

/** The failure of a publish answered with this status and JSON body, as the API reads it. */
async function publishRefusedWith(
  status: number,
  body: unknown,
): Promise<ApiFailure> {
  const result = await publishChanges(
    vi.fn<FetchLike>(async () => Response.json(body, { status })),
  );
  if (result.ok) throw new Error('the answer was not a failure');
  return result.failure;
}

describe('publishWarnings', () => {
  it('has no message for the commit or for nothing to publish: the editor says those under the buttons', () => {
    expect(
      publishWarnings({ commit: null, overwritten: [], renamed: [] }),
    ).toEqual([]);
    expect(
      publishWarnings({ commit: 'c0ffee1234', overwritten: [], renamed: [] }),
    ).toEqual([]);
  });

  it('warns about each renamed document, so it is checked before the next publish', () => {
    expect(
      publishWarnings({
        commit: 'c0ffee1234',
        overwritten: [],
        renamed: [{ key: 'blog/b', from: 'blog/b.md', to: 'blog/b-2.md' }],
      }),
    ).toEqual([
      {
        level: 'warning',
        text: 'blog/b was renamed from blog/b.md to blog/b-2.md. Check it before you publish again: a rename duplicate would be pushed.',
      },
    ]);
  });

  it('warns about a renamed document even when the commit is null', () => {
    expect(
      publishWarnings({
        commit: null,
        overwritten: [],
        renamed: [{ key: 'blog/b', from: 'blog/b.md', to: 'blog/b-2.md' }],
      }).map((message) => message.level),
    ).toEqual(['warning']);
  });

  it('warns about each overwritten document, with the commit it replaced', () => {
    expect(
      publishWarnings({
        commit: 'c0ffee1234',
        overwritten: [{ key: 'blog/a', commit: 'abc123456' }],
        renamed: [],
      }),
    ).toEqual([
      {
        level: 'warning',
        text: 'Your version of blog/a replaced a change made elsewhere (abc1234).',
      },
    ]);
  });

  it('warns when the build check was skipped because the upstream code does not build', () => {
    expect(
      publishWarnings({
        commit: 'c0ffee1234',
        overwritten: [],
        renamed: [],
        buildCheckSkipped: 'upstream-broken',
      }),
    ).toEqual([
      {
        level: 'warning',
        text: "The site has an error, and your changes may not show until it is fixed. Tell the site's developer.",
      },
    ]);
  });
});

describe('publishFailureMessages', () => {
  it.each([
    [
      503,
      { error: 'busy', message: 'Busy' },
      'The repository is busy, so nothing was published. Try again.',
    ],
    [
      503,
      { error: 'build-in-progress', message: 'Rebuilding' },
      'The preview is still updating, so nothing was published. Try again once the update is done.',
    ],
    [
      503,
      { error: 'upstream-changed', message: 'New code' },
      "The site's code changed during the publish, so nothing was published. Your saves are kept. Try again.",
    ],
    [
      503,
      { error: 'no-bundle' },
      'The site is not built yet, so nothing was published.',
    ],
    [
      409,
      { error: 'publish-in-progress', message: 'Running' },
      'Another publish is running, so nothing was published. Try again when it ends.',
    ],
    [
      409,
      { error: 'remote-moved', message: 'Moved' },
      'The remote moved while the publish ran, so nothing was published. Your saves are kept. Publish again.',
    ],
    [
      502,
      { error: 'push-failed', message: 'Refused' },
      "The publish did not happen: the changes did not reach the repository. Try again. If it happens again, tell the site's developer.",
    ],
    [
      502,
      { error: 'push-rejected', message: 'Moved on' },
      'The publish did not happen: the site is changing in the repository. Try again in a moment.',
    ],
    [
      502,
      { error: 'sync-failed', message: 'No remote' },
      "The publish did not happen: the saved changes could not be joined with the latest version of the site. Try again. If it happens again, tell the site's developer.",
    ],
    [
      500,
      { error: 'publish-failed', message: 'Failed' },
      'The publish failed unexpectedly. Try again.',
    ],
  ])(
    'shows the text of a %i answer with the code in its body',
    async (status, body, text) => {
      expect(
        publishFailureMessages(await publishRefusedWith(status, body)),
      ).toEqual([{ level: 'error', text }]);
    },
  );

  it('shows the first error of a 424 build-failed under the sentence', async () => {
    expect(
      publishFailureMessages(
        await publishRefusedWith(424, {
          error: 'build-failed',
          message: 'The site does not build.',
          firstError: 'Unexpected token',
        }),
      ),
    ).toEqual([
      {
        level: 'error',
        text: 'The publish did not happen. The site says:\nUnexpected token',
      },
    ]);
  });

  it('shows the error lines of a 424 build-failed with their line breaks, without a leading "Error: "', async () => {
    expect(
      publishFailureMessages(
        await publishRefusedWith(424, {
          error: 'build-failed',
          message: 'The candidate did not build, so nothing was published.',
          firstError: 'Error: check failed\n- entries/a.md: title is missing',
        }),
      ),
    ).toEqual([
      {
        level: 'error',
        text: 'The publish did not happen. The site says:\ncheck failed\n- entries/a.md: title is missing',
      },
    ]);
  });

  it('keeps the class name of a thrown error that is not a plain "Error: "', async () => {
    expect(
      publishFailureMessages(
        await publishRefusedWith(424, {
          error: 'build-failed',
          message: 'The candidate did not build, so nothing was published.',
          firstError: 'TypeError: x is not a function',
        }),
      ),
    ).toEqual([
      {
        level: 'error',
        text: 'The publish did not happen. The site says:\nTypeError: x is not a function',
      },
    ]);
  });

  it('does not show the server message of a build-failed', async () => {
    const [message] = publishFailureMessages(
      await publishRefusedWith(424, {
        error: 'build-failed',
        message: 'Server detail that stays in the log.',
        firstError: 'oops',
      }),
    );
    expect(message?.text).not.toContain('Server detail');
  });

  it('shows the sentence alone for a 424 build-failed with no first error', async () => {
    expect(
      publishFailureMessages(
        await publishRefusedWith(424, {
          error: 'build-failed',
          message: 'The site does not build.',
          firstError: '',
        }),
      ),
    ).toEqual([
      { level: 'error', text: 'The publish did not happen. The site says:' },
    ]);
  });

  it('names each invalid document with its path, and the known image codes in full', async () => {
    expect(
      publishFailureMessages(
        await publishRefusedWith(422, {
          error: 'invalid',
          errors: [
            { key: 'blog/a', path: ['links', 0, 'url'], message: 'Bad url' },
            {
              key: 'blog/a',
              path: ['image'],
              message: 'x',
              code: 'media-collision',
            },
          ],
        }),
      ),
    ).toEqual([
      { level: 'error', text: 'blog/a: links.0.url: Bad url' },
      {
        level: 'error',
        text: 'blog/a: image: Another image already has this name. Pick another image.',
      },
    ]);
  });

  it('says a document is invalid when a 422 names no field', async () => {
    expect(
      publishFailureMessages(
        await publishRefusedWith(422, { error: 'invalid', errors: [] }),
      ),
    ).toEqual([
      {
        level: 'error',
        text: 'The publish did not happen: a document is invalid.',
      },
    ]);
  });

  it('says a developer must change the referrers when needsDeveloper is set', async () => {
    expect(
      publishFailureMessages(
        await publishRefusedWith(409, {
          error: 'referenced-by',
          document: 'data:src/config/menu.json',
          referrers: ['blog/a'],
          needsDeveloper: true,
        }),
      ),
    ).toEqual([
      {
        level: 'error',
        text: 'data:src/config/menu.json is used by blog/a. A developer has to change those first.',
      },
    ]);
  });

  it('says to remove the references, then publish again, when a developer is not needed', async () => {
    expect(
      publishFailureMessages(
        await publishRefusedWith(409, {
          error: 'referenced-by',
          document: 'data:src/config/menu.json',
          referrers: ['blog/a', 'blog/b'],
        }),
      ),
    ).toEqual([
      {
        level: 'error',
        text: 'data:src/config/menu.json is used by blog/a, blog/b. Remove those references, then publish again.',
      },
    ]);
  });

  it('shows a code the publish does not name with its status and text', async () => {
    expect(
      publishFailureMessages(
        await publishRefusedWith(413, {
          error: 'body-too-large',
          message: 'Too big',
        }),
      ),
    ).toEqual([
      {
        level: 'error',
        text: 'The publish did not happen (413): Too big',
      },
    ]);
  });

  it('shows a plain answer with its status and text', async () => {
    const failure = await publishChanges(
      vi.fn<FetchLike>(
        async () => new Response('gateway down', { status: 500 }),
      ),
    );
    if (failure.ok) throw new Error('the answer was not a failure');
    expect(publishFailureMessages(failure.failure)).toEqual([
      {
        level: 'error',
        text: 'The publish did not happen (500): gateway down',
      },
    ]);
  });

  it('says a request that got no answer must be reloaded before the next publish', async () => {
    const failure = await publishChanges(
      vi.fn<FetchLike>(async () => {
        throw new TypeError('Failed to fetch');
      }),
    );
    if (failure.ok) throw new Error('the answer was not a failure');
    expect(publishFailureMessages(failure.failure)).toEqual([
      {
        level: 'error',
        text: 'Could not reach the server. Reload before you publish again.',
      },
    ]);
  });

  it('says the answer was not understood when it has the wrong shape', async () => {
    const failure = await publishChanges(
      vi.fn<FetchLike>(async () => Response.json({ commit: 'x' })),
    );
    if (failure.ok) throw new Error('the answer was not a failure');
    expect(publishFailureMessages(failure.failure)).toEqual([
      {
        level: 'error',
        text: "The server's answer was not understood. Reload before you publish again.",
      },
    ]);
  });
});

describe('a save made during a publish', () => {
  it('says a publish is running, and to save again when it ends', async () => {
    expect(
      failureMessages(
        await refusedWith(409, {
          error: 'publish-in-progress',
          message: 'Running',
        }),
      ),
    ).toEqual([
      {
        level: 'error',
        text: 'A publish is running. Save again when it ends.',
      },
    ]);
  });
});

describe('the texts of a new document and of a delete', () => {
  it('says the id is taken, in the one text the content tree and a save both show', async () => {
    expect(existsText('blog/a')).toBe(
      '"blog/a" already exists. Pick another title.',
    );
    const failure = await refusedWith(409, {
      error: 'exists',
      key: 'blog/a',
      message: 'The file "src/content/blog/a.md" already exists',
    });
    expect(failureMessages(failure)).toStrictEqual([
      {
        level: 'error',
        text: existsText('blog/a'),
        field: 'blog/a',
        named: true,
      },
    ]);
  });

  it('answers a conflict on a create with the exists text, and says nothing of any other conflict', async () => {
    const failure = await refusedWith(409, {
      error: 'conflict',
      documents: [
        { key: 'blog/new', revision: 'r9' },
        { key: 'blog/a', revision: 'r2' },
      ],
    });
    expect(saveFailureMessages(failure, new Set(['blog/new']))).toStrictEqual([
      {
        level: 'error',
        text: existsText('blog/new'),
        field: 'blog/new',
        named: true,
      },
    ]);
  });

  it('answers any other refused save with the messages of a refused save', async () => {
    const failure = await refusedWith(409, {
      error: 'exists',
      key: 'blog/a',
      message: 'The file exists',
    });
    expect(saveFailureMessages(failure, new Set(['blog/a']))).toStrictEqual(
      failureMessages(failure),
    );
  });

  it('says a document was deleted', () => {
    expect(deletedMessage('blog/a')).toStrictEqual({
      level: 'ok',
      text: 'Deleted blog/a.',
    });
  });

  it('names the documents that refer to a document a delete refuses, and says to delete again', async () => {
    const failure = await refusedWith(409, {
      error: 'referenced-by',
      document: 'authors/ana',
      referrers: ['blog/a', 'blog/b'],
    });
    expect(deleteFailureMessages(failure)).toStrictEqual([
      {
        level: 'error',
        text: 'authors/ana is used by blog/a, blog/b. Remove those references, then delete again.',
        field: 'authors/ana',
        named: true,
      },
    ]);
  });

  it('gives any other refused delete the text of a refused save', async () => {
    const failure = await refusedWith(422, {
      error: 'read-only',
      key: 'blog/a',
      message: 'The document "blog/a" is read-only',
    });
    expect(deleteFailureMessages(failure)).toStrictEqual(
      failureMessages(failure),
    );
  });

  it('says of each document of a 409 conflict that it was not deleted', async () => {
    const failure = await refusedWith(409, {
      error: 'conflict',
      documents: [{ key: 'blog/a', revision: 'r2' }],
    });
    expect(deleteFailureMessages(failure)).toStrictEqual([
      { level: 'error', text: en.deleteChanged, field: 'blog/a' },
    ]);
  });
});

describe('undoFailureMessages', () => {
  /** The failure of an undo whose request is answered by `answer`, as the API reads it. */
  const undoFailure = async (answer: () => Promise<Response>) => {
    const result = await undoChanges(vi.fn<FetchLike>(answer), {
      documents: [{ document: 'blog/a', revision: 'r2' }],
    });
    if (result.ok) throw new Error('the answer was not a failure');
    return result.failure;
  };

  it('says the undo cannot be confirmed when no answer came', async () => {
    const failure = await undoFailure(async () => {
      throw new TypeError('offline');
    });
    expect(undoFailureMessages(failure)).toStrictEqual([
      { level: 'error', text: en.undoUnconfirmed },
    ]);
  });

  it('says the undo cannot be confirmed when the answer is not in the contract shape', async () => {
    const failure = await undoFailure(async () =>
      Response.json({ nope: true }),
    );
    expect(undoFailureMessages(failure)).toStrictEqual([
      { level: 'error', text: en.undoUnconfirmed },
    ]);
  });

  // The server says nothing of where it failed, so the undo may have been committed.
  it('says the undo cannot be confirmed after internal_error', async () => {
    const failure = await undoFailure(async () =>
      Response.json({ error: 'internal_error' }, { status: 500 }),
    );
    expect(undoFailureMessages(failure)).toStrictEqual([
      { level: 'error', text: en.undoUnconfirmed },
    ]);
  });

  it('says nothing was undone when the server refuses the request before it writes', async () => {
    const failure = await undoFailure(async () =>
      Response.json(
        { error: 'save-failed', message: 'write' },
        { status: 500 },
      ),
    );
    expect(undoFailureMessages(failure)).toStrictEqual([
      { level: 'error', text: en.undoNotDone },
    ]);
  });

  it('says the saved changes changed, when the answer is a conflict', async () => {
    const failure = await undoFailure(async () =>
      Response.json(
        { error: 'conflict', documents: [{ key: 'blog/a', revision: 'r9' }] },
        { status: 409 },
      ),
    );
    expect(undoFailureMessages(failure)).toStrictEqual([
      { level: 'error', text: en.undoStale },
    ]);
  });

  it('says a publish is running, when the answer says so', async () => {
    const failure = await undoFailure(async () =>
      Response.json(
        { error: 'publish-in-progress', message: 'publishing' },
        { status: 409 },
      ),
    );
    expect(undoFailureMessages(failure)).toStrictEqual([
      { level: 'error', text: en.undoDuringPublish },
    ]);
  });

  it('names the document that other documents use, and says to undo again', async () => {
    const failure = await undoFailure(async () =>
      Response.json(
        {
          error: 'referenced-by',
          document: 'authors/ana',
          referrers: ['blog/a', 'blog/b'],
        },
        { status: 409 },
      ),
    );
    expect(undoFailureMessages(failure)).toStrictEqual([
      {
        level: 'error',
        text: 'authors/ana is used by blog/a, blog/b. Remove those references, then undo again.',
      },
    ]);
  });

  it('says the referrer uses a deleted document, and to undo that deletion first', async () => {
    const failure = await undoFailure(async () =>
      Response.json(
        {
          error: 'referenced-by',
          document: 'authors/ana',
          referrers: ['blog/a'],
        },
        { status: 409 },
      ),
    );
    expect(undoFailureMessages(failure, en, ['authors/ana'])).toStrictEqual([
      {
        level: 'error',
        text: en.referencedByDeletedUndo('blog/a', 'authors/ana'),
      },
    ]);
  });

  it('keeps the remove-references text when the blocking document is not deleted', async () => {
    const failure = await undoFailure(async () =>
      Response.json(
        {
          error: 'referenced-by',
          document: 'authors/ana',
          referrers: ['blog/a'],
        },
        { status: 409 },
      ),
    );
    expect(undoFailureMessages(failure, en, ['blog/c'])).toStrictEqual([
      {
        level: 'error',
        text: en.referencedByUndo('authors/ana', ['blog/a']),
      },
    ]);
  });

  it('shows the names of the documents in the text, with no field', async () => {
    const failure = await undoFailure(async () =>
      Response.json(
        {
          error: 'referenced-by',
          document: 'authors/ana',
          referrers: ['blog/a'],
        },
        { status: 409 },
      ),
    );
    const names: Record<string, string> = {
      'authors/ana': 'Ana',
      'blog/a': 'First post',
    };
    const nameOf = (key: string): string => names[key] ?? key;
    expect(
      undoFailureMessages(failure, en, ['authors/ana'], nameOf),
    ).toStrictEqual([
      {
        level: 'error',
        text: en.referencedByDeletedUndo('First post', 'Ana'),
      },
    ]);
    expect(undoFailureMessages(failure, en, [], nameOf)).toStrictEqual([
      {
        level: 'error',
        text: en.referencedByUndo('Ana', ['First post']),
      },
    ]);
  });

  it('says a developer has to change the users of a document first', async () => {
    const failure = await undoFailure(async () =>
      Response.json(
        {
          error: 'referenced-by',
          document: 'authors/ana',
          referrers: ['blog/a'],
          needsDeveloper: true,
        },
        { status: 409 },
      ),
    );
    expect(undoFailureMessages(failure)).toStrictEqual([
      {
        level: 'error',
        text: 'authors/ana is used by blog/a. A developer has to change those first.',
      },
    ]);
  });

  it('names the document of a shared file that cannot be read, and says to undo all', async () => {
    const failure = await undoFailure(async () =>
      Response.json(
        {
          error: 'unreadable',
          key: 'blog/a',
          message: 'the file holds an unreadable entry',
          file: 'src/content/shared.md',
        },
        { status: 422 },
      ),
    );
    expect(undoFailureMessages(failure)).toStrictEqual([
      {
        level: 'error',
        text: 'blog/a cannot be undone on its own. Use "Undo all".',
      },
    ]);
  });

  it('gives any other refused undo the text that says nothing was undone', async () => {
    const failure = await undoFailure(async () =>
      Response.json(
        { error: 'save-failed', message: 'write' },
        { status: 500 },
      ),
    );
    expect(undoFailureMessages(failure)).toStrictEqual([
      { level: 'error', text: en.undoNotDone },
    ]);
  });
});

describe('the name of a document in a message', () => {
  const nameOf = (key: string) => `“${key.toUpperCase()}”`;
  const referred = (code: 'save' | 'delete' | 'publish') => ({
    status: 409,
    code: 'referenced-by' as const,
    body: {
      error: 'referenced-by' as const,
      document: 'a/one',
      referrers: ['b/two'],
    },
    kind: 'http' as const,
    text: code,
  });

  it('names both documents of a refusal for a document in use', () => {
    const names = ['“A/ONE”', ['“B/TWO”']] as const;
    expect(
      saveFailureMessages(referred('save'), new Set(), en, nameOf)[0]?.text,
    ).toBe(en.referencedBySave(...names));
    expect(deleteFailureMessages(referred('delete'), en, nameOf)[0]?.text).toBe(
      en.referencedByDelete(...names),
    );
    expect(
      publishFailureMessages(referred('publish'), en, nameOf)[0]?.text,
    ).toBe(en.referencedByPublish(...names));
  });

  it('names the documents a publish overwrote or found renamed, and leaves the file paths', () => {
    expect(
      publishWarnings(
        {
          commit: 'c',
          overwritten: [{ key: 'a/one', commit: 'abcdef0123' }],
          renamed: [{ key: 'b/two', from: 'x.md', to: 'y.md' }],
        },
        en,
        nameOf,
      ).map((message) => message.text),
    ).toStrictEqual([
      en.publishOverwrote('“A/ONE”', 'abcdef0'),
      en.publishRenamed('“B/TWO”', 'x.md', 'y.md'),
    ]);
  });

  it('names the document of each line of a publish that found it invalid', () => {
    expect(
      publishFailureMessages(
        {
          status: 422,
          code: 'invalid',
          body: {
            error: 'invalid',
            errors: [{ key: 'a/one', path: ['title'], message: 'Required' }],
          },
          kind: 'http',
          text: '',
        },
        en,
        nameOf,
      )[0]?.text,
    ).toBe('“A/ONE”: title: Required');
  });
});

describe('a message whose sentence names its document', () => {
  const coded = (code: string, body: object) =>
    ({
      status: 409,
      kind: 'http',
      text: '',
      code,
      body: { error: code, ...body },
    }) as ApiFailure;
  const used = coded('referenced-by', {
    document: 'blog/save',
    referrers: ['blog/b'],
  });
  const conflict = coded('conflict', {
    documents: [{ key: 'blog/save', revision: 'r' }],
  });

  it.each([
    [
      'a save of an id that is taken',
      () => failureMessages(coded('exists', { key: 'blog/save' })),
    ],
    [
      'a create answered with a conflict',
      () => saveFailureMessages(conflict, new Set(['blog/save'])),
    ],
    [
      'a save in a fixed collection',
      () => failureMessages(coded('fixed-collection', { key: 'blog/save' })),
    ],
    [
      'a save refused for a document in use',
      () => saveFailureMessages(used, new Set()),
    ],
    [
      'a delete refused for a document in use',
      () => deleteFailureMessages(used),
    ],
  ])('says so for %s', (_what, messages) => {
    expect(messages().map(({ field, named }) => [field, named])).toStrictEqual([
      ['blog/save', true],
    ]);
  });

  it.each([
    [
      'a delete of a document that changed',
      () => deleteFailureMessages(conflict),
    ],
    [
      'a refusal the server worded',
      () =>
        failureMessages(
          coded('read-only', { key: 'blog/save', message: 'Cannot be edited' }),
        ),
    ],
    [
      'a warning of a save',
      () =>
        saveMessages({
          revisions: {},
          rebuild: false,
          warnings: [{ key: 'blog/save', path: [], code: 'x' }],
        }),
    ],
  ])('does not say so for %s', (_what, messages) => {
    expect(messages().map(({ field, named }) => [field, named])).toStrictEqual([
      ['blog/save', undefined],
    ]);
  });
});

describe('the refusal of a failed build on a publish with new or deleted documents', () => {
  const NEW = { key: 'blog/new', name: 'New walk', deleted: false };
  const GONE = { key: 'blog/gone', name: 'Old walk', deleted: true };
  const numbered = (count: number) =>
    Array.from({ length: count }, (_, index) => ({
      key: `blog/${index}`,
      name: `Walk ${index}`,
      deleted: false,
    }));
  const refused = async (
    newOrDeleted: Parameters<typeof publishFailureMessages>[3],
    firstError = 'Error: boom\nat the list',
    strings = en,
  ) =>
    publishFailureMessages(
      await publishRefusedWith(424, {
        error: 'build-failed',
        message: 'The candidate did not build, so nothing was published.',
        firstError,
      }),
      strings,
      (key) => key,
      newOrDeleted,
    );
  const lead =
    'The publish did not happen. Check what is new or deleted first:';

  it('names a created document as a link, with the error under it', async () => {
    expect(await refused([NEW])).toStrictEqual([
      {
        level: 'error',
        text: `${lead} New walk.\nThe site says: boom\nat the list`,
        check: {
          lead,
          names: [{ name: 'New walk', key: 'blog/new' }],
          says: 'The site says: boom\nat the list',
        },
      },
    ]);
  });

  it('names a deleted document as plain text', async () => {
    const [message] = await refused([GONE]);
    expect(message?.check?.names).toStrictEqual([{ name: 'Old walk' }]);
  });

  it('names a created and a deleted one, in their order', async () => {
    const [message] = await refused([NEW, GONE], 'boom');
    expect(message?.text).toBe(
      `${lead} New walk, Old walk.\nThe site says: boom`,
    );
    expect(message?.check?.names).toStrictEqual([
      { name: 'New walk', key: 'blog/new' },
      { name: 'Old walk' },
    ]);
  });

  it('gives three names with no count', async () => {
    const [message] = await refused(numbered(3), 'boom');
    expect(message?.check).not.toHaveProperty('more');
    expect(message?.text).toBe(
      `${lead} Walk 0, Walk 1, Walk 2.\nThe site says: boom`,
    );
  });

  it.each([
    [4, 'and 1 more'],
    [5, 'and 2 more'],
  ])('gives three of %i names and counts the rest', async (count, more) => {
    const [message] = await refused(numbered(count), 'boom');
    expect(message?.check?.names.map(({ name }) => name)).toStrictEqual([
      'Walk 0',
      'Walk 1',
      'Walk 2',
    ]);
    expect(message?.check?.more).toBe(more);
    expect(message?.text).toBe(
      `${lead} Walk 0, Walk 1, Walk 2 ${more}.\nThe site says: boom`,
    );
  });

  it('says it in Spanish', async () => {
    const [message] = await refused(numbered(5), 'boom', es);
    expect(message?.text).toBe(
      'No se publicó. Revisa primero lo nuevo o borrado: Walk 0, Walk 1, Walk 2 y 2 más.\nEl sitio dice: boom',
    );
  });

  it('has no line under the names when the build gave no error text', async () => {
    expect(await refused([NEW], '')).toStrictEqual([
      {
        level: 'error',
        text: `${lead} New walk.`,
        check: { lead, names: [{ name: 'New walk', key: 'blog/new' }] },
      },
    ]);
  });

  it('stays as it was with nothing new or deleted', async () => {
    expect(await refused([], 'boom')).toStrictEqual([
      {
        level: 'error',
        text: 'The publish did not happen. The site says:\nboom',
      },
    ]);
  });
});

describe('the messages of a request refused as signed out', () => {
  const failure: ApiFailure = {
    kind: 'http',
    status: 401,
    text: 'You are signed out.',
    code: 'signed-out',
    body: { error: 'signed-out', message: 'You are signed out.' },
  };

  it.each([
    ['a failed request', failureMessages],
    ['an undo', undoFailureMessages],
    ['a publish', publishFailureMessages],
    ['a delete', deleteFailureMessages],
  ])('are none for %s', (_name, messagesOf) => {
    expect(messagesOf(failure)).toStrictEqual([]);
  });
});
