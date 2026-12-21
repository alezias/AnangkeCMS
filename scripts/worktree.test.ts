import { spawnSync } from 'node:child_process';
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MARKER, removeLinkedModules, unlinkLink } from './lib/link-modules.ts';
import {
  guardLinked,
  linkWorktree,
  lockfileMismatch,
  newWorktree,
  removeWorktree,
} from './worktree.ts';

// Each test runs in its own temp folder: a real git repo with one commit on `main`, and
// a node_modules folder that the commit does not track (as in the real repo).
let root: string;
let main: string;

function git(cwd: string, args: string[]): string {
  const result = spawnSync('git', args, { cwd, encoding: 'utf8' });
  if (result.status !== 0)
    throw new Error(`git ${args.join(' ')}: ${result.stderr}`);
  return result.stdout.trim();
}

function write(path: string, content: string): void {
  mkdirSync(join(path, '..'), { recursive: true });
  writeFileSync(path, content);
}

// A junction (a directory link on Windows), as link-modules makes them.
function linkDir(target: string, path: string): void {
  symlinkSync(target, path, process.platform === 'win32' ? 'junction' : 'dir');
}

// The 8.3 short spelling of an existing folder (C:\Users\RUNNER~1 on a Windows runner), or undefined when
// there is none. realpathSync keeps such a spelling as written, so it is the spelling a guard must not trust.
function shortSpelling(path: string): string | undefined {
  if (process.platform !== 'win32') return undefined;
  const script = `(New-Object -ComObject Scripting.FileSystemObject).GetFolder('${path.replace(/'/g, "''")}').ShortPath`;
  const result = spawnSync(
    'powershell',
    ['-NoProfile', '-NonInteractive', '-Command', script],
    { encoding: 'utf8', windowsHide: true },
  );
  const short = result.stdout.trim();
  return short === '' || short.toLowerCase() === path.toLowerCase()
    ? undefined
    : short;
}

// Every entry under dir, one line each. Links are listed as links and never followed; the .git
// file of a worktree, or the .git folder of main, is left out.
function snapshot(dir: string): string[] {
  const lines: string[] = [];
  const walk = (current: string, rel: string): void => {
    for (const name of readdirSync(current).sort()) {
      if (rel === '' && name === '.git') continue;
      const path = join(current, name);
      const entry = join(rel, name);
      const info = lstatSync(path);
      if (info.isSymbolicLink()) {
        lines.push(`link ${entry} -> ${readlinkSync(path)}`);
      } else if (info.isDirectory()) {
        lines.push(`dir ${entry}`);
        walk(path, entry);
      } else lines.push(`file ${entry} ${readFileSync(path, 'utf8')}`);
    }
  };
  walk(dir, '');
  return lines;
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'avc-wt-'));
  main = join(root, 'AnangkeCMS');
  mkdirSync(join(main, 'node_modules', 'left-pad'), { recursive: true });
  writeFileSync(
    join(main, 'node_modules', 'left-pad', 'index.js'),
    'main left-pad',
  );
  writeFileSync(join(main, 'package.json'), '{"name":"fixture"}\n');
  writeFileSync(join(main, 'package-lock.json'), '{"lockfileVersion":3}\n');
  writeFileSync(join(main, '.gitignore'), 'node_modules/\n');
  git(main, ['init', '-b', 'main']);
  // A Windows runner may set core.autocrlf=true globally: the worktree would then get CRLF copies of the
  // LF files this fixture writes, and lockfileMismatch would see a difference that is not there.
  git(main, ['config', 'core.autocrlf', 'false']);
  // Repo-local, so merge and rebase can commit on a runner with no global git identity. The worktrees share it.
  git(main, ['config', 'user.name', 'fixture']);
  git(main, ['config', 'user.email', 'fixture@example.invalid']);
  git(main, ['add', '-A']);
  git(main, [
    '-c',
    'user.name=fixture',
    '-c',
    'user.email=fixture@example.invalid',
    'commit',
    '-m',
    'init',
  ]);
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

