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
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  findLinks,
  linkModules,
  linkPointsInside,
  unlinkLink,
} from './lib/link-modules.ts';
import {
  linkWorktree,
  newWorktree,
  removeWorktree,
  type SetUpSteps,
} from './worktree.ts';

// Each test runs in its own temp folder: a real git repo with one commit on `main`, and
// a node_modules folder that the commit does not track (as in the real repo).
let root: string;
let main: string;

function git(cwd: string, args: string[], input?: string): string {
  const result = spawnSync('git', args, { cwd, encoding: 'utf8', input });
  if (result.status !== 0)
    throw new Error(`git ${args.join(' ')}: ${result.stderr}`);
  return result.stdout.trim();
}

function write(path: string, content: string): void {
  mkdirSync(join(path, '..'), { recursive: true });
  writeFileSync(path, content);
}

// The install step of a test: a small package of the worktree's own, in place of a real npm ci.
function fakeInstall(dir: string): void {
  write(join(dir, 'node_modules', 'left-pad', 'index.js'), 'own left-pad');
}

// A worktree with its own packages, as link now makes it.
function create(id: string): string {
  return newWorktree(main, id, 'demo', { install: fakeInstall });
}

// A worktree as an older link made it: every package a junction into the main checkout.
function createLinked(id: string): string {
  return newWorktree(main, id, 'demo', {
    install: (dir) => {
      linkModules(main, dir);
    },
  });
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
  vi.restoreAllMocks();
  rmSync(root, { recursive: true, force: true });
});

describe('newWorktree and removeWorktree', () => {
  it('adds a task branch and worktree from main, with its own packages and no link', () => {
    const before = snapshot(main);
    const dir = create('2.9z');
    expect(dir).toBe(join(root, 'avc-wt', '2.9z'));
    expect(git(dir, ['branch', '--show-current'])).toBe('task/2.9z-demo');
    expect(
      readFileSync(join(dir, 'node_modules', 'left-pad', 'index.js'), 'utf8'),
    ).toBe('own left-pad');
    expect(findLinks(dir)).toEqual([]);
    expect(snapshot(main)).toEqual(before);
  });

  it('runs the install step in the new worktree', () => {
    const install = vi.fn<SetUpSteps['install']>();
    const dir = newWorktree(main, '2.9z', 'demo', { install });
    expect(install).toHaveBeenCalledExactlyOnceWith(dir);
  });

  it('reports a failed install, and keeps the worktree for link or remove', () => {
    const install = (): void => {
      throw new Error('registry unreachable');
    };
    expect(() => newWorktree(main, '2.9z', 'demo', { install })).toThrow(
      `worktree ${join(root, 'avc-wt', '2.9z')} is created on task/2.9z-demo, but setup failed: registry unreachable. Fix it and run \`link\`, or \`remove\` the worktree.`,
    );
    expect(existsSync(join(root, 'avc-wt', '2.9z'))).toBe(true);
  });

  it('removes the worktree, unlinks first, and keeps the branch and main packages', () => {
    const dir = create('2.9z');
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
    expect(() =>
      newWorktree(main, 'bad', 'demo', { install: fakeInstall }),
    ).toThrow(/must look like 2.1n/);
    expect(() =>
      newWorktree(main, '2.9z', 'Demo Name', { install: fakeInstall }),
    ).toThrow(/lowercase words/);
    create('2.9z');
    expect(() =>
      newWorktree(main, '2.9z', 'other', { install: fakeInstall }),
    ).toThrow(/already exists/);
    git(main, ['branch', 'task/2.9y-demo']);
    expect(() => create('2.9y')).toThrow(
      /branch task\/2.9y-demo already exists/,
    );
  });

  it('refuses to remove a worktree that has its own real internal folder', () => {
    const dir = create('2.9z');
    mkdirSync(join(dir, 'internal'), { recursive: true });
    writeFileSync(join(dir, 'internal', 'own.md'), 'own');
    expect(() => removeWorktree(main, dir, false)).toThrow(/real folder/);
    expect(readFileSync(join(dir, 'internal', 'own.md'), 'utf8')).toBe('own');
  });

  it('unlinks the internal link an older worktree has on remove, keeping main', () => {
    // Like the real .gitignore: the internal folder is ignored, so a link to it is not a change.
    writeFileSync(join(main, '.git', 'info', 'exclude'), 'internal\n');
    mkdirSync(join(main, 'internal'), { recursive: true });
    writeFileSync(join(main, 'internal', 'plan.md'), 'plan');
    const dir = create('2.9z');
    linkDir(join(main, 'internal'), join(dir, 'internal'));
    expect(readFileSync(join(dir, 'internal', 'plan.md'), 'utf8')).toBe('plan');
    const before = snapshot(main);
    removeWorktree(main, dir, false);
    expect(existsSync(dir)).toBe(false);
    expect(snapshot(main)).toEqual(before);
    expect(readFileSync(join(main, 'internal', 'plan.md'), 'utf8')).toBe(
      'plan',
    );
  });

  it('refuses to remove a worktree with changes unless forced', () => {
    const dir = create('2.9z');
    writeFileSync(join(dir, 'note.txt'), 'uncommitted');
    expect(() => removeWorktree(main, dir, false)).toThrow(/has changes/);
    expect(existsSync(dir)).toBe(true);
  });
});

