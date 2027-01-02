// The user itself is only in the container image, where the image smoke test runs it. Here the system is a stand-in,
// and the group of the second user is the one of the test's own user, so that files can be given to it.
import { existsSync } from 'node:fs';
import {
  chmod,
  mkdir,
  readdir,
  readFile,
  rm,
  stat,
  symlink,
  writeFile,
} from 'node:fs/promises';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { makeTestRoot, removeTestRoot } from '../../test/helpers/git.ts';
import type { Command } from '../abilities.ts';
import {
  openSiteUser,
  processesOf,
  realSystem,
  type SiteUser,
  type SiteUserSystem,
  sessionOf,
  siteCommand,
} from './site-user.ts';

const POSIX = process.platform !== 'win32';
const THREE = 'CapAmb:\t00000000000000e0\n';
// Never the user the tests run as, which is refused as a second user.
const UID = (process.getuid?.() ?? 0) + 1;
const GID = process.getgid?.() ?? 0;
const ENV = { CMS_SITE_USER: 'site' };
const passwd = (gid = GID) =>
  `root:x:0:0:root:/root:/bin/bash\nsite:x:${UID}:${gid}::/home/site:/usr/sbin/nologin\n`;

let root: string;

beforeEach(async () => {
  root = await makeTestRoot();
});

afterEach(async () => {
  await removeTestRoot(root);
});

function fakeSystem(given: Partial<SiteUserSystem> = {}): SiteUserSystem {
  return {
    status: () => THREE,
    passwd: () => passwd(),
    run: () => {
      throw new Error('no command in this test');
    },
    processes: () => [],
    kill: vi.fn(),
    sleep: vi.fn(async () => undefined),
    ...given,
  };
}

function userOf(given: Partial<SiteUserSystem> = {}): SiteUser {
  const { user } = openSiteUser(ENV, fakeSystem(given));
  if (user === undefined) throw new Error('no user');
  return user;
}

// Runs `work` as if the server had the user id `uid`, or as on a system that has none.
function withUid(uid: number | undefined, work: () => void): void {
  const own = Object.getOwnPropertyDescriptor(process, 'getuid');
  const getuid = uid === undefined ? undefined : () => uid;
  Object.defineProperty(process, 'getuid', {
    value: getuid,
    configurable: true,
  });
  try {
    work();
  } finally {
    if (own === undefined) Reflect.deleteProperty(process, 'getuid');
    else Object.defineProperty(process, 'getuid', own);
  }
}

const modeOf = async (file: string) => (await stat(file)).mode & 0o777;

describe('openSiteUser', () => {
  it('finds none where the system names none', () => {
    expect(openSiteUser({})).toStrictEqual({ user: undefined, refused: false });
  });

  it('takes an empty name for a second user that is turned off', () => {
    expect(openSiteUser({ CMS_SITE_USER: '' }, fakeSystem())).toStrictEqual({
      user: undefined,
      refused: true,
    });
  });

  it.each(['root', 'me'])(
    "refuses root and the server's own user: %s",
    (name) => {
      const list = () => 'root:x:0:0::/:/bin/sh\nme:x:500:500::/:/bin/sh\n';
      withUid(500, () =>
        expect(() =>
          openSiteUser({ CMS_SITE_USER: name }, fakeSystem({ passwd: list })),
        ).toThrow(
          new Error(
            "CMS_SITE_USER must not name root or the server's own user",
          ),
        ),
      );
    },
  );

  it.each([UID + 1, undefined])(
    'finds a user that is another one than the server, whose user id is %s',
    (own) => {
      withUid(own, () =>
        expect(openSiteUser(ENV, fakeSystem())).toStrictEqual({
          user: expect.any(Object),
          refused: false,
        }),
      );
    },
  );

  it('says when the start left no abilities to switch to it', () => {
    const status = () => 'CapAmb:\t0000000000000000\n';
    expect(openSiteUser(ENV, fakeSystem({ status }))).toStrictEqual({
      user: undefined,
      refused: true,
    });
    // The real process of the tests has none either.
    expect(openSiteUser(ENV)).toStrictEqual({ user: undefined, refused: true });
  });

  it('refuses a name that the user list does not have', () => {
    expect(() =>
      openSiteUser({ CMS_SITE_USER: 'other' }, fakeSystem()),
    ).toThrow(
      new Error('CMS_SITE_USER names a user that this system does not have'),
    );
  });

  it('runs a command as the user', () => {
    const { command, args } = userOf().command('node', ['build.ts']);
    expect(command).toBe('/usr/bin/setpriv');
    expect(args[0]).toBe('--reuid=site');
    expect(args.slice(-3)).toStrictEqual(['--', 'node', 'build.ts']);
  });
});

