import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  buildThroughCache,
  cacheBypassed,
  cacheKey,
  MARKER,
} from './build-cache.ts';

const made: string[] = [];

afterEach(() => {
  for (const dir of made.splice(0))
    rmSync(dir, { recursive: true, force: true });
});

function temp(): string {
  const dir = mkdtempSync(join(tmpdir(), 'build-cache-'));
  made.push(dir);
  return dir;
}

/** A build that writes two files and counts its runs. */
function counter() {
  const build = vi.fn((dir: string) => {
    mkdirSync(join(dir, 'sub'), { recursive: true });
    writeFileSync(join(dir, 'a.txt'), 'alpha');
    writeFileSync(join(dir, 'sub', 'b.txt'), 'beta');
  });
  return build;
}

describe('cacheKey', () => {
  it('depends on file contents, file names and the values', () => {
    const root = temp();
    writeFileSync(join(root, 'f.txt'), '1');
    const inputs = { root, paths: [root], values: { v: '1' } };
    const base = cacheKey(inputs);
    expect(cacheKey(inputs)).toBe(base);
    expect(cacheKey({ ...inputs, values: { v: '2' } })).not.toBe(base);
    expect(cacheKey({ ...inputs, values: { w: '1' } })).not.toBe(base);
    writeFileSync(join(root, 'f.txt'), '2');
    expect(cacheKey(inputs)).not.toBe(base);
    writeFileSync(join(root, 'f.txt'), '1');
    expect(cacheKey(inputs)).toBe(base);
    rmSync(join(root, 'f.txt'));
    writeFileSync(join(root, 'g.txt'), '1');
    expect(cacheKey(inputs)).not.toBe(base);
  });

  it('does not depend on the order of the values or the paths', () => {
    const root = temp();
    writeFileSync(join(root, 'a.txt'), 'a');
    writeFileSync(join(root, 'b.txt'), 'b');
    const a = join(root, 'a.txt');
    const b = join(root, 'b.txt');
    expect(cacheKey({ root, paths: [a, b], values: { x: '1', y: '2' } })).toBe(
      cacheKey({ root, paths: [b, a], values: { y: '2', x: '1' } }),
    );
  });

  it('keeps a value apart from a file that has its text', () => {
    const root = temp();
    writeFileSync(join(root, 'a.txt'), 'x');
    expect(
      cacheKey({ root, paths: [join(root, 'a.txt')], values: {} }),
    ).not.toBe(cacheKey({ root, paths: [], values: { 'a.txt': 'x' } }));
  });

  it('skips a path that does not exist', () => {
    const root = temp();
    expect(cacheKey({ root, paths: [join(root, 'none')], values: {} })).toBe(
      cacheKey({ root, paths: [], values: {} }),
    );
  });
});

describe('cacheBypassed', () => {
  it.each([
    [{ NO_BUNDLE_CACHE: '1' }, true],
    [{ NO_BUNDLE_CACHE: '0' }, false],
    [{ NO_BUNDLE_CACHE: '' }, false],
    [{}, false],
  ])('%j gives %s', (env, expected) => {
    expect(cacheBypassed(env)).toBe(expected);
  });

  it('reads the process environment by default', () => {
    vi.stubEnv('NO_BUNDLE_CACHE', '1');
    try {
      expect(cacheBypassed()).toBe(true);
    } finally {
      vi.unstubAllEnvs();
    }
  });
});

