// The git credential of a hosted install: GIT_SSH_KEY or GIT_TOKEN, for a server that clones the site itself.
// The secret never goes on a command line (the process list shows those) or into the clone's config. A token
// reaches git in an environment variable that a one-line credential helper reads; a key reaches ssh as a file that
// only this user can read, in the temp folder. ssh checks the host key against a fixed list and nothing else.
// No message here holds a value of the variables.
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import type { DeploymentProblem } from '../config/deployment.ts';
import type { Env } from '../config/secrets.ts';
import type { ExecFn } from './exec.ts';

/** The host keys GitHub publishes (https://api.github.com/meta, `ssh_keys`), on port 22 and on port 443. */
const GITHUB_HOST_KEYS = [
  'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIOMqqnkVzrm0SdG6UOoqKLsabgH5C9okWi0dh2l9GKJl',
  'ecdsa-sha2-nistp256 AAAAE2VjZHNhLXNoYTItbmlzdHAyNTYAAAAIbmlzdHAyNTYAAABBBEmKSENjQEezOmxkZMy7opKgwFB9nkt5YRrYMjNuG5N87uRgg6CLrbo5wAdT/y6v0mKV0U2w0WZ2YB/++Tpockg=',
  'ssh-rsa AAAAB3NzaC1yc2EAAAADAQABAAABgQCj7ndNxQowgcQnjshcLrqPEiiphnt+VTTvDP6mHBL9j1aNUkY4Ue1gvwnGLVlOhGeYrnZaMgRK6+PKCUXaDbC7qtbW8gIkhL7aGCsOr/C56SJMy/BCZfxd1nWzAOxSDPgVsmerOBYfNqltV9/hWCqBywINIR+5dIg6JTJ72pcEpEjcYgXkE2YEFXV1JHnsKgbLWNlhScqb2UmyRkQyytRLtL+38TGxkxCflmO+5Z8CSSNY7GidjMIZ7Q4zMjA2n1nGrlTDkzwDCsw+wqFPGQA179cnfGWOWRVruj16z6XyvxvjJwbz0wQZ75XK5tKSb7FNyeIEs4TT4jk+S4dhPeAUC5y+bDYirYgM4GC7uEnztnZyaVWQ7B381AK4Qdrwt51ZqExKbQpTUNn+EjqoTwvqNj4kqx5QUCI0ThS/YkOxJCXmPUWZbhjpCg56i+2aB6CmK2JGhn57K5mj0MNdBXA4/WnwH6XoPWJzK5Nyu2zB3nAZp+S5hpQs+p1vN1/wsjk=',
].flatMap((key) => [`github.com ${key}`, `[ssh.github.com]:443 ${key}`]);