describe('siteCommand', () => {
  it('starts as the second user when there is one', () => {
    expect(siteCommand(userOf(), 'node', ['a.ts'], THREE).args[0]).toBe(
      '--reuid=site',
    );
  });

  it('takes the abilities of the server away when there is none', () => {
    expect(siteCommand(undefined, 'node', ['a.ts'], THREE)).toStrictEqual({
      command: '/usr/bin/setpriv',
      args: ['--inh-caps=-all', '--ambient-caps=-all', '--', 'node', 'a.ts'],
    });
    expect(siteCommand(undefined, 'node', ['a.ts'])).toStrictEqual({
      command: 'node',
      args: ['a.ts'],
    });
  });
});

describe('closeState', () => {
  it.runIf(POSIX)(
    'closes the files of the server, and lets the user pass to the clone',
    async () => {
      const siteDir = path.join(root, '.cms', 'demo');
      await mkdir(path.join(siteDir, 'staging'), { recursive: true });
      await mkdir(path.join(siteDir, 'repo'));
      for (const file of [
        'secrets.json',
        'auth.db',
        'auth.db-journal',
        'lock.db',
        'state.json',
        'media.json',
      ])
        await writeFile(path.join(siteDir, file), '', { mode: 0o644 });
      for (const folder of [root, path.dirname(siteDir), siteDir])
        await chmod(folder, 0o700);
      await chmod(path.join(siteDir, 'repo'), 0o755);
      await userOf().closeState(root, siteDir);
      for (const file of [
        'secrets.json',
        'auth.db',
        'auth.db-journal',
        'lock.db',
        'state.json',
        'media.json',
      ])
        expect(await modeOf(path.join(siteDir, file))).toBe(0o600);
      expect(await modeOf(path.join(siteDir, 'staging'))).toBe(0o700);
      expect(await modeOf(path.join(siteDir, 'repo'))).toBe(0o755);
      for (const folder of [root, path.dirname(siteDir), siteDir])
        expect(await modeOf(folder)).toBe(0o711);
    },
  );

  // The start must stop then: it cannot tell that the files are closed.
  it.runIf(POSIX)('rejects when a file cannot be closed', async () => {
    const siteDir = path.join(root, 'demo');
    await writeFile(siteDir, 'not a folder');
    await expect(userOf().closeState(root, siteDir)).rejects.toMatchObject({
      code: 'ENOTDIR',
    });
  });

  it('takes a data folder where none of the files is there yet', async () => {
    const siteDir = path.join(root, '.cms', 'demo');
    await mkdir(siteDir, { recursive: true });
    await userOf().closeState(root, siteDir);
    expect(await readdir(siteDir)).toStrictEqual([]);
  });
});

