// Starts the fake git host of git-http-server.ts, and makes the bare repo it serves.
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

export interface GitHost {
  /** The clone URL of the served repo. */
  readonly url: string;
  stop(): Promise<void>;
}

/** A bare repo at `<root>/site.git` with one commit on `main`. */
export async function bareRepo(root: string): Promise<string> {
  const seed = join(root, 'seed');
  const bare = join(root, 'site.git');
  await mkdir(seed, { recursive: true });
  const git = (cwd: string, args: string[]) =>
    execFileSync('git', args, { cwd, stdio: 'pipe' });
  git(root, ['init', '--quiet', '--bare', '--initial-branch=main', bare]);
  git(seed, ['init', '--quiet', '--initial-branch=main']);
  await writeFile(join(seed, 'page.md'), 'one\n');
  git(seed, ['add', 'page.md']);
  git(seed, [
    ...['-c', 'user.name=t', '-c', 'user.email=t@example.com'],
    ...['commit', '--quiet', '-m', 'first'],
  ]);
  git(seed, ['push', '--quiet', bare, 'main']);
  return bare;
}

/** Serves `<root>/site.git` to the sign-in `x-access-token:<token>`. `readOnly` refuses every push. */
export async function startGitHost(
  root: string,
  token: string,
  { readOnly = false } = {},
): Promise<GitHost> {
  const child = spawn(
    process.execPath,
    [
      join(import.meta.dirname, 'git-http-server.ts'),
      root,
      token,
      ...(readOnly ? ['read-only'] : []),
    ],
    { stdio: ['ignore', 'pipe', 'inherit'] },
  );
  const [first] = (await once(child.stdout, 'data')) as [Buffer];
  return {
    url: `http://127.0.0.1:${Number(first.toString())}/site.git`,
    async stop() {
      const exited = once(child, 'exit');
      child.kill();
      await exited;
    },
  };
}
