// Spike, not for main: starts the site's code as the image's second user.
import { readFileSync } from 'node:fs';

const SITE_USER = 'site';
// CAP_KILL, CAP_SETGID and CAP_SETUID, as bits of the CapAmb line.
const NEEDED = 0xe0n;

/** True when this process holds the three abilities the entrypoint gives the server. */
export function canSwitchUser(): boolean {
  if (process.platform !== 'linux') return false;
  const ambient = /^CapAmb:\s*([0-9a-f]+)/m.exec(
    readFileSync('/proc/self/status', 'utf8'),
  )?.[1];
  return ambient !== undefined && (BigInt(`0x${ambient}`) & NEEDED) === NEEDED;
}

/** The command that runs `command` as the second user with no abilities, or the same command when that is not possible. */
export function asSiteUser(
  command: string,
  args: readonly string[],
): { command: string; args: string[] } {
  if (!canSwitchUser()) return { command, args: [...args] };
  return {
    command: '/usr/bin/setpriv',
    args: [
      `--reuid=${SITE_USER}`,
      `--regid=${SITE_USER}`,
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
