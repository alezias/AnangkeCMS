// The second user of the container image. The site's code (each build and the preview node) runs as that user, so it
// cannot read the server's environment, its key file or its secrets, nor write the clone. It gets only the folders of
// its own build, and what it left there is deleted as that user, so a link it planted never makes the server delete
// something of its own. Outside the image there is no such user, and the site's code runs as the server's.
import { spawn } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import {
  chmod,
  chown,
  lstat,
  mkdir,
  readdir,
  rm,
  rmdir,
} from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import {
  asUser,
  type Command,
  canSwitchUser,
  readProcessStatus,
  withoutAbilities,
} from '../abilities.ts';
import type { Env } from '../config/secrets.ts';
import { errorCode } from '../fs/atomic.ts';

/** Deletes a folder or a file with all it holds. A missing one is not an error. */
export type DeleteFolder = (folder: string) => Promise<void>;

/** Deletes as the server's own user. */
export const deleteAsServer: DeleteFolder = (folder) =>
  rm(folder, { recursive: true, force: true });

export interface SiteUser {
  /** `command`, run as this user with no abilities. */
  command(command: string, args: readonly string[]): Command;
  /** Closes the server's own files in `siteDir` to this user, and lets it pass to the clone and the bundles in it. */
  closeState(dataDir: string, siteDir: string): Promise<void>;
  /** Makes an empty folder that this user can write in. The folder above it stays the server's. */
  makeFolder(folder: string): Promise<void>;
  /** Lets this user write in `folder` and in all it holds. None of its processes may have had the folder before. */
  lendFolder(folder: string): Promise<void>;
  /** Deletes a folder: as this user when it could write there, then the empty folder as the server. */
  deleteFolder: DeleteFolder;
  /**
   * Stops every process of this user, except those in the session of the preview node, which `nodePid` names at each
   * look. False when some would not end.
   */
  stopLeftovers(nodePid: () => number | undefined): Promise<boolean>;
}

/** The variable of the image that names the user. */
const VARIABLE = 'CMS_SITE_USER';
const FIND = '/usr/bin/find';
const LOOKS = 40;
const LOOK_MS = 50;
// The files and folders in `.cms/<site>/` that hold a secret or the server's own state.
const CLOSED_FILES = [
  'secrets.json',
  'auth.db',
  'auth.db-journal',
  'lock.db',
  'lock.db-journal',
  'lock.json',
  'state.json',
  'media.json',
];
const CLOSED_FOLDERS = ['staging', 'logs'];

interface Ids {
  readonly uid: number;
  readonly gid: number;
}

/** What a start found of the second user. */
export interface SiteUserFound {
  /** Undefined when the site's code runs as the server's user. */
  readonly user: SiteUser | undefined;
  /** True when the system names a second user, also an empty name, but the server cannot use it. */
  readonly refused: boolean;
}

/**
 * The command that starts the site's code: as `user`, or as the server's own user when there is none. It never has the
 * abilities of the server, with which it could become root. `status` is the `/proc` status of the server.
 */
export function siteCommand(
  user: SiteUser | undefined,
  command: string,
  args: readonly string[],
  status: string = readProcessStatus(),
): Command {
  return (
    user?.command(command, args) ?? withoutAbilities({ command, args }, status)
  );
}

interface FoundProcess {
  readonly pid: number;
  readonly session: number;
}

/** What the second user needs of the system, so that a test can stand in for it. */
export interface SiteUserSystem {
  /** `/proc/self/status` of this process. */
  status(): string;
  /** The text of the user list. */
  passwd(): string;
  /** Starts a command in a session of its own. `ended` resolves when it has ended, whatever its exit code. */
  run(call: Command): { pid: number | undefined; ended: Promise<void> };
  /** The processes of a user that still run. */
  processes(uid: number): FoundProcess[];
  kill(pid: number): void;
  sleep(ms: number): Promise<unknown>;
}

/** The system the server runs on. */
export const realSystem: SiteUserSystem = {
  status: () => readProcessStatus(),
  passwd: () => readFileSync('/etc/passwd', 'utf8'),
  run,
  processes: (uid) => processesOf(uid),
  kill,
  sleep: (ms) => sleep(ms),
};

/** The second user, when the image names one and left this process the abilities to switch to it. */
export function openSiteUser(
  env: Env,
  system: SiteUserSystem = realSystem,
): SiteUserFound {
  const name = env[VARIABLE];
  if (name === undefined) return { user: undefined, refused: false };
  // An empty name turns the second user of the image off.
  if (name === '' || !canSwitchUser(system.status()))
    return { user: undefined, refused: true };
  const ids = idsOf(name, system.passwd());
  // As root the site's code would get the server's abilities back, and as the server's user it is no second user.
  if (ids.uid === 0 || ids.uid === process.getuid?.())
    throw new Error(`${VARIABLE} must not name root or the server's own user`);
  return { user: createSiteUser(name, ids, system), refused: false };
}

function idsOf(name: string, passwd: string): Ids {
  for (const line of passwd.split('\n')) {
    const [user, , uid, gid] = line.split(':');
    if (user === name) return { uid: Number(uid), gid: Number(gid) };
  }
  throw new Error(`${VARIABLE} names a user that this system does not have`);
}