describe('buildThroughCache', () => {
  it('builds on a miss, copies the output to the target and stores it', async () => {
    const dir = temp();
    const build = counter();
    const hit = await buildThroughCache({
      cacheRoot: join(dir, 'cache'),
      key: 'k1',
      target: join(dir, 'out'),
      build,
      env: {},
    });
    expect(hit).toBe(false);
    expect(build).toHaveBeenCalledTimes(1);
    expect(readFileSync(join(dir, 'out', 'sub', 'b.txt'), 'utf8')).toBe('beta');
    expect(existsSync(join(dir, 'out', MARKER))).toBe(false);
    expect(readdirSync(join(dir, 'cache'))).toEqual(['k1']);
  });

  it('serves the second run from the cache without building', async () => {
    const dir = temp();
    const build = counter();
    const job = { cacheRoot: join(dir, 'cache'), key: 'k1', build, env: {} };
    await buildThroughCache({ ...job, target: join(dir, 'one') });
    const hit = await buildThroughCache({ ...job, target: join(dir, 'two') });
    expect(hit).toBe(true);
    expect(build).toHaveBeenCalledTimes(1);
    expect(readFileSync(join(dir, 'two', 'a.txt'), 'utf8')).toBe('alpha');
    expect(readFileSync(join(dir, 'two', 'sub', 'b.txt'), 'utf8')).toBe('beta');
    expect(existsSync(join(dir, 'two', MARKER))).toBe(false);
  });

  it('builds again for another key', async () => {
    const dir = temp();
    const build = counter();
    const job = { cacheRoot: join(dir, 'cache'), build, env: {} };
    await buildThroughCache({ ...job, key: 'k1', target: join(dir, 'one') });
    await buildThroughCache({ ...job, key: 'k2', target: join(dir, 'two') });
    expect(build).toHaveBeenCalledTimes(2);
    expect(readdirSync(join(dir, 'cache')).sort()).toEqual(['k1', 'k2']);
  });

  it('with NO_BUNDLE_CACHE=1 builds into the target and neither reads nor writes the cache', async () => {
    const dir = temp();
    const build = counter();
    const job = { cacheRoot: join(dir, 'cache'), key: 'k1', build };
    await buildThroughCache({ ...job, target: join(dir, 'one'), env: {} });
    const hit = await buildThroughCache({
      ...job,
      target: join(dir, 'two'),
      env: { NO_BUNDLE_CACHE: '1' },
    });
    expect(hit).toBe(false);
    expect(build).toHaveBeenCalledTimes(2);
    expect(build).toHaveBeenLastCalledWith(join(dir, 'two'));
    expect(readFileSync(join(dir, 'two', 'a.txt'), 'utf8')).toBe('alpha');
    expect(readdirSync(join(dir, 'cache'))).toEqual(['k1']);
  });

  it('with NO_BUNDLE_CACHE=1 does not create the cache folder', async () => {
    const dir = temp();
    await buildThroughCache({
      cacheRoot: join(dir, 'cache'),
      key: 'k1',
      target: join(dir, 'out'),
      build: counter(),
      env: { NO_BUNDLE_CACHE: '1' },
    });
    expect(existsSync(join(dir, 'cache'))).toBe(false);
  });

  it('rebuilds when an entry has no marker (a build that did not finish)', async () => {
    const dir = temp();
    const build = counter();
    mkdirSync(join(dir, 'cache', 'k1'), { recursive: true });
    writeFileSync(join(dir, 'cache', 'k1', 'a.txt'), 'half');
    const hit = await buildThroughCache({
      cacheRoot: join(dir, 'cache'),
      key: 'k1',
      target: join(dir, 'out'),
      build,
      env: {},
    });
    expect(hit).toBe(false);
    expect(build).toHaveBeenCalledTimes(1);
    expect(readFileSync(join(dir, 'out', 'a.txt'), 'utf8')).toBe('alpha');
    expect(readFileSync(join(dir, 'cache', 'k1', 'a.txt'), 'utf8')).toBe(
      'alpha',
    );
  });

  it.each([
    [
      'a file that was cut short',
      (entry: string) => writeFileSync(join(entry, 'sub', 'b.txt'), 'be'),
    ],
    ['a missing file', (entry: string) => rmSync(join(entry, 'a.txt'))],
    [
      'an added file',
      (entry: string) => writeFileSync(join(entry, 'extra.txt'), 'x'),
    ],
    [
      'an empty marker',
      (entry: string) => writeFileSync(join(entry, MARKER), ''),
    ],
  ])('rebuilds when an entry has %s', async (_name, damage) => {
    const dir = temp();
    const build = counter();
    const job = { cacheRoot: join(dir, 'cache'), key: 'k1', build, env: {} };
    await buildThroughCache({ ...job, target: join(dir, 'one') });
    damage(join(dir, 'cache', 'k1'));
    const hit = await buildThroughCache({ ...job, target: join(dir, 'two') });
    expect(hit).toBe(false);
    expect(build).toHaveBeenCalledTimes(2);
    expect(readFileSync(join(dir, 'two', 'sub', 'b.txt'), 'utf8')).toBe('beta');
    expect(existsSync(join(dir, 'two', 'extra.txt'))).toBe(false);
    // The repaired entry is served next time.
    const again = await buildThroughCache({
      ...job,
      target: join(dir, 'three'),
    });
    expect(again).toBe(true);
  });

  it('stores nothing when the build fails, and leaves no temporary folder', async () => {
    const dir = temp();
    const build = vi.fn((out: string) => {
      mkdirSync(out, { recursive: true });
      writeFileSync(join(out, 'a.txt'), 'half');
      throw new Error('build failed');
    });
    await expect(
      buildThroughCache({
        cacheRoot: join(dir, 'cache'),
        key: 'k1',
        target: join(dir, 'out'),
        build,
        env: {},
      }),
    ).rejects.toThrow('build failed');
    expect(readdirSync(join(dir, 'cache'))).toEqual([]);
    expect(existsSync(join(dir, 'out'))).toBe(false);
  });

  it('builds at the path the entry keeps, so a path the build writes into its output stays true', async () => {
    const dir = temp();
    const seen: string[] = [];
    await buildThroughCache({
      cacheRoot: join(dir, 'cache'),
      key: 'k1',
      target: join(dir, 'out'),
      build: (out) => {
        seen.push(out);
        mkdirSync(out, { recursive: true });
        writeFileSync(join(out, 'where.txt'), out);
      },
      env: {},
    });
    expect(seen).toEqual([join(dir, 'cache', 'k1')]);
    expect(readFileSync(join(dir, 'out', 'where.txt'), 'utf8')).toBe(seen[0]);
  });

  it('removes an empty folder the build wrote next to its output, and stores the entry', async () => {
    const dir = temp();
    const cache = join(dir, 'cache');
    await buildThroughCache({
      cacheRoot: cache,
      key: 'k1',
      target: join(dir, 'out'),
      build: (out) => {
        counter()(out);
        mkdirSync(`${out}-regions`);
      },
      env: {},
    });
    expect(readdirSync(cache)).toEqual(['k1']);
  });

  it('builds into the target, and stores nothing, when the build filled a folder next to its output', async () => {
    const dir = temp();
    const cache = join(dir, 'cache');
    const build = vi.fn((out: string) => {
      counter()(out);
      mkdirSync(`${out}-regions`);
      writeFileSync(join(`${out}-regions`, 'r.txt'), 'region');
    });
    const hit = await buildThroughCache({
      cacheRoot: cache,
      key: 'k1',
      target: join(dir, 'out'),
      build,
      env: {},
    });
    expect(hit).toBe(false);
    expect(build).toHaveBeenCalledTimes(2);
    expect(build).toHaveBeenLastCalledWith(join(dir, 'out'));
    expect(readFileSync(join(dir, 'out-regions', 'r.txt'), 'utf8')).toBe(
      'region',
    );
    expect(readdirSync(cache)).toEqual([]);
  });

  it('with no lock free (another run is building the key) builds into the target and leaves the cache alone', async () => {
    const dir = temp();
    const cache = join(dir, 'cache');
    mkdirSync(join(cache, 'k1.lock'), { recursive: true });
    mkdirSync(join(cache, 'k1'), { recursive: true });
    writeFileSync(join(cache, 'k1', 'a.txt'), 'in progress');
    const build = counter();
    const hit = await buildThroughCache({
      cacheRoot: cache,
      key: 'k1',
      target: join(dir, 'out'),
      build,
      env: {},
    });
    expect(hit).toBe(false);
    expect(build).toHaveBeenCalledTimes(1);
    expect(build).toHaveBeenCalledWith(join(dir, 'out'));
    expect(readFileSync(join(cache, 'k1', 'a.txt'), 'utf8')).toBe(
      'in progress',
    );
    expect(existsSync(join(cache, 'k1.lock'))).toBe(true);
  });

  it('takes over a lock that is older than a few minutes', async () => {
    const dir = temp();
    const cache = join(dir, 'cache');
    mkdirSync(join(cache, 'k1.lock'), { recursive: true });
    const old = new Date(Date.now() - 6 * 60_000);
    utimesSync(join(cache, 'k1.lock'), old, old);
    const hit = await buildThroughCache({
      cacheRoot: cache,
      key: 'k1',
      target: join(dir, 'out'),
      build: counter(),
      env: {},
    });
    expect(hit).toBe(false);
    expect(readdirSync(cache)).toEqual(['k1']);
  });

  it('keeps a lock younger than a few minutes', async () => {
    const dir = temp();
    const cache = join(dir, 'cache');
    mkdirSync(join(cache, 'k1.lock'), { recursive: true });
    const recent = new Date(Date.now() - 4 * 60_000);
    utimesSync(join(cache, 'k1.lock'), recent, recent);
    await buildThroughCache({
      cacheRoot: cache,
      key: 'k1',
      target: join(dir, 'out'),
      build: counter(),
      env: {},
    });
    expect(readdirSync(cache).sort()).toEqual(['k1.lock']);
  });

  it('holds the lock while it builds and releases it after, also after a failure', async () => {
    const dir = temp();
    const cache = join(dir, 'cache');
    let held = false;
    await buildThroughCache({
      cacheRoot: cache,
      key: 'k1',
      target: join(dir, 'out'),
      build: (out) => {
        held = existsSync(join(cache, 'k1.lock'));
        counter()(out);
      },
      env: {},
    });
    expect(held).toBe(true);
    expect(existsSync(join(cache, 'k1.lock'))).toBe(false);
    await expect(
      buildThroughCache({
        cacheRoot: cache,
        key: 'k2',
        target: join(dir, 'out2'),
        build: () => {
          throw new Error('x');
        },
        env: {},
      }),
    ).rejects.toThrow('x');
    expect(existsSync(join(cache, 'k2.lock'))).toBe(false);
  });

  it('serves an entry another run finished while this one waited for the lock', async () => {
    const dir = temp();
    const cache = join(dir, 'cache');
    const first = counter();
    // Two runs of the same key at once: one builds, the other builds into its target or is served the entry.
    const [one, two] = await Promise.all([
      buildThroughCache({
        cacheRoot: cache,
        key: 'k1',
        target: join(dir, 'one'),
        build: first,
        env: {},
      }),
      buildThroughCache({
        cacheRoot: cache,
        key: 'k1',
        target: join(dir, 'two'),
        build: first,
        env: {},
      }),
    ]);
    expect(one).toBe(false);
    expect(two).toBe(false);
    expect(readFileSync(join(dir, 'one', 'a.txt'), 'utf8')).toBe('alpha');
    expect(readFileSync(join(dir, 'two', 'a.txt'), 'utf8')).toBe('alpha');
    expect(readdirSync(cache)).toEqual(['k1']);
  });

  it('does not remove an old entry that has a lock, and ignores lock folders when it counts entries', async () => {
    const dir = temp();
    const cache = join(dir, 'cache');
    for (let index = 0; index < 8; index++) {
      const entry = join(cache, `old${index}`);
      mkdirSync(entry, { recursive: true });
      const when = new Date(Date.now() - (10 - index) * 60_000);
      utimesSync(entry, when, when);
    }
    mkdirSync(join(cache, 'old0.lock'));
    await buildThroughCache({
      cacheRoot: cache,
      key: 'new',
      target: join(dir, 'out'),
      build: counter(),
      env: {},
    });
    expect(readdirSync(cache).sort()).toEqual([
      'new',
      'old0',
      'old0.lock',
      'old3',
      'old4',
      'old5',
      'old6',
      'old7',
    ]);
  });

  it('keeps the six newest entries and the one just stored', async () => {
    const dir = temp();
    const cache = join(dir, 'cache');
    for (let index = 0; index < 8; index++) {
      const entry = join(cache, `old${index}`);
      mkdirSync(entry, { recursive: true });
      const when = new Date(Date.now() - (10 - index) * 60_000);
      utimesSync(entry, when, when);
    }
    await buildThroughCache({
      cacheRoot: cache,
      key: 'new',
      target: join(dir, 'out'),
      build: counter(),
      env: {},
    });
    expect(readdirSync(cache).sort()).toEqual([
      'new',
      'old3',
      'old4',
      'old5',
      'old6',
      'old7',
    ]);
  });
});
