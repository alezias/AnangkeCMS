// One build of one commit. It adds a detached worktree at the commit,
// runs preview-render-server's build.ts on the site folder of that worktree as a child process, writes the log to
// `.cms/<site>/logs/`, and removes the worktree again. A failed build leaves no bundle folder, and the old bundles
// are collected. The repo lock is held only while the worktree is added and removed, never during the build, so a
// save or a sync does not wait for the minutes a build takes.
import { spawn } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { redact } from '../git/exec.ts';
import type { RepoTx } from '../git/ops.ts';
import { type Logger, logger } from '../log.ts';
import type {
  BuildError,
  BuildFn,
  BuildJob,
  BuildResult,
} from './build-runner.ts';
import { collectBundles, removeBundle } from './bundles.ts';
import { childEnvironment } from './child-env.ts';
import { deleteAsServer, type SiteUser, siteCommand } from './site-user.ts';

/** The part of `Repo` that adds and removes worktrees. `Repo.locked` has this shape. */
export interface WorktreeLock {
  locked<T>(
    holder: string,
    work: (tx: Pick<RepoTx, 'worktreeAdd' | 'worktreePrune'>) => Promise<T>,
  ): Promise<T>;
}

/** How the child process ended, and what it printed (stdout and stderr, in the order they came). */
export interface BuildExit {
  readonly code: number | null;
  readonly signal: NodeJS.Signals | null;
  readonly output: string;
}

/**
 * The part of a child process the build uses. `exited` settles once, when the output is complete. `pid` is undefined
 * when the process could not be started.
 */
export interface BuildChild {
  readonly pid: number | undefined;
  readonly exited: Promise<BuildExit>;
  kill(signal: NodeJS.Signals): void;
}

/** A program and its arguments, as the spawn seam takes them. */
export interface Command {
  readonly command: string;
  readonly args: readonly string[];
}

export type SpawnBuild = (
  command: string,
  args: readonly string[],
  options: { readonly cwd: string; readonly env: NodeJS.ProcessEnv },
) => BuildChild;

export interface BuildCommitOptions {
  readonly repo: WorktreeLock;
  /** The `.cms` folder. Bundles go in `<cmsDir>/<site>/bundles`, logs in `<cmsDir>/<site>/logs`. */
  readonly cmsDir: string;
  readonly site: string;
  /** The site folder inside the repo (`siteDir`). */
  readonly siteDir: string;
  /** The preview site config, as an absolute path. build.ts takes it as its first argument. */
  readonly siteConfig: string;
  /** Path of preview-render-server's build.ts. Default: the sibling workspace folder. */
  readonly buildScript?: string;
  readonly spawn?: SpawnBuild;
  /** The variables the build may inherit are picked from this. Default: process.env. */
  readonly parentEnv?: NodeJS.ProcessEnv;
  /** How long one build may run, in ms. Default 10 minutes. */
  readonly timeoutMs?: number;
  /** The platform the tree kill is for. Default: process.platform. */
  readonly platform?: NodeJS.Platform;
  /** Sends SIGKILL to a process group, by the group id (POSIX). Default: `signalProcessGroup`. */
  readonly signalGroup?: (pgid: number) => void;
  /**
   * The bundle ids that collection must keep: the one the node serves and the last good one. Read
   * after each build. Default: none.
   */
  readonly keptBundles?: () => ReadonlySet<string>;
  /**
   * The packages the site folder's package.json names and no node_modules holds. Given where packages arrive with a
   * deploy (hosted mode): a failed build then names them. Default: the failed build says nothing about packages.
   */
  readonly missingPackages?: (
    worktree: string,
    siteDir: string,
  ) => Promise<readonly string[]>;
  /**
   * What to tell about a site whose packages were installed from another lockfile than the commit's, or undefined when
   * they were not. Asked after a failed build only: a difference alone is no error. Default: nothing is told.
   */
  readonly packageChange?: (
    worktree: string,
    siteDir: string,
  ) => Promise<string | undefined>;
  /** The user a build runs as. Default: the server's. */
  readonly siteUser?: SiteUser | undefined;
  /** The process of the preview node, which runs as the same user and is left alone when a build ends. */
  readonly nodePid?: () => number | undefined;
  readonly log?: Logger;
}

