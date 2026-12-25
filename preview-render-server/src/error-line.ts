// The text of a failed render that leaves the node for the browser: one line, without the secrets of the environment and
// without this machine's folders. The log keeps the whole error; only the answer is cut.
import { existsSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';

/** Names of environment variables whose value is a secret. The short words count only as a whole part of a name, so
 *  `PATH`, `AUTHOR` and the shell's `PWD` are not secrets. */
const SECRET_NAME =
  /TOKEN|SECRET|KEY|PASSWORD|PASSWD|CREDENTIAL|DATABASE_URL|CONNECTION_STRING|(^|_)(PAT|AUTH)$|_(PWD|DSN)$/i;
/** The value of a query parameter whose name says it signs in. */
const SECRET_QUERY =
  /([?&][^=&\s'"?#]*(?:token|secret|key|password|passwd|credential|signature|sig|auth)=)[^&\s'"#]+/gi;
/** Eight characters or more, so that the word after `Bearer` in a sentence stays. */
const BEARER = /\b(Bearer\s+)[\w.~+/=-]{8,}/gi;
/** A shorter value is no secret, and replacing it would mangle the text. */
const MIN_SECRET = 4;
const MAX_LENGTH = 300;

export interface ErrorLineOptions {
  readonly env?: Readonly<Record<string, string | undefined>>;
  /** Folders of this machine, the innermost first, each with the name it is shown by. */
  readonly folders?: ReadonlyArray<readonly [string, string]>;
  readonly exists?: (path: string) => boolean;
}

// An absolute path in quotes (it may hold spaces), or a bare one. A `/` after a name, a dot or another slash starts no path.
const PATH =
  /(?<=(['"`]))(?:[A-Za-z]:[\\/]|\\\\|\/)(?:(?!\1).)+(?=\1)|(?<![\w.~/\\-])(?:[A-Za-z]:[\\/]|\\\\|\/)[^\s'"`:*?<>|()]+/g;

/** The first non-empty line of `text`, safe to send to the browser. */
export function safeErrorLine(
  text: string,
  {
    env = process.env,
    folders = [
      [process.cwd(), '.'],
      [tmpdir(), '.'],
      [homedir(), '~'],
    ],
    exists = existsSync,
  }: ErrorLineOptions = {},
): string {
  // Secrets go first, on the whole text: a cut could leave a part of one.
  const secrets = Object.entries(env)
    .filter(([name]) => SECRET_NAME.test(name))
    .map(([, value]) => value ?? '')
    .filter((value) => value.length >= MIN_SECRET)
    .sort((a, b) => b.length - a.length);
  let shown = text;
  for (const secret of secrets) shown = shown.replaceAll(secret, '***');
  shown =
    shown
      .split(/[\r\n\u2028\u2029]/)
      .map((part) => part.trim())
      .find((part) => part !== '') ?? '';
  shown = shown
    // Up to the last `@` of the host part: a password may hold one, and a token may stand alone before it.
    .replace(/\/\/[^/\s'"]+@/g, '//***@')
    .replace(SECRET_QUERY, '$1***')
    .replace(BEARER, '$1***')
    .replace(/file:\/\/(?:\/(?=[A-Za-z]:))?/g, '');
  for (const [folder, name] of folders) {
    // An empty folder or a root would rewrite every path.
    if (folder.length < 2) continue;
    for (const form of [folder, folder.replaceAll('\\', '/')]) {
      const escaped = form.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      shown = shown.replace(new RegExp(`${escaped}(?![\\w.-])`, 'g'), name);
    }
  }
  shown = shown.replace(PATH, (path) => {
    // `/blog/post` is an address of the site: a path from the root is one of this machine only when its first folder is here.
    const first = /^\/(?!\/)[^/]+/.exec(path)?.[0];
    if (path.startsWith('/') && (first === undefined || !exists(first)))
      return path;
    return path.split(/[\\/]/).filter(Boolean).at(-1) ?? path;
  });
  return shown.length > MAX_LENGTH ? `${shown.slice(0, MAX_LENGTH)}…` : shown;
}
