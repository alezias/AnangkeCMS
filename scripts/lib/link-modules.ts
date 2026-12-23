// Builds a worktree's node_modules from junctions to the main checkout's.
// Third-party packages are shared, nothing is copied or installed. Workspace packages
// (links in main that point into main) become junctions to the worktree's own folders, so
// a worktree imports its own source. Junctions need no admin rights or Developer Mode on Windows.
import {
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readlinkSync,
  realpathSync,
  rmdirSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { isAbsolute, join, relative } from 'node:path';

export const MARKER = '.avc-linked';

const LINK_TYPE = process.platform === 'win32' ? 'junction' : 'dir';

export interface LinkSummary {
  // Junctions created by this call (0 when everything was already in place).
  linked: number;
  // Files copied (the .bin shims).
  copied: number;
}

function isInside(path: string, dir: string): boolean {
  const rel = relative(dir, path);
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel));
}

// Removes a link itself and nothing it points at; a path that is not a link is refused. Node's unlink also
// removes a Windows junction or directory link, and it never follows one.
export function unlinkLink(path: string): void {
  if (!isLink(path)) {
    throw new Error(`${path} is not a link; refusing to unlink it`);
  }
  unlinkSync(path);
}

// True when the link at path points to a folder inside root. A dangling link points nowhere, so it is not.
// Both paths use realpath.native: on Windows the JS realpath keeps an 8.3 short name (RUNNER~1) as written,
// so a link spelled with one would compare as outside the worktree.
export function linkPointsInside(link: string, root: string): boolean {
  let target: string;
  try {
    target = realpathSync.native(link);
  } catch {
    return false;
  }
  return isInside(target, realpathSync.native(root));
}

function junction(target: string, path: string, summary: LinkSummary): void {
  if (existsSync(path) || isLink(path)) {
    if (!isLink(path))
      throw new Error(
        `${path} is a real folder, not a link; refusing to replace it`,
      );
    if (realpathSync(path) === realpathSync(target)) return;
    unlinkLink(path);
  }
  symlinkSync(target, path, LINK_TYPE);
  summary.linked += 1;
}

function isLink(path: string): boolean {
  try {
    return lstatSync(path).isSymbolicLink();
  } catch {
    return false;
  }
}

function linkLevel(
  src: string,
  dst: string,
  mainReal: string,
  worktreeRoot: string,
  summary: LinkSummary,
): void {
  for (const name of readdirSync(src)) {
    // Caches and tool state (.vite, .vitest) stay per worktree; .bin is copied below.
    if (name.startsWith('.') && name !== '.bin') continue;
    const from = join(src, name);
    const to = join(dst, name);
    const info = lstatSync(from);

    if (info.isSymbolicLink()) {
      const target = realpathSync(from);
      const shared = isInside(target, mainReal)
        ? join(worktreeRoot, relative(mainReal, target))
        : target;
      junction(shared, to, summary);
      continue;
    }
    if (name === '.bin') {
      mkdirSync(to, { recursive: true });
      for (const shim of readdirSync(from)) {
        const entry = join(from, shim);
        // POSIX bins are symlinks with relative targets; a copy would break their require paths.
        if (process.platform !== 'win32' && lstatSync(entry).isSymbolicLink()) {
          symlinkSync(readlinkSync(entry), join(to, shim));
        } else {
          copyFileSync(entry, join(to, shim));
        }
        summary.copied += 1;
      }
      continue;
    }
    if (info.isDirectory() && name.startsWith('@')) {
      mkdirSync(to, { recursive: true });
      linkLevel(from, to, mainReal, worktreeRoot, summary);
      continue;
    }
    if (info.isDirectory()) {
      junction(from, to, summary);
      continue;
    }
    copyFileSync(from, to);
    summary.copied += 1;
  }
}

// Builds worktreeRoot/node_modules from mainRoot/node_modules. Safe to run again: links already
// in place are left alone. Refuses a node_modules that is not one of ours (no marker), so a real
// install is never mixed with junctions.
export function linkModules(
  mainRoot: string,
  worktreeRoot: string,
): LinkSummary {
  const mainReal = realpathSync(mainRoot);
  const src = join(mainReal, 'node_modules');
  const dst = join(worktreeRoot, 'node_modules');
  if (existsSync(dst) && !existsSync(join(dst, MARKER))) {
    throw new Error(
      `${dst} exists and is not a linked folder; remove it or use --own-install`,
    );
  }
  mkdirSync(dst, { recursive: true });
  // The marker comes first, so a link that fails partway leaves a folder that removeLinkedModules accepts.
  writeFileSync(join(dst, MARKER), 'linked by scripts/worktree.ts\n');
  const summary: LinkSummary = { linked: 0, copied: 0 };
  linkLevel(src, dst, mainReal, worktreeRoot, summary);
  return summary;
}

