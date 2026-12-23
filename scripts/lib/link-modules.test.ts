import { execFileSync } from 'node:child_process';
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  findLinks,
  hasRealInternal,
  linkModules,
  linkPointsInside,
  unlinkLink,
} from './link-modules.ts';

// Each test gets its own folders: a fake main checkout (with node_modules and two workspace
// packages) and a worktree with its own copy of one workspace package.
let root: string;
let main: string;
let worktree: string;

function write(path: string, content: string): void {
  mkdirSync(join(path, '..'), { recursive: true });
  writeFileSync(path, content);
}

// A workspace link as npm makes it: a directory link from main's node_modules into main's package.
function workspaceLink(from: string, target: string): void {
  symlinkSync(target, from, process.platform === 'win32' ? 'junction' : 'dir');
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'avc-link-'));
  main = join(root, 'main');
  worktree = join(root, 'wt');
  write(join(main, 'node_modules', 'left-pad', 'index.js'), 'main left-pad');
  write(join(main, 'node_modules', '@scope', 'pkg', 'index.js'), 'main scoped');
  write(join(main, 'node_modules', '.bin', 'vitest.cmd'), 'shim');
  write(join(main, 'node_modules', '.vite', 'cache.json'), 'main cache');
  write(join(main, 'preview-protocol', 'src', 'index.ts'), 'main protocol');
  workspaceLink(
    join(main, 'node_modules', 'preview-protocol'),
    join(main, 'preview-protocol'),
  );
  write(
    join(worktree, 'preview-protocol', 'src', 'index.ts'),
    'worktree protocol',
  );
  mkdirSync(worktree, { recursive: true });
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

describe('linkModules', () => {
  it('points third-party packages at the main folder', () => {
    linkModules(main, worktree);
    const path = join(worktree, 'node_modules', 'left-pad', 'index.js');
    expect(
      lstatSync(join(worktree, 'node_modules', 'left-pad')).isSymbolicLink(),
    ).toBe(true);
    expect(readFileSync(path, 'utf8')).toBe('main left-pad');
  });

  it('points workspace packages at the worktree, not at main', () => {
    linkModules(main, worktree);
    const linked = join(worktree, 'node_modules', 'preview-protocol');
    expect(realpathSync(linked)).toBe(
      realpathSync(join(worktree, 'preview-protocol')),
    );
    expect(readFileSync(join(linked, 'src', 'index.ts'), 'utf8')).toBe(
      'worktree protocol',
    );
  });

  it('does not link dot-entries, and copies .bin', () => {
    linkModules(main, worktree);
    expect(existsSync(join(worktree, 'node_modules', '.vite'))).toBe(false);
    expect(
      lstatSync(
        join(worktree, 'node_modules', '.bin', 'vitest.cmd'),
      ).isSymbolicLink(),
    ).toBe(false);
    expect(
      readFileSync(
        join(worktree, 'node_modules', '.bin', 'vitest.cmd'),
        'utf8',
      ),
    ).toBe('shim');
  });

  it('links scoped packages one by one inside a real scope folder', () => {
    linkModules(main, worktree);
    const scope = join(worktree, 'node_modules', '@scope');
    expect(lstatSync(scope).isSymbolicLink()).toBe(false);
    expect(lstatSync(join(scope, 'pkg')).isSymbolicLink()).toBe(true);
    expect(readFileSync(join(scope, 'pkg', 'index.js'), 'utf8')).toBe(
      'main scoped',
    );
  });

  it('reports what it did', () => {
    const summary = linkModules(main, worktree);
    expect(summary.linked).toBe(3);
    expect(summary.copied).toBe(1);
  });

  it('runs again without changing anything', () => {
    linkModules(main, worktree);
    const second = linkModules(main, worktree);
    expect(second.linked).toBe(0);
    expect(
      readFileSync(
        join(worktree, 'node_modules', 'left-pad', 'index.js'),
        'utf8',
      ),
    ).toBe('main left-pad');
  });

  it('refuses to replace a real folder where a link belongs, and keeps it', () => {
    write(join(worktree, 'node_modules', 'left-pad', 'own.js'), 'own');
    expect(() => linkModules(main, worktree)).toThrow(
      `${join(worktree, 'node_modules', 'left-pad')} is a real folder, not a link; refusing to replace it`,
    );
    expect(
      readFileSync(
        join(worktree, 'node_modules', 'left-pad', 'own.js'),
        'utf8',
      ),
    ).toBe('own');
  });
});

