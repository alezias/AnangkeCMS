// Made-up credentials only. The token tests use a fake git host on a loopback port; the key tests use a fake
// ssh program that runs git's own server side on a local bare repo.
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { chmod, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  bareRepo,
  type GitHost,
  startGitHost,
} from '../../test/helpers/git-http.ts';
import {
  type GitCredential,
  openGitCredential,
  readGitCredential,
  withCredential,
} from './credential.ts';
import { type ExecFn, realExec, runGit } from './exec.ts';
import { openRepo } from './ops.ts';
import { ensureRepo, RepoError } from './repo.ts';

const TOKEN = 'made-up-token-0123456789';
const BASE64 = Buffer.from(`x-access-token:${TOKEN}`).toString('base64');
// Not a key. The marker is put together here, so that the secret scanner does not take the fixture for one.
const MARKER = ['OPENSSH', 'PRIVATE', 'KEY'].join(' ');
const KEY_BODY = 'not-a-key-not-a-key-not-a-key';
const KEY = `-----BEGIN ${MARKER}-----\n${KEY_BODY}\n-----END ${MARKER}-----\n`;
const HOSTS = 'git.example.com ssh-ed25519 AAAAmadeUp';

let root: string;
const hosts: GitHost[] = [];
const opened: GitCredential[] = [];

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'cms-credential-'));
  // The machine's own git settings and helpers stay out of every call.
  await writeFile(join(root, 'gitconfig'), '');
  vi.stubEnv('GIT_CONFIG_GLOBAL', join(root, 'gitconfig'));
  vi.stubEnv('GIT_CONFIG_NOSYSTEM', '1');
});

afterEach(async () => {
  vi.unstubAllEnvs();
  for (const credential of opened.splice(0)) credential.close();
  await Promise.all(hosts.splice(0).map((host) => host.stop()));
  await rm(root, { recursive: true, force: true });
});

function open(
  env: Record<string, string>,
  remote: string,
  options?: { ssh?: string },
): GitCredential {
  const { spec, problems } = readGitCredential(env, remote);
  expect(problems).toEqual([]);
  if (spec === undefined) throw new Error('no credential');
  const credential = openGitCredential(spec, options);
  opened.push(credential);
  return credential;
}

/** An exec that records every argument list it is given, after the credential's own. */
function recorded(credential: GitCredential): {
  exec: ExecFn;
  args: string[];
} {
  const args: string[] = [];
  const exec = withCredential((file, call, options) => {
    args.push([file, ...call].join(' '));
    return realExec(file, call, options);
  }, credential);
  return { exec, args };
}

/** Clones `remote`, commits one change and pushes it, as a start and a publish do. */
async function cloneAndPush(remote: string, exec: ExecFn) {
  const config = {
    site: 'demo',
    remote,
    branch: 'main',
    siteDir: '.',
    git: { author: 'CMS <cms@localhost>' },
    collections: {},
    media: { folder: 'src/assets/uploads' },
  };
  const cmsDir = join(root, '.cms');
  const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
  const state = await ensureRepo({ config, cmsDir, exec, log });
  await writeFile(join(state.repoDir, 'page.md'), 'two\n');
  execFileSync('git', ['commit', '--quiet', '-am', 'second'], {
    cwd: state.repoDir,
  });
  const repo = openRepo({ config, cmsDir, state, exec });
  const push = await repo.locked('test', async (tx) =>
    tx.push(await tx.revParse('HEAD')),
  );
  const fetched = await repo.fetchOrigin();
  return {
    push,
    fetched,
    log,
    clone: readFileSync(join(state.repoDir, '.git', 'config'), 'utf8'),
  };
}

async function failureOf(promise: Promise<unknown>): Promise<RepoError> {
  const error = await promise.then(
    () => undefined,
    (thrown: unknown) => thrown,
  );
  expect(error).toBeInstanceOf(RepoError);
  return error as RepoError;
}