describe('newWorktree and removeWorktree', () => {
  it('adds a task branch and worktree from main, linked to main packages', () => {
    const dir = newWorktree(main, '2.9z', 'demo', false);
    expect(dir).toBe(join(root, 'avc-wt', '2.9z'));
    expect(git(dir, ['branch', '--show-current'])).toBe('task/2.9z-demo');
    expect(existsSync(join(dir, 'node_modules', MARKER))).toBe(true);
    expect(
      readFileSync(join(dir, 'node_modules', 'left-pad', 'index.js'), 'utf8'),
    ).toBe('main left-pad');
    expect(realpathSync(join(dir, 'node_modules', 'left-pad'))).toBe(
      realpathSync(join(main, 'node_modules', 'left-pad')),
    );
  });

  it('removes the worktree, unlinks first, and keeps the branch and main packages', () => {
    const dir = newWorktree(main, '2.9z', 'demo', false);
    removeWorktree(main, dir, false);
    expect(existsSync(dir)).toBe(false);
    expect(
      git(main, ['rev-parse', '--verify', 'refs/heads/task/2.9z-demo']).length,
    ).toBeGreaterThan(0);
    expect(
      readFileSync(join(main, 'node_modules', 'left-pad', 'index.js'), 'utf8'),
    ).toBe('main left-pad');
  });

  it('refuses a bad task id, a bad slug and an existing branch', () => {
    expect(() => newWorktree(main, 'bad', 'demo', false)).toThrow(
      /must look like 2.1n/,
    );
    expect(() => newWorktree(main, '2.9z', 'Demo Name', false)).toThrow(
      /lowercase words/,
    );
    newWorktree(main, '2.9z', 'demo', false);
    expect(() => newWorktree(main, '2.9z', 'other', false)).toThrow(
      /already exists/,
    );
    git(main, ['branch', 'task/2.9y-demo']);
    expect(() => newWorktree(main, '2.9y', 'demo', false)).toThrow(
      /branch task\/2.9y-demo already exists/,
    );
  });

  it('refuses to remove a worktree that has its own real internal folder', () => {
    const dir = newWorktree(main, '2.9z', 'demo', false);
    mkdirSync(join(dir, 'internal'), { recursive: true });
    writeFileSync(join(dir, 'internal', 'own.md'), 'own');
    expect(() => removeWorktree(main, dir, false)).toThrow(/real folder/);
    expect(readFileSync(join(dir, 'internal', 'own.md'), 'utf8')).toBe('own');
  });

  it('links internal into a new worktree and unlinks it on remove, keeping main', () => {
    // Like the real .gitignore: the internal folder is ignored, so a link to it is not a change.
    writeFileSync(join(main, '.git', 'info', 'exclude'), 'internal\n');
    mkdirSync(join(main, 'internal'), { recursive: true });
    writeFileSync(join(main, 'internal', 'plan.md'), 'plan');
    const dir = newWorktree(main, '2.9z', 'demo', false);
    expect(readFileSync(join(dir, 'internal', 'plan.md'), 'utf8')).toBe('plan');
    removeWorktree(main, dir, false);
    expect(existsSync(dir)).toBe(false);
    expect(readFileSync(join(main, 'internal', 'plan.md'), 'utf8')).toBe(
      'plan',
    );
  });

  it('refuses to remove a worktree with changes unless forced', () => {
    const dir = newWorktree(main, '2.9z', 'demo', false);
    writeFileSync(join(dir, 'note.txt'), 'uncommitted');
    expect(() => removeWorktree(main, dir, false)).toThrow(/has changes/);
    expect(existsSync(dir)).toBe(true);
  });
});

