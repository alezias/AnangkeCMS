// Worktrees for task branches. Run from the repo root:
//   npm run worktree -- new <id> <slug> [--own-install]   add task/<id>-<slug> from main, then link
//   npm run worktree -- link <dir> [--replace]             build or refresh node_modules junctions
//                                                          (--replace: first remove the folder's linked node_modules)
//   npm run worktree -- remove <dir> [--force]             unlink, delete the folder, then git worktree prune (keeps the branch)
//   npm run worktree -- guard                              exits 1 in a linked worktree (root preinstall; it only warns)
// remove and link never touch the main checkout, and remove only deletes a worktree of this repo.
// The folders live in <CMSProject>\avc-wt\<id>, next to the repo. See docs/development.md, "Worktrees".
import { spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  rmSync,
} from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  findLinks,
  hasRealInternal,
  isLinkedModules,
  linkInternal,
  linkModules,
  linkPointsInside,
  MARKER,
  removeInternalLink,
  removeLinkedModules,
  unlinkLink,
} from './lib/link-modules.ts';

const ID = /^\d+\.\d+[a-z]$/;
const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const DEPENDENCY_KEYS = [
  'dependencies',
  'devDependencies',
  'optionalDependencies',
  'peerDependencies',
  'overrides',
  'workspaces',
] as const;

function git(
  cwd: string,
  args: string[],
): { status: number | null; stdout: string; stderr: string } {
  const result = spawnSync('git', args, {
    cwd,
    encoding: 'utf8',
    windowsHide: true,
  });
  return {
    status: result.status,
    stdout: result.stdout,
    stderr: result.stderr,
  };
}

function gitText(cwd: string, args: string[]): string {
  const result = git(cwd, args);
  if (result.status !== 0)
    throw new Error(`git ${args.join(' ')} failed: ${result.stderr.trim()}`);
  return result.stdout.trim();
}

export function worktreesDir(mainRoot: string): string {
  return join(dirname(mainRoot), 'avc-wt');
}

// The dependency fields of package.json (scripts and metadata do not change what is installed).
function dependencyShape(path: string): string {
  const manifest = JSON.parse(readFileSync(path, 'utf8')) as Record<
    string,
    unknown
  >;
  return JSON.stringify(
    DEPENDENCY_KEYS.map((key) => [key, manifest[key] ?? null]),
  );
}

// The first file whose dependencies differ from main's, or undefined. A linked worktree shares
// main's packages, so they must match main's; otherwise the task needs its own install.
export function lockfileMismatch(
  mainRoot: string,
  worktreeRoot: string,
): string | undefined {
  if (
    dependencyShape(join(mainRoot, 'package.json')) !==
    dependencyShape(join(worktreeRoot, 'package.json'))
  ) {
    return 'package.json';
  }
  const lockInMain = readFileSync(join(mainRoot, 'package-lock.json'), 'utf8');
  const lockInWorktree = readFileSync(
    join(worktreeRoot, 'package-lock.json'),
    'utf8',
  );
  return lockInMain === lockInWorktree ? undefined : 'package-lock.json';
}

function setUp(mainRoot: string, dir: string, ownInstall: boolean): void {
  if (linkInternal(mainRoot, dir)) console.log(`linked internal/ into ${dir}`);
  if (ownInstall) {
    const install = spawnSync('npm ci', {
      cwd: dir,
      stdio: 'inherit',
      shell: true,
    });
    if (install.status !== 0) throw new Error(`npm ci failed in ${dir}`);
    return;
  }
  const mismatch = lockfileMismatch(mainRoot, dir);
  if (mismatch !== undefined) {
    throw new Error(
      `${mismatch} differs from main's. Merge main into the branch first, or use --own-install.`,
    );
  }
  const summary = linkModules(mainRoot, dir);
  console.log(
    `linked ${summary.linked} packages, copied ${summary.copied} files into ${dir}`,
  );
}

export function newWorktree(
  mainRoot: string,
  id: string,
  slug: string,
  ownInstall: boolean,
): string {
  if (!ID.test(id)) throw new Error(`task id "${id}" must look like 2.1n`);
  if (!SLUG.test(slug))
    throw new Error(`slug "${slug}" must be lowercase words joined by dashes`);
  const branch = `task/${id}-${slug}`;
  const dir = join(worktreesDir(mainRoot), id);
  if (existsSync(dir)) throw new Error(`${dir} already exists`);
  if (
    git(mainRoot, ['rev-parse', '--verify', '--quiet', `refs/heads/${branch}`])
      .status === 0
  ) {
    throw new Error(`branch ${branch} already exists`);
  }
  mkdirSync(worktreesDir(mainRoot), { recursive: true });
  gitText(mainRoot, ['worktree', 'add', '-b', branch, dir, 'main']);
  try {
    setUp(mainRoot, dir, ownInstall);
  } catch (error) {
    throw new Error(
      `worktree ${dir} is created on ${branch}, but setup failed: ${(error as Error).message}. ` +
        'Fix it and run `link`, or `remove` the worktree.',
    );
  }
  return dir;
}

