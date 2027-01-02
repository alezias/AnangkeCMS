import { describe, expect, it } from 'vitest';
import {
  batchesOf,
  parseCatFileBatch,
  parseLsTree,
  pathArgsOf,
} from './blobs.ts';
import { GitError } from './exec.ts';

const SHA = 'a'.repeat(40);
const OTHER = 'b'.repeat(40);

// One `ls-tree -r -l -z` record: the mode, the type, the object, the padded size, a tab, the path, and a NUL.
function record(
  mode: string,
  type: string,
  sha: string,
  size: string,
  path: string,
): string {
  return `${mode} ${type} ${sha} ${size.padStart(7)}\t${path}\0`;
}

describe('parseLsTree', () => {
  it('lists the blobs by path with their sizes, and a symlink is a blob', () => {
    const output =
      record('100644', 'blob', SHA, '12', 'notes/a.md') +
      record('120000', 'blob', OTHER, '4', 'link') +
      record('100644', 'blob', OTHER, '0', 'notes/empty.md');
    expect(parseLsTree(output)).toStrictEqual(
      new Map([
        ['notes/a.md', { sha: SHA, size: 12 }],
        ['link', { sha: OTHER, size: 4 }],
        ['notes/empty.md', { sha: OTHER, size: 0 }],
      ]),
    );
  });

  it('leaves out a submodule and a folder, which have no size', () => {
    const output =
      record('160000', 'commit', SHA, '-', 'sub') +
      record('040000', 'tree', SHA, '-', 'notes');
    expect(parseLsTree(output)).toStrictEqual(new Map());
  });

  it('keeps a path with spaces, quotes, a tab, a newline and a colon exactly, since -z does not quote it', () => {
    const names = [
      'sp ace "q" é.md',
      'tab\tname:x',
      'line\nbreak.md',
      ':magic.md',
      'star*[x].md',
    ];
    const output = names
      .map((name) => record('100644', 'blob', SHA, '1', name))
      .join('');
    expect([...parseLsTree(output).keys()]).toStrictEqual(names);
  });

  it('answers an empty output with no blobs', () => {
    expect(parseLsTree('')).toStrictEqual(new Map());
  });

  it('throws when a record has no mode, type and object name', () => {
    expect(() => parseLsTree('not a record\0')).toThrow(
      new GitError('failed', 'git ls-tree printed a record it cannot read'),
    );
  });
});

describe('parseCatFileBatch', () => {
  // A reply: the header `<sha> blob <size>`, the bytes, and a newline.
  const reply = (sha: string, bytes: Buffer): Buffer =>
    Buffer.concat([
      Buffer.from(`${sha} blob ${bytes.length}\n`),
      bytes,
      Buffer.from('\n'),
    ]);

  it('gives each blob its exact bytes, in the order of the names', () => {
    const binary = Buffer.from([0x00, 0x0d, 0x0a, 0xff, 0x0a, 0x00]);
    const output = Buffer.concat([
      reply(SHA, Buffer.from('no final newline')),
      reply(OTHER, binary),
      reply(SHA, Buffer.alloc(0)),
    ]);
    expect(parseCatFileBatch(output, [SHA, OTHER, SHA])).toStrictEqual([
      Buffer.from('no final newline'),
      binary,
      Buffer.alloc(0),
    ]);
  });

  it('reads by size, so a newline inside the bytes is not a reply boundary', () => {
    const output = reply(SHA, Buffer.from('one\n'));
    expect(parseCatFileBatch(output, [SHA])).toStrictEqual([
      Buffer.from('one\n'),
    ]);
  });

  it('copies each blob, so the output can be let go', () => {
    const output = reply(SHA, Buffer.from('kept'));
    const [blob] = parseCatFileBatch(output, [SHA]);
    output.fill(0);
    expect(blob).toStrictEqual(Buffer.from('kept'));
  });

  it('throws for a missing object, which git reports as a header with `missing`', () => {
    expect(() =>
      parseCatFileBatch(Buffer.from(`${SHA} missing\n`), [SHA]),
    ).toThrow(
      new GitError(
        'failed',
        'git cat-file --batch printed a reply it cannot read',
      ),
    );
  });

  it('throws when the output ends before the last reply', () => {
    const output = reply(SHA, Buffer.from('whole'));
    expect(() => parseCatFileBatch(output.subarray(0, 10), [SHA])).toThrow(
      GitError,
    );
    expect(() =>
      parseCatFileBatch(output.subarray(0, output.length - 1), [SHA]),
    ).toThrow(GitError);
  });

  it('throws when the bytes are not followed by a newline', () => {
    const output = Buffer.from(`${SHA} blob 3\nabcX`);
    expect(() => parseCatFileBatch(output, [SHA])).toThrow(GitError);
  });

  it('throws when a reply is for another object, or a type other than a blob', () => {
    expect(() =>
      parseCatFileBatch(reply(OTHER, Buffer.from('x')), [SHA]),
    ).toThrow(GitError);
    expect(() =>
      parseCatFileBatch(Buffer.from(`${SHA} tree 1\nx\n`), [SHA]),
    ).toThrow(GitError);
  });

  it('throws when the output holds more replies than the names', () => {
    const output = Buffer.concat([
      reply(SHA, Buffer.from('a')),
      reply(SHA, Buffer.from('b')),
    ]);
    expect(() => parseCatFileBatch(output, [SHA])).toThrow(GitError);
  });

  it('throws for a reply with no header at all', () => {
    expect(() => parseCatFileBatch(Buffer.alloc(0), [SHA])).toThrow(GitError);
  });
});

describe('batchesOf', () => {
  const item = (size: number) => ({ size });

  it('fills a batch up to the limit in the order of the items, and starts another when the next does not fit', () => {
    const items = [item(3), item(4), item(3), item(5)];
    expect(batchesOf(items, 7)).toStrictEqual({
      batches: [[item(3), item(4)], [item(3)], [item(5)]],
      alone: [],
    });
  });

  it('takes an item of exactly the limit into a batch, and leaves one bigger out', () => {
    const big = item(8);
    expect(batchesOf([big, item(7), item(1)], 7)).toStrictEqual({
      batches: [[item(7)], [item(1)]],
      alone: [big],
    });
  });

  it('answers nothing for no items', () => {
    expect(batchesOf([], 7)).toStrictEqual({ batches: [], alone: [] });
  });
});

describe('pathArgsOf', () => {
  it('gives the paths back when they fit one command line', () => {
    const paths = ['notes/a.md', 'notes/b.md'];
    expect(pathArgsOf(paths)).toBe(paths);
  });

  it('counts each path with its terminating byte, so a list of exactly the limit still fits', () => {
    const fits = 'a'.repeat(8 * 1024 - 1);
    expect(pathArgsOf([fits])).toStrictEqual([fits]);
  });

  it('gives no paths when the list is one byte over the limit, so the whole tree is listed', () => {
    expect(pathArgsOf(['a'.repeat(8 * 1024)])).toStrictEqual([]);
  });

  it('counts bytes, not characters, of a name with non-ASCII letters', () => {
    const accented = 'é'.repeat(4 * 1024 - 1);
    expect(pathArgsOf([accented])).toStrictEqual([accented]);
    expect(pathArgsOf([`${accented}é`])).toStrictEqual([]);
  });
});