// True when worktreeRoot/node_modules is this module's: a link, or a folder with the marker.
export function isLinkedModules(worktreeRoot: string): boolean {
  const dst = join(worktreeRoot, 'node_modules');
  return isLink(dst) || existsSync(join(dst, MARKER));
}

// Removes worktreeRoot/node_modules. Links are removed as links and never followed, so the main
// checkout's packages are untouched. A folder without the marker is a real install this module did
// not make, so it is refused. Returns the number of entries removed.
export function removeLinkedModules(
  worktreeRoot: string,
  unlink: (path: string) => void = unlinkLink,
): number {
  const dst = join(worktreeRoot, 'node_modules');
  if (isLink(dst)) {
    unlink(dst);
    return 1;
  }
  if (!existsSync(dst)) return 0;
  if (!existsSync(join(dst, MARKER))) {
    throw new Error(
      `${dst} has no ${MARKER} marker, so this module did not link it; refusing to remove it`,
    );
  }
  let removed = 0;
  const walk = (dir: string): void => {
    for (const name of readdirSync(dir)) {
      // The marker is removed last, so a removal that fails partway leaves a folder that can be finished.
      if (dir === dst && name === MARKER) continue;
      const path = join(dir, name);
      removed += 1;
      if (isLink(path)) unlink(path);
      else if (lstatSync(path).isDirectory()) {
        walk(path);
        rmdirSync(path);
      } else unlinkSync(path);
    }
  };
  walk(dst);
  unlinkSync(join(dst, MARKER));
  rmdirSync(dst);
  return removed + 2;
}

// Every junction and symlink under dir, found with lstat. A link is listed but never followed. Windows
// reports a junction to a volume name (\\?\Volume{...}) as a plain folder, so a folder that resolves to a
// place outside dir is listed too and not entered.
export function findLinks(dir: string): string[] {
  const found: string[] = [];
  const walk = (current: string): void => {
    // Sorted, so the links are always unlinked in the same order.
    for (const name of readdirSync(current).sort()) {
      const path = join(current, name);
      const info = lstatSync(path);
      if (info.isSymbolicLink()) found.push(path);
      else if (info.isDirectory()) {
        if (linkPointsInside(path, dir)) walk(path);
        else found.push(path);
      }
    }
  };
  walk(dir);
  return found;
}

// The private internal record is cloned to <main>/internal (git-ignored). A worktree gets a junction
// to it, so a builder can read an `internal/...` path from a brief. Returns true when a link was made.
// Nothing happens when main has no internal folder (an outside contributor's checkout).
export function linkInternal(mainRoot: string, worktreeRoot: string): boolean {
  const src = join(mainRoot, 'internal');
  const dst = join(worktreeRoot, 'internal');
  if (!existsSync(src)) return false;
  if (existsSync(dst) || isLink(dst)) {
    if (!isLink(dst))
      throw new Error(
        `${dst} is a real folder, not a link; refusing to replace it`,
      );
    // A dangling link (its target is gone) cannot be resolved: replace it.
    let current: string | undefined;
    try {
      current = realpathSync(dst);
    } catch {
      current = undefined;
    }
    if (current === realpathSync(src)) return false;
    unlinkLink(dst);
  }
  symlinkSync(realpathSync(src), dst, LINK_TYPE);
  return true;
}

// Removes the worktree's internal link, never the folder it points at. A real folder is left alone.
export function removeInternalLink(worktreeRoot: string): boolean {
  const dst = join(worktreeRoot, 'internal');
  if (!isLink(dst)) return false;
  unlinkLink(dst);
  return true;
}

// True when the worktree has its own real internal folder (not a link). Removing the worktree would delete it.
export function hasRealInternal(worktreeRoot: string): boolean {
  const dst = join(worktreeRoot, 'internal');
  return existsSync(dst) && !isLink(dst);
}
