// What may be shown of a remote. Its sign-in (the user, the password, the query) never shows. A remote whose
// form leaves a doubt about where the sign-in is does not show at all, and neither does what git printed about it.
import { redactText } from './redact-text.ts';

const SCHEME = /^[a-z][a-z0-9+.-]*:\/\//i;
// The user info of the authority: everything up to the last `@` before the path, the query or the fragment.
const USER_INFO = /^([a-z][a-z0-9+.-]*:\/\/)([^/?#]*)@/i;
// A URL of plain parts: a host name or a bracketed address, a numeric port and an ordinary path. Anything else
// in those parts, or an `@` after the authority, may belong to a sign-in written another way.
const PLAIN_URL =
  /^[a-z][a-z0-9+.-]*:\/\/(?:[^\s"'\\/?#@]*@)?(?:\[[\da-f:.%]*\]|[\p{L}\p{M}\p{N}._-]*)(?::\d*)?(?:\/[\p{L}\p{M}\p{N}._~%*+:/-]*)?(?:[?#][^\s@]*)?$/iu;
// `user@host:path` or `host:path`, with a path of ordinary characters.
const SCP_LIKE = /^(?:([\w.-]+)@)?([\w.-]{2,}):([\p{L}\p{M}\p{N}._~%*+/-]*)$/u;
// A text that starts like a URL, which is never `host:path`: a scheme with `//`, or a transport name as the host.
const URL_START =
  /^(?:[a-z][a-z0-9+.-]*:\/\/|(?:[\w.-]+@)?(?:https?|ssh|git|ftps?|file):\/)/i;
// User names that hosting services use for a sign-in by token. Without `@`, `name:token` reads like
// `host:path`, so these are the ones that can be told apart from an ssh alias.
const TOKEN_USER =
  /^(?:x-access-token|x-token-auth|x-oauth-basic|oauth2|gitlab-ci-token)$/i;
// A local path: no colon but the one of a drive letter, and nothing that starts a sign-in or a query.
const LOCAL_PATH = /^(?:[a-z]:[\\/])?[^"':@?#\p{Cc}]*$/iu;

/** What stands in place of a text that could hold a sign-in that cannot be told apart. */
export const HIDDEN = "hidden: the remote's form is not clear";

/**
 * The remote with its sign-in removed, only when its form leaves no doubt about where the sign-in is.
 * Undefined for any other text, which must not be printed.
 */
export function remoteWithoutSignIn(remote: string): string | undefined {
  if (PLAIN_URL.test(remote))
    return remote.replace(USER_INFO, '$1').replace(/[?#][\s\S]*$/, '');
  const scp = URL_START.test(remote) ? null : SCP_LIKE.exec(remote);
  if (scp !== null) {
    const [, user, host = '', path = ''] = scp;
    // A token may also stand before the colon, with the known name after it.
    if (
      user === undefined &&
      (TOKEN_USER.test(host) || path.toLowerCase() === 'x-oauth-basic')
    )
      return undefined;
    return `${host}:${path}`;
  }
  return LOCAL_PATH.test(remote) && remote === remote.trim()
    ? remote
    : undefined;
}

// A part of a sign-in as the remote holds it, and as a program prints it once it has decoded it.
function withDecoded(text: string): string[] {
  try {
    return [...new Set([text, decodeURIComponent(text)])];
  } catch {
    return [text];
  }
}

/**
 * The user name, the password and the query values of a remote of a clear form: text that must not show
 * wherever an error echoes it. The user name `git` is no secret, and hiding it would hide every "git".
 */
export function signInValuesOf(remote: string): string[] {
  if (remoteWithoutSignIn(remote) === undefined) return [];
  const scpUser = SCP_LIKE.exec(remote)?.[1];
  const names = scpUser === undefined ? credentialsOf(remote) : [scpUser];
  return [
    // The first is the user name. A password is always a secret, whatever it says.
    ...names.filter((name, index) => index > 0 || name !== 'git'),
    ...queryValuesOf(remote),
  ].flatMap(withDecoded);
}

/**
 * `text`, which may quote what git or ssh printed about `remote`, with that remote's sign-in and `secrets`
 * removed. `HIDDEN` when the remote's form is not clear, since a part of it cannot be recognised then.
 */
export function withoutSignIn(
  text: string,
  remote: string,
  secrets: readonly string[] = [],
): string {
  if (remoteWithoutSignIn(remote) === undefined) return HIDDEN;
  const userInfo = USER_INFO.exec(remote)?.[2] ?? SCP_LIKE.exec(remote)?.[1];
  let shown = text;
  // ssh names the address as `user@host`, outside any URL.
  if (userInfo !== undefined && userInfo !== '' && userInfo !== 'git')
    for (const form of withDecoded(userInfo))
      shown = shown.replaceAll(`${form}@`, '');
  return redactText(
    shown,
    [...secrets, ...signInValuesOf(remote)],
    queryAndFragmentTextOf(remote),
  );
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