describe('removeWorktree deletes only the worktree', () => {
  it('keeps every main file after remove', () => {
    write(join(main, 'node_modules', 'other-pkg', 'index.js'), 'main other');
    const dir = newWorktree(main, '2.9z', 'demo', false);
    const before = snapshot(main);
    removeWorktree(main, dir, false);
    expect(existsSync(dir)).toBe(false);
    expect(snapshot(main)).toEqual(before);
  });

  it('keeps every main file when an unlink throws partway, and a second remove finishes', () => {
    write(join(main, 'node_modules', 'other-pkg', 'index.js'), 'main other');
    const dir = newWorktree(main, '2.9z', 'demo', false);
    const before = snapshot(main);
    const failing = join(realpathSync.native(dir), 'node_modules', 'other-pkg');
    const unlink = (path: string): void => {
      if (path === failing)
        throw new Error(`injected unlink failure at ${path}`);
      unlinkLink(path);
    };
    expect(() => removeWorktree(main, dir, false, { unlink })).toThrow(
      `injected unlink failure at ${failing}`,
    );
    expect(snapshot(main)).toEqual(before);
    expect(readdirSync(join(dir, 'node_modules')).sort()).toEqual([
      MARKER,
      'other-pkg',
    ]);
    // Git still lists main and the worktree: nothing was removed or pruned.
    expect(
      git(main, ['worktree', 'list', '--porcelain'])
        .split('\n')
        .filter((line) => line.startsWith('worktree ')),
    ).toHaveLength(2);
    removeWorktree(main, dir, false);
    expect(existsSync(dir)).toBe(false);
    expect(snapshot(main)).toEqual(before);
  });

  it('a rerun with --force finishes after the folder stayed locked, and git forgets the worktree', () => {
    const dir = newWorktree(main, '2.9z', 'demo', false);
    const before = snapshot(main);
    const locked = (): void => {
      throw new Error('EBUSY: resource busy or locked');
    };
    expect(() =>
      removeWorktree(main, dir, false, { deleteFolder: locked }),
    ).toThrow('EBUSY: resource busy or locked');
    // The links are gone and the folder is still there, but git's record is not pruned yet.
    expect(existsSync(dir)).toBe(true);
    expect(snapshot(main)).toEqual(before);
    removeWorktree(main, dir, true);
    expect(existsSync(dir)).toBe(false);
    expect(snapshot(main)).toEqual(before);
    expect(
      git(main, ['worktree', 'list', '--porcelain'])
        .split('\n')
        .filter((line) => line.startsWith('worktree ')),
    ).toHaveLength(1);
  });

  it('a rerun with --force still refuses a link left outside the worktree', () => {
    const dir = newWorktree(main, '2.9z', 'demo', false);
    const before = snapshot(main);
    const locked = (): void => {
      throw new Error('EBUSY: resource busy or locked');
    };
    expect(() =>
      removeWorktree(main, dir, false, { deleteFolder: locked }),
    ).toThrow('EBUSY: resource busy or locked');
    const stray = join(realpathSync.native(dir), 'stray');
    linkDir(join(main, 'node_modules', 'left-pad'), stray);
    expect(() => removeWorktree(main, dir, true)).toThrow(
      `${stray} is a link that does not point inside the worktree; refusing to delete through it. Remove the link by hand, then run remove again`,
    );
    expect(lstatSync(stray).isSymbolicLink()).toBe(true);
    expect(snapshot(main)).toEqual(before);
    expect(existsSync(dir)).toBe(true);
  });

  it('refuses a link left outside node_modules, even with --force, and keeps main', () => {
    const dir = newWorktree(main, '2.9z', 'demo', false);
    const before = snapshot(main);
    const stray = join(realpathSync.native(dir), 'stray');
    linkDir(join(main, 'node_modules', 'left-pad'), stray);
    expect(() => removeWorktree(main, dir, true)).toThrow(
      `${stray} is a link that does not point inside the worktree; refusing to delete through it. Remove the link by hand, then run remove again`,
    );
    expect(lstatSync(stray).isSymbolicLink()).toBe(true);
    expect(snapshot(main)).toEqual(before);
    expect(existsSync(dir)).toBe(true);
  });

  it('refuses the main checkout, with or without --force', () => {
    const mainReal = realpathSync.native(main);
    const before = snapshot(main);
    const refusal = `${mainReal} is the main checkout; worktree.ts never removes or relinks it`;
    expect(() => removeWorktree(main, main, false)).toThrow(refusal);
    expect(() => removeWorktree(main, main, true)).toThrow(refusal);
    expect(snapshot(main)).toEqual(before);
  });

  it('refuses a folder that is not a worktree of this repository', () => {
    const folder = join(main, 'node_modules', 'left-pad');
    const before = snapshot(main);
    expect(() => removeWorktree(main, folder, true)).toThrow(
      `${realpathSync.native(folder)} is not a worktree of this repository`,
    );
    expect(snapshot(main)).toEqual(before);
  });

  it('removes a worktree whose own install links a workspace package inside it', () => {
    // Git-ignored, as the real repo ignores its workspace folders, so the worktree stays clean.
    writeFileSync(join(main, '.git', 'info', 'exclude'), 'cms-server\n');
    const dir = newWorktree(main, '2.9z', 'demo', false);
    removeLinkedModules(dir);
    write(join(dir, 'node_modules', 'left-pad', 'index.js'), 'own left-pad');
    write(join(dir, 'cms-server', 'index.ts'), 'own server');
    linkDir(join(dir, 'cms-server'), join(dir, 'node_modules', 'cms-server'));
    const before = snapshot(main);
    removeWorktree(main, dir, false);
    expect(existsSync(dir)).toBe(false);
    expect(snapshot(main)).toEqual(before);
  });

  it('refuses an own install with a link to a folder outside the worktree, removes no link, and keeps that folder', () => {
    writeFileSync(join(main, '.git', 'info', 'exclude'), 'cms-server\n');
    write(join(main, 'preview-protocol', 'src', 'index.ts'), 'main protocol');
    const dir = newWorktree(main, '2.9z', 'demo', false);
    removeLinkedModules(dir);
    write(join(dir, 'node_modules', 'left-pad', 'index.js'), 'own left-pad');
    write(join(dir, 'cms-server', 'index.ts'), 'own server');
    linkDir(join(dir, 'cms-server'), join(dir, 'node_modules', 'cms-server'));
    linkDir(
      join(main, 'preview-protocol'),
      join(dir, 'node_modules', 'preview-protocol'),
    );
    const outside = join(
      realpathSync.native(dir),
      'node_modules',
      'preview-protocol',
    );
    const before = snapshot(main);
    expect(() => removeWorktree(main, dir, false)).toThrow(
      `${outside} is a link that does not point inside the worktree; refusing to delete through it. Remove the link by hand, then run remove again`,
    );
    expect(snapshot(main)).toEqual(before);
    expect(
      lstatSync(join(dir, 'node_modules', 'cms-server')).isSymbolicLink(),
    ).toBe(true);
    expect(existsSync(dir)).toBe(true);
  });

  it('removes a worktree whose workspace link is spelled with a short name', ({
    skip,
  }) => {
    writeFileSync(join(main, '.git', 'info', 'exclude'), 'cms-server\n');
    const dir = newWorktree(main, '2.9z', 'demo', false);
    const short = shortSpelling(realpathSync.native(dir));
    if (short === undefined) return skip();
    removeLinkedModules(dir);
    write(join(dir, 'node_modules', 'left-pad', 'index.js'), 'own left-pad');
    write(join(dir, 'cms-server', 'index.ts'), 'own server');
    linkDir(join(short, 'cms-server'), join(dir, 'node_modules', 'cms-server'));
    const before = snapshot(main);
    removeWorktree(main, dir, false);
    expect(existsSync(dir)).toBe(false);
    expect(snapshot(main)).toEqual(before);
  });

  it('refuses a link spelled with a short name that points outside the worktree', ({
    skip,
  }) => {
    const dir = newWorktree(main, '2.9z', 'demo', false);
    const outside = shortSpelling(
      realpathSync.native(join(main, 'node_modules', 'left-pad')),
    );
    if (outside === undefined) return skip();
    const stray = join(realpathSync.native(dir), 'stray');
    linkDir(outside, stray);
    const before = snapshot(main);
    expect(() => removeWorktree(main, dir, true)).toThrow(
      `${stray} is a link that does not point inside the worktree; refusing to delete through it. Remove the link by hand, then run remove again`,
    );
    expect(lstatSync(stray).isSymbolicLink()).toBe(true);
    expect(snapshot(main)).toEqual(before);
    expect(existsSync(dir)).toBe(true);
  });
});

