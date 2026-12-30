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

    // It gives up on a push that does not end.
    await one.backup.stop();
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
