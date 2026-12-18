// The texts the editor shows for a save, a delete, a publish and a failed request, byte for byte. A message moves from
// one place to another only if this file stays green: the strings are the contract with the person who reads them.
import { readFileSync } from 'node:fs';
import type { ErrorCode } from 'cms-contract';
import { describe, expect, it } from 'vitest';
import { en } from '../strings/en.ts';
import type { Strings } from '../strings/strings.ts';
import type { ApiFailure } from './api.ts';
import {
  deletedMessage,
  deleteFailureMessages,
  existsText,
  failureMessages,
  failureText,
  publishFailureMessages,
  publishMessages,
  renderFailedMessage,
  requiredEmptyMessage,
  requiredUncheckedMessage,
  saveFailureMessages,
  saveMessages,
} from './messages.ts';

/** A failure with a code, as the API reads it. The body is the fields the code adds. */
function coded(
  code: ErrorCode,
  body: Record<string, unknown>,
  status = 500,
  text = 'server text',
): ApiFailure {
  return { kind: 'http', status, text, code, body } as ApiFailure;
}

const plain = (kind: 'network' | 'shape' | 'http', status: number) =>
  ({ kind, status, text: 'boom' }) satisfies ApiFailure;

const CONFLICT =
  'Changed since you opened it. Reload to take the saved version, or keep yours.';