// Stages everything in cwd and commits it, with a fixed identity so no global git config is needed.
function commit(cwd: string, message: string): void {
  git(cwd, ['add', '-A']);
  git(cwd, [
    '-c',
    'user.name=fixture',
    '-c',
    'user.email=fixture@example.invalid',
    'commit',
    '-q',
    '-m',
    message,
  ]);
}

describe('removeWorktree refuses what git worktree remove refuses', () => {
  it('refuses a locked worktree, with or without --force, and touches nothing', () => {
    const dir = newWorktree(main, '2.9z', 'demo', false);
    git(main, ['worktree', 'lock', dir]);
    const abs = realpathSync.native(dir);
    const refusal = `${abs} is locked; run git worktree unlock ${abs} first. remove refuses a locked worktree, even with --force`;
    const mainBefore = snapshot(main);
    const worktreeBefore = snapshot(dir);
    expect(() => removeWorktree(main, dir, false)).toThrow(refusal);
    expect(() => removeWorktree(main, dir, true)).toThrow(refusal);
    expect(snapshot(dir)).toEqual(worktreeBefore);
    expect(snapshot(main)).toEqual(mainBefore);
  });

  it('removes a worktree once git worktree unlock has run', () => {
    const dir = newWorktree(main, '2.9z', 'demo', false);
    git(main, ['worktree', 'lock', dir]);
    git(main, ['worktree', 'unlock', dir]);
    removeWorktree(main, dir, false);
    expect(existsSync(dir)).toBe(false);
  });

  it('refuses a worktree with a submodule unless --force', () => {
    const sub = join(root, 'sub');
    write(join(sub, 's.txt'), 's');
    git(sub, ['init', '-q', '-b', 'main']);
    commit(sub, 'sub');
    git(main, [
      '-c',
      'protocol.file.allow=always',
      'submodule',
      'add',
      '-q',
      sub,
      'subm',
    ]);
    commit(main, 'add submodule');
    const dir = newWorktree(main, '2.9z', 'demo', false);
    git(dir, [
      '-c',
      'protocol.file.allow=always',
      'submodule',
      'update',
      '--init',
      '-q',
    ]);
    const abs = realpathSync.native(dir);
    expect(() => removeWorktree(main, dir, false)).toThrow(
      `${abs} contains a submodule, which git worktree remove also refuses; pass --force to remove it`,
    );
    expect(existsSync(join(dir, 'subm', 's.txt'))).toBe(true);
    removeWorktree(main, dir, true);
    expect(existsSync(dir)).toBe(false);
    // Submodule commands are slow on Windows; the default 5 s timeout is too short for this test.
  }, 30_000);

  it('refuses a worktree with a clean merge in progress unless --force', () => {
    const dir = newWorktree(main, '2.9z', 'demo', false);
    const task = 'task/2.9z-demo';
    git(dir, ['checkout', '-q', '-b', 'other']);
    write(join(dir, 'n.txt'), 'same');
    commit(dir, 'other');
    git(dir, ['checkout', '-q', task]);
    write(join(dir, 'n.txt'), 'same');
    commit(dir, 'task');
    git(dir, ['merge', '--no-commit', '--no-ff', 'other']);
    expect(git(dir, ['status', '--porcelain'])).toBe('');
    const abs = realpathSync.native(dir);
    expect(() => removeWorktree(main, dir, false)).toThrow(
      `${abs} has a merge in progress; finish or abort it, or pass --force`,
    );
    expect(existsSync(join(dir, 'node_modules', MARKER))).toBe(true);
    removeWorktree(main, dir, true);
    expect(existsSync(dir)).toBe(false);
  });

  it('refuses a worktree with a clean rebase in progress unless --force', () => {
    const dir = newWorktree(main, '2.9z', 'demo', false);
    write(join(dir, 'd.txt'), 'd');
    commit(dir, 'd');
    // main moves on, so the rebase replays the commit and then stops at the exec.
    write(join(main, 'm.txt'), 'm');
    commit(main, 'm');
    const rebase = spawnSync('git', ['rebase', '--exec', 'false', 'main'], {
      cwd: dir,
      encoding: 'utf8',
    });
    expect(rebase.status).not.toBe(0);
    expect(git(dir, ['status', '--porcelain'])).toBe('');
    const abs = realpathSync.native(dir);
    expect(() => removeWorktree(main, dir, false)).toThrow(
      `${abs} has a rebase in progress; finish or abort it, or pass --force`,
    );
    removeWorktree(main, dir, true);
    expect(existsSync(dir)).toBe(false);
  });
});