describe('the folders of a build', () => {
  it('makes an empty folder, and refuses one that is there', async () => {
    const folder = path.join(root, 'b1');
    await userOf().makeFolder(folder);
    expect(await readdir(folder)).toStrictEqual([]);
    if (POSIX) expect(await modeOf(folder)).toBe(0o770);
    await expect(userOf().makeFolder(folder)).rejects.toMatchObject({
      code: 'EEXIST',
    });
  });

  // Root may give a file to any group.
  it.runIf(POSIX && process.getuid?.() !== 0)(
    'leaves a folder closed when it cannot be given to the user',
    async () => {
      const user = userOf({ passwd: () => passwd(54_321) });
      const made = path.join(root, 'made');
      await expect(user.makeFolder(made)).rejects.toMatchObject({
        code: 'EPERM',
      });
      expect(await modeOf(made)).toBe(0o700);
      const lent = path.join(root, 'lent');
      await mkdir(lent, { mode: 0o755 });
      await expect(user.lendFolder(lent)).rejects.toMatchObject({
        code: 'EPERM',
      });
      expect(await modeOf(lent)).toBe(0o700);
    },
  );

  it.runIf(POSIX)(
    'lends a folder with all it holds, and nothing that a link in it points to',
    async () => {
      const folder = path.join(root, 'build-b1');
      const outside = path.join(root, 'outside');
      await writeFile(outside, '', { mode: 0o600 });
      await mkdir(path.join(folder, 'src'), { recursive: true });
      await writeFile(path.join(folder, 'src', 'a.md'), '', { mode: 0o644 });
      await writeFile(path.join(folder, 'run.sh'), '', { mode: 0o755 });
      await symlink(outside, path.join(folder, 'link'));
      await userOf().lendFolder(folder);
      expect(await modeOf(folder)).toBe(0o770);
      expect(await modeOf(path.join(folder, 'src'))).toBe(0o775);
      expect(await modeOf(path.join(folder, 'src', 'a.md'))).toBe(0o664);
      expect(await modeOf(path.join(folder, 'run.sh'))).toBe(0o775);
      expect(await modeOf(outside)).toBe(0o600);
    },
  );
});

describe('deleteFolder', () => {
  // Does what `find -delete` does, and records each command.
  function finder(folder: string, calls: Command[]): SiteUserSystem['run'] {
    return (call) => {
      calls.push(call);
      const ended = call.args.includes('-delete')
        ? readdir(folder).then(async (names) => {
            for (const name of names)
              await rm(path.join(folder, name), { recursive: true });
          })
        : Promise.resolve();
      return { pid: 50, ended };
    };
  }

  it('empties a lent folder as the user, and removes only the empty folder itself', async () => {
    const folder = path.join(root, 'build-b1');
    await mkdir(path.join(folder, 'src'), { recursive: true });
    const calls: Command[] = [];
    await userOf({ run: finder(folder, calls) }).deleteFolder(folder);
    expect(existsSync(folder)).toBe(false);
    expect(
      calls.map(({ args }) => args.slice(args.indexOf('--') + 1)),
    ).toStrictEqual([
      [
        '/usr/bin/find',
        folder,
        '-mindepth',
        '1',
        '-type',
        'd',
        '!',
        '-perm',
        '-700',
        '-exec',
        '/usr/bin/chmod',
        'u+rwx',
        '{}',
        ';',
      ],
      ['/usr/bin/find', folder, '-mindepth', '1', '-delete'],
    ]);
    expect(calls.every(({ args }) => args[0] === '--reuid=site')).toBe(true);
  });

  it('rejects, and deletes nothing as the server, when the user left something', async () => {
    const folder = path.join(root, 'build-b1');
    await mkdir(path.join(folder, 'src'), { recursive: true });
    const run = () => ({ pid: 50, ended: Promise.resolve() });
    await expect(userOf({ run }).deleteFolder(folder)).rejects.toThrow();
    expect(await readdir(folder)).toStrictEqual(['src']);
  });

  it('deletes a folder that was never lent as the server', async () => {
    const folder = path.join(root, 'build-old');
    await mkdir(path.join(folder, 'src'), { recursive: true });
    await userOf({ passwd: () => passwd(GID + 1) }).deleteFolder(folder);
    expect(existsSync(folder)).toBe(false);
  });

  it('rejects for a folder that cannot be looked at', async () => {
    await expect(
      userOf().deleteFolder(path.join(root, 'bad\0folder')),
    ).rejects.toMatchObject({ code: 'ERR_INVALID_ARG_VALUE' });
  });

  it('takes a missing folder', async () => {
    await userOf().deleteFolder(path.join(root, 'gone'));
  });
});

