// The backup of the saved work, with real git and a local bare remote: what a start does with the backup the
// remote holds, and what the running server pushes after each call that held the repo lock.
import { cp, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { git, makeTestRoot, removeTestRoot } from '../../test/helpers/git.ts';
import { saveRepoIn } from '../../test/helpers/repo.ts';
import { AUTHOR } from '../../test/helpers/save-context.ts';
import type { CmsConfig } from '../config/schema.ts';
import { type BackupOptions, createBackup } from './backup.ts';
import { openGitCredential, withCredential } from './credential.ts';
import { type ExecFn, realExec } from './exec.ts';
import type { Clock } from './mutex.ts';
import { openRepo, type Repo } from './ops.ts';
import { ensureRepo, type RepoState } from './repo.ts';

// Each test makes a remote and one or more clones, and runs a few saves and pushes.
vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const REF = 'refs/cms/demo/work';
const WAIT = { timeout: 30_000, interval: 50 };

const roots: string[] = [];
const installs: Install[] = [];
afterEach(async () => {
  await Promise.all(installs.splice(0).map((one) => one.backup.stop()));
  await Promise.all(roots.splice(0).map((root) => removeTestRoot(root)));
});

interface Site {
  readonly root: string;
  readonly config: CmsConfig;
  readonly cmsDir: string;
}

/** A new remote. The data folder of the installs is `<root>/data`, which starts empty. */
async function newSite(): Promise<Site> {
  const root = await makeTestRoot();
  roots.push(root);
  const { config } = await saveRepoIn(root);
  return { root, config, cmsDir: join(root, 'data') };
}

function recordingLog() {
  return { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
}

/** The retry timers, run by hand. `delays` keeps every delay asked for. */
function handClock() {
  const delays: number[] = [];
  let pending: (() => void) | undefined;
  const clock: Clock = {
    setTimeout: (callback, ms) => {
      delays.push(ms);
      pending = callback;
      return callback;
    },
    clearTimeout: () => {
      pending = undefined;
    },
  };
  return {
    clock,
    delays,
    fire: () => {
      const callback = pending;
      pending = undefined;
      callback?.();
    },
  };
}

interface Install {
  readonly state: RepoState;
  readonly repo: Repo;
  readonly backup: ReturnType<typeof createBackup>;
  readonly log: ReturnType<typeof recordingLog>;
}

/** A hosted start on the site's data folder, with its backup running. */
async function install(
  site: Site,
  options: Partial<BackupOptions> = {},
): Promise<Install> {
  const log = recordingLog();
  const { config, cmsDir } = site;
  const state = await ensureRepo({ config, cmsDir, log, backup: true });
  const backup = createBackup({
    repoDir: state.repoDir,
    site: config.site,
    remote: config.remote,
    found: state.backup ?? { tip: null, keep: null },
    log,
    ...options,
  });
  const repo = backup.over(openRepo({ config, cmsDir, state }));
  const made = { state, repo, backup, log };
  installs.push(made);
  backup.start();
  return made;
}

/** One save: `text` in a file of the site, committed on cms/work under the repo lock. */
async function save(one: Install, text: string): Promise<string> {
  const sha = await one.repo.locked('save', async (tx) => {
    await writeFile(join(one.state.siteFolder, 'saved.txt'), `${text}\n`);
    return tx.commitSave(['saved.txt'], `cms: ${text}`, AUTHOR);
  });
  return sha as string;
}

/** A save by a server that stops before it backs anything up. */
async function saveUnbacked(site: Site, text: string): Promise<string> {
  const { config, cmsDir } = site;
  const state = await ensureRepo({ config, cmsDir, log: recordingLog() });
  const repo = openRepo({ config, cmsDir, state });
  await writeFile(join(state.siteFolder, 'saved.txt'), `${text}\n`);
  const sha = await repo.locked('save', (tx) =>
    tx.commitSave(['saved.txt'], `cms: ${text}`, AUTHOR),
  );
  return sha as string;
}

const tipOf = async (cwd: string, ref: string): Promise<string> =>
  (await git(cwd, ['rev-parse', '--verify', ref])).trim();

const backupOf = (site: Site): Promise<string> =>
  tipOf(site.config.remote, REF);

/** Every ref of the backup on the remote, as `name sha` lines. */
const backupRefs = async (site: Site): Promise<string[]> =>
  (
    await git(site.config.remote, [
      'for-each-ref',
      '--format=%(refname) %(objectname)',
      'refs/cms',
    ])
  )
    .split('\n')
    .filter((line) => line !== '');

/** Waits until the remote's backup is `sha` and the status says so. */
async function backedUp(one: Install, site: Site, sha: string): Promise<void> {
  await vi.waitFor(async () => {
    expect(await backupOf(site)).toBe(sha);
    expect(one.backup.status().state).toBe('ok');
  }, WAIT);
}

const savedText = (one: Install): Promise<string> =>
  readFile(join(one.state.siteFolder, 'saved.txt'), 'utf8');

async function stopped(one: Install): Promise<void> {
  await one.backup.stop();
}

/** A copy of the data folder now, and a way to put it back, as a restored snapshot of a disk is. */
async function snapshot(site: Site): Promise<() => Promise<void>> {
  const copy = join(site.root, 'snapshot');
  await cp(site.cmsDir, copy, { recursive: true });
  return async () => {
    await rm(site.cmsDir, { recursive: true, force: true, maxRetries: 10 });
    await cp(copy, site.cmsDir, { recursive: true });
  };
}

/** The remote refuses each push of a ref that matches the shell pattern `pattern`, until the returned call. */
async function refuse(
  site: Site,
  pattern: string,
): Promise<() => Promise<void>> {
  const { remote } = site.config;
  const hook = join(remote, 'hooks', 'pre-receive');
  await git(remote, ['config', 'core.hooksPath', join(remote, 'hooks')]);
  await writeFile(
    hook,
    `#!/bin/sh\nwhile read old new ref; do\n  case "$ref" in ${pattern}) exit 1;; esac\ndone\n`,
    { mode: 0o755 },
  );
  return () => rm(hook);
}

const isPush = (args: readonly string[]): boolean => args.includes('push');

describe('a start and the backup on the remote', () => {
  it('starts from the branch of the site when there is no backup, and backs that up', async () => {
    const site = await newSite();
    const one = await install(site);

    const main = await tipOf(site.config.remote, 'main');
    await backedUp(one, site, main);
    expect(await tipOf(one.state.repoDir, 'cms/work')).toBe(main);
  });

  it('gets the saved work back after the data folder is lost, and says so', async () => {
    const site = await newSite();
    const first = await install(site);
    const saved = await save(first, 'first');
    await backedUp(first, site, saved);
    await stopped(first);
    await rm(site.cmsDir, { recursive: true, force: true, maxRetries: 10 });

    const second = await install(site);

    expect(await tipOf(second.state.repoDir, 'cms/work')).toBe(saved);
    expect(await savedText(second)).toBe('first\n');
    expect(second.log.info).toHaveBeenCalledWith(
      'Restored the saved work from the backup on the remote',
      { commit: saved },
    );
    await backedUp(second, site, saved);
  });

  it('backs up the saves of a clone when the remote has no backup', async () => {
    const site = await newSite();
    const saved = await saveUnbacked(site, 'first');

    const one = await install(site);

    await backedUp(one, site, saved);
    expect(await savedText(one)).toBe('first\n');
  });

  it('keeps the clone when it already has the commit of the backup, and backs up what is newer', async () => {
    const site = await newSite();
    const first = await install(site);
    await backedUp(first, site, await save(first, 'first'));
    await stopped(first);
    const newer = await saveUnbacked(site, 'second');

    const second = await install(site);

    await backedUp(second, site, newer);
    expect(await savedText(second)).toBe('second\n');
    expect(await backupRefs(site)).toEqual([`${REF} ${newer}`]);
    expect(second.log.error).not.toHaveBeenCalled();
  });

  it('keeps the clone when the commit of the backup is one that cms/work left behind', async () => {
    const site = await newSite();
    const first = await install(site);
    await backedUp(first, site, await save(first, 'first'));
    await stopped(first);
    // As a re-apply moves cms/work: the backed up commit is now only a former tip of it.
    const { repoDir } = first.state;
    await git(repoDir, ['update-ref', '-d', 'refs/cms-pushed/work']);
    await git(repoDir, ['reset', '--hard', 'HEAD~1']);
    const rewritten = await saveUnbacked(site, 'rewritten');

    const second = await install(site);

    await backedUp(second, site, rewritten);
    expect(await backupRefs(site)).toEqual([`${REF} ${rewritten}`]);
  });

  it('takes the backup when the data folder is older and all its saves were backed up', async () => {
    const site = await newSite();
    const first = await install(site);
    const old = await save(first, 'first');
    await backedUp(first, site, old);
    const restore = await snapshot(site);
    const newer = await save(first, 'second');
    await backedUp(first, site, newer);
    await stopped(first);
    await restore();

    const second = await install(site);

    expect(await tipOf(second.state.repoDir, 'cms/work')).toBe(newer);
    expect(await savedText(second)).toBe('second\n');
    expect(second.log.warn).toHaveBeenCalledWith(
      'The data folder is older than the backup on the remote, so the saved work was taken from the backup',
      { commit: newer, replaced: old },
    );
    await backedUp(second, site, newer);
    expect(await backupRefs(site)).toEqual([`${REF} ${newer}`]);
  });

  it('takes the backup when saves the older folder never pushed are in it', async () => {
    const site = await newSite();
    const first = await install(site);
    await backedUp(first, site, await save(first, 'first'));
    await stopped(first);
    const old = await saveUnbacked(site, 'second');
    const restore = await snapshot(site);
    const later = await install(site);
    const newer = await save(later, 'third');
    await backedUp(later, site, newer);
    await stopped(later);
    await restore();

    const second = await install(site);

    expect(await tipOf(second.state.repoDir, 'cms/work')).toBe(newer);
    expect(await savedText(second)).toBe('third\n');
    expect(second.log.warn).toHaveBeenCalledWith(
      'The data folder is older than the backup on the remote, so the saved work was taken from the backup',
      { commit: newer, replaced: old },
    );
    await backedUp(second, site, newer);
    expect(await backupRefs(site)).toEqual([`${REF} ${newer}`]);
  });

  it('drops nobody: an older folder with saves never backed up keeps the backup under its own ref, then backs up its own', async () => {
    const site = await newSite();
    const first = await install(site);
    await backedUp(first, site, await save(first, 'first'));
    const restore = await snapshot(site);
    const theirs = await save(first, 'theirs');
    await backedUp(first, site, theirs);
    await stopped(first);
    await restore();
    const ours = await saveUnbacked(site, 'ours');

    const second = await install(site);

    await backedUp(second, site, ours);
    expect(await backupRefs(site)).toEqual([
      `refs/cms/demo/kept-${theirs.slice(0, 12)} ${theirs}`,
      `${REF} ${ours}`,
    ]);
    expect(await savedText(second)).toBe('ours\n');
    expect(second.log.error).toHaveBeenCalledWith(
      expect.stringContaining('kept under its own ref'),
      { backup: theirs, saved: ours },
    );
  });

  it('does not back up over work it could not keep first', async () => {
    const site = await newSite();
    const first = await install(site);
    await backedUp(first, site, await save(first, 'first'));
    const restore = await snapshot(site);
    const theirs = await save(first, 'theirs');
    await backedUp(first, site, theirs);
    await stopped(first);
    await restore();
    const ours = await saveUnbacked(site, 'ours');
    const allow = await refuse(site, 'refs/cms/demo/kept-*');
    const hand = handClock();

    const second = await install(site, { clock: hand.clock });
    await vi.waitFor(
      () => expect(second.backup.status().state).toBe('failed'),
      WAIT,
    );
    expect(await backupRefs(site)).toEqual([`${REF} ${theirs}`]);

    await allow();
    hand.fire();
    await backedUp(second, site, ours);
    expect(await backupRefs(site)).toHaveLength(2);
  });

  it('fetches and notes nothing of a backup on a start that does not back up', async () => {
    const site = await newSite();
    const first = await install(site);
    await backedUp(first, site, await save(first, 'first'));
    await stopped(first);
    const local: Site = { ...site, cmsDir: join(site.root, 'local') };

    const state = await ensureRepo({
      config: local.config,
      cmsDir: local.cmsDir,
      log: recordingLog(),
    });

    expect(state.backup).toBeUndefined();
    expect(await git(state.repoDir, ['for-each-ref', 'refs/cms-backup'])).toBe(
      '',
    );
    expect(await tipOf(state.repoDir, 'cms/work')).toBe(
      await tipOf(site.config.remote, 'main'),
    );
  });
});

describe('the pushes of a running server', () => {
  it('does not fail or hold a save the remote refuses to back up, and recovers when the remote does', async () => {
    const site = await newSite();
    const hand = handClock();
    let time = 0;
    const one = await install(site, {
      clock: hand.clock,
      now: () => new Date(++time * 1000),
    });
    await backedUp(one, site, await tipOf(site.config.remote, 'main'));
    const before = await backupOf(site);
    const allow = await refuse(site, 'refs/cms/*');

    const saved = await save(one, 'first');
    await vi.waitFor(
      () => expect(one.backup.status().state).toBe('failed'),
      WAIT,
    );
    const { since } = one.backup.status();
    expect(await backupOf(site)).toBe(before);
    // 30 s, doubling to 5 min.
    for (let count = 1; count <= 6; count += 1) {
      await vi.waitFor(() => expect(hand.delays).toHaveLength(count), WAIT);
      hand.fire();
    }
    await vi.waitFor(() => expect(hand.delays).toHaveLength(7), WAIT);
    expect(hand.delays).toEqual([
      30_000, 60_000, 120_000, 240_000, 300_000, 300_000, 300_000,
    ]);
    expect(one.backup.status()).toEqual({ state: 'failed', since });
    expect(one.log.warn).toHaveBeenCalledWith(
      'The saved work could not be backed up to the remote',
      { ref: REF, error: expect.stringContaining('push') },
    );

    await allow();
    hand.fire();
    await backedUp(one, site, saved);
  });

  it('tries again at once after the next save', async () => {
    const site = await newSite();
    const hand = handClock();
    const one = await install(site, { clock: hand.clock });
    await backedUp(one, site, await tipOf(site.config.remote, 'main'));
    const allow = await refuse(site, 'refs/cms/*');
    await save(one, 'first');
    await vi.waitFor(
      () => expect(one.backup.status().state).toBe('failed'),
      WAIT,
    );
    await allow();

    await backedUp(one, site, await save(one, 'second'));
  });

  it('pushes one at a time, and once more for a save during a slow push', async () => {
    const site = await newSite();
    let release: () => void = () => undefined;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    let pushes = 0;
    let running = 0;
    let most = 0;
    let slow = false;
    const exec: ExecFn = async (file, args, options) => {
      if (!isPush(args)) return realExec(file, args, options);
      pushes += 1;
      running += 1;
      most = Math.max(most, running);
      try {
        if (slow) {
          slow = false;
          await held;
        }
        return await realExec(file, args, options);
      } finally {
        running -= 1;
      }
    };
    const one = await install(site, { exec });
    await backedUp(one, site, await tipOf(site.config.remote, 'main'));
    pushes = 0;
    slow = true;

    await save(one, 'first');
    await vi.waitFor(() => expect(pushes).toBe(1), WAIT);
    // The saves end while the push is held.
    await save(one, 'second');
    const last = await save(one, 'third');
    expect(one.backup.status().state).toBe('pending');
    release();

    await backedUp(one, site, last);
    expect([pushes, most]).toEqual([2, 1]);
  });

  it('stops for good when another writer has moved the backup, and leaves it as it is', async () => {
    const site = await newSite();
    const hand = handClock();
    const one = await install(site, { clock: hand.clock });
    await backedUp(one, site, await save(one, 'first'));
    const other = await tipOf(site.config.remote, 'main');
    await git(site.config.remote, ['update-ref', REF, other]);

    await save(one, 'second');
    await vi.waitFor(
      () => expect(one.backup.status().state).toBe('failed'),
      WAIT,
    );
    await save(one, 'third');
    await stopped(one);

    expect(await backupOf(site)).toBe(other);
    expect(hand.delays).toEqual([]);
    expect(one.log.error).toHaveBeenCalledWith(
      expect.stringContaining('Another writer moved the backup'),
      { ref: REF },
    );
  });

  it('makes the backup again when its ref is gone from the remote', async () => {
    const site = await newSite();
    const hand = handClock();
    const one = await install(site, { clock: hand.clock });
    await backedUp(one, site, await save(one, 'first'));
    await git(site.config.remote, ['update-ref', '-d', REF]);

    await backedUp(one, site, await save(one, 'second'));

    expect(hand.delays).toEqual([]);
    expect(one.log.error).not.toHaveBeenCalled();
    expect(one.log.warn).toHaveBeenCalledWith(
      'The backup of the saved work was gone from the remote, so it is made again',
      { ref: REF },
    );
  });

  it('knows its own push that landed with the answer lost', async () => {
    const site = await newSite();
    const hand = handClock();
    let lose = false;
    const exec: ExecFn = async (file, args, options) => {
      const result = await realExec(file, args, options);
      if (lose && isPush(args)) {
        lose = false;
        throw Object.assign(new Error('lost'), { killed: true });
      }
      return result;
    };
    const one = await install(site, { exec, clock: hand.clock });
    await backedUp(one, site, await tipOf(site.config.remote, 'main'));
    lose = true;
    await save(one, 'first');
    await vi.waitFor(
      () => expect(one.backup.status().state).toBe('failed'),
      WAIT,
    );

    await backedUp(one, site, await save(one, 'second'));
    expect(one.log.error).not.toHaveBeenCalled();
  });

  it.each([
    { push: 'landed with the answer lost', lands: true },
    { push: 'never landed', lands: false },
  ])(
    'leaves the backup at the tip of cms/work when work is back there after a push that $push',
    async ({ lands }) => {
      const site = await newSite();
      const hand = handClock();
      let fail = false;
      let pushes = 0;
      const exec: ExecFn = async (file, args, options) => {
        if (!isPush(args)) return realExec(file, args, options);
        pushes += 1;
        if (!fail) return realExec(file, args, options);
        fail = false;
        if (lands) await realExec(file, args, options);
        throw Object.assign(new Error('lost'), { killed: true });
      };
      const one = await install(site, { exec, clock: hand.clock });
      const before = await save(one, 'first');
      await backedUp(one, site, before);
      fail = true;
      const undone = await save(one, 'second');
      await vi.waitFor(
        () => expect(one.backup.status().state).toBe('failed'),
        WAIT,
      );
      expect(await backupOf(site)).toBe(lands ? undone : before);
      pushes = 0;

      // As a publish puts cms/work back on its base.
      await one.repo.locked('publish', (tx) => tx.resetWork(before));
      await backedUp(one, site, before);
      const settled = pushes;
      // With nothing left unanswered, a later call pushes nothing.
      await one.repo.locked('build head', async () => undefined);
      await stopped(one);

      expect(pushes).toBe(settled);
      expect(one.log.error).not.toHaveBeenCalled();
    },
  );

  it('waits at stop for a running push, up to a limit', async () => {
    const site = await newSite();
    let release: () => void = () => undefined;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    let hold = false;
    let pushing = false;
    const exec: ExecFn = async (file, args, options) => {
      if (hold && isPush(args)) {
        pushing = true;
        await held;
      }
      return realExec(file, args, options);
    };
    const one = await install(site, { exec, stopWaitMs: 200 });
    await backedUp(one, site, await tipOf(site.config.remote, 'main'));
    hold = true;
    const saved = await save(one, 'first');
    await vi.waitFor(() => expect(pushing).toBe(true), WAIT);

    // It gives up on a push that does not end, and says so.
    expect(await one.backup.stop()).toBe(false);
    expect(await backupOf(site)).not.toBe(saved);

    release();
    await vi.waitFor(
      async () => expect(await backupOf(site)).toBe(saved),
      WAIT,
    );
  });

  it('keeps the credential and a sign-in in an address out of its log', async () => {
    const site = await newSite();
    const token = 'made-up-token-0123456789';
    const credential = openGitCredential({
      kind: 'token',
      token,
      url: new URL('https://git.example.test/site.git'),
    });
    const refused: ExecFn = async (file, args, options) => {
      if (!isPush(args)) return realExec(file, args, options);
      throw Object.assign(new Error(`refused ${token}`), {
        code: 128,
        stderr: `fatal: https://user:${token}@git.example.test refused ${token}`,
      });
    };
    const one = await install(site, {
      exec: withCredential(refused, credential),
      clock: handClock().clock,
    });

    await vi.waitFor(
      () => expect(one.backup.status().state).toBe('failed'),
      WAIT,
    );

    expect(one.log.warn).toHaveBeenCalled();
    expect(JSON.stringify(one.log.warn.mock.calls)).not.toContain(token);
  });
});

// The tip and the lease as a test sets them, with no repository: every call of git answers at once, unless a test
// holds the pushes, so what the backup does after a call is over once the microtasks are.
const A = 'a'.repeat(40);
const B = 'b'.repeat(40);
const C = 'c'.repeat(40);
const OTHER = 'd'.repeat(40);

type Command = 'rev-parse' | 'push' | 'ls-remote' | 'update-ref';

function scriptedGit() {
  const refs = { tip: A, remote: null as string | null };
  const calls: string[][] = [];
  const failing = new Map<Command, string>();
  const waiting: (() => void)[] = [];
  let holding = false;
  const exec: ExecFn = async (_file, given) => {
    const args = given.slice(2);
    const command = args[0] as Command;
    calls.push(args);
    if (command === 'push' && holding)
      await new Promise<void>((resolve) => waiting.push(resolve));
    const stderr = failing.get(command);
    const fail = (text: string) =>
      Object.assign(new Error('git failed'), { code: 1, stderr: text });
    if (stderr !== undefined) throw fail(stderr);
    let stdout = '';
    if (command === 'rev-parse') stdout = `${refs.tip}\n`;
    if (command === 'ls-remote' && refs.remote !== null)
      stdout = `${refs.remote}\t${REF}\n`;
    const lease = args.find((arg) => arg.startsWith('--force-with-lease='));
    if (lease !== undefined) {
      const sha = (args.at(-1) as string).split(':')[0] as string;
      const expected = lease.slice(lease.indexOf(':') + 1) || null;
      if (refs.remote !== sha && refs.remote !== expected)
        throw fail('! [rejected] (stale info)');
      refs.remote = sha;
    }
    return { stdout, stderr: '' };
  };
  return {
    refs,
    calls,
    failing,
    exec,
    pushes: () => calls.filter(([command]) => command === 'push'),
    hold: () => {
      holding = true;
    },
    /** Lets the oldest held push go on. The later ones stay held. */
    release: () => waiting.shift()?.(),
    free: () => {
      holding = false;
      for (const resolve of waiting.splice(0)) resolve();
    },
  };
}

/** The retry timers: which wait, and which were cancelled. */
function countingClock() {
  const waiting = new Map<number, () => void>();
  const delays: number[] = [];
  const cancelled: unknown[] = [];
  const clock: Clock = {
    setTimeout: (callback, ms) => {
      delays.push(ms);
      waiting.set(delays.length, callback);
      return delays.length;
    },
    clearTimeout: (handle) => {
      cancelled.push(handle);
      waiting.delete(handle as number);
    },
  };
  return { clock, delays, cancelled, waiting };
}

const settle = () => new Promise<void>((resolve) => setImmediate(resolve));

const at = (second: number) => new Date(second * 1000).toISOString();

function scripted(options: Partial<BackupOptions> = {}) {
  const script = scriptedGit();
  const timers = countingClock();
  const log = recordingLog();
  let second = 0;
  const backup = createBackup({
    repoDir: 'repo',
    site: 'demo',
    remote: 'https://github.com/example/site.git',
    found: { tip: null, keep: null },
    log,
    exec: script.exec,
    clock: timers.clock,
    now: () => new Date(++second * 1000),
    ...options,
  });
  const repo = backup.over({
    locked: (_holder: string, work: (tx: never) => Promise<unknown>) =>
      work(undefined as never),
  } as unknown as Repo);
  /** A call that held the repo lock, after which `cms/work` is at `tip`. */
  const call = async (tip: string = script.refs.tip) => {
    await repo.locked('save', async () => {
      script.refs.tip = tip;
    });
    await settle();
  };
  const start = async () => {
    backup.start();
    await settle();
  };
  return { ...script, backup, repo, log, timers, call, start };
}

describe('the running backup', () => {
  it('does nothing before it starts, and is pending from the beginning', async () => {
    const one = scripted();

    await one.call();

    expect(one.calls).toEqual([]);
    expect(one.backup.status()).toEqual({ state: 'pending', since: at(1) });
  });

  it('pushes the tip under the lease, notes it, and says since when it is ok', async () => {
    const one = scripted();

    await one.start();

    expect(one.calls).toEqual([
      ['rev-parse', '--verify', 'refs/heads/cms/work'],
      ['push', `--force-with-lease=${REF}:`, 'origin', `${A}:${REF}`],
      ['update-ref', 'refs/cms-pushed/work', A],
    ]);
    expect(one.backup.status()).toEqual({ state: 'ok', since: at(2) });
    // Nothing moved, so a later call pushes nothing and the state keeps its time.
    await one.call();
    expect(one.pushes()).toHaveLength(1);
    expect(one.backup.status()).toEqual({ state: 'ok', since: at(2) });
  });

  it('is pending while a new tip is pushed, and pushes once more for the changes made meanwhile', async () => {
    const one = scripted();
    await one.start();
    one.hold();

    await one.call(B);
    expect(one.backup.status()).toEqual({ state: 'pending', since: at(3) });
    await one.call(C);
    await one.call(OTHER);
    one.release();
    await settle();

    // The first push has landed and the next one runs: the backup is not up to date yet.
    expect(one.backup.status()).toEqual({ state: 'pending', since: at(3) });
    one.free();
    await settle();
    expect(one.refs.remote).toBe(OTHER);
    expect(one.pushes()).toHaveLength(3);
    expect(one.backup.status()).toEqual({ state: 'ok', since: at(4) });
    // The run is over, so the next change is pushed at once.
    await one.call(B);
    expect(one.refs.remote).toBe(B);
  });

  it('cancels the waiting retry when a call brings a new attempt', async () => {
    const one = scripted();
    one.failing.set('push', 'fatal: no network');
    await one.start();
    expect([...one.timers.waiting.keys()]).toEqual([1]);
    expect(one.timers.cancelled).toEqual([]);
    one.failing.clear();

    await one.call(B);

    expect(one.timers.cancelled).toEqual([1]);
    expect(one.timers.waiting.size).toBe(0);
    expect(one.refs.remote).toBe(B);
  });

  it('waits 30 s again after a push that landed', async () => {
    const one = scripted();
    one.failing.set('push', 'fatal: no network');
    await one.start();
    await one.call();
    one.failing.clear();
    await one.call();
    one.failing.set('push', 'fatal: no network');

    await one.call(B);

    expect(one.timers.delays).toEqual([30_000, 60_000, 30_000]);
  });

  it('logs why a push failed, with the variable of a refused sign-in', async () => {
    const one = scripted({ signIn: 'GIT_TOKEN' });
    one.failing.set('push', 'fatal: Authentication failed');

    await one.start();

    expect(one.log.warn.mock.calls).toEqual([
      [
        'The saved work could not be backed up to the remote',
        {
          ref: REF,
          error:
            'Git could not sign in to https://github.com/example/site.git. Check GIT_TOKEN.',
        },
      ],
    ]);
    expect(one.backup.status()).toEqual({ state: 'failed', since: at(2) });
  });

  it('is ok when only the note of the pushed commit fails, and logs that', async () => {
    const one = scripted();
    one.failing.set('update-ref', 'fatal: cannot lock ref');

    await one.start();

    expect(one.backup.status().state).toBe('ok');
    expect(one.timers.delays).toEqual([]);
    expect(one.log.warn.mock.calls).toEqual([
      [
        'The backed up commit could not be noted in the clone',
        { error: expect.stringContaining('cannot lock ref') },
      ],
    ]);
  });

  it('keeps the other backup once, under a ref of its own, and says which', async () => {
    const one = scripted({ found: { tip: OTHER, keep: OTHER } });
    one.refs.remote = OTHER;
    const kept = `refs/cms/demo/kept-${'d'.repeat(12)}`;

    await one.start();
    await one.call(B);

    expect(one.pushes()).toEqual([
      ['push', 'origin', `${OTHER}:${kept}`],
      ['push', `--force-with-lease=${REF}:${OTHER}`, 'origin', `${A}:${REF}`],
      ['push', `--force-with-lease=${REF}:${A}`, 'origin', `${B}:${REF}`],
    ]);
    expect(one.log.warn.mock.calls).toEqual([
      [
        'Kept the earlier backup of the saved work under its own ref',
        { ref: kept },
      ],
    ]);
  });

  it.each([
    {
      remote: 'cannot be asked',
      arrange: (one: ReturnType<typeof scripted>) => {
        one.failing.set('push', '! [rejected] (stale info)');
        one.failing.set('ls-remote', 'fatal: no network');
      },
    },
    {
      remote: 'still holds what was backed up',
      arrange: (one: ReturnType<typeof scripted>) => {
        one.failing.set('push', '! [rejected] (stale info)');
      },
    },
  ])(
    'tries a refused lease again when the remote $remote',
    async ({ arrange }) => {
      const one = scripted();
      await one.start();
      arrange(one);

      await one.call(B);

      expect(one.backup.status().state).toBe('failed');
      expect(one.timers.delays).toEqual([30_000]);
      expect(one.log.error).not.toHaveBeenCalled();
      one.failing.clear();
      await one.call();
      expect(one.refs.remote).toBe(B);
    },
  );

  it('pushes no more once another writer moved the backup, also not for a change made meanwhile', async () => {
    const one = scripted();
    await one.start();
    one.refs.remote = OTHER;
    one.hold();
    await one.call(B);
    await one.call(C);
    one.free();
    await settle();
    const before = one.calls.length;

    await one.call(C);

    expect(one.calls).toHaveLength(before);
    expect(one.pushes()).toHaveLength(2);
    expect(one.refs.remote).toBe(OTHER);
    expect(one.backup.status().state).toBe('failed');
    expect(one.log.warn).not.toHaveBeenCalled();
    expect(one.log.error).toHaveBeenCalledTimes(1);
  });
});

describe('the stop of the backup', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  /** A stop that has been asked for, whether it has ended, and whether the backup had drained. */
  function stopping(backup: ReturnType<typeof createBackup>) {
    const stop: { ended: boolean; drained?: boolean } = { ended: false };
    void backup.stop().then((drained) => {
      stop.ended = true;
      stop.drained = drained;
    });
    return stop;
  }

  it('cancels the waiting retry, and no later call pushes', async () => {
    const one = scripted();
    one.failing.set('push', 'fatal: no network');
    await one.start();
    one.failing.clear();

    await one.backup.stop();
    await one.call(B);

    expect(one.timers.cancelled).toEqual([1]);
    expect(one.timers.waiting.size).toBe(0);
    expect(one.pushes()).toHaveLength(1);
  });

  it('waits for a running push, and leaves no timer of its own', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const one = scripted();
    one.hold();
    await one.start();

    const stop = stopping(one.backup);
    await settle();
    expect(stop.ended).toBe(false);
    one.free();
    await settle();

    expect(stop).toEqual({ ended: true, drained: true });
    expect(one.refs.remote).toBe(A);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('gives up on a running push after its limit, and sets no retry when that push then fails', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const one = scripted({ stopWaitMs: 1_000 });
    one.hold();
    await one.start();

    const stop = stopping(one.backup);
    await vi.advanceTimersByTimeAsync(999);
    expect(stop.ended).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(stop).toEqual({ ended: true, drained: false });

    one.failing.set('push', 'fatal: no network');
    one.free();
    await settle();
    expect(one.backup.status().state).toBe('failed');
    expect(one.timers.delays).toEqual([]);
  });
});