describe('save messages', () => {
  it('words each warning, with its path in front, next to its document', () => {
    expect(
      saveMessages({
        revisions: {},
        rebuild: false,
        warnings: [
          { key: 'blog/a', code: 'public-image-missing', path: ['cover'] },
          { key: 'blog/b', code: 'public-image-missing', path: [] },
          { key: 'blog/c', code: 'constructor', path: ['links', 0, 'url'] },
          { key: 'blog/d', code: 'something-new', path: [] },
        ],
      } as Parameters<typeof saveMessages>[0]),
    ).toEqual([
      {
        level: 'warning',
        text: 'cover: An image this document uses is not in the public folder',
        field: 'blog/a',
      },
      {
        level: 'warning',
        text: 'An image this document uses is not in the public folder',
        field: 'blog/b',
      },
      {
        level: 'warning',
        text: 'links.0.url: Warning: constructor',
        field: 'blog/c',
      },
      { level: 'warning', text: 'Warning: something-new', field: 'blog/d' },
    ]);
  });

  it('words the refusals of a dirty document', () => {
    expect(renderFailedMessage('blog/a')).toEqual({
      level: 'error',
      text: "the preview can't render this page with your changes; Save is blocked until it renders",
      field: 'blog/a',
    });
    expect(requiredEmptyMessage('blog/a')).toEqual({
      level: 'error',
      text: 'a required field is empty; fill it in before you save',
      field: 'blog/a',
    });
    expect(requiredUncheckedMessage('blog/a')).toEqual({
      level: 'error',
      text: 'the required fields could not be checked; try Save again',
      field: 'blog/a',
    });
  });

  it('words a document that exists, a delete and the failures of a delete', () => {
    expect(existsText('blog/a')).toBe(
      '"blog/a" already exists. Pick another title.',
    );
    expect(deletedMessage('blog/a')).toEqual({
      level: 'ok',
      text: 'Deleted blog/a.',
    });
    expect(
      deleteFailureMessages(
        coded('referenced-by', { document: 'blog/a', referrers: ['x', 'y'] }),
      ),
    ).toEqual([
      {
        level: 'error',
        text: 'blog/a is used by x, y. Remove those references, then delete again.',
        field: 'blog/a',
      },
    ]);
    expect(deleteFailureMessages(plain('network', 0))).toEqual([
      {
        level: 'error',
        text: 'Could not reach the server (boom). Reload before you save again.',
      },
    ]);
  });

  it('words a conflict, and a conflict on a created document as exists', () => {
    const failure = coded(
      'conflict',
      {
        documents: [
          { key: 'blog/a', revision: 'r1' },
          { key: 'blog/b', revision: 'r2' },
        ],
      },
      409,
    );
    expect(saveFailureMessages(failure, new Set(['blog/b']))).toEqual([
      { level: 'error', text: CONFLICT, field: 'blog/a' },
      {
        level: 'error',
        text: '"blog/b" already exists. Pick another title.',
        field: 'blog/b',
      },
    ]);
    expect(saveFailureMessages(plain('shape', 200), new Set())).toEqual([
      {
        level: 'error',
        text: "The server's answer was not understood. Reload before you save again.",
      },
    ]);
    expect(failureMessages(failure)).toEqual([
      { level: 'error', text: CONFLICT, field: 'blog/a' },
      { level: 'error', text: CONFLICT, field: 'blog/b' },
    ]);
  });

  it('words a failed request with no code', () => {
    expect(failureMessages(plain('network', 0))[0]?.text).toBe(
      'Could not reach the server (boom). Reload before you save again.',
    );
    expect(failureMessages(plain('shape', 200))[0]?.text).toBe(
      "The server's answer was not understood. Reload before you save again.",
    );
    expect(failureMessages(plain('http', 502))[0]?.text).toBe(
      'The save did not happen (502): boom',
    );
    expect(failureText('Could not load', plain('http', 502))).toBe(
      'Could not load (502): boom',
    );
    expect(failureText('Could not load', plain('network', 0))).toBe(
      'Could not load: boom',
    );
  });

  it.each([
    ['save-failed', {}, 'The save failed, and nothing was kept. Try again.'],
    [
      'save-committed',
      {},
      'The save was written, but the new revisions could not be read. Reload before you save again.',
    ],
    ['busy', {}, 'The save did not happen. Try again.'],
    ['preview-unavailable', {}, 'The save did not happen. Try again.'],
    ['no-bundle', {}, 'The site is not built yet, so the save did not happen.'],
    [
      'publish-in-progress',
      {},
      'A publish is running. Save again when it ends.',
    ],
    ['misdirected', {}, 'The save did not happen (500): server text'],
  ] as const)('words the save answer %s', (code, body, text) => {
    expect(failureMessages(coded(code, body))).toEqual([
      { level: 'error', text },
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
  ] as const)('passes the server text of %s through unchanged', (code) => {
    expect(
      failureMessages(
        coded(code, { key: 'blog/a', message: 'From the server' }),
      ),
    ).toEqual([{ level: 'error', text: 'From the server', field: 'blog/a' }]);
  });

  it('words exists, referenced-by and invalid', () => {
    expect(
      failureMessages(coded('exists', { key: 'blog/a', message: 'm' })),
    ).toEqual([
      {
        level: 'error',
        text: '"blog/a" already exists. Pick another title.',
        field: 'blog/a',
      },
    ]);
    expect(
      failureMessages(
        coded('referenced-by', {
          document: 'blog/a',
          referrers: ['x'],
          needsDeveloper: true,
        }),
      ),
    ).toEqual([
      {
        level: 'error',
        text: 'blog/a is used by x. A developer has to change those first.',
        field: 'blog/a',
      },
    ]);
    expect(
      failureMessages(
        coded('referenced-by', { document: 'blog/a', referrers: ['x', 'y'] }),
      ),
    ).toEqual([
      {
        level: 'error',
        text: 'blog/a is used by x, y. Remove those references, then save again.',
        field: 'blog/a',
      },
    ]);
    expect(failureMessages(coded('invalid', { errors: [] }))).toEqual([
      { level: 'error', text: 'The save did not happen: a field is invalid.' },
    ]);
    expect(
      failureMessages(
        coded('invalid', {
          errors: [
            { key: 'blog/a', path: ['title'], message: 'Required' },
            {
              key: 'blog/b',
              path: ['cover', 'src'],
              code: 'media-collision',
              message: 'ignored',
            },
            {
              key: 'blog/c',
              path: [],
              code: 'staged-image-missing',
              message: 'ignored',
            },
            {
              key: 'blog/d',
              path: [],
              code: 'constructor',
              message: 'Own text',
            },
          ],
        }),
      ),
    ).toEqual([
      { level: 'error', text: 'title: Required', field: 'blog/a' },
      {
        level: 'error',
        text: 'cover.src: Another image already has this name. Pick another image.',
        field: 'blog/b',
      },
      {
        level: 'error',
        text: 'The uploaded image is gone. Upload it again.',
        field: 'blog/c',
      },
      { level: 'error', text: 'Own text', field: 'blog/d' },
    ]);
  });
});

describe('publish messages', () => {
  it('words a publish that answered 200', () => {
    expect(
      publishMessages({
        commit: null,
        overwritten: [],
        renamed: [],
      } as Parameters<typeof publishMessages>[0]),
    ).toEqual([
      {
        level: 'ok',
        text: 'Nothing to publish. Nothing differs from upstream.',
      },
    ]);
    expect(
      publishMessages({
        commit: 'abcdef0123456789',
        overwritten: [{ key: 'blog/a', commit: '1234567890abcdef' }],
        renamed: [{ key: 'blog/b', from: 'old', to: 'new' }],
        buildCheckSkipped: 'upstream-broken',
      } as Parameters<typeof publishMessages>[0]),
    ).toEqual([
      { level: 'ok', text: 'Published abcdef0.' },
      {
        level: 'warning',
        text: 'Overwrote the upstream change to blog/a (from 1234567).',
      },
      {
        level: 'warning',
        text: 'blog/b was renamed from old to new. Check it before you publish again: a rename duplicate would be pushed.',
      },
      {
        level: 'warning',
        text: 'The upstream code does not build, so the build check was skipped.',
      },
    ]);
  });

  it('words a failed publish with no code', () => {
    const text = (failure: ApiFailure) =>
      publishFailureMessages(failure)[0]?.text;
    expect(text(plain('network', 0))).toBe(
      'Could not reach the server (boom). Reload before you publish again.',
    );
    expect(text(plain('shape', 200))).toBe(
      "The server's answer was not understood. Reload before you publish again.",
    );
    expect(text(plain('http', 502))).toBe(
      'The publish did not happen (502): boom',
    );
  });

  it.each([
    [
      'busy',
      {},
      'The repository is busy, so nothing was published. Try again.',
    ],
    [
      'build-in-progress',
      {},
      'The preview is still updating, so nothing was published. Try again once the update is done.',
    ],
    [
      'upstream-changed',
      {},
      'The upstream code changed while the publish ran, so nothing was published. Your saves are kept. Try again.',
    ],
    [
      'publish-in-progress',
      {},
      'Another publish is running, so nothing was published. Try again when it ends.',
    ],
    [
      'remote-moved',
      {},
      'The remote moved while the publish ran, so nothing was published. Your saves are kept. Publish again.',
    ],
    ['no-bundle', {}, 'The site is not built yet, so nothing was published.'],
    ['misdirected', {}, 'The publish did not happen (500): server text'],
  ] as const)('words the publish answer %s', (code, body, text) => {
    expect(publishFailureMessages(coded(code, body))).toEqual([
      { level: 'error', text },
    ]);
  });

  it.each([
    'push-failed',
    'push-rejected',
    'sync-failed',
    'publish-failed',
  ] as const)('passes the server text of %s through unchanged', (code) => {
    expect(
      publishFailureMessages(coded(code, { message: 'From the server' })),
    ).toEqual([{ level: 'error', text: 'From the server' }]);
  });

  it('words referenced-by, invalid and build-failed', () => {
    expect(
      publishFailureMessages(
        coded('referenced-by', { document: 'blog/a', referrers: ['x', 'y'] }),
      ),
    ).toEqual([
      {
        level: 'error',
        text: 'blog/a is used by x, y. Remove those references, then publish again.',
      },
    ]);
    expect(
      publishFailureMessages(
        coded('referenced-by', {
          document: 'blog/a',
          referrers: ['x'],
          needsDeveloper: true,
        }),
      ),
    ).toEqual([
      {
        level: 'error',
        text: 'blog/a is used by x. A developer has to change those first.',
      },
    ]);
    expect(publishFailureMessages(coded('invalid', { errors: [] }))).toEqual([
      {
        level: 'error',
        text: 'The publish did not happen: a document is invalid.',
      },
    ]);
    expect(
      publishFailureMessages(
        coded('invalid', {
          errors: [
            { key: 'blog/a', path: ['title'], message: 'Required' },
            {
              key: 'blog/b',
              path: [],
              code: 'media-collision',
              message: 'ignored',
            },
            {
              key: 'blog/c',
              path: ['cover'],
              code: 'staged-image-missing',
              message: 'ignored',
            },
          ],
        }),
      ),
    ).toEqual([
      { level: 'error', text: 'blog/a: title: Required' },
      {
        level: 'error',
        text: 'blog/b: Another image already has this name. Pick another image.',
      },
      {
        level: 'error',
        text: 'blog/c: cover: The uploaded image is gone. Upload it again.',
      },
    ]);
    expect(
      publishFailureMessages(
        coded('build-failed', { message: 'Build failed.', firstError: 'oops' }),
      ),
    ).toEqual([{ level: 'error', text: 'Build failed. First error: oops' }]);
    expect(
      publishFailureMessages(
        coded('build-failed', { message: 'Build failed.', firstError: '' }),
      ),
    ).toEqual([{ level: 'error', text: 'Build failed.' }]);
  });
});

/** A dictionary whose every text is its own key, so a message that still holds English of its own shows. */
function marked(): Strings {
  const entries = Object.entries(en).map(([key, value]) => [
    key,
    typeof value === 'function'
      ? () => `[${key}]`
      : typeof value === 'string'
        ? `[${key}]`
        : value,
  ]);
  return Object.fromEntries(entries) as Strings;
}

describe('the dictionary the messages read', () => {
  it('gives every text of a message from the dictionary it is handed', () => {
    const strings = marked();
    const conflict = coded('conflict', { documents: [{ key: 'blog/a' }] }, 409);
    const texts = [
      ...saveMessages(
        {
          warnings: [{ key: 'k', code: 'public-image-missing', path: [] }],
        } as unknown as Parameters<typeof saveMessages>[0],
        strings,
      ),
      renderFailedMessage('k', strings),
      requiredEmptyMessage('k', strings),
      requiredUncheckedMessage('k', strings),
      deletedMessage('k', strings),
      ...saveFailureMessages(conflict, new Set(['blog/a']), strings),
      ...deleteFailureMessages(
        coded('referenced-by', { document: 'd', referrers: [] }),
        strings,
      ),
      ...failureMessages(plain('network', 0), strings),
      ...failureMessages(plain('shape', 0), strings),
      ...failureMessages(plain('http', 500), strings),
      ...failureMessages(
        coded('conflict', { documents: [{ key: 'k' }] }),
        strings,
      ),
      ...failureMessages(coded('invalid', { errors: [] }), strings),
      ...failureMessages(coded('save-failed', {}), strings),
      ...failureMessages(coded('save-committed', {}), strings),
      ...failureMessages(coded('busy', {}), strings),
      ...failureMessages(coded('no-bundle', {}), strings),
      ...failureMessages(coded('publish-in-progress', {}), strings),
      ...failureMessages(coded('misdirected', {}), strings),
      ...publishMessages(
        {
          commit: 'abcdef0123',
          overwritten: [{ key: 'k', commit: 'abcdef0123' }],
          renamed: [{ key: 'k', from: 'a', to: 'b' }],
          buildCheckSkipped: 'upstream-broken',
        } as Parameters<typeof publishMessages>[0],
        strings,
      ),
      ...publishMessages(
        { commit: null, overwritten: [], renamed: [] } as Parameters<
          typeof publishMessages
        >[0],
        strings,
      ),
      ...publishFailureMessages(plain('network', 0), strings),
      ...publishFailureMessages(plain('shape', 0), strings),
      ...publishFailureMessages(plain('http', 500), strings),
      ...publishFailureMessages(coded('invalid', { errors: [] }), strings),
      ...publishFailureMessages(
        coded('build-failed', { message: 'm', firstError: 'e' }),
        strings,
      ),
      ...publishFailureMessages(coded('busy', {}), strings),
      ...publishFailureMessages(coded('build-in-progress', {}), strings),
      ...publishFailureMessages(coded('upstream-changed', {}), strings),
      ...publishFailureMessages(coded('publish-in-progress', {}), strings),
      ...publishFailureMessages(coded('remote-moved', {}), strings),
      ...publishFailureMessages(coded('no-bundle', {}), strings),
      ...publishFailureMessages(coded('misdirected', {}), strings),
      ...publishFailureMessages(
        coded('referenced-by', { document: 'd', referrers: [] }),
        strings,
      ),
    ].map((message) => message.text);
    expect(texts.filter((text) => !/^\[[A-Za-z]+\]$/.test(text))).toEqual([]);
    expect(existsText('k', strings)).toBe('[documentExists]');
  });

  it('shows a code it has no text for with the dictionary fallback', () => {
    const strings = {
      ...en,
      warningFallback: (code: string) => `Aviso: ${code}`,
    };
    expect(
      saveMessages(
        {
          warnings: [{ key: 'k', code: 'x', path: [] }],
        } as unknown as Parameters<typeof saveMessages>[0],
        strings,
      )[0]?.text,
    ).toBe('Aviso: x');
  });
});

describe('messages.ts', () => {
  it('holds no English the person reads: a string literal with a word of its own fails here', () => {
    const source = readFileSync(
      new URL('./messages.ts', import.meta.url),
      'utf8',
    )
      .replace(/^import [\s\S]*? from '[^']*';$/gm, '')
      .replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, '');
    const literals = source.match(
      /'(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*"|`(?:[^`\\]|\\.)*`/g,
    );
    const english = (literals ?? []).filter((literal) => {
      const inner = literal.slice(1, -1);
      const text = literal.startsWith('`')
        ? inner.replace(/\$\{[^}]*\}/g, '')
        : inner;
      return (
        /[A-Za-z]+[ ,.:;!?'][A-Za-z]/.test(text) || /^[A-Z][a-z]+$/.test(text)
      );
    });
    expect(english).toEqual([]);
  });
});