describe('removeWorktree deletes only the worktree', () => {
  it('keeps every main file after removing an older linked worktree', () => {
    write(join(main, 'node_modules', 'other-pkg', 'index.js'), 'main other');
    const dir = createLinked('2.9z');
    const before = snapshot(main);
    removeWorktree(main, dir, false);
    expect(existsSync(dir)).toBe(false);
    expect(snapshot(main)).toEqual(before);
  });

  it('keeps every main file when an unlink throws partway, and a second remove finishes', () => {
    write(join(main, 'node_modules', 'other-pkg', 'index.js'), 'main other');
    const dir = createLinked('2.9z');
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
    const dir = create('2.9z');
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

  it('a rerun with --force unlinks a link that appeared after the folder stayed locked, and finishes', () => {
    const dir = create('2.9z');
    const before = snapshot(main);
    const locked = (): void => {
      throw new Error('EBUSY: resource busy or locked');
    };
    expect(() =>
      removeWorktree(main, dir, false, { deleteFolder: locked }),
    ).toThrow('EBUSY: resource busy or locked');
    linkDir(
      join(main, 'node_modules', 'left-pad'),
      join(realpathSync.native(dir), 'stray'),
    );
    removeWorktree(main, dir, true);
    expect(existsSync(dir)).toBe(false);
    expect(snapshot(main)).toEqual(before);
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
    const dir = create('2.9z');
    write(join(dir, 'cms-server', 'index.ts'), 'own server');
    linkDir(join(dir, 'cms-server'), join(dir, 'node_modules', 'cms-server'));
    const before = snapshot(main);
    removeWorktree(main, dir, false);
    expect(existsSync(dir)).toBe(false);
    expect(snapshot(main)).toEqual(before);
  });

  it('removes an own install that links a folder outside the worktree, and keeps that folder', () => {
    writeFileSync(join(main, '.git', 'info', 'exclude'), 'cms-server\n');
    write(join(main, 'preview-protocol', 'src', 'index.ts'), 'main protocol');
    const dir = create('2.9z');
    write(join(dir, 'cms-server', 'index.ts'), 'own server');
    linkDir(join(dir, 'cms-server'), join(dir, 'node_modules', 'cms-server'));
    linkDir(
      join(main, 'preview-protocol'),
      join(dir, 'node_modules', 'preview-protocol'),
    );
    const before = snapshot(main);
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    removeWorktree(main, dir, false);
    expect(log).toHaveBeenCalledWith(
      'unlinked 1 links that pointed outside the worktree',
    );
    expect(existsSync(dir)).toBe(false);
    expect(snapshot(main)).toEqual(before);
  });

  it('removes a worktree whose workspace link is spelled with a short name', ({
    skip,
  }) => {
    writeFileSync(join(main, '.git', 'info', 'exclude'), 'cms-server\n');
    const dir = create('2.9z');
    const short = shortSpelling(realpathSync.native(dir));
    if (short === undefined) return skip();
    write(join(dir, 'cms-server', 'index.ts'), 'own server');
    linkDir(join(short, 'cms-server'), join(dir, 'node_modules', 'cms-server'));
    const before = snapshot(main);
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    removeWorktree(main, dir, false);
    // The short spelling resolves inside the worktree, so the link is not counted as an outside one.
    expect(log).toHaveBeenCalledWith(
      'unlinked 0 links that pointed outside the worktree',
    );
    expect(existsSync(dir)).toBe(false);
    expect(snapshot(main)).toEqual(before);
  });

  it('unlinks a link spelled with a short name that points outside the worktree', ({
    skip,
  }) => {
    const dir = create('2.9z');
    const outside = shortSpelling(
      realpathSync.native(join(main, 'node_modules', 'left-pad')),
    );
    if (outside === undefined) return skip();
    linkDir(outside, join(realpathSync.native(dir), 'stray'));
    const before = snapshot(main);
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    removeWorktree(main, dir, true);
    expect(log).toHaveBeenCalledWith(
      'unlinked 1 links that pointed outside the worktree',
    );
    expect(existsSync(dir)).toBe(false);
    expect(snapshot(main)).toEqual(before);
  });

  it('counts a link spelled in another case as inside the worktree', ({
    skip,
  }) => {
    if (process.platform !== 'win32') return skip();
    writeFileSync(join(main, '.git', 'info', 'exclude'), 'cms-server\n');
    const dir = create('2.9z');
    write(join(dir, 'cms-server', 'index.ts'), 'own server');
    linkDir(
      join(realpathSync.native(dir), 'cms-server').toUpperCase(),
      join(dir, 'node_modules', 'cms-server'),
    );
    const before = snapshot(main);
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    removeWorktree(main, dir, false);
    expect(log).toHaveBeenCalledWith(
      'unlinked 0 links that pointed outside the worktree',
    );
    expect(existsSync(dir)).toBe(false);
    expect(snapshot(main)).toEqual(before);
  });
});

describe('removeWorktree unlinks links that point outside the worktree', () => {
  // The preview build's own links: .build/<x>/node_modules/astro points at the main checkout's astro.
  function mainAstro(): string {
    write(join(main, 'node_modules', 'astro', 'package.json'), '{"astro":1}');
    write(join(main, 'node_modules', 'astro', 'dist', 'a.js'), 'astro a');
    return join(main, 'node_modules', 'astro');
  }

  // Git-ignored, as the real repo ignores .build, so the worktree stays clean.
  function ignoreBuild(): void {
    writeFileSync(join(main, '.git', 'info', 'exclude'), '.build\n');
  }

  function logSpy(): ReturnType<typeof vi.spyOn> {
    return vi.spyOn(console, 'log').mockImplementation(() => undefined);
  }

  it('removes a worktree with a link nested inside .build, and every target keeps its files', () => {
    ignoreBuild();
    const dir = create('2.9z');
    const astro = mainAstro();
    mkdirSync(join(dir, '.build', 'x', 'node_modules'), { recursive: true });
    linkDir(astro, join(dir, '.build', 'x', 'node_modules', 'astro'));
    write(join(dir, '.build', 'x', 'out.txt'), 'built');
    const before = snapshot(main);
    logSpy();
    removeWorktree(main, dir, false);
    expect(existsSync(dir)).toBe(false);
    expect(snapshot(main)).toEqual(before);
    expect(readFileSync(join(astro, 'package.json'), 'utf8')).toBe(
      '{"astro":1}',
    );
    expect(readFileSync(join(astro, 'dist', 'a.js'), 'utf8')).toBe('astro a');
  });

  it('unlinks every outside link and prints how many', () => {
    ignoreBuild();
    const dir = create('2.9z');
    const astro = mainAstro();
    for (const name of ['a', 'b']) {
      mkdirSync(join(dir, '.build', name, 'node_modules'), { recursive: true });
      linkDir(astro, join(dir, '.build', name, 'node_modules', 'astro'));
    }
    linkDir(join(main, 'node_modules', 'left-pad'), join(dir, 'top'));
    const before = snapshot(main);
    const log = logSpy();
    removeWorktree(main, dir, true);
    // The three links above.
    expect(log).toHaveBeenCalledWith(
      'unlinked 3 links that pointed outside the worktree',
    );
    expect(existsSync(dir)).toBe(false);
    expect(snapshot(main)).toEqual(before);
  });

  it('unlinks a link whose target is gone', () => {
    ignoreBuild();
    write(join(root, 'gone', 'x.md'), 'x');
    const dir = create('2.9z');
    mkdirSync(join(dir, '.build'), { recursive: true });
    linkDir(join(root, 'gone'), join(dir, '.build', 'dangling'));
    rmSync(join(root, 'gone'), { recursive: true });
    const before = snapshot(main);
    const log = logSpy();
    removeWorktree(main, dir, false);
    expect(log).toHaveBeenCalledWith(
      'unlinked 1 links that pointed outside the worktree',
    );
    expect(existsSync(dir)).toBe(false);
    expect(snapshot(main)).toEqual(before);
  });

  it('unlinks both links of a chain that ends outside the worktree', () => {
    ignoreBuild();
    const dir = create('2.9z');
    const astro = mainAstro();
    mkdirSync(join(dir, '.build'), { recursive: true });
    linkDir(astro, join(dir, '.build', 'second'));
    linkDir(join(dir, '.build', 'second'), join(dir, '.build', 'first'));
    const before = snapshot(main);
    const log = logSpy();
    removeWorktree(main, dir, false);
    expect(log).toHaveBeenCalledWith(
      'unlinked 2 links that pointed outside the worktree',
    );
    expect(existsSync(dir)).toBe(false);
    expect(snapshot(main)).toEqual(before);
  });

  it('unlinks a file link without touching its target', ({ skip }) => {
    ignoreBuild();
    write(join(main, 'shared.txt'), 'main file');
    const dir = create('2.9z');
    mkdirSync(join(dir, '.build'), { recursive: true });
    try {
      symlinkSync(join(main, 'shared.txt'), join(dir, '.build', 'shared'));
    } catch {
      // Windows without the privilege to make file links.
      return skip();
    }
    const log = logSpy();
    removeWorktree(main, dir, false);
    expect(log).toHaveBeenCalledWith(
      'unlinked 1 links that pointed outside the worktree',
    );
    expect(existsSync(dir)).toBe(false);
    expect(readFileSync(join(main, 'shared.txt'), 'utf8')).toBe('main file');
  });

  it('leaves a link that stays inside the worktree out of the count, and removes it with the folder', () => {
    ignoreBuild();
    const dir = create('2.9z');
    write(join(dir, '.build', 'real', 'in.txt'), 'inside');
    linkDir(join(dir, '.build', 'real'), join(dir, '.build', 'alias'));
    const before = snapshot(main);
    const log = logSpy();
    removeWorktree(main, dir, false);
    expect(log).toHaveBeenCalledWith(
      'unlinked 0 links that pointed outside the worktree',
    );
    expect(existsSync(dir)).toBe(false);
    expect(snapshot(main)).toEqual(before);
  });

  it('stops before deleting any file when a link cannot be unlinked, and a rerun finishes', () => {
    ignoreBuild();
    const dir = create('2.9z');
    const astro = mainAstro();
    mkdirSync(join(dir, '.build', 'x', 'node_modules'), { recursive: true });
    const nested = join(
      realpathSync.native(dir),
      '.build',
      'x',
      'node_modules',
      'astro',
    );
    linkDir(astro, nested);
    write(join(dir, '.build', 'x', 'out.txt'), 'built');
    write(join(dir, 'keep.txt'), 'kept');
    const mainBefore = snapshot(main);
    const filesBefore = snapshot(dir).filter(
      (line) => !line.startsWith('link '),
    );
    const unlink = (path: string): void => {
      if (path === nested) throw new Error('EPERM: operation not permitted');
      unlinkLink(path);
    };
    expect(() => removeWorktree(main, dir, true, { unlink })).toThrow(
      `${nested} is a link that could not be unlinked (EPERM: operation not permitted); nothing was deleted. Remove it by hand, then run remove again`,
    );
    expect(snapshot(dir).filter((line) => !line.startsWith('link '))).toEqual(
      filesBefore,
    );
    expect(lstatSync(nested).isSymbolicLink()).toBe(true);
    expect(snapshot(main)).toEqual(mainBefore);
    expect(
      git(main, ['worktree', 'list', '--porcelain'])
        .split('\n')
        .filter((line) => line.startsWith('worktree ')),
    ).toHaveLength(2);
    logSpy();
    removeWorktree(main, dir, true);
    expect(existsSync(dir)).toBe(false);
    expect(snapshot(main)).toEqual(mainBefore);
  });

  it('deletes the folder only when no link is left in it', () => {
    ignoreBuild();
    const dir = create('2.9y');
    mkdirSync(join(dir, '.build', 'x'), { recursive: true });
    linkDir(mainAstro(), join(dir, '.build', 'x', 'astro'));
    let left: string[] | undefined;
    const deleteFolder = (path: string): void => {
      left = findLinks(path);
    };
    removeWorktree(main, dir, true, { deleteFolder });
    expect(left).toEqual([]);
  });

  it('stops before deleting any file when a scan after the unlinking still finds an outside link', () => {
    ignoreBuild();
    const dir = create('2.9z');
    const astro = mainAstro();
    mkdirSync(join(dir, '.build', 'x'), { recursive: true });
    const stuck = join(realpathSync.native(dir), '.build', 'x', 'astro');
    linkDir(astro, stuck);
    write(join(dir, 'keep.txt'), 'kept');
    const mainBefore = snapshot(main);
    const filesBefore = snapshot(dir).filter(
      (line) => !line.startsWith('link '),
    );
    // An unlink that reports success and leaves the link in place.
    const unlink = (path: string): void => {
      if (path !== stuck) unlinkLink(path);
    };
    expect(() => removeWorktree(main, dir, true, { unlink })).toThrow(
      `${stuck} is still a link that points outside the worktree after it was unlinked; nothing was deleted. Remove it by hand, then run remove again`,
    );
    expect(snapshot(dir).filter((line) => !line.startsWith('link '))).toEqual(
      filesBefore,
    );
    expect(lstatSync(stuck).isSymbolicLink()).toBe(true);
    expect(snapshot(main)).toEqual(mainBefore);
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
    const dir = create('2.9z');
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
    const dir = create('2.9z');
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
    const dir = create('2.9z');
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

  it('reads the file list of a worktree longer than 1 MB without a buffer error', () => {
    const dir = create('2.9z');
    const abs = realpathSync.native(dir);
    write(join(dir, 'empty'), '');
    const blob = git(dir, ['hash-object', '-w', 'empty']);
    // Index entries only: the files are not on disk, so the worktree has changes and remove refuses it.
    const index = Array.from(
      { length: 20_000 },
      (_, i) => `100644 ${blob} 0\tsrc/file-${String(i).padStart(5, '0')}.txt`,
    );
    git(dir, ['update-index', '--index-info'], `${index.join('\n')}\n`);
    expect(() => removeWorktree(main, dir, false)).toThrow(
      `${abs} has changes; commit or stash them, or pass --force`,
    );
    expect(existsSync(dir)).toBe(true);
  }, 30_000);

  it('refuses a worktree with a clean merge in progress unless --force', () => {
    const dir = create('2.9z');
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
    expect(existsSync(join(dir, 'node_modules', 'left-pad'))).toBe(true);
    removeWorktree(main, dir, true);
    expect(existsSync(dir)).toBe(false);
  });

  it('refuses a worktree with a clean rebase in progress unless --force', () => {
    const dir = create('2.9z');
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

describe('linkWorktree', () => {
  // The state an older link left: every package a junction into main, and an internal junction.
  function olderLinked(id: string): string {
    mkdirSync(join(main, 'internal'), { recursive: true });
    writeFileSync(join(main, 'internal', 'plan.md'), 'plan');
    writeFileSync(join(main, '.git', 'info', 'exclude'), 'internal\n');
    const dir = createLinked(id);
    linkDir(join(main, 'internal'), join(dir, 'internal'));
    return dir;
  }

  it('installs in the real path of the worktree', () => {
    const dir = create('2.9z');
    const install = vi.fn<SetUpSteps['install']>();
    linkWorktree(main, dir, { install });
    expect(install).toHaveBeenCalledExactlyOnceWith(realpathSync.native(dir));
  });

  it('unlinks the links of an older worktree before it installs, and keeps main', () => {
    write(join(main, 'node_modules', 'other-pkg', 'index.js'), 'main other');
    const dir = olderLinked('2.9z');
    const abs = realpathSync.native(dir);
    const before = snapshot(main);
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    let linksAtInstall: string[] | undefined;
    let mainAtInstall: string[] | undefined;
    const install = (installDir: string): void => {
      linksAtInstall = findLinks(installDir);
      mainAtInstall = snapshot(main);
      fakeInstall(installDir);
    };
    linkWorktree(main, dir, { install });
    expect(linksAtInstall).toEqual([]);
    expect(mainAtInstall).toEqual(before);
    expect(log).toHaveBeenCalledWith(
      `unlinked 3 links that pointed outside ${abs}`,
    );
    expect(findLinks(dir)).toEqual([]);
    expect(
      readFileSync(join(dir, 'node_modules', 'left-pad', 'index.js'), 'utf8'),
    ).toBe('own left-pad');
    expect(snapshot(main)).toEqual(before);
  });

  it('installs nothing when a link cannot be unlinked, and keeps main', () => {
    const dir = olderLinked('2.9z');
    const failing = join(realpathSync.native(dir), 'internal');
    const before = snapshot(main);
    const install = vi.fn<SetUpSteps['install']>();
    const unlink = (path: string): void => {
      if (path === failing) throw new Error('EPERM: operation not permitted');
      unlinkLink(path);
    };
    vi.spyOn(console, 'log').mockImplementation(() => undefined);
    expect(() => linkWorktree(main, dir, { install, unlink })).toThrow(
      `${failing} is a link that could not be unlinked (EPERM: operation not permitted); nothing was installed. Remove it by hand, then run link again`,
    );
    expect(install).not.toHaveBeenCalled();
    expect(snapshot(main)).toEqual(before);
  });

  it('installs nothing when a scan after the unlinking still finds an outside link', () => {
    const dir = olderLinked('2.9z');
    const stuck = join(realpathSync.native(dir), 'internal');
    const before = snapshot(main);
    const install = vi.fn<SetUpSteps['install']>();
    // An unlink that reports success and leaves the link in place.
    const unlink = (path: string): void => {
      if (path !== stuck) unlinkLink(path);
    };
    vi.spyOn(console, 'log').mockImplementation(() => undefined);
    expect(() => linkWorktree(main, dir, { install, unlink })).toThrow(
      `${stuck} is still a link that points outside the worktree after it was unlinked; nothing was installed. Remove it by hand, then run link again`,
    );
    expect(install).not.toHaveBeenCalled();
    expect(snapshot(main)).toEqual(before);
  });

  it('leaves a worktree that has its own packages as it is, and says nothing about links', () => {
    const dir = create('2.9z');
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    linkWorktree(main, dir, { install: fakeInstall });
    expect(log).not.toHaveBeenCalled();
    expect(
      readFileSync(join(dir, 'node_modules', 'left-pad', 'index.js'), 'utf8'),
    ).toBe('own left-pad');
  });

  it('refuses the main checkout, and keeps every main file', () => {
    const before = snapshot(main);
    const install = vi.fn<SetUpSteps['install']>();
    expect(() => linkWorktree(main, main, { install })).toThrow(
      `${realpathSync.native(main)} is the main checkout; worktree.ts never removes or relinks it`,
    );
    expect(install).not.toHaveBeenCalled();
    expect(snapshot(main)).toEqual(before);
  });

  it('refuses a folder that is not a worktree of this repository', () => {
    const folder = join(main, 'node_modules', 'left-pad');
    const before = snapshot(main);
    const install = vi.fn<SetUpSteps['install']>();
    expect(() => linkWorktree(main, folder, { install })).toThrow(
      `${realpathSync.native(folder)} is not a worktree of this repository`,
    );
    expect(install).not.toHaveBeenCalled();
    expect(snapshot(main)).toEqual(before);
  });
});

describe('npm ci in a worktree', () => {
  it('installs with npm ci by default, and links only inside the worktree', () => {
    // One dependency that is a folder of the repository, so npm ci needs no network.
    write(
      join(main, 'dep', 'package.json'),
      '{"name":"dep","version":"1.0.0"}',
    );
    writeFileSync(
      join(main, 'package.json'),
      '{"name":"fixture","dependencies":{"dep":"file:./dep"}}\n',
    );
    writeFileSync(
      join(main, 'package-lock.json'),
      JSON.stringify({
        name: 'fixture',
        lockfileVersion: 3,
        requires: true,
        packages: {
          '': { name: 'fixture', dependencies: { dep: 'file:./dep' } },
          dep: { version: '1.0.0' },
          'node_modules/dep': { resolved: 'dep', link: true },
        },
      }),
    );
    git(main, ['add', '-A']);
    git(main, ['commit', '-q', '-m', 'dependency']);
    const before = snapshot(main);
    const dir = newWorktree(main, '2.9z', 'demo');
    expect(
      readFileSync(join(dir, 'node_modules', 'dep', 'package.json'), 'utf8'),
    ).toBe('{"name":"dep","version":"1.0.0"}');
    expect(
      findLinks(dir).filter((link) => !linkPointsInside(link, dir)),
    ).toEqual([]);
    expect(snapshot(main)).toEqual(before);
  }, 60_000);
});
