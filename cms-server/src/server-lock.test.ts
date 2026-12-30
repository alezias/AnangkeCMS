import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { chmod, mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { hostname } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { makeTestRoot, removeTestRoot } from '../test/helpers/git.ts';
import { lockServer, type ServerLock } from './server-lock.ts';

const roots: string[] = [];
const held: ServerLock[] = [];

afterEach(async () => {
  for (const lock of held.splice(0)) lock.release();
  await Promise.all(roots.splice(0).map((root) => removeTestRoot(root)));
});

/** A data folder that is not there yet. */
async function newFolder(): Promise<string> {
  const root = await makeTestRoot();
  roots.push(root);
  return join(root, '.cms', 'demo');
}

async function take(
  folder: string,
  options?: Parameters<typeof lockServer>[1],
): Promise<ServerLock> {
  const lock = await lockServer(folder, options);
  held.push(lock);
  return lock;
}

const noPause = (): Promise<void> => Promise.resolve();

function refusal(folder: string, holder: string): string {
  return `Another CMS server uses ${folder}${holder}. Only one server may use a data folder: stop the other one, then start this one again.`;
}

async function failureOf(folder: string): Promise<string> {
  return take(folder, { waitMs: 0 }).then(
    () => 'locked',
    (error: unknown) => (error as Error).message,
  );
}

describe('lockServer', () => {
  it('makes the folder and says in lock.json who holds it', async () => {
    const folder = await newFolder();
    const before = Date.now();
    await take(folder);
    const holder = JSON.parse(
      await readFile(join(folder, 'lock.json'), 'utf8'),
    ) as { startedAt: string; host: string };
    expect(holder).toEqual({ startedAt: holder.startedAt, host: hostname() });
    expect(Date.parse(holder.startedAt)).toBeGreaterThanOrEqual(before);
    expect(Date.parse(holder.startedAt)).toBeLessThanOrEqual(Date.now());
  });

  // Whoever can read lock.db can hold up a start with a lock of its own.
  it.skipIf(process.platform === 'win32')(
    'keeps lock.db to its own user, also one from an earlier version',
    async () => {
      const folder = await newFolder();
      const file = join(folder, 'lock.db');
      const modeOf = async () => (await stat(file)).mode & 0o777;
      const first = await take(folder);
      expect(await modeOf()).toBe(0o600);
      first.release();
      await chmod(file, 0o644);
      await take(folder);
      expect(await modeOf()).toBe(0o600);
    },
  );

  it('gives the lock to the next one once it is released, and a second release does nothing', async () => {
    const folder = await newFolder();
    const first = await take(folder);
    first.release();
    first.release();
    await take(folder, { waitMs: 0 });
  });

  it('refuses a held folder after 10 seconds of tries, naming the holder', async () => {
    const folder = await newFolder();
    await take(folder);
    const { startedAt } = JSON.parse(
      await readFile(join(folder, 'lock.json'), 'utf8'),
    ) as { startedAt: string };
    const pause = vi.fn((_ms: number) => noPause());
    await expect(take(folder, { pause })).rejects.toThrow(
      new Error(
        refusal(folder, `: it started at ${startedAt} on host ${hostname()}`),
      ),
    );
    expect(pause.mock.calls).toEqual(Array.from({ length: 50 }, () => [200]));
  });

  it('gets the lock when the holder stops while it waits', async () => {
    const folder = await newFolder();
    const first = await take(folder);
    const pause = vi.fn(async () => first.release());
    await take(folder, { pause });
    expect(pause).toHaveBeenCalledTimes(1);
  });

  it('pauses for real by default', async () => {
    const folder = await newFolder();
    const first = await take(folder);
    const timer = setTimeout(() => first.release(), 300);
    try {
      await take(folder);
    } finally {
      clearTimeout(timer);
    }
  });

  const TIME = '2026-01-02T03:04:05.006Z';
  it.each([
    ['text that is not JSON', 'not json', ''],
    ['null', 'null', ''],
    ['a number', '5', ''],
    ['no start time', '{"host":"a"}', ''],
    ['a start time that is a number', '{"startedAt":5}', ''],
    ['a start time that is no time', '{"startedAt":"soon"}', ''],
    ['another form of time', '{"startedAt":"2026-01-02"}', ''],
    ['no host', `{"startedAt":"${TIME}"}`, `: it started at ${TIME}`],
    [
      'a host that is no string',
      `{"startedAt":"${TIME}","host":7}`,
      `: it started at ${TIME}`,
    ],
    [
      'a host with other text',
      `{"startedAt":"${TIME}","host":"a b"}`,
      `: it started at ${TIME}`,
    ],
    [
      'a host of 256 characters',
      `{"startedAt":"${TIME}","host":"${'h'.repeat(256)}"}`,
      `: it started at ${TIME}`,
    ],
    [
      'a host name',
      `{"startedAt":"${TIME}","host":"web-1.local"}`,
      `: it started at ${TIME} on host web-1.local`,
    ],
  ])('names what it can of a holder: %s', async (_name, text, holder) => {
    const folder = await newFolder();
    await take(folder);
    await writeFile(join(folder, 'lock.json'), text);
    expect(await failureOf(folder)).toBe(refusal(folder, holder));
  });

  it('refuses without a name when there is no lock.json', async () => {
    const folder = await newFolder();
    await take(folder);
    await rm(join(folder, 'lock.json'));
    expect(await failureOf(folder)).toBe(refusal(folder, ''));
  });

  it('fails at once on a lock.db that is no database', async () => {
    const folder = await newFolder();
    await mkdir(folder, { recursive: true });
    await writeFile(join(folder, 'lock.db'), 'not a database '.repeat(100));
    const pause = vi.fn(noPause);
    await expect(take(folder, { pause })).rejects.toThrow(
      'file is not a database',
    );
    expect(pause).not.toHaveBeenCalled();
  });

  it('frees the lock when lock.json cannot be written', async () => {
    const folder = await newFolder();
    await mkdir(join(folder, 'lock.json'), { recursive: true });
    await expect(take(folder)).rejects.toMatchObject({ code: 'EISDIR' });
    await rm(join(folder, 'lock.json'), { recursive: true });
    await take(folder, { waitMs: 0 });
  });

  it('refuses a second process, and gives it the lock once the first is killed', async () => {
    const folder = await newFolder();
    const module = new URL('./server-lock.ts', import.meta.url).href;
    const holder = spawn(
      process.execPath,
      [
        '--expose-gc',
        '--input-type=module',
        '--eval',
        // Nothing keeps the answer, and memory is collected: the lock must stay held all the same.
        `const { lockServer } = await import(${JSON.stringify(module)});
         await lockServer(${JSON.stringify(folder)});
         for (let pass = 0; pass < 3; pass++) {
           gc();
           await new Promise((done) => setImmediate(done));
         }
         process.stdout.write('held');
         setInterval(() => {}, 1000);`,
      ],
      { stdio: ['ignore', 'pipe', 'inherit'] },
    );
    const exited = once(holder, 'exit');
    try {
      const said = await Promise.race([
        once(holder.stdout, 'data').then(([data]) => String(data)),
        exited.then(() => 'the holder ended'),
      ]);
      expect(said).toBe('held');
      expect(await failureOf(folder)).toMatch(/: it started at \S+Z on host /);

      holder.kill('SIGKILL');
      await exited;
      await take(folder);
    } finally {
      holder.kill('SIGKILL');
      await exited;
    }
  }, 30_000);
});