describe('lockfileMismatch', () => {
  it('reports the lockfile when it differs from main', () => {
    const dir = join(root, 'other');
    mkdirSync(dir);
    writeFileSync(join(dir, 'package.json'), '{"name":"fixture"}\n');
    writeFileSync(
      join(dir, 'package-lock.json'),
      '{"lockfileVersion":3,"changed":true}\n',
    );
    expect(lockfileMismatch(main, dir)).toBe('package-lock.json');
    writeFileSync(join(dir, 'package-lock.json'), '{"lockfileVersion":3}\n');
    expect(lockfileMismatch(main, dir)).toBeUndefined();
  });

  it('reports package.json only when a dependency field differs; scripts do not count', () => {
    const dir = join(root, 'other');
    mkdirSync(dir);
    writeFileSync(join(dir, 'package-lock.json'), '{"lockfileVersion":3}\n');
    writeFileSync(
      join(dir, 'package.json'),
      '{"name":"fixture","scripts":{"x":"y"}}\n',
    );
    expect(lockfileMismatch(main, dir)).toBeUndefined();
    writeFileSync(
      join(dir, 'package.json'),
      '{"name":"fixture","devDependencies":{"left-pad":"1.0.0"}}\n',
    );
    expect(lockfileMismatch(main, dir)).toBe('package.json');
  });
});