const GITHUB_HOSTS = new Set(['github.com', 'ssh.github.com']);
// The variable that carries the token to the credential helper, in the environment of the git call only.
const TOKEN_ENV = 'CMS_GIT_TOKEN_VALUE';
// The user name GitHub takes with any token. A remote with a user name of its own keeps it.
const TOKEN_USER = 'x-access-token';
// Printable, no space or quote: a newline would add lines to what the credential helper answers.
const TOKEN = /^(?:(?!["'])[\x21-\x7e]){8,}$/;

export type CredentialSpec =
  | { readonly kind: 'token'; readonly token: string; readonly url: URL }
  | { readonly kind: 'ssh'; readonly key: string; readonly knownHosts: string };

/** The variable a credential comes from. */
export type CredentialVariable = 'GIT_SSH_KEY' | 'GIT_TOKEN';

/** A credential ready for git. */
export interface GitCredential {
  readonly variable: CredentialVariable;
  /** The texts that must not show anywhere: the token and its encoded forms, or the lines of the key. */
  readonly secrets: readonly string[];
  /** `args` of a git call with the credential's options before them, and the variables the call needs. */
  invocation(args: readonly string[]): {
    args: string[];
    env: NodeJS.ProcessEnv;
  };
  /** Removes the key files. */
  close(): void;
}

export interface ReadCredential {
  /** Undefined when no credential is set, or when there is a problem. */
  readonly spec: CredentialSpec | undefined;
  readonly problems: DeploymentProblem[];
}

type Problem = { readonly variable: string; readonly text: string };

/**
 * Reads GIT_SSH_KEY, GIT_TOKEN and GIT_KNOWN_HOSTS, and checks them against `remote`, the remote git will use.
 * With `remote` undefined only the values are checked. An empty variable counts as unset.
 */
export function readGitCredential(
  env: Env,
  remote: string | undefined,
): ReadCredential {
  const problems: Problem[] = [];
  const spec = specOf(env, remote, problems);
  return {
    spec: problems.length === 0 ? spec : undefined,
    problems: problems.map(({ variable, text }) => ({
      variable,
      message: `${variable} ${text}`,
    })),
  };
}

function specOf(
  env: Env,
  remote: string | undefined,
  problems: Problem[],
): CredentialSpec | undefined {
  const key = env.GIT_SSH_KEY || undefined;
  const token = env.GIT_TOKEN || undefined;
  const hosts = env.GIT_KNOWN_HOSTS || undefined;
  const report = (variable: string, text: string): undefined => {
    problems.push({ variable, text });
  };
  if (key !== undefined && token !== undefined)
    return report('GIT_TOKEN', 'and GIT_SSH_KEY are both set: set one of them');
  if (hosts !== undefined && key === undefined)
    return report('GIT_KNOWN_HOSTS', 'is only for GIT_SSH_KEY');
  if (token !== undefined) return tokenSpec(token, remote, report);
  if (key !== undefined) return sshSpec(key, hosts, remote, report);
  return undefined;
}

type Report = (variable: string, text: string) => undefined;

function tokenSpec(
  value: string,
  remote: string | undefined,
  report: Report,
): CredentialSpec | undefined {
  const text = isAbsolute(value)
    ? readFileValue('GIT_TOKEN', value, report)?.trim()
    : value;
  if (text === undefined) return undefined;
  if (!TOKEN.test(text))
    return report(
      'GIT_TOKEN',
      'must be a token of at least 8 characters with no space or quote, or the absolute path of a file that holds one',
    );
  if (remote === undefined) return undefined;
  const url = URL.canParse(remote) ? new URL(remote) : undefined;
  // Plain http would send the token in the clear. It never leaves the machine on a loopback address.
  const safe =
    url?.protocol === 'https:' ||
    (url?.protocol === 'http:' && isLoopback(url.hostname));
  if (url === undefined || !safe)
    return report('GIT_TOKEN', 'needs a remote that starts with https://');
  if (url.password !== '')
    return report(
      'GIT_TOKEN',
      'needs a remote with no password in its address',
    );
  return { kind: 'token', token: text, url };
}

function sshSpec(
  value: string,
  hosts: string | undefined,
  remote: string | undefined,
  report: Report,
): CredentialSpec | undefined {
  const key = keyText(value, report);
  const given = hosts === undefined ? undefined : knownHostsText(hosts, report);
  if (remote === undefined) return undefined;
  const host = sshHost(remote);
  if (host === undefined)
    return report(
      'GIT_SSH_KEY',
      'needs an SSH remote, such as git@github.com:owner/repo.git',
    );
  if (hosts === undefined && !GITHUB_HOSTS.has(host.toLowerCase()))
    return report(
      'GIT_KNOWN_HOSTS',
      'is not set: the CMS knows the host keys of github.com only, so give the known_hosts lines of the remote host',
    );
  const knownHosts =
    hosts === undefined ? `${GITHUB_HOST_KEYS.join('\n')}\n` : given;
  if (key === undefined || knownHosts === undefined) return undefined;
  return { kind: 'ssh', key, knownHosts };
}

function keyText(value: string, report: Report): string | undefined {
  let text: string | undefined = value;
  if (!value.trimStart().startsWith('-----BEGIN')) {
    if (!isAbsolute(value))
      return report(
        'GIT_SSH_KEY',
        'must be a private key or the absolute path of a file that holds one',
      );
    text = readFileValue('GIT_SSH_KEY', value, report);
  }
  if (text === undefined) return undefined;
  if (!text.includes('PRIVATE KEY-----'))
    return report('GIT_SSH_KEY', 'does not hold a private key');
  // ssh refuses a key with CRLF lines or without its last newline, which a pasted value often is.
  return `${text.replaceAll('\r\n', '\n').trim()}\n`;
}

function knownHostsText(value: string, report: Report): string | undefined {
  const text = isAbsolute(value)
    ? readFileValue('GIT_KNOWN_HOSTS', value, report)
    : value;
  if (text === undefined) return undefined;
  const hasEntry = text
    .split('\n')
    .some((line) => /^\s*[^#\s]\S*\s+\S+\s+\S+/.test(line));
  if (!hasEntry)
    return report(
      'GIT_KNOWN_HOSTS',
      'must be known_hosts lines or the absolute path of a file that holds them',
    );
  return `${text.replaceAll('\r\n', '\n').trimEnd()}\n`;
}

// The error names the code only: the path could be a token that starts like a path.
function readFileValue(
  variable: string,
  path: string,
  report: Report,
): string | undefined {
  try {
    return readFileSync(path, 'utf8');
  } catch (error: unknown) {
    const code =
      error instanceof Error && 'code' in error ? String(error.code) : 'error';
    return report(variable, `names a file that cannot be read (${code})`);
  }
}

function isLoopback(hostname: string): boolean {
  return (
    hostname === 'localhost' ||
    hostname.endsWith('.localhost') ||
    hostname === '[::1]' ||
    /^127(\.\d+){3}$/.test(hostname)
  );
}

// The host of an `ssh://` URL or of `[user@]host:path`. A one-letter host is a Windows drive.
function sshHost(remote: string): string | undefined {
  if (remote.includes('://')) {
    if (!/^ssh:\/\//i.test(remote) || !URL.canParse(remote)) return undefined;
    return new URL(remote).hostname || undefined;
  }
  return /^(?:[^@/\\:]+@)?([^@/\\:]{2,}):/.exec(remote)?.[1];
}

/** Makes the credential of `spec` ready. `ssh` is the program git runs for an SSH remote. */
export function openGitCredential(
  spec: CredentialSpec,
  { ssh = 'ssh' }: { ssh?: string } = {},
): GitCredential {
  return spec.kind === 'token'
    ? tokenCredential(spec)
    : sshCredential(spec, ssh);
}

/** The variables that hold the raw credential, unset for a child process: git and ssh never read them. */
export const WITHOUT_CREDENTIAL = {
  GIT_TOKEN: undefined,
  GIT_SSH_KEY: undefined,
};
// Git never asks anyone: a missing or refused credential fails the call.
const CALL_ENV = {
  ...WITHOUT_CREDENTIAL,
  GIT_TERMINAL_PROMPT: '0',
  GIT_ASKPASS: '',
};

function tokenCredential({
  token,
  url,
}: {
  token: string;
  url: URL;
}): GitCredential {
  const origin = `${url.protocol}//${url.host}`;
  const user = url.username === '' ? `echo username=${TOKEN_USER}; ` : '';
  const helper = `!f() { if test "$1" = get; then ${user}printf '%s\\n' "password=$${TOKEN_ENV}"; fi; }; f`;
  // The first option drops every helper of the machine, so none of them stores the token. The second offers it
  // to the remote's own host only, so a redirect or another address never gets it.
  const options = [
    'credential.helper=',
    `credential.${origin}.helper=${helper}`,
    'http.sslVerify=true',
    `http.${origin}.sslVerify=true`,
  ].flatMap((option) => ['-c', option]);
  const name = url.username === '' ? TOKEN_USER : decoded(url.username);
  return {
    variable: 'GIT_TOKEN',
    secrets: [
      ...new Set([
        token,
        encodeURIComponent(token),
        Buffer.from(`${name}:${token}`).toString('base64'),
      ]),
    ],
    invocation: (args) => ({
      args: [...options, ...args],
      env: {
        ...CALL_ENV,
        [TOKEN_ENV]: token,
        // A trace of the machine's environment must not print the sign-in header, and no variable of it may
        // turn the certificate check off.
        GIT_TRACE_REDACT: '1',
        GIT_SSL_NO_VERIFY: undefined,
      },
    }),
    close: () => undefined,
  };
}

function decoded(text: string): string {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
}

function sshCredential(
  { key, knownHosts }: { key: string; knownHosts: string },
  ssh: string,
): GitCredential {
  const folder = mkdtempSync(join(tmpdir(), 'cms-git-'));
  const close = (): void => {
    process.removeListener('exit', close);
    process.removeListener('SIGINT', onSignal);
    process.removeListener('SIGTERM', onSignal);
    rmSync(folder, { recursive: true, force: true });
  };
  // A signal ends the process with no 'exit' event. When this is its only listener (during a start, before the
  // stop is wired), the folder goes and the signal is sent again, so the process ends as it would have. With
  // another listener, that one stops the server, and its stop closes the credential.
  const onSignal = (signal: NodeJS.Signals): void => {
    if (process.listenerCount(signal) > 0) return;
    close();
    process.kill(process.pid, signal);
  };
  process.once('exit', close);
  process.once('SIGINT', onSignal);
  process.once('SIGTERM', onSignal);
  const keyFile = join(folder, 'key');
  const hostsFile = join(folder, 'known_hosts');
  writeFileSync(keyFile, key, { mode: 0o600 });
  writeFileSync(hostsFile, knownHosts, { mode: 0o600 });
  // Git gives GIT_SSH_COMMAND to a shell, so each word is quoted. No ssh config and no agent: nothing on the
  // machine can loosen the host key check or offer another key.
  const command = [
    shellWord(ssh),
    '-F /dev/null',
    `-i ${shellWord(slashes(keyFile))}`,
    '-o IdentitiesOnly=yes',
    '-o IdentityAgent=none',
    '-o BatchMode=yes',
    '-o StrictHostKeyChecking=yes',
    // ssh splits this value at spaces unless it has quotes of its own.
    `-o ${shellWord(`UserKnownHostsFile="${slashes(hostsFile)}"`)}`,
    '-o GlobalKnownHostsFile=/dev/null',
    '-o UpdateHostKeys=no',
  ].join(' ');
  return {
    variable: 'GIT_SSH_KEY',
    secrets: key
      .split('\n')
      .filter((line) => line.length >= 16 && !line.startsWith('-----')),
    invocation: (args) => ({
      args: [...args],
      env: {
        ...CALL_ENV,
        GIT_SSH_COMMAND: command,
        GIT_SSH_VARIANT: 'ssh',
      },
    }),
    close,
  };
}

function slashes(path: string): string {
  return path.replaceAll('\\', '/');
}

function shellWord(text: string): string {
  return `'${text.replaceAll("'", "'\\''")}'`;
}

/** `exec` for git with the credential: every call gets it, and a failed call's texts have its secrets removed. */
export function withCredential(
  exec: ExecFn,
  credential: GitCredential,
): ExecFn {
  return async (file, args, options) => {
    const call = credential.invocation(args);
    try {
      return await exec(file, call.args, {
        ...options,
        env: { ...options.env, ...call.env },
      });
    } catch (error: unknown) {
      if (error instanceof Error) scrub(error, credential.secrets);
      throw error;
    }
  };
}

// A server can echo what it was sent in its error text. The error is changed where it is, so its code stays.
function scrub(error: Error, secrets: readonly string[]): void {
  const clean = (text: string): string =>
    secrets.reduce((shown, secret) => shown.replaceAll(secret, '***'), text);
  error.message = clean(error.message);
  if (error.stack !== undefined) error.stack = clean(error.stack);
  for (const field of ['stderr', 'stdout', 'cmd']) {
    const value: unknown = Reflect.get(error, field);
    if (typeof value === 'string') Reflect.set(error, field, clean(value));
  }
}