describe('unlinkLink', () => {
  it('removes a directory link and keeps the folder it pointed at', () => {
    workspaceLink(
      join(worktree, 'link'),
      join(main, 'node_modules', 'left-pad'),
    );
    unlinkLink(join(worktree, 'link'));
    expect(existsSync(join(worktree, 'link'))).toBe(false);
    expect(
      readFileSync(join(main, 'node_modules', 'left-pad', 'index.js'), 'utf8'),
    ).toBe('main left-pad');
  });

  it('removes a link whose target is gone', () => {
    write(join(root, 'gone', 'x.md'), 'x');
    workspaceLink(join(worktree, 'dangling'), join(root, 'gone'));
    rmSync(join(root, 'gone'), { recursive: true });
    unlinkLink(join(worktree, 'dangling'));
    expect(() => lstatSync(join(worktree, 'dangling'))).toThrow(/ENOENT/);
  });

  it('removes a file link and keeps the file it pointed at', ({ skip }) => {
    write(join(main, 'shared.txt'), 'main file');
    try {
      symlinkSync(
        join(main, 'shared.txt'),
        join(worktree, 'file-link'),
        'file',
      );
    } catch {
      // Windows without the privilege to make file links.
      return skip();
    }
    unlinkLink(join(worktree, 'file-link'));
    expect(() => lstatSync(join(worktree, 'file-link'))).toThrow(/ENOENT/);
    expect(readFileSync(join(main, 'shared.txt'), 'utf8')).toBe('main file');
  });

  it('refuses a real folder and a real file, and keeps them', () => {
    write(join(worktree, 'folder', 'own.md'), 'own');
    write(join(worktree, 'file.txt'), 'own file');
    expect(() => unlinkLink(join(worktree, 'folder'))).toThrow(
      `${join(worktree, 'folder')} is not a link; refusing to unlink it`,
    );
    expect(() => unlinkLink(join(worktree, 'file.txt'))).toThrow(
      `${join(worktree, 'file.txt')} is not a link; refusing to unlink it`,
    );
    expect(readFileSync(join(worktree, 'folder', 'own.md'), 'utf8')).toBe(
      'own',
    );
    expect(readFileSync(join(worktree, 'file.txt'), 'utf8')).toBe('own file');
  });
});

describe('linkPointsInside', () => {
  it('is true for a link into the folder, and false for one outside it', () => {
    write(join(worktree, 'pkg', 'index.js'), 'pkg');
    workspaceLink(join(worktree, 'inside'), join(worktree, 'pkg'));
    workspaceLink(
      join(worktree, 'outside'),
      join(main, 'node_modules', 'left-pad'),
    );
    expect(linkPointsInside(join(worktree, 'inside'), worktree)).toBe(true);
    expect(linkPointsInside(join(worktree, 'outside'), worktree)).toBe(false);
  });

  it('is false for a dangling link', () => {
    write(join(root, 'gone', 'x.md'), 'x');
    workspaceLink(join(worktree, 'dangling'), join(root, 'gone'));
    rmSync(join(root, 'gone'), { recursive: true });
    expect(linkPointsInside(join(worktree, 'dangling'), worktree)).toBe(false);
  });
});

describe('findLinks', () => {
  it('returns nothing for a tree without links', () => {
    write(join(worktree, 'a', 'b.txt'), 'b');
    expect(findLinks(worktree)).toEqual([]);
  });

  it('lists the links in name order', () => {
    for (const name of ['c', 'a', 'b']) {
      workspaceLink(
        join(worktree, name),
        join(main, 'node_modules', 'left-pad'),
      );
    }
    expect(findLinks(worktree)).toEqual([
      join(worktree, 'a'),
      join(worktree, 'b'),
      join(worktree, 'c'),
    ]);
  });

  it('lists each link, at any depth, without following it', () => {
    write(join(worktree, 'a', 'b.txt'), 'b');
    workspaceLink(
      join(worktree, 'a', 'link'),
      join(main, 'node_modules', 'left-pad'),
    );
    workspaceLink(join(worktree, 'top'), join(main, 'node_modules', '@scope'));
    expect(findLinks(worktree).sort()).toEqual(
      [join(worktree, 'a', 'link'), join(worktree, 'top')].sort(),
    );
  });
});

describe.runIf(process.platform === 'win32')(
  'a junction to a volume name, which Windows reports as a plain folder',
  () => {
    it('is listed, not entered, and refused by unlinkLink', () => {
      const drive = root.slice(0, 2);
      const volume = execFileSync('mountvol', [`${drive}\\`, '/L'], {
        encoding: 'utf8',
      }).trim();
      const target = join(main, 'node_modules', 'left-pad');
      const path = join(worktree, 'volume');
      symlinkSync(`${volume}${target.slice(3)}`, path, 'junction');
      expect(lstatSync(path).isSymbolicLink()).toBe(false);
      expect(findLinks(worktree)).toEqual([path]);
      expect(() => unlinkLink(path)).toThrow(/is not a link/);
      // The junction goes before the cleanup, which would delete through it.
      rmdirSync(path);
      expect(readFileSync(join(target, 'index.js'), 'utf8')).toBe(
        'main left-pad',
      );
    });
  },
);

describe('hasRealInternal', () => {
  it('is true for a real folder, false for a link or nothing', () => {
    expect(hasRealInternal(worktree)).toBe(false);
    write(join(main, 'internal', 'a.md'), 'a');
    workspaceLink(join(worktree, 'internal'), join(main, 'internal'));
    expect(hasRealInternal(worktree)).toBe(false);
    unlinkLink(join(worktree, 'internal'));
    write(join(worktree, 'internal', 'own.md'), 'own');
    expect(hasRealInternal(worktree)).toBe(true);
  });
});