describe('stopLeftovers', () => {
  it('kills every process of the user but those of the node, until none is left', async () => {
    const node = [
      { pid: 10, session: 10 },
      { pid: 11, session: 10 },
    ];
    const looks = [
      [...node, { pid: 20, session: 20 }, { pid: 21, session: 20 }],
      [...node, { pid: 22, session: 22 }],
      node,
    ];
    const processes = vi.fn((_uid: number) => looks.shift() ?? []);
    const kill = vi.fn();
    const user = userOf({ processes, kill });
    expect(await user.stopLeftovers(() => 10)).toBe(true);
    expect(kill.mock.calls).toStrictEqual([[20], [21], [22]]);
    expect(processes.mock.calls).toStrictEqual([[UID], [UID], [UID]]);
  });

  it('kills the processes of an old node when no node runs', async () => {
    const looks = [[{ pid: 10, session: 10 }]];
    const kill = vi.fn();
    const user = userOf({ processes: () => looks.shift() ?? [], kill });
    expect(await user.stopLeftovers(() => undefined)).toBe(true);
    expect(kill.mock.calls).toStrictEqual([[10]]);
  });

  it('leaves a delete of the server alone while it runs', async () => {
    const folder = path.join(root, 'b1');
    await mkdir(folder);
    let end: () => void = () => undefined;
    const ended = new Promise<void>((resolve) => {
      end = resolve;
    });
    const kill = vi.fn();
    const run = vi.fn(() => ({ pid: 50, ended }));
    const processes = () => [{ pid: 51, session: 50 }];
    const user = userOf({ run, processes, kill });
    const deleting = user.deleteFolder(folder);
    await vi.waitFor(() => expect(run).toHaveBeenCalled());
    expect(await user.stopLeftovers(() => undefined)).toBe(true);
    expect(kill).not.toHaveBeenCalled();
    end();
    await deleting;
    expect(existsSync(folder)).toBe(false);
    // Once it has ended, its number says nothing any more.
    expect(await user.stopLeftovers(() => undefined)).toBe(false);
  });

  it('gives up on a process that does not end, after two seconds', async () => {
    const sleep = vi.fn(async (_ms: number) => undefined);
    const user = userOf({ processes: () => [{ pid: 20, session: 20 }], sleep });
    expect(await user.stopLeftovers(() => undefined)).toBe(false);
    expect(sleep.mock.calls).toStrictEqual(
      Array.from({ length: 40 }, () => [50]),
    );
  });
});

describe('sessionOf', () => {
  it('reads the session past a program name with spaces and brackets', () => {
    expect(sessionOf('20 (a) S 1 2) S 1 19 18 0 -1 4194560', 20)).toStrictEqual(
      [{ pid: 20, session: 18 }],
    );
  });

  it.each([
    ['has ended', '20 (node) Z 1 19 18 0'],
    ['is being removed', '20 (node) X 1 19 18 0'],
    ['is gone', ''],
  ])('leaves out a process that %s', (_name, line) => {
    expect(sessionOf(line, 20)).toStrictEqual([]);
  });
});

