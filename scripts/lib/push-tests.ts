// Which unit tests a push runs. Pure: scripts/pre-push.ts reads git and starts Vitest.

/** One line git gives the pre-push hook. */
export interface PushedRef {
  readonly localSha: string;
  readonly remoteRef: string;
  readonly remoteSha: string;
}

export function parsePushedRefs(input: string): PushedRef[] {
  return input
    .split('\n')
    .map((line) => line.trim().split(/\s+/))
    .flatMap(([, localSha, remoteRef, remoteSha]) =>
      localSha === undefined ||
      remoteRef === undefined ||
      remoteSha === undefined
        ? []
        : [{ localSha, remoteRef, remoteSha }],
    );
}

/** The all-zero id git uses for "no commit": a deleted branch, or one the remote does not have. */
export const isNoCommit = (sha: string): boolean => /^0+$/.test(sha);

/** The output of a git command, or undefined when it failed. */
export type Git = (args: readonly string[]) => string | undefined;

/** The files that differ between two commits. A renamed file is listed under both names. */
function filesBetween(git: Git, from: string, to: string): string[] {
  const names = git([
    '-c',
    'core.quotePath=false',
    'diff',
    '--name-only',
    '--no-renames',
    from,
    to,
  ]);
  return (names ?? '').split('\n').filter((line) => line !== '');
}

/** The files a push of `HEAD` changes on branches that are at `remoteShas`, or undefined without a merge base. What a merge
 *  of `main` brings is left out: a file counts only when the branch changed it, now or in what it pushed before. Without the
 *  second, a file that the branch added, pushed and now deletes or puts back is missed. */
export function changedFiles(
  git: Git,
  remoteShas: readonly string[],
): string[] | undefined {
  const base = git(['merge-base', 'origin/main', 'HEAD']);
  if (base === undefined) return undefined;
  const own = filesBetween(git, base, 'HEAD');
  const files = remoteShas.flatMap((remote) => {
    if (
      isNoCommit(remote) ||
      git(['cat-file', '-e', `${remote}^{commit}`]) === undefined
    )
      return own;
    const before = git(['merge-base', 'origin/main', remote]);
    const earlier =
      before === undefined ? [] : filesBetween(git, before, remote);
    const pushed = new Set(filesBetween(git, remote, 'HEAD'));
    return [...own, ...earlier].filter((file) => pushed.has(file));
  });
  return [...new Set(files)].sort();
}

export interface PushTests {
  /** Changed files, whose related tests run in every package but cms-server. A deleted file stays in: a test that still
   *  reaches its path must run, and fail. */
  readonly related: string[];
  /** The cms-server test files to run: the changed ones, and the one next to each changed source. */
  readonly server: string[];
}

const SERVER = 'cms-server/';
const OTHER_SUITES = /\/test\/(?:e2e|browser)\/|\.(?:e2e|browser)\.test\.tsx?$/;

/** cms-server's related tests take minutes (they make real git repositories), so only the closest ones run there. */
export function testsOfPush(
  changed: readonly string[],
  exists: (file: string) => boolean,
): PushTests {
  const code = changed.filter(
    (file) =>
      /\.(?:[cm]?[jt]sx?|json|astro|css)$/.test(file) &&
      !OTHER_SUITES.test(file),
  );
  const server = code
    .filter((file) => file.startsWith(SERVER) && file.endsWith('.ts'))
    .map((file) =>
      file.endsWith('.test.ts') ? file : file.replace(/\.ts$/, '.test.ts'),
    );
  return {
    related: [...code].sort(),
    server: [...new Set(server)].filter(exists).sort(),
  };
}
