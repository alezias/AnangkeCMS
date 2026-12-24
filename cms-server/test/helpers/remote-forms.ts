/** The text that must never show: the sign-in of each remote below. */
export const SIGN_IN = 'hunter2';

/** Remotes of no clear form. Each holds `SIGN_IN` where a sign-in can be. */
export const UNCLEAR_REMOTES: readonly string[] = [
  '"https://u:hunter2@host/o/r.git"',
  "'u:hunter2@host:o/r.git'",
  ' https://u:hunter2@host/o/r.git',
  'https://u:hunter2@host/o/r.git ',
  'git::https://u:hunter2@host/o/r.git',
  'https:/u:hunter2@host/o/r.git',
  'u:hunter2@github.com:o/r.git',
  'https://u:12/hunter2@host/o/r.git',
  'https://u:pa#hunter2@host/o/r.git',
  'https://u:pa?hunter2@host/o/r.git',
  // A token user name before a colon, and the token before such a name.
  'x-access-token:hunter2',
  'oauth2:hunter2',
  'hunter2:x-oauth-basic',
  // A parameter after `;`.
  'https://host/r;token=hunter2',
  // A full-width `@`.
  'https://u:hunter2\uFF20host/r',
  // A URL whose user info is percent-encoded as a whole, which must not read as `host:path`.
  'https://u%3Ahunter2%40host/r',
  'https:/u%3Ahunter2%40host/r',
  // A second `@` in the user info: programs split at different ones.
  'https://u:a@hunter2@host/r',
];

/** What git or ssh can print of a remote: all of it, or any part from its sign-in on. */
export function echoesOf(remote: string): string {
  const from = remote.slice(remote.indexOf(SIGN_IN));
  return [
    `fatal: unable to access '${remote}': failed`,
    `ssh: Could not resolve hostname u: ${from}`,
    `fatal: '${from}' does not appear to be a git repository`,
  ].join('\n');
}