describe('linkWorktree', () => {
  // A folder with the same dependency files as main, so the lockfile check passes.
  function makeFolder(dir: string): void {
    mkdirSync(dir, { recursive: true });
    writeFileSync(
      join(dir, 'package.json'),
      readFileSync(join(main, 'package.json')),
    );
    writeFileSync(
      join(dir, 'package-lock.json'),
      readFileSync(join(main, 'package-lock.json')),
    );
  }

  it('refuses a real node_modules, even with replace = true, and keeps it', () => {
    const dir = join(root, 'wt');
    makeFolder(dir);
    write(join(dir, 'node_modules', 'real', 'index.js'), 'own install');
    expect(() => linkWorktree(main, dir, false)).toThrow(
      /exists and is not a linked folder/,
    );
    expect(() => linkWorktree(main, dir, true)).toThrow(
      `${join(dir, 'node_modules')} has no ${MARKER} marker, so this module did not link it; refusing to remove it`,
    );
    expect(
      readFileSync(join(dir, 'node_modules', 'real', 'index.js'), 'utf8'),
    ).toBe('own install');
  });

  it('replaces a linked node_modules with replace = true', () => {
    const dir = join(root, 'wt');
    makeFolder(dir);
    linkWorktree(main, dir, false);
    linkWorktree(main, dir, true);
    expect(
      readFileSync(join(dir, 'node_modules', 'left-pad', 'index.js'), 'utf8'),
    ).toBe('main left-pad');
  });

  it('refuses the main checkout with replace, and keeps every main file', () => {
    const before = snapshot(main);
    expect(() => linkWorktree(main, main, true)).toThrow(
      `${main} is the main checkout; worktree.ts never removes or relinks it`,
    );
    expect(snapshot(main)).toEqual(before);
  });
});

describe('guardLinked', () => {
  it('exits 1 in a linked folder and 0 elsewhere', () => {
    const dir = join(root, 'linked');
    mkdirSync(join(dir, 'node_modules'), { recursive: true });
    expect(guardLinked(dir)).toBe(0);
    writeFileSync(join(dir, 'node_modules', MARKER), 'marker');
    expect(guardLinked(dir)).toBe(1);
  });
});