describe('processesOf', () => {
  // One entry of a process list: the text of each of its files.
  async function entry(name: string, files: Record<string, string>) {
    await mkdir(path.join(root, name));
    for (const [file, text] of Object.entries(files))
      await writeFile(path.join(root, name, file), text);
  }
  const statusOf = (uids: string) => `Name:\tnode\nUid:\t${uids}\nGid:\t7\t7\n`;
  const statOf = (pid: number, session: number) =>
    `${pid} (node) S 1 ${session} ${session} 0`;

  it('finds the processes of the user by their real user id', async () => {
    const mine = statusOf('77\t77\t77\t77');
    await entry('7', { status: mine, stat: statOf(7, 7) });
    await entry('123', { status: mine, stat: statOf(123, 7) });
    for (const [name, uids] of [
      ['200', '770\t770\t770\t770'],
      ['201', '177\t177\t177\t177'],
      ['202', '5\t77\t77\t77'],
    ] as const)
      await entry(name, { status: statusOf(uids), stat: statOf(1, 1) });
    expect(
      processesOf(77, root).sort((one, other) => one.pid - other.pid),
    ).toStrictEqual([
      { pid: 7, session: 7 },
      { pid: 123, session: 7 },
    ]);
  });

  it('leaves out what is not a process', async () => {
    const files = { status: statusOf('77\t77\t77\t77'), stat: statOf(1, 1) };
    for (const name of ['self', '12a', 'a12']) await entry(name, files);
    expect(processesOf(77, root)).toStrictEqual([]);
  });

  it('leaves out a process that ends while it is read', async () => {
    await entry('10', {});
    await entry('11', { status: statusOf('77\t77\t77\t77') });
    expect(processesOf(77, root)).toStrictEqual([]);
  });
});

describe('the real system', () => {
  const node = (script: string, ...args: string[]): Command => ({
    command: process.execPath,
    args: ['-e', script, ...args],
  });
  // It ends by itself if a test does not end it.
  const WAITS = 'setTimeout(() => {}, 20000)';

  it('runs a command at the root, with nothing of the environment of the server, and waits for its end', async () => {
    vi.stubEnv('SMOKE_SECRET', 'hunter2');
    const file = path.join(root, 'said.json');
    const { pid, ended } = realSystem.run(
      node(
        `require('node:fs').writeFileSync(process.argv[1], JSON.stringify({
          pid: process.pid,
          folder: process.cwd(),
          secret: process.env.SMOKE_SECRET ?? null,
        }));
        process.exitCode = 3;`,
        file,
      ),
    );
    vi.unstubAllEnvs();
    // A failure is no error here: what the command did is seen in the folder.
    await expect(ended).resolves.toBeUndefined();
    expect(JSON.parse(await readFile(file, 'utf8'))).toStrictEqual({
      pid,
      folder: path.parse(process.cwd()).root,
      secret: null,
    });
  });

  it('rejects for a command that cannot be started', async () => {
    const { pid, ended } = realSystem.run({
      command: path.join(root, 'no-such-program'),
      args: [],
    });
    expect(pid).toBeUndefined();
    await expect(ended).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('stops a process that ignores a request to end, and takes one that has ended', async () => {
    const ready = path.join(root, 'ready');
    const { pid, ended } = realSystem.run(
      node(
        `process.on('SIGTERM', () => {});
        require('node:fs').writeFileSync(process.argv[1], '');
        ${WAITS}`,
        ready,
      ),
    );
    if (pid === undefined) throw new Error('not started');
    await vi.waitFor(() => readFile(ready), 4000);
    realSystem.kill(pid);
    await ended;
    expect(() => process.kill(pid, 0)).toThrow(
      expect.objectContaining({ code: 'ESRCH' }),
    );
    expect(() => realSystem.kill(pid)).not.toThrow();
  });

  it.runIf(process.platform === 'linux')(
    'finds a command it runs, in a session of its own, until it has ended',
    async () => {
      const uid = process.getuid?.() ?? -1;
      const { pid, ended } = realSystem.run(node(WAITS));
      if (pid === undefined) throw new Error('not started');
      const found = () =>
        realSystem.processes(uid).filter((one) => one.pid === pid);
      expect(found()).toStrictEqual([{ pid, session: pid }]);
      realSystem.kill(pid);
      await ended;
      expect(found()).toStrictEqual([]);
    },
  );

  it.runIf(POSIX)('reads the user list', () => {
    expect(realSystem.passwd()).toMatch(/^root:[^:]*:0:0:/m);
  });
});
