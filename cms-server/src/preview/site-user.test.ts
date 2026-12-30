// The user itself is only in the container image, where the image smoke test runs it. Here the system is a stand-in,
// and the group of the second user is the one of the test's own user, so that files can be given to it.
import { existsSync } from 'node:fs';
import {
  chmod,
  mkdir,
  readdir,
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

  it.runIf(POSIX)("refuses root and the server's own user", () => {
    const own = process.getuid?.();
    const list = () => `root:x:0:0::/:/bin/sh\nme:x:${own}:${GID}::/:/bin/sh\n`;
    for (const name of ['root', 'me'])
      expect(() =>
        openSiteUser({ CMS_SITE_USER: name }, fakeSystem({ passwd: list })),
      ).toThrow(
        new Error("CMS_SITE_USER must not name root or the server's own user"),
      );
  });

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
    ['is gone', ''],
  ])('leaves out a process that %s', (_name, line) => {
    expect(sessionOf(line, 20)).toStrictEqual([]);
  });
});