// True when dir is the main checkout, compared by realpath so a junction or another spelling is caught too.
function isMainCheckout(mainRoot: string, dir: string): boolean {
  return (
    existsSync(dir) &&
    realpathSync.native(dir) === realpathSync.native(mainRoot)
  );
}

interface ListedWorktree {
  readonly path: string;
  readonly locked: boolean;
}

// The folders git lists as worktrees of the repo, main included, as real paths, and whether git reports each locked.
function listedWorktrees(mainRoot: string): ListedWorktree[] {
  const listed: ListedWorktree[] = [];
  for (const block of gitText(mainRoot, [
    'worktree',
    'list',
    '--porcelain',
  ]).split(/\r?\n\r?\n/)) {
    const lines = block.split(/\r?\n/);
    const head = lines.find((line) => line.startsWith('worktree '));
    if (head === undefined) continue;
    const path = head.slice('worktree '.length);
    if (!existsSync(path)) continue;
    listed.push({
      path: realpathSync.native(path),
      locked: lines.some(
        (line) => line === 'locked' || line.startsWith('locked '),
      ),
    });
  }
  return listed;
}

// True when the worktree's index holds a submodule (a gitlink, mode 160000), which git worktree remove refuses.
function holdsSubmodule(worktree: string): boolean {
  return gitText(worktree, ['ls-files', '--stage'])
    .split('\n')
    .some((line) => line.startsWith('160000 '));
}

// The merge or rebase still in progress in the worktree, or undefined. Its state lives in the worktree's own git
// folder, so deleting the folder loses it. git itself removes a clean worktree that is in one of these; remove refuses.
function operationInProgress(worktree: string): string | undefined {
  const states: readonly (readonly [string, string])[] = [
    ['MERGE_HEAD', 'a merge'],
    ['rebase-merge', 'a rebase'],
    ['rebase-apply', 'a rebase'],
  ];
  for (const [gitPath, label] of states) {
    const path = resolve(
      worktree,
      gitText(worktree, ['rev-parse', '--git-path', gitPath]),
    );
    if (existsSync(path)) return label;
  }
  return undefined;
}

// `replace` first removes the folder's own linked node_modules; a real install is refused.
export function linkWorktree(
  mainRoot: string,
  dir: string,
  replace: boolean,
): void {
  const abs = resolve(dir);
  if (isMainCheckout(mainRoot, abs)) {
    throw new Error(
      `${abs} is the main checkout; worktree.ts never removes or relinks it`,
    );
  }
  if (replace) removeLinkedModules(abs);
  setUp(mainRoot, abs, false);
}

// The steps of removeWorktree that a test replaces to simulate a failure. The defaults are the real ones.
export interface RemoveSteps {
  readonly unlink: (path: string) => void;
  readonly deleteFolder: (path: string) => void;
}

function deleteTree(path: string): void {
  rmSync(path, { recursive: true, force: true });
}

// Every link under dir that does not resolve to a place inside it. A link whose target is gone counts too.
function outsideLinks(dir: string): string[] {
  return findLinks(dir).filter((link) => !linkPointsInside(link, dir));
}

// Unlinks one link, or stops the removal with a message that names it and says what is left (state). The link
// is never followed.
function unlinkOrStop(
  link: string,
  unlink: (path: string) => void,
  state: string,
): void {
  try {
    unlink(link);
  } catch (error) {
    throw new Error(
      `${link} is a link that could not be unlinked (${(error as Error).message}); ${state}. Remove it by hand, then run remove again`,
    );
  }
}

