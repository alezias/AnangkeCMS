import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { takeMachineLock } from './machine-lock.ts';

let root: string;
let file: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'machine-lock-'));
  file = join(root, 'lock');
  vi.spyOn(console, 'log').mockImplementation(() => undefined);
});

afterEach(() => {
  vi.restoreAllMocks();
  rmSync(root, { recursive: true, force: true });
});

const take = (waitMs?: number) =>
  takeMachineLock({
    what: 'tests',
    file,
    pollMs: 5,
    ...(waitMs !== undefined && { waitMs }),
  });

const held = (pid: number): string =>
  JSON.stringify({ pid, what: 'npm run check', folder: 'C:/a' });

describe('takeMachineLock', () => {
  it('takes a free lock, and frees it for the next', () => {
    const release = take();
    expect(JSON.parse(readFileSync(file, 'utf8'))).toMatchObject({
      pid: process.pid,
      what: 'tests',
    });
    release?.();
    expect(existsSync(file)).toBe(false);
    expect(take(0)).toBeTypeOf('function');
  });

  it('gives up after the wait while another live process holds it, and says who', () => {
    writeFileSync(file, held(process.ppid));
    expect(take(20)).toBeUndefined();
    expect(readFileSync(file, 'utf8')).toBe(held(process.ppid));
    expect(console.log).toHaveBeenCalledTimes(1);
    expect(console.log).toHaveBeenCalledWith(
      `waiting: npm run check runs in C:/a (process ${process.ppid})`,
    );
  });

  it('takes over from a process that is gone', () => {
    // Above the highest process id of Linux and not a multiple of four, as Windows ids are.
    writeFileSync(file, held(2 ** 30 + 1));
    expect(take(0)).toBeTypeOf('function');
    expect(JSON.parse(readFileSync(file, 'utf8')).pid).toBe(process.pid);
  });

  it('takes over a lock older than two hours', () => {
    writeFileSync(file, held(process.ppid));
    const old = Date.now() / 1000 - 3 * 60 * 60;
    utimesSync(file, old, old);
    expect(take(0)).toBeTypeOf('function');
  });

  it('waits for a holder that has not written its name yet, and takes over an empty file that stays', () => {
    writeFileSync(file, '');
    expect(take(0)).toBeUndefined();
    const old = Date.now() / 1000 - 60;
    utimesSync(file, old, old);
    expect(take(0)).toBeTypeOf('function');
  });

  it('leaves a stale lock to the process that is taking it over, unless that one stopped long ago', () => {
    writeFileSync(file, held(2 ** 30 + 1));
    writeFileSync(`${file}.takeover`, '');
    expect(take(20)).toBeUndefined();
    expect(readFileSync(file, 'utf8')).toBe(held(2 ** 30 + 1));
    const old = Date.now() / 1000 - 60;
    utimesSync(`${file}.takeover`, old, old);
    expect(take(1000)).toBeTypeOf('function');
    expect(existsSync(`${file}.takeover`)).toBe(false);
  });

  it('does not free a lock that another process has taken over', () => {
    const release = take();
    writeFileSync(file, held(process.ppid));
    release?.();
    expect(existsSync(file)).toBe(true);
  });
});