const everything = (error: Error & { stderr?: string }): string =>
  `${error.message}\n${error.stack}\n${error.stderr}`;

describe('readGitCredential', () => {
  const HTTPS = 'https://git.example.com/a/site.git';
  const SSH = 'git@git.example.com:a/site.git';

  it('has nothing to do when no variable is set, or they are empty', () => {
    expect(
      readGitCredential({ GIT_TOKEN: '', GIT_SSH_KEY: '' }, HTTPS),
    ).toEqual({ spec: undefined, problems: [] });
  });

  it.each([
    [
      'both',
      { GIT_TOKEN: TOKEN, GIT_SSH_KEY: KEY },
      SSH,
      'GIT_TOKEN and GIT_SSH_KEY are both set',
    ],
    [
      'hosts alone',
      { GIT_KNOWN_HOSTS: HOSTS },
      SSH,
      'GIT_KNOWN_HOSTS is only for GIT_SSH_KEY',
    ],
    [
      'a short token',
      { GIT_TOKEN: 'short' },
      HTTPS,
      'GIT_TOKEN must be a token',
    ],
    [
      'a quoted token',
      { GIT_TOKEN: `"${TOKEN}"` },
      HTTPS,
      'GIT_TOKEN must be a token',
    ],
    [
      'a token of two lines',
      { GIT_TOKEN: `${TOKEN}\nhost=x` },
      HTTPS,
      'GIT_TOKEN must be a token',
    ],
    [
      'a missing token file',
      { GIT_TOKEN: join(tmpdir(), 'no-such-token') },
      HTTPS,
      'GIT_TOKEN names a file that cannot be read (ENOENT)',
    ],
    [
      'a token over plain http',
      { GIT_TOKEN: TOKEN },
      'http://git.example.com/a.git',
      'GIT_TOKEN needs a remote that starts with https://',
    ],
    [
      'a token for SSH',
      { GIT_TOKEN: TOKEN },
      SSH,
      'GIT_TOKEN needs a remote that starts with https://',
    ],
    [
      'a password in the remote',
      { GIT_TOKEN: TOKEN },
      'https://u:hunter2@git.example.com/a.git',
      'GIT_TOKEN needs a remote with no password',
    ],
    [
      'a key that is no key or path',
      { GIT_SSH_KEY: KEY_BODY, GIT_KNOWN_HOSTS: HOSTS },
      SSH,
      'GIT_SSH_KEY must be a private key',
    ],
    [
      'a public key',
      { GIT_SSH_KEY: '-----BEGIN PUBLIC KEY-----\nx', GIT_KNOWN_HOSTS: HOSTS },
      SSH,
      'GIT_SSH_KEY does not hold a private key',
    ],
    [
      'a key for https',
      { GIT_SSH_KEY: KEY },
      HTTPS,
      'GIT_SSH_KEY needs an SSH remote',
    ],
    [
      'a key for a local path',
      { GIT_SSH_KEY: KEY },
      'C:\\repos\\site.git',
      'GIT_SSH_KEY needs an SSH remote',
    ],
    [
      'another host with no keys',
      { GIT_SSH_KEY: KEY },
      SSH,
      'GIT_KNOWN_HOSTS is not set',
    ],
    [
      'a look-alike host',
      { GIT_SSH_KEY: KEY },
      'git@github.com.example.com:a/b.git',
      'GIT_KNOWN_HOSTS is not set',
    ],
    [
      'keys that are no keys',
      { GIT_SSH_KEY: KEY, GIT_KNOWN_HOSTS: '# nothing' },
      SSH,
      'GIT_KNOWN_HOSTS must be known_hosts lines',
    ],
  ])('refuses %s, without the value', (_, env, remote, message) => {
    const { spec, problems } = readGitCredential(env, remote);
    expect(spec).toBeUndefined();
    const shown = problems.map((problem) => problem.message).join('\n');
    expect(shown).toContain(message);
    for (const value of [TOKEN, KEY_BODY, 'hunter2'])
      expect(shown).not.toContain(value);
  });

  it('reads a token from a file, without its newline', async () => {
    const file = join(root, 'token');
    await writeFile(file, `${TOKEN}\r\n`);
    expect(readGitCredential({ GIT_TOKEN: file }, HTTPS).spec).toMatchObject({
      token: TOKEN,
    });
  });

  it('reads a key from a file, with the line ends ssh needs', async () => {
    const file = join(root, 'key');
    await writeFile(file, KEY.trimEnd().replaceAll('\n', '\r\n'));
    const env = { GIT_SSH_KEY: file, GIT_KNOWN_HOSTS: HOSTS };
    expect(readGitCredential(env, SSH).spec).toEqual({
      kind: 'ssh',
      key: KEY,
      knownHosts: `${HOSTS}\n`,
    });
  });

  it.each(['git@github.com:a/b.git', 'ssh://git@ssh.github.com:443/a/b.git'])(
    'knows the host keys of %s',
    (remote) => {
      const { spec } = readGitCredential({ GIT_SSH_KEY: KEY }, remote);
      expect(spec).toMatchObject({
        knownHosts: expect.stringContaining('github.com ssh-ed25519 '),
      });
      expect(spec).toMatchObject({
        knownHosts: expect.stringContaining('[ssh.github.com]:443 ssh-rsa '),
      });
    },
  );
});

