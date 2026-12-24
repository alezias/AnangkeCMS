import { describe, expect, it } from 'vitest';
import { isNoCommit, parsePushedRefs, testsOfPush } from './push-tests.ts';

const all = () => true;

describe('parsePushedRefs', () => {
  it('reads the lines of git, and no line of an empty input', () => {
    expect(
      parsePushedRefs(
        'refs/heads/a 111 refs/heads/b 222\nHEAD 333 refs/heads/c 000\n',
      ),
    ).toEqual([
      { localSha: '111', remoteRef: 'refs/heads/b', remoteSha: '222' },
      { localSha: '333', remoteRef: 'refs/heads/c', remoteSha: '000' },
    ]);
    expect(parsePushedRefs('')).toEqual([]);
  });

  it('knows the id of no commit', () => {
    expect(['0000', '0100'].map(isNoCommit)).toEqual([true, false]);
  });
});

describe('testsOfPush', () => {
  it('takes the test next to a changed cms-server source, once', () => {
    expect(
      testsOfPush(
        ['cms-server/src/save/undo.ts', 'cms-server/src/save/undo.test.ts'],
        all,
      ).server,
    ).toEqual(['cms-server/src/save/undo.test.ts']);
  });

  it('gives the other packages every changed code file, a deleted one too', () => {
    expect(
      testsOfPush(
        [
          'cms-editor/src/b.tsx',
          'cms-contract/src/deleted.ts',
          'preview-render-server/test/fixtures/plain-page.astro',
          'cms-editor/src/ui/shell.css',
          'cms-editor/logo.png',
        ],
        (file) => !file.includes('deleted'),
      ),
    ).toEqual({
      related: [
        'cms-contract/src/deleted.ts',
        'cms-editor/src/b.tsx',
        'cms-editor/src/ui/shell.css',
        'preview-render-server/test/fixtures/plain-page.astro',
      ],
      server: [],
    });
  });

  it('leaves out documentation, the end-to-end tests and the browser tests', () => {
    expect(
      testsOfPush(
        [
          'docs/a.md',
          'cms-server/test/e2e/a.test.ts',
          'cms-server/test/browser/b.browser.test.ts',
          'preview-render-server/test/c.e2e.test.ts',
        ],
        all,
      ),
    ).toEqual({ related: [], server: [] });
  });

  it('runs no missing test', () => {
    expect(
      testsOfPush(['cms-server/src/main.ts'], (file) => !file.includes('test'))
        .server,
    ).toEqual([]);
  });
});