const DEFAULT_BUILD_SCRIPT = path.resolve(
  import.meta.dirname,
  '../../../preview-render-server/src/build.ts',
);
const DEFAULT_TIMEOUT_MS = 10 * 60_000;
// Astro writes colour codes even into a pipe. They are removed before the output is read.
// biome-ignore lint/suspicious/noControlCharactersInRegex: the escape character starts a colour code
const COLOUR_CODE = /\u001b\[[0-9;]*m/g;
// A location in the output: `path:line:col`, after an optional `[plugin ...]` tag. The message may follow on the same line.
const LOCATION = /^(?:\[[^\]]*\]\s*)?(.+?):\d+:\d+(?::\s*(.*))?$/;
// The line Astro prints when a page fails to render: `Caught error rendering /blog/page/2: <the error>`. Its address is kept
// only when it is a URL path of at most PAGE_CHARACTERS characters, made of letters, marks and digits of any script and the
// URL characters (spaces and control characters are not among them); any other address is dropped, never cut.
const RENDER_FAILURE = /\bCaught error rendering (\S+):(?:\s|$)/;
const PAGE_PATH =
  /^\/(?:[\p{L}\p{M}\p{N}\-._~!$&'()*+,;=/]|%[0-9A-Fa-f]{2})*$/u;
const PAGE_CHARACTERS = 200;

/** The result of the child, before it becomes a `BuildResult`. */
interface Outcome {
  readonly ok: boolean;
  readonly output: string;
  readonly firstError: BuildError | null;
  /** As in `BuildResult`. */
  readonly interrupted?: boolean;
}

/** The function that runs one build, plus `stop`, which kills the build in flight. */
export type Builder = BuildFn & { stop(): Promise<void> };

/** Makes the function that runs one build. The builds it runs are not concurrent: the build runner queues them. */
export function createBuilder(options: BuildCommitOptions): Builder {
  const { repo, cmsDir, site, siteDir, siteConfig } = options;
  const siteRoot = path.join(cmsDir, site);
  const bundlesDir = path.join(siteRoot, 'bundles');
  const logsDir = path.join(siteRoot, 'logs');
  const buildScript = options.buildScript ?? DEFAULT_BUILD_SCRIPT;
  // The folder above `src`, where the tree-kill command runs. The build itself runs in the site's folder.
  const cwd = path.resolve(path.dirname(buildScript), '..');
  const spawnBuild = options.spawn ?? defaultSpawn;
  const parentEnv = options.parentEnv ?? process.env;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const platform = options.platform ?? process.platform;
  const signalGroup = options.signalGroup ?? signalProcessGroup;
  const keptBundles = options.keptBundles ?? (() => new Set<string>());
  const { siteUser } = options;
  const nodePid = options.nodePid ?? (() => undefined);
  const deleteFolder = siteUser?.deleteFolder ?? deleteAsServer;
  const log = options.log ?? logger;

  // The build child that is running now, or undefined. Set once it is spawned, cleared once it has exited.
  let running: BuildChild | undefined;
  // Set by stop(). A build that has not spawned its child yet (its worktree is still being added) starts no child.
  let stopping = false;

  // Kills the whole process tree of a build that ran over: `taskkill /T` on Windows, the process group elsewhere
  // (defaultSpawn starts each build as a group leader). On Windows the build is killed only after taskkill has
  // finished: `taskkill /T` lists the children, and a build killed first could leave them unlisted. The build itself
  // is killed last, so a tree kill that fails still ends the build.
  async function killBuild(child: BuildChild): Promise<void> {
    if (child.pid !== undefined) {
      const kill = treeKillCommand(child.pid, platform);
      if (kill === undefined) signalGroup(child.pid);
      else
        await spawnBuild(kill.command, kill.args, {
          cwd,
          env: childEnvironment(parentEnv, 'build'),
        }).exited;
    }
    child.kill('SIGKILL');
    // One that left the group can hold the build's output open, and the build would never be seen to end.
    await stopLeftovers();
  }

  // Stops what a build started and left behind, before the server reads or deletes what the build wrote. Only another
  // user's processes can be told from the server's own.
  async function stopLeftovers(): Promise<void> {
    if (siteUser === undefined || (await siteUser.stopLeftovers(nodePid)))
      return;
    log.warn('Some processes that a build left could not be stopped');
  }

  // Kills the build in flight, if there is one, through killBuild, as a timeout does. Resolves once the kill is sent.
  async function stop(): Promise<void> {
    stopping = true;
    if (running !== undefined) await killBuild(running);
  }

  // The error of a failed build. When the site's packages have changed since they were installed, that comes first: it is
  // the likely cause, and the editor shows the first line. Read while the worktree that names the packages is there.
  async function explained(
    worktree: string,
    error: BuildError,
  ): Promise<BuildError> {
    const change = await options.packageChange?.(worktree, siteDir);
    if (change !== undefined) log.warn(change);
    await reportMissingPackages(worktree);
    return change === undefined
      ? error
      : {
          file: null,
          message: `${change}\n${error.file === null ? '' : `${error.file}: `}${error.message}`,
        };
  }

  // Says which of the site's packages are absent.
  async function reportMissingPackages(worktree: string): Promise<void> {
    const packages = (await options.missingPackages?.(worktree, siteDir)) ?? [];
    if (packages.length === 0) return;
    log.warn(
      "The build failed, and packages that the site's package.json names are not installed. Deploy again, so that the image installs them",
      { packages: [...packages] },
    );
  }

  // Runs build.ts on the site folder of `worktree`, and reads its first error from the output.
  async function runChild(worktree: string, job: BuildJob): Promise<Outcome> {
    if (stopping) {
      return failure('', {
        file: null,
        message: 'The build was stopped before it started',
      });
    }
    const siteFolder = path.join(worktree, siteDir);
    const args = [
      buildScript,
      siteConfig,
      '--root',
      siteFolder,
      '--out',
      path.join(bundlesDir, job.bundleId),
      '--bundle-id',
      job.bundleId,
    ];
    // The build runs in the site's folder: a site's own config reads files by a relative path (AstroWind reads
    // `src/config.yaml` that way), as it does under `astro build` run from that folder.
    const call = siteCommand(siteUser, process.execPath, args);
    const child = spawnBuild(call.command, call.args, {
      cwd: siteFolder,
      env: childEnvironment(parentEnv, 'build'),
    });
    running = child;
    let timer: NodeJS.Timeout | undefined;
    const expired = new Promise<'timeout'>((resolve) => {
      timer = setTimeout(resolve, timeoutMs, 'timeout');
    });
    const first = await Promise.race([child.exited, expired]);
    clearTimeout(timer);
    if (first === 'timeout') await killBuild(child);
    const exit = await child.exited;
    running = undefined;
    await stopLeftovers();
    if (first === 'timeout') {
      return interrupted(
        failure(exit.output, {
          file: null,
          message: `The build did not finish within ${timeoutMs} ms`,
        }),
      );
    }
    if (exit.code === 0)
      return { ok: true, output: exit.output, firstError: null };
    const error = firstErrorOf(exit.output, siteFolder) ?? {
      file: null,
      message: errorLineOf(exit.output) ?? exitMessage(exit),
    };
    // A build that stop() killed failed for no fault of the site.
    const failed = failure(
      exit.output,
      stopping ? error : await explained(worktree, error),
    );
    // No exit code: a signal, or a child that could not be started. Above 128: killed, as when memory runs out.
    return exit.code === null || exit.code > 128 ? interrupted(failed) : failed;
  }

  // Adds the worktree of `commit` under the lock, runs `work` in it, and removes it even when `work` throws.
  async function inWorktree<T>(
    commit: string,
    bundleId: string,
    work: (worktree: string) => Promise<T>,
  ): Promise<T> {
    const holder = `build ${bundleId}`;
    const name = `build-${bundleId}`;
    const worktree = await repo.locked(holder, (tx) =>
      tx.worktreeAdd(commit, name),
    );
    try {
      await siteUser?.lendFolder(worktree);
      return await work(worktree);
    } finally {
      await removeWorktree(holder, name, worktree);
    }
  }

  // The folder is deleted without git: the site's code could write in it, and git would take its config, and a command
  // with it, from where the `.git` file there points. Then git forgets the worktree, under the lock. A record that
  // stays is pruned after the next build or at the next start.
  async function removeWorktree(
    holder: string,
    name: string,
    folder: string,
  ): Promise<void> {
    try {
      await deleteFolder(folder);
      await repo.locked(holder, (tx) => tx.worktreePrune());
    } catch (error: unknown) {
      log.warn('Could not remove the build worktree', {
        worktree: name,
        error: messageOf(error),
      });
    }
  }

  // What stays is removed after a later build or at the next start. The site's own build error must still be reported.
  async function removeFailedBundle(bundleId: string): Promise<void> {
    try {
      await removeBundle(bundlesDir, bundleId, deleteFolder);
    } catch (error: unknown) {
      log.warn('Could not remove the bundle of the failed build', {
        bundleId,
        error: messageOf(error),
      });
    }
  }

  // The site's user can make nothing beside the other bundles, so both folders of a build are there before it.
  async function makeBundleFolders(dir: string): Promise<void> {
    for (const folder of [dir, `${dir}-regions`])
      await siteUser?.makeFolder(folder);
  }

  async function build(job: BuildJob): Promise<BuildResult> {
    const { commit, bundleId } = job;
    const dir = path.join(bundlesDir, bundleId);
    log.info('Build started', { bundleId, commit });
    await mkdir(bundlesDir, { recursive: true, mode: 0o755 });
    // A failure before or around the child (the folders, the worktree, the spawn) is a failed build with its message.
    const outcome = await makeBundleFolders(dir)
      .then(() =>
        inWorktree(commit, bundleId, (worktree) => runChild(worktree, job)),
      )
      .catch(
        (error: unknown): Outcome =>
          interrupted(
            failure(messageOf(error), {
              file: null,
              message: messageOf(error),
            }),
          ),
      );
    if (!outcome.ok) await removeFailedBundle(bundleId);
    await mkdir(logsDir, { recursive: true, mode: 0o700 });
    await writeFile(path.join(logsDir, `${bundleId}.log`), logOf(job, outcome));
    try {
      await collectBundles(bundlesDir, keptBundles(), { log, deleteFolder });
    } catch (error: unknown) {
      log.warn('Could not collect the old bundles', {
        bundleId,
        error: messageOf(error),
      });
    }
    log.info('Build finished', {
      bundleId,
      commit,
      ok: outcome.ok,
      // The reason, so the console says why without opening the build log.
      ...(outcome.ok ? {} : { error: describeError(outcome.firstError) }),
    });
    return {
      bundleId,
      dir,
      ok: outcome.ok,
      firstError: outcome.firstError,
      ...(outcome.interrupted ? { interrupted: true } : {}),
    };
  }

  return Object.assign(build, { stop });
}

/**
 * The command that kills the whole tree of `pid` on Windows: `taskkill /PID <pid> /T /F`. Undefined on the other
 * platforms, where the process group is signalled instead.
 */
export function treeKillCommand(
  pid: number,
  platform: NodeJS.Platform,
): Command | undefined {
  return platform === 'win32'
    ? { command: 'taskkill', args: ['/PID', String(pid), '/T', '/F'] }
    : undefined;
}

/**
 * Sends SIGKILL to the process group `pgid`. The build's pid is its group id, because defaultSpawn starts it as a
 * group leader, so everything the build started dies with it. A group that has already ended is not an error.
 */
export function signalProcessGroup(pgid: number): void {
  try {
    process.kill(-pgid, 'SIGKILL');
  } catch {
    // The group ended on its own between the timeout and this call.
  }
}

function failure(output: string, firstError: BuildError): Outcome {
  const page = pageOf(output);
  return {
    ok: false,
    output,
    firstError: page === undefined ? firstError : { ...firstError, page },
  };
}

function interrupted(outcome: Outcome): Outcome {
  return { ...outcome, interrupted: true };
}

// The address of the first page that Astro's log names as failing, or undefined when it names none or the address is not a
// plain URL path. Only the address is read: the error after it, and anything else on the line, is left out.
function pageOf(output: string): string | undefined {
  for (const line of cleanLines(output)) {
    const found = RENDER_FAILURE.exec(line);
    if (found === null) continue;
    const [, address = ''] = found;
    return address.length <= PAGE_CHARACTERS && PAGE_PATH.test(address)
      ? address
      : undefined;
  }
  return undefined;
}

// The output without colour codes, as its non-empty trimmed lines.
function cleanLines(output: string): string[] {
  return output
    .replace(COLOUR_CODE, '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line !== '');
}

// The first error that names a file inside the site folder: the file, relative to the site folder with `/`,
// and the message from the same line or the next line. Undefined when no such location is printed.
function firstErrorOf(
  output: string,
  siteFolder: string,
): BuildError | undefined {
  const root = siteFolder.replaceAll('\\', '/').replace(/\/+$/, '');
  const lines = cleanLines(output);
  for (const [index, line] of lines.entries()) {
    const found = LOCATION.exec(line);
    if (found === null) continue;
    const [, location = '', sameLine = ''] = found;
    const file = location.replaceAll('\\', '/');
    if (!file.startsWith(`${root}/`)) continue;
    return {
      file: file.slice(root.length + 1),
      message:
        sameLine.trim() || (lines[index + 1] ?? `The build failed in ${file}`),
    };
  }
  return undefined;
}

// A thrown error as the runtime prints it: `Error: message`, `TypeError: message` or `Error [CODE]: message`.
const THROWN_ERROR = /^[A-Za-z]*Error(?: \[[A-Za-z0-9_]+\])?: /;

// A stack line, `at …` with a `file:line:column` or `<anonymous>` in it: the error ends before it, indented or not. A line
// of a message that starts with "at" (`at least 1 image`) is not one.
const STACK_LINE = /^at .*(?::\d+:\d+|<anonymous>)/;

// What a build error keeps of the output: a site's own check can print a long list under its error.
const ERROR_LINES = 10;
const ERROR_CHARACTERS = 1000;

// The index of the first stack line after a thrown error's head, when no other thrown error comes before it; -1 otherwise.
// A runtime prints its message, then the stack: the message can be a list with unindented lines and blank lines in it.
function stackLineAfter(lines: readonly string[], head: number): number {
  for (let index = head + 1; index < lines.length; index += 1) {
    const line = (lines[index] ?? '').trim();
    if (STACK_LINE.test(line)) return index;
    if (THROWN_ERROR.test(line)) return -1;
  }
  return -1;
}

// The reason a build printed, for a build that failed without a located error: a thrown error first, because it carries
// the cause (`documents.json not written: ...`) and a line like `An unhandled error occurred` only says that something
// failed. Otherwise the first line that mentions an error. A thrown error followed by a stack line keeps every line up to
// that stack line, blank lines left out. Otherwise the lines that belong to the head come with it: the indented ones, up
// to a blank line or the next unindented line. The text is redacted, then cut.
function errorLineOf(output: string): string | undefined {
  const lines = output.replace(COLOUR_CODE, '').split(/\r?\n/);
  const thrown = lines.findIndex((line) => THROWN_ERROR.test(line.trim()));
  const head =
    thrown === -1 ? lines.findIndex((line) => /\berror\b/i.test(line)) : thrown;
  if (head === -1) return undefined;
  const block = [(lines[head] ?? '').trim()];
  const stack = thrown === head ? stackLineAfter(lines, head) : -1;
  if (stack !== -1) {
    for (const line of lines.slice(head + 1, stack))
      if (line.trim() !== '') block.push(line.trim());
    return cutOf(redact(block.join('\n')));
  }
  // One line more than the kept ones is read, so that a cut is seen.
  for (const line of lines.slice(head + 1, head + 1 + ERROR_LINES)) {
    if (line.trim() === '' || STACK_LINE.test(line.trim())) break;
    if (!/^\s/.test(line)) break;
    block.push(line.trim());
  }
  return cutOf(redact(block.join('\n')));
}

// The text cut to ERROR_LINES lines and ERROR_CHARACTERS characters, with "…" at the end where it is cut. Redacted before
// this, so a cut cannot leave the start of a secret.
function cutOf(text: string): string {
  const lines = text.split('\n');
  const characters = [...lines.slice(0, ERROR_LINES).join('\n')];
  if (lines.length <= ERROR_LINES && characters.length <= ERROR_CHARACTERS)
    return text;
  return `${characters.slice(0, ERROR_CHARACTERS - 1).join('')}…`;
}

function exitMessage({ code, signal }: BuildExit): string {
  return `The build exited (code ${code ?? 'none'}, signal ${signal ?? 'none'})`;
}

// The log file: what was built, the result, and the output as the child printed it.
function logOf({ commit, bundleId }: BuildJob, outcome: Outcome): string {
  return `commit ${commit}\nbundle ${bundleId}\nresult ${outcome.ok ? 'ok' : 'failed'}\n\n${outcome.output}`;
}

function describeError(error: BuildError | null): string {
  if (error === null) return 'The build failed';
  // The log's line is one line: a multi-line error is named by its first line.
  const message = error.message.split('\n', 1)[0] ?? '';
  return error.file === null ? message : `${error.file}: ${message}`;
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * The real child: stdin is closed, and stdout and stderr are kept together in the order they arrive. On POSIX the
 * child leads its own process group, which is what `signalProcessGroup` signals.
 */
export function defaultSpawn(
  command: string,
  args: readonly string[],
  options: { readonly cwd: string; readonly env: NodeJS.ProcessEnv },
): BuildChild {
  const proc = spawn(command, args, {
    cwd: options.cwd,
    env: options.env,
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
    detached: process.platform !== 'win32',
  });
  let output = '';
  const collect = (chunk: string): void => {
    output += chunk;
  };
  proc.stdout.setEncoding('utf8').on('data', collect);
  proc.stderr.setEncoding('utf8').on('data', collect);
  const exited = new Promise<BuildExit>((resolve) => {
    proc.once('error', (error) =>
      resolve({
        code: null,
        signal: null,
        output: `${output}${error.message}\n`,
      }),
    );
    proc.once('close', (code, signal) => resolve({ code, signal, output }));
  });
  return {
    pid: proc.pid,
    exited,
    kill: (signal) => {
      proc.kill(signal);
    },
  };
}
