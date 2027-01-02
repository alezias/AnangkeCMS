import { describe, expect, it, vi } from 'vitest';
import { createKeptBytes } from './kept-bytes.ts';

const COMMIT = 'a'.repeat(40);
const OTHER = 'b'.repeat(40);

const loading = (text: string | null) =>
  vi.fn(async () => (text === null ? null : Buffer.from(text)));

describe('createKeptBytes', () => {
  it('loads a file of the held commit once, and gives its bytes again', async () => {
    const kept = createKeptBytes();
    kept.hold(COMMIT);
    const load = loading('one');
    expect(await kept.read(COMMIT, 'a.md', load)).toStrictEqual(
      Buffer.from('one'),
    );
    expect(await kept.read(COMMIT, 'a.md', load)).toStrictEqual(
      Buffer.from('one'),
    );
    expect(load).toHaveBeenCalledTimes(1);
  });

  it('keeps each path apart, and keeps that a file is not there', async () => {
    const kept = createKeptBytes();
    kept.hold(COMMIT);
    const missing = loading(null);
    const other = loading('two');
    expect(await kept.read(COMMIT, 'gone.md', missing)).toBeNull();
    expect(await kept.read(COMMIT, 'b.md', other)).toStrictEqual(
      Buffer.from('two'),
    );
    expect(await kept.read(COMMIT, 'gone.md', missing)).toBeNull();
    expect(missing).toHaveBeenCalledTimes(1);
  });

  it('starts one load for two reads at once', async () => {
    const kept = createKeptBytes();
    kept.hold(COMMIT);
    const load = loading('one');
    await Promise.all([
      kept.read(COMMIT, 'a.md', load),
      kept.read(COMMIT, 'a.md', load),
    ]);
    expect(load).toHaveBeenCalledTimes(1);
  });

  it('loads every time before a commit is held, and for another ref', async () => {
    const kept = createKeptBytes();
    const load = loading('one');
    await kept.read(COMMIT, 'a.md', load);
    await kept.read(COMMIT, 'a.md', load);
    kept.hold(COMMIT);
    await kept.read('cms/work', 'a.md', load);
    await kept.read('cms/work', 'a.md', load);
    await kept.read(OTHER, 'a.md', load);
    await kept.read(OTHER, 'a.md', load);
    expect(load).toHaveBeenCalledTimes(6);
  });

  it('keeps the files while the same commit is held again', async () => {
    const kept = createKeptBytes();
    kept.hold(COMMIT);
    const load = loading('one');
    await kept.read(COMMIT, 'a.md', load);
    kept.hold(COMMIT);
    await kept.read(COMMIT, 'a.md', load);
    expect(load).toHaveBeenCalledTimes(1);
  });

  it('lets go of the files of a commit when another is held', async () => {
    const kept = createKeptBytes();
    kept.hold(COMMIT);
    const load = loading('one');
    await kept.read(COMMIT, 'a.md', load);
    kept.hold(OTHER);
    await kept.read(COMMIT, 'a.md', load);
    kept.hold(COMMIT);
    await kept.read(COMMIT, 'a.md', load);
    expect(load).toHaveBeenCalledTimes(3);
  });

  it('keeps files up to the most bytes, and reads one past it each time', async () => {
    const kept = createKeptBytes(6);
    kept.hold(COMMIT);
    const first = loading('four');
    const tooMuch = loading('abc');
    const fits = loading('ab');
    for (let round = 0; round < 2; round += 1) {
      await kept.read(COMMIT, 'first', first);
      expect(await kept.read(COMMIT, 'too-much', tooMuch)).toStrictEqual(
        Buffer.from('abc'),
      );
      await kept.read(COMMIT, 'fits', fits);
    }
    expect(first).toHaveBeenCalledTimes(1);
    expect(tooMuch).toHaveBeenCalledTimes(2);
    expect(fits).toHaveBeenCalledTimes(1);
  });

  it('tries a failed load again', async () => {
    const kept = createKeptBytes();
    kept.hold(COMMIT);
    const load = vi
      .fn<() => Promise<Buffer | null>>()
      .mockImplementationOnce(() => Promise.reject(new Error('git failed')))
      .mockImplementation(async () => Buffer.from('one'));
    await expect(kept.read(COMMIT, 'a.md', load)).rejects.toThrow('git failed');
    expect(await kept.read(COMMIT, 'a.md', load)).toStrictEqual(
      Buffer.from('one'),
    );
  });
});
