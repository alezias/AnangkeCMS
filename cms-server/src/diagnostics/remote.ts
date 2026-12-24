// The remote as a problem report shows it: a URL with its user name, password and query string
// removed. A remote with no `scheme://` (an scp-like `git@host:repo`, a local path) has no credentials in the URL sense and
// is returned as it is; scrub.ts makes any path in it relative.
const SCHEME = /^[a-z][a-z0-9+.-]*:\/\//i;
// The user info of the authority: everything up to the last `@` before the path, the query or the fragment.
const USER_INFO = /^([a-z][a-z0-9+.-]*:\/\/)([^/?#]*)@/i;

/** The remote with its user info, query and fragment removed. */
export function remoteForReport(remote: string): string {
  if (!SCHEME.test(remote)) return remote;
  return remote.replace(USER_INFO, '$1').replace(/[?#][\s\S]*$/, '');
}

// A URL whose authority ends at its first `/`, `?` or `#`. An `@` after that may belong to a password that
// holds one of those characters, so such a URL does not match.
const PLAIN_URL = /^[a-z][a-z0-9+.-]*:\/\/[^\s"'\\/?#]*(?:[/?#][^\s"'\\@]*)?$/i;
// `user@host:path` or `host:path`. A second colon or a sign-in anywhere else does not match.
const SCP_LIKE = /^(?:[\w.-]+@)?([\w.-]{2,}:[^\s"'@:?#]*)$/;
// A local path: no colon but the one of a drive letter, and nothing that starts a sign-in or a query.
const LOCAL_PATH = /^(?:[a-z]:[\\/])?[^"':@?#\p{Cc}]*$/iu;

/**
 * The remote with its sign-in removed, only when its form leaves no doubt about where the sign-in is.
 * Undefined for any other text, which must not be printed. Stricter than remoteForReport.
 */
export function remoteWithoutSignIn(remote: string): string | undefined {
  if (PLAIN_URL.test(remote)) return remoteForReport(remote);
  const scp = SCP_LIKE.exec(remote)?.[1];
  if (scp !== undefined) return scp;
  return LOCAL_PATH.test(remote) && remote === remote.trim()
    ? remote
    : undefined;
}

/** The user name and the password of a remote URL: text that a report must not show. Empty for a remote without them. */
export function credentialsOf(remote: string): string[] {
  const userInfo = USER_INFO.exec(remote)?.[2];
  if (userInfo === undefined) return [];
  const colon = userInfo.indexOf(':');
  const parts =
    colon === -1
      ? [userInfo]
      : [userInfo.slice(0, colon), userInfo.slice(colon + 1)];
  return parts.filter((part) => part !== '');
}

/** The values of a remote URL's query string that are long enough to be a secret and not a common letter (a value of one or
 *  two characters would hide every such letter in a report). The query goes from the remote field, but a failed git
 *  operation can print the whole URL in an error. */
export function queryValuesOf(remote: string): string[] {
  if (!SCHEME.test(remote)) return [];
  const query = /\?([^#]*)/.exec(beforeHashOf(remote))?.[1] ?? '';
  return query
    .split('&')
    .map((pair) => pair.slice(pair.indexOf('=') + 1))
    .filter((value) => value.length >= 4);
}

/** The remote up to its first `#`: a `?` after that hash belongs to the fragment, not to a query. */
function beforeHashOf(remote: string): string {
  return remote.split('#', 1)[0] ?? '';
}

/** The query and the fragment of a remote URL, each with its `?` or `#`, as an error can echo them: removed wherever they
 *  occur. A query starts at a `?` before the first `#`. Empty parts are left out. */
export function queryAndFragmentTextOf(remote: string): string[] {
  if (!SCHEME.test(remote)) return [];
  const head = beforeHashOf(remote);
  const query = /\?[^#]*/.exec(head)?.[0] ?? '';
  const fragment = remote.slice(head.length);
  return [query, fragment].filter((part) => part.length > 1);
}

const ABSOLUTE_PATH = /^(?:\/|[a-z]:[\\/]|\\\\)/i;

/** A remote that is a local absolute path and was not made relative by the scrubber: only its last name shows, since
 *  where it lives on this machine is not for a report. Any other remote is returned as it is. */
export function hideLocalPath(remote: string): string {
  if (!ABSOLUTE_PATH.test(remote)) return remote;
  const name = remote
    .split(/[\\/]/)
    .filter((part) => part !== '')
    .pop();
  return `<local path>/${name ?? ''}`;
}