// Each test runs many git processes, which is slow on a loaded or Windows machine.
const SLOW = { timeout: 60_000 };

describe('a token', SLOW, () => {
  async function host(options?: { readOnly: boolean }): Promise<string> {
    await bareRepo(root);
    const started = await startGitHost(root, TOKEN, options);
    hosts.push(started);
    return started.url;
  }

  it('clones, fetches and pushes, and stays off the command line, the clone and the log', async () => {
    const url = await host();
    const { exec, args } = recorded(open({ GIT_TOKEN: TOKEN }, url));
    const done = await cloneAndPush(url, exec);
    expect(done.push).toEqual({ ok: true });
    expect(done.fetched).toMatchObject({ ok: true });
    const shown = [...args, done.clone, JSON.stringify(done.log)].join('\n');
    expect(shown).toContain('credential.http://127.0.0.1');
    expect(shown).not.toContain(TOKEN);
    expect(shown).not.toContain(BASE64);
    expect(done.clone).not.toMatch(/\[credential|helper/);
  });

  it('keeps a refused token out of the error, though the host echoes it', async () => {
    const url = await host();
    const wrong = 'made-up-wrong-token-42';
    const credential = open({ GIT_TOKEN: wrong }, url);
    const error = await failureOf(cloneAndPush(url, recorded(credential).exec));
    expect(error.stderr).toContain('refused: Basic ***');
    expect(everything(error)).not.toContain(wrong);
    expect(everything(error)).not.toContain(
      Buffer.from(`x-access-token:${wrong}`).toString('base64'),
    );
  });

  it('reports a push the host refuses, without the token', async () => {
    const url = await host({ readOnly: true });
    const { exec } = recorded(open({ GIT_TOKEN: TOKEN }, url));
    const { push } = await cloneAndPush(url, exec);
    expect(push).toMatchObject({ ok: false, race: false });
    expect(JSON.stringify(push)).not.toContain(TOKEN);
  });

  it('is offered to the host of the remote only', () => {
    const credential = open(
      { GIT_TOKEN: TOKEN },
      'https://git.example.com/a.git',
    );
    const fill = (host: string): string => {
      const { args, env } = credential.invocation(['credential', 'fill']);
      return spawnSync('git', args, {
        input: `protocol=https\nhost=${host}\n\n`,
        env: { ...process.env, ...env },
        encoding: 'utf8',
      }).stdout;
    };
    expect(fill('git.example.com')).toContain(
      `username=x-access-token\npassword=${TOKEN}`,
    );
    expect(fill('other.example.com')).not.toContain(TOKEN);
  });

  it('keeps the user name of the remote', () => {
    const credential = open(
      { GIT_TOKEN: TOKEN },
      'https://oauth2@git.example.com/a.git',
    );
    const { args, env } = credential.invocation(['credential', 'fill']);
    const { stdout } = spawnSync('git', args, {
      input: 'url=https://oauth2@git.example.com/a.git\n\n',
      env: { ...process.env, ...env },
      encoding: 'utf8',
    });
    expect(stdout).toContain(`username=oauth2\npassword=${TOKEN}`);
  });

  it('leaves the certificate check on, whatever the environment says', () => {
    const credential = open(
      { GIT_TOKEN: TOKEN },
      'https://git.example.com/a.git',
    );
    const { args, env } = credential.invocation(['fetch']);
    expect(args).toContain('http.sslVerify=true');
    expect(args).toContain('http.https://git.example.com.sslVerify=true');
    expect(env).toHaveProperty('GIT_SSL_NO_VERIFY', undefined);
    expect(env.GIT_TRACE_REDACT).toBe('1');
  });
});

describe('the variables of the credential', SLOW, () => {
  it.each([
    ['a token', { GIT_TOKEN: TOKEN }, 'https://git.example.com/a.git'],
    ['a key', { GIT_SSH_KEY: KEY }, 'git@github.com:a/b.git'],
  ])('do not reach a child of git (%s)', async (_, env, remote) => {
    vi.stubEnv('GIT_TOKEN', TOKEN);
    vi.stubEnv('GIT_SSH_KEY', KEY);
    const exec = withCredential(realExec, open(env, remote));
    // A shell alias: a child of git, as ssh and the credential helper are.
    const child = await runGit(['-c', 'alias.vars=!env', 'vars'], {
      cwd: root,
      exec,
    });
    expect(child).toContain('GIT_TERMINAL_PROMPT=0');
    expect(child).not.toMatch(/^GIT_TOKEN=/m);
    expect(child).not.toMatch(/^GIT_SSH_KEY=/m);
  });
});

describe('a signal before the server has its own handlers', SLOW, () => {
  /** A process that opens a key credential, prints the folder of the key and gets `signal`. */
  async function signalled(signal: NodeJS.Signals, extra = '') {
    const module = pathToFileURL(join(import.meta.dirname, 'credential.ts'));
    const script = join(root, 'signalled.mjs');
    await writeFile(
      script,
      `import { existsSync } from 'node:fs';
import { dirname } from 'node:path';
import { openGitCredential } from '${module.href}';
const credential = openGitCredential({ kind: 'ssh', key: 'made up\\n', knownHosts: 'made up\\n' });
const command = credential.invocation([]).env.GIT_SSH_COMMAND;
const folder = dirname(/-i '([^']+)'/.exec(command)[1]);
console.log(folder);
${extra}
// Windows has no signals to send: the event is raised as Node raises it.
if (process.platform === 'win32') process.emit('${signal}', '${signal}');
else process.kill(process.pid, '${signal}');
setTimeout(() => process.exit(3), 2000);
`,
    );
    const child = spawn(process.execPath, [script], {
      stdio: ['ignore', 'pipe', 'inherit'],
    });
    let out = '';
    child.stdout.on('data', (chunk: Buffer) => {
      out += chunk.toString();
    });
    const [code, by] = await once(child, 'close');
    const [folder = '', ...lines] = out.trim().split('\n');
    return { folder, lines, code, by };
  }

  it.each(['SIGINT', 'SIGTERM'] as const)(
    'removes the key and still ends the process on %s',
    async (signal) => {
      const { folder, code, by } = await signalled(signal);
      expect(folder).toContain('cms-git-');
      expect(existsSync(folder)).toBe(false);
      expect(code).not.toBe(3);
      if (process.platform !== 'win32') expect(by).toBe(signal);
    },
  );

  it('leaves the key to a stop that listens for the signal', async () => {
    const stop = `process.on('SIGTERM', () => { console.log(existsSync(folder)); process.exit(0); });`;
    const { folder, lines, code } = await signalled('SIGTERM', stop);
    expect(lines).toEqual(['true']);
    expect(code).toBe(0);
    expect(existsSync(folder)).toBe(false);
  });
});

describe('a key', SLOW, () => {
  /** A stand-in for ssh: it records its arguments and runs the command for the "host" on this machine. */
  async function fakeSsh(script?: string): Promise<string> {
    const file = join(root, 'fake ssh.sh');
    const log = join(root, 'ssh.log').replaceAll('\\', '/');
    await writeFile(
      file,
      `#!/bin/sh\nprintf '%s\\n' "$@" >> '${log}'\n${script ?? 'for last; do :; done\nexec sh -c "$last"'}\n`,
    );
    await chmod(file, 0o755);
    return file.replaceAll('\\', '/');
  }

  const sshLog = (): string => readFileSync(join(root, 'ssh.log'), 'utf8');

  it('clones, fetches and pushes through ssh with the key file and a checked host key', async () => {
    const bare = (await bareRepo(root)).replaceAll('\\', '/');
    const url = `git@github.com:${bare}`;
    const ssh = await fakeSsh();
    const credential = open({ GIT_SSH_KEY: KEY }, url, { ssh });
    const { exec, args } = recorded(credential);
    const done = await cloneAndPush(url, exec);
    expect(done.push).toEqual({ ok: true });
    expect(done.fetched).toMatchObject({ ok: true });
    const used = sshLog();
    expect(used).toContain('StrictHostKeyChecking=yes');
    expect(used).toContain('git-upload-pack');
    expect(used).toContain('git-receive-pack');
    const shown = [...args, used, done.clone, JSON.stringify(done.log)];
    expect(shown.join('\n')).not.toContain(KEY_BODY);

    const keyFile = used.split('\n')[used.split('\n').indexOf('-i') + 1] ?? '';
    expect(readFileSync(keyFile, 'utf8')).toBe(KEY);
    if (process.platform !== 'win32')
      expect(statSync(keyFile).mode & 0o777).toBe(0o600);
    credential.close();
    expect(existsSync(keyFile)).toBe(false);
  });

  it('keeps the key out of the error of a failed call', async () => {
    const url = 'git@github.com:a/b.git';
    const ssh = await fakeSsh(`echo 'bad key ${KEY_BODY}' >&2\nexit 255`);
    const credential = open({ GIT_SSH_KEY: KEY }, url, { ssh });
    const error = await failureOf(cloneAndPush(url, recorded(credential).exec));
    expect(error.stderr).toContain('bad key ***');
    expect(everything(error)).not.toContain(KEY_BODY);
  });

  // Run by git's own shell, as git runs it. `-G` prints what ssh would use and connects to nothing.
  it('makes a command the real ssh reads as strict, with these files only', () => {
    const credential = open({ GIT_SSH_KEY: KEY }, 'git@github.com:a/b.git');
    const command = credential.invocation([]).env.GIT_SSH_COMMAND;
    const out = execFileSync(
      'git',
      ['-c', `alias.sshcheck=!${command} -T -G github.com`, 'sshcheck'],
      { encoding: 'utf8' },
    );
    expect(out).toMatch(/^stricthostkeychecking (yes|true)$/m);
    expect(out).toMatch(/^globalknownhostsfile \/dev\/null$/m);
    expect(out).toMatch(/^userknownhostsfile .*known_hosts$/m);
    expect(out).toMatch(/^identitiesonly (yes|true)$/m);
    expect(out).toMatch(/^identityagent none$/m);
  });
});
