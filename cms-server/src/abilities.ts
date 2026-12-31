// The abilities (Linux capabilities) that the container image leaves the server, so that it can start the site's code
// as another user and stop it. They pass to every child by themselves, so each child is started without them.
import { readFileSync } from 'node:fs';

/** A program and its arguments. */
export interface Command {
  readonly command: string;
  readonly args: readonly string[];
}

const SETPRIV = '/usr/bin/setpriv';
// CAP_KILL (bit 5), CAP_SETGID (6) and CAP_SETUID (7).
const SWITCH_USER = 0xe0n;

/** The abilities that pass to a child of the process whose `/proc/<pid>/status` is `status`. None when it does not say. */
function ambientOf(status: string): bigint {
  const digits = /^CapAmb:\s*([0-9a-f]+)$/m.exec(status)?.[1];
  return digits === undefined ? 0n : BigInt(`0x${digits}`);
}

/** The status of a process, or an empty text when there is none to read (another system than Linux). */
export function readProcessStatus(pid: number | 'self' = 'self'): string {
  try {
    return readFileSync(`/proc/${pid}/status`, 'utf8');
  } catch {
    return '';
  }
}

/** Whether the process of `status` can start a child as another user, and stop it. */
export function canSwitchUser(status: string): boolean {
  return (ambientOf(status) & SWITCH_USER) === SWITCH_USER;
}

/** `command`, started without the abilities of the process of `status`. The same command when it has none. */
export function withoutAbilities(
  { command, args }: Command,
  status: string = readProcessStatus(),
): Command {
  if (ambientOf(status) === 0n) return { command, args };
  return {
    command: SETPRIV,
    args: ['--inh-caps=-all', '--ambient-caps=-all', '--', command, ...args],
  };
}

/** `command`, run as `user` with no abilities and no way to gain any. */
export function asUser(user: string, { command, args }: Command): Command {
  return {
    command: SETPRIV,
    args: [
      `--reuid=${user}`,
      `--regid=${user}`,
      '--init-groups',
      '--inh-caps=-all',
      '--ambient-caps=-all',
      '--no-new-privs',
      '--',
      command,
      ...args,
    ],
  };
}