export function removeWorktree(
  mainRoot: string,
  dir: string,
  force: boolean,
  steps: Partial<RemoveSteps> = {},
): void {
  const { unlink = unlinkLink, deleteFolder = deleteTree } = steps;
  const abs = existsSync(dir) ? realpathSync.native(dir) : resolve(dir);
  if (isMainCheckout(mainRoot, abs)) {
    throw new Error(
      `${abs} is the main checkout; worktree.ts never removes or relinks it`,
    );
  }
  const listed = listedWorktrees(mainRoot).find(
    (worktree) => worktree.path === abs,
  );
  if (listed === undefined) {
    throw new Error(`${abs} is not a worktree of this repository`);
  }
  // git refuses a locked worktree unless it is locked twice and forced. remove refuses it even with --force.
  if (listed.locked) {
    throw new Error(
      `${abs} is locked; run git worktree unlock ${abs} first. remove refuses a locked worktree, even with --force`,
    );
  }
  const operation = operationInProgress(abs);
  if (!force && operation !== undefined) {
    throw new Error(
      `${abs} has ${operation} in progress; finish or abort it, or pass --force`,
    );
  }
  if (!force && holdsSubmodule(abs)) {
    throw new Error(
      `${abs} contains a submodule, which git worktree remove also refuses; pass --force to remove it`,
    );
  }
  if (!force && hasRealInternal(abs)) {
    throw new Error(
      `${join(abs, 'internal')} is a real folder, not a link, and removing the worktree would delete it; move its files out, or pass --force`,
    );
  }
  if (!force && gitText(abs, ['status', '--porcelain']) !== '') {
    throw new Error(
      `${abs} has changes; commit or stash them, or pass --force`,
    );
  }
  removeInternalLink(abs);
  // Every link that points outside the worktree is unlinked first, at any depth (the preview build leaves
  // some inside .build), without following it. The folder is scanned again and nothing is deleted until
  // no such link is left, so a deletion can never reach the main checkout through one.
  const outside = outsideLinks(abs);
  for (const link of outside) unlinkOrStop(link, unlink, 'nothing was deleted');
  console.log(
    `unlinked ${outside.length} links that pointed outside the worktree`,
  );
  const left = outsideLinks(abs);
  if (left.length > 0) {
    throw new Error(
      `${left[0]} is still a link that points outside the worktree after it was unlinked; nothing was deleted. Remove it by hand, then run remove again`,
    );
  }
  // A node_modules without the marker is a real install: it is not removed here, and the unlinking of
  // links below covers the links it holds.
  if (isLinkedModules(abs)) {
    removeLinkedModules(abs, unlink);
    console.log(`removed ${join(abs, 'node_modules')}`);
  }
  // npm's workspace links of an own install point into the worktree: they are removed as links too.
  for (const link of findLinks(abs))
    unlinkOrStop(link, unlink, 'the folder was not deleted');
  // The folder goes before git sees it: git worktree remove would follow a link left in it.
  deleteFolder(abs);
  gitText(mainRoot, ['worktree', 'prune']);
}

// Exit code for the root preinstall: 1 when the folder is a linked worktree. npm 11 runs preinstall
// after the packages are installed, so this only warns: the install has already replaced the links.
export function guardLinked(dir: string): number {
  if (!existsSync(join(dir, 'node_modules', MARKER))) return 0;
  console.error(
    'This worktree shares node_modules with main (linked by `npm run worktree`). An install here ' +
      'replaced the shared links with this worktree alone. For a task that changes dependencies, ' +
      'use `new --own-install`. To go back to the shared packages, run `link <dir> --replace`.',
  );
  return 1;
}

// The main checkout, found through git's common folder, so the commands work from a linked worktree too.
export function mainCheckout(cwd: string): string {
  const commonDir = gitText(cwd, [
    'rev-parse',
    '--path-format=absolute',
    '--git-common-dir',
  ]);
  return realpathSync(dirname(commonDir));
}

function main(argv: string[]): number {
  const [command, ...rest] = argv;
  const force = rest.includes('--force');
  const ownInstall = rest.includes('--own-install');
  const replace = rest.includes('--replace');
  const args = rest.filter((arg) => !arg.startsWith('--'));
  try {
    switch (command) {
      case 'new': {
        const [id, slug] = args;
        if (id === undefined || slug === undefined)
          throw new Error('usage: new <id> <slug> [--own-install]');
        console.log(
          `created ${newWorktree(mainCheckout(process.cwd()), id, slug, ownInstall)}`,
        );
        return 0;
      }
      case 'link':
        if (args[0] === undefined)
          throw new Error('usage: link <dir> [--replace]');
        linkWorktree(mainCheckout(process.cwd()), args[0], replace);
        return 0;
      case 'remove': {
        if (args[0] === undefined)
          throw new Error('usage: remove <dir> [--force]');
        removeWorktree(mainCheckout(process.cwd()), args[0], force);
        return 0;
      }
      case 'guard':
        return guardLinked(process.cwd());
      default:
        throw new Error('usage: worktree.ts new | link | remove | guard');
    }
  } catch (error) {
    console.error((error as Error).message);
    return 1;
  }
}

if (
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
  process.exitCode = main(process.argv.slice(2));
}
