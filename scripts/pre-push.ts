// The unit tests of a push, run by .githooks/pre-push with git's lines on stdin. A failing test refuses the push. The run has
// a time limit, and so has the wait for another heavy run on this machine: when one passes, the push goes on and CI does the
// rest. See docs/development/ci-pipeline.md, section 10.
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { takeMachineLock } from './lib/machine-lock.ts';
import { isNoCommit, parsePushedRefs, testsOfPush } from './lib/push-tests.ts';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const RUN_MS = 2 * 60 * 1000;
const WAIT_MS = 4 * 60 * 1000;

function git(args: readonly string[]): string | undefined {
  const result = spawnSync('git', args, {
    cwd: ROOT,
    encoding: 'utf8',
    windowsHide: true,
  });
  return result.status === 0 ? result.stdout.trim() : undefined;
}

const filesBetween = (from: string): string[] =>
  (
    git([
      '-c',
      'core.quotePath=false',
      'diff',
      '--name-only',
      '--no-renames',
      from,
      'HEAD',
    ]) ?? ''
  )
    .split('\n')
    .filter((line) => line !== '');

/** The files this push brings: the branch's own, less those the remote branch already has. */
function changedFiles(remoteSha: string): string[] | undefined {
  const base = git(['merge-base', 'origin/main', 'HEAD']);
  if (base === undefined) return undefined;
  const own = filesBetween(base);
  if (
    isNoCommit(remoteSha) ||
    git(['cat-file', '-e', `${remoteSha}^{commit}`]) === undefined
  )
    return own;
  const pushed = new Set(filesBetween(remoteSha));
  return own.filter((file) => pushed.has(file));
}

type Outcome = 'passed' | 'failed' | 'out-of-time';

/** Ends a run with every process it started: they outlive their parent. */
function endTree(pid: number): void {
  if (process.platform === 'win32') {
    spawnSync('taskkill', ['/pid', String(pid), '/T', '/F'], {
      stdio: 'ignore',
    });
    return;
  }
  try {
    process.kill(-pid, 'SIGKILL');
  } catch {
    // It has ended.
  }
}

/** Runs Vitest until `deadline`. On Linux and macOS it leads a process group of its own, so that the group can be ended;
 *  Ctrl+C does not reach that group, so it is passed on. */
function vitest(args: readonly string[], deadline: number): Promise<Outcome> {
  return new Promise((resolve) => {
    const child = spawn(
      process.execPath,
      [join(ROOT, 'node_modules', 'vitest', 'vitest.mjs'), ...args],
      {
        cwd: ROOT,
        stdio: ['ignore', 'inherit', 'inherit'],
        detached: process.platform !== 'win32',
      },
    );
    const end = (): void => {
      if (child.pid !== undefined) endTree(child.pid);
    };
    const interrupted = (): void => {
      end();
      process.exit(130);
    };
    process.once('SIGINT', interrupted);
    process.once('SIGTERM', interrupted);
    process.once('SIGHUP', interrupted);
    const stopListening = (): void => {
      clearTimeout(timer);
      process.off('SIGINT', interrupted);
      process.off('SIGTERM', interrupted);
      process.off('SIGHUP', interrupted);
    };
    let late = false;
    const timer = setTimeout(
      () => {
        late = true;
        end();
      },
      Math.max(0, deadline - Date.now()),
    );
    child.once('error', () => {
      stopListening();
      resolve('failed');
    });
    child.once('close', (code) => {
      stopListening();
      resolve(late ? 'out-of-time' : code === 0 ? 'passed' : 'failed');
    });
  });
}

async function main(): Promise<number> {
  // Git sets GIT_DIR and others for a hook. A test that makes its own repository must not see them.
  for (const name of (git(['rev-parse', '--local-env-vars']) ?? '').split('\n'))
    delete process.env[name.trim()];

  const head = git(['rev-parse', 'HEAD']);
  const pushed = parsePushedRefs(readFileSync(0, 'utf8')).filter(
    ({ localSha }) => !isNoCommit(localSha),
  );
  const ref = pushed.find(({ localSha }) => localSha === head);
  if (ref === undefined) {
    // Nothing to say about a deleted branch.
    if (pushed.length > 0)
      console.log(
        'pre-push: the pushed commit is not checked out here; no test runs',
      );
    return 0;
  }
  const changed = changedFiles(ref.remoteSha);
  if (changed === undefined) {
    console.log('pre-push: no origin/main to compare with; no test runs');
    return 0;
  }
  const { related, server } = testsOfPush(changed, (file) =>
    existsSync(join(ROOT, file)),
  );
  if (related.length === 0) return 0;

  if (!existsSync(join(ROOT, 'node_modules', 'vitest'))) {
    console.error('pre-push: the packages are not installed; run npm ci');
    return 1;
  }
  if (git(['status', '--porcelain']) !== '')
    console.log(
      'pre-push: the tests see your uncommitted changes, which are not in the push',
    );
  const release = takeMachineLock({ what: 'a push', waitMs: WAIT_MS });
  if (release === undefined) {
    console.log(
      'pre-push: another run still uses this machine; the tests are left to CI',
    );
    return 0;
  }
  try {
    console.log(
      `pre-push: the unit tests of ${related.length} changed file(s)`,
    );
    const deadline = Date.now() + RUN_MS;
    const common = ['--bail=1', '--passWithNoTests', '--reporter=dot'];
    const runs = [
      ['related', '--run', ...common, '--project=!cms-server', ...related],
      ...(server.length > 0
        ? [['run', ...common, '--project=cms-server', ...server]]
        : []),
    ];
    for (const args of runs) {
      const outcome = await vitest(args, deadline);
      if (outcome === 'failed') {
        console.error(
          'pre-push: refused, a unit test fails. Fix it and push again.',
        );
        return 1;
      }
      if (outcome === 'out-of-time') {
        console.log(
          `pre-push: stopped after ${RUN_MS / 60_000} minutes with no failure; the rest is left to CI`,
        );
        return 0;
      }
    }
  } finally {
    release();
  }
  return 0;
}

process.exitCode = await main();
