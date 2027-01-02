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

describe('createKeptBytes: reservations', () => {
  it('reserves nothing for a ref that is not the held commit', () => {
    const kept = createKeptBytes();
    expect(kept.reserve(COMMIT, ['a.md'])).toStrictEqual(new Map());
    kept.hold(OTHER);
    expect(kept.reserve(COMMIT, ['a.md'])).toStrictEqual(new Map());
  });

  it('reserves only the files no read has started or kept', async () => {
    const kept = createKeptBytes();
    kept.hold(COMMIT);
    const load = loading('one');
    await kept.read(COMMIT, 'kept.md', load);
    const reserved = kept.reserve(COMMIT, ['kept.md', 'new.md', 'new.md']);
    expect([...reserved.keys()]).toStrictEqual(['new.md']);
  });

  it('answers a read of a reserved file with the bytes settled for it, and does not load it', async () => {
    const kept = createKeptBytes();
    kept.hold(COMMIT);
    const [reservation] = kept.reserve(COMMIT, ['a.md']).values();
    const load = loading('never');
    const waiting = kept.read(COMMIT, 'a.md', load);
    reservation?.settle(Buffer.from('one'));
    expect(await waiting).toStrictEqual(Buffer.from('one'));
    expect(await kept.read(COMMIT, 'a.md', load)).toStrictEqual(
      Buffer.from('one'),
    );
    expect(load).not.toHaveBeenCalled();
  });

  it('keeps a settled absence, as `read` keeps a missing file', async () => {
    const kept = createKeptBytes();
    kept.hold(COMMIT);
    const [reservation] = kept.reserve(COMMIT, ['gone.md']).values();
    reservation?.settle(null);
    const load = loading('never');
    expect(await kept.read(COMMIT, 'gone.md', load)).toBeNull();
    expect(load).not.toHaveBeenCalled();
  });

  it('fails the reads waiting on a reservation, and lets the next read load the file', async () => {
    const kept = createKeptBytes();
    kept.hold(COMMIT);
    const [reservation] = kept.reserve(COMMIT, ['a.md']).values();
    const waiting = kept.read(COMMIT, 'a.md', loading('never'));
    reservation?.fail(new Error('git failed'));
    await expect(waiting).rejects.toThrow('git failed');
    const load = loading('one');
    expect(await kept.read(COMMIT, 'a.md', load)).toStrictEqual(
      Buffer.from('one'),
    );
    expect(load).toHaveBeenCalledTimes(1);
  });

  it('does not report a failed reservation that nobody waits on', async () => {
    const kept = createKeptBytes();
    kept.hold(COMMIT);
    const [reservation] = kept.reserve(COMMIT, ['a.md']).values();
    reservation?.fail(new Error('git failed'));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(kept.reserve(COMMIT, ['a.md']).size).toBe(1);
  });

  it('drops a settled file that passes the cap, as `read` does, and keeps one that fits', async () => {
    const kept = createKeptBytes(6);
    kept.hold(COMMIT);
    const reserved = kept.reserve(COMMIT, ['fits', 'too-much']);
    reserved.get('fits')?.settle(Buffer.from('ab'));
    reserved.get('too-much')?.settle(Buffer.from('abcdefg'));
    const load = loading('again');
    expect(await kept.read(COMMIT, 'fits', load)).toStrictEqual(
      Buffer.from('ab'),
    );
    expect(await kept.read(COMMIT, 'too-much', load)).toStrictEqual(
      Buffer.from('again'),
    );
    expect(load).toHaveBeenCalledTimes(1);
  });

  it('has a batch hold half the cap', () => {
    expect(createKeptBytes(10).batchBytes).toBe(5);
    expect(createKeptBytes(7).batchBytes).toBe(3);
    expect(createKeptBytes().batchBytes).toBe(8 * 1024 * 1024);
  });

  it('has the room the kept files of the held commit have left, and none for another ref', async () => {
    const kept = createKeptBytes(10);
    kept.hold(COMMIT);
    expect(kept.room(COMMIT)).toBe(10);
    expect(kept.room(OTHER)).toBe(0);
    await kept.read(COMMIT, 'fits', loading('abcd'));
    expect(kept.room(COMMIT)).toBe(6);
    await kept.read(COMMIT, 'too-much', loading('seven!!'));
    expect(kept.room(COMMIT)).toBe(6);
  });
});