function createSiteUser(
  name: string,
  { uid, gid }: Ids,
  system: SiteUserSystem,
): SiteUser {
  // The sessions of the deletes that run now: they are this user's processes, but not the site's.
  const deletes = new Set<number | undefined>();

  // Runs a program as this user. What it did is seen in the folder.
  async function runAsSite(
    command: string,
    args: readonly string[],
  ): Promise<void> {
    const { pid, ended } = system.run(asUser(name, { command, args }));
    deletes.add(pid);
    try {
      await ended;
    } finally {
      deletes.delete(pid);
    }
  }

  async function lend(target: string): Promise<void> {
    const info = await lstat(target);
    // A link has no rights of its own, and what it points to is not lent.
    if (info.isSymbolicLink()) return;
    if (info.isDirectory())
      for (const entry of await readdir(target))
        await lend(path.join(target, entry));
    await chown(target, info.uid, gid);
    await chmod(
      target,
      info.isDirectory() ? 0o775 : (info.mode & 0o777) | 0o060,
    );
  }

  // Last, so a folder that belongs to the group is one that was lent as a whole.
  async function handOver(folder: string): Promise<void> {
    await chown(folder, (await lstat(folder)).uid, gid);
    await chmod(folder, 0o770);
  }

  return {
    command: (command, args) => asUser(name, { command, args }),
    async closeState(dataDir, siteDir) {
      for (const folder of new Set([dataDir, path.dirname(siteDir), siteDir]))
        await chmod(folder, (await lstat(folder)).mode | 0o011);
      const closed = [
        ...CLOSED_FILES.map((file) => [file, 0o600] as const),
        ...CLOSED_FOLDERS.map((folder) => [folder, 0o700] as const),
      ];
      for (const [entry, mode] of closed)
        await chmod(path.join(siteDir, entry), mode).catch((error: unknown) => {
          if (errorCode(error) !== 'ENOENT') throw error;
        });
    },
    async makeFolder(folder) {
      await mkdir(folder, { mode: 0o700 });
      await handOver(folder);
    },
    async lendFolder(folder) {
      // Closed while its parts are lent one by one.
      await chmod(folder, 0o700);
      for (const entry of await readdir(folder))
        await lend(path.join(folder, entry));
      await handOver(folder);
    },
    async deleteFolder(folder) {
      let info: Awaited<ReturnType<typeof lstat>>;
      try {
        info = await lstat(folder);
      } catch (error: unknown) {
        if (errorCode(error) === 'ENOENT') return;
        throw error;
      }
      // Never lent, so no other user could write in it.
      if (info.gid !== gid) return deleteAsServer(folder);
      // The site may have closed a folder of its own, to its own user too.
      await runAsSite(FIND, [
        ...[folder, '-mindepth', '1', '-type', 'd'],
        ...[
          '!',
          '-perm',
          '-700',
          '-exec',
          '/usr/bin/chmod',
          'u+rwx',
          '{}',
          ';',
        ],
      ]);
      await runAsSite(FIND, [folder, '-mindepth', '1', '-delete']);
      await rmdir(folder);
    },
    async stopLeftovers(nodePid) {
      for (let look = 0; look < LOOKS; look += 1) {
        // Read and killed in one turn, so no node that starts meanwhile is taken for a leftover.
        const left = system
          .processes(uid)
          .filter(
            ({ session }) => session !== nodePid() && !deletes.has(session),
          );
        if (left.length === 0) return true;
        for (const { pid } of left) system.kill(pid);
        await system.sleep(LOOK_MS);
      }
      return false;
    },
  };
}

function run({ command, args }: Command): ReturnType<SiteUserSystem['run']> {
  const child = spawn(command, args, {
    cwd: '/',
    env: {},
    stdio: 'ignore',
    detached: true,
  });
  const ended = new Promise<void>((resolve, reject) => {
    child.once('error', reject);
    child.once('close', () => resolve());
  });
  return { pid: child.pid, ended };
}

function kill(pid: number): void {
  try {
    process.kill(pid, 'SIGKILL');
  } catch {
    // It ended by itself.
  }
}

/** The processes of a user that still run, by the files in `proc`. One that ends while it is read is left out. */
export function processesOf(uid: number, proc = '/proc'): FoundProcess[] {
  const ofUser = new RegExp(`^Uid:\\s+${uid}\\s`, 'm');
  return readdirSync(proc).flatMap((name) => {
    if (!/^\d+$/.test(name)) return [];
    try {
      const status = readFileSync(path.join(proc, name, 'status'), 'utf8');
      if (!ofUser.test(status)) return [];
      const stat = readFileSync(path.join(proc, name, 'stat'), 'utf8');
      return sessionOf(stat, Number(name));
    } catch {
      return [];
    }
  });
}

/** The session of a process by its `/proc/<pid>/stat`, or none for one that has ended and waits to be reaped. */
export function sessionOf(stat: string, pid: number): FoundProcess[] {
  // The name of the program, in brackets, can hold spaces and brackets of its own.
  const [state, , , session] = stat.slice(stat.lastIndexOf(')') + 2).split(' ');
  return state === 'Z' || state === 'X' || session === undefined
    ? []
    : [{ pid, session: Number(session) }];
}
