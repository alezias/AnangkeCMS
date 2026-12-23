// Link helpers for scripts that handle folders which may hold links into another checkout.
// findLinks, linkPointsInside and unlinkLink find and remove such links without following them.
// linkModules builds a node_modules of junctions to another checkout's packages; the Stryker run uses it
// for its throwaway export folder. Worktrees do not use it: each one has its own install. Junctions need no
// admin rights or Developer Mode on Windows.
import {
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readlinkSync,
  realpathSync,
  symlinkSync,
  unlinkSync,
} from 'node:fs';
import { isAbsolute, join, relative } from 'node:path';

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
// in place are left alone, and a real folder where a link belongs is refused.
export function linkModules(
  mainRoot: string,
  worktreeRoot: string,
): LinkSummary {
  const mainReal = realpathSync(mainRoot);
  const src = join(mainReal, 'node_modules');
  const dst = join(worktreeRoot, 'node_modules');
  mkdirSync(dst, { recursive: true });
  const summary: LinkSummary = { linked: 0, copied: 0 };
  linkLevel(src, dst, mainReal, worktreeRoot, summary);
  return summary;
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

// True when the worktree has its own real internal folder (not a link). Removing the worktree would delete it.
export function hasRealInternal(worktreeRoot: string): boolean {
  const dst = join(worktreeRoot, 'internal');
  return existsSync(dst) && !isLink(dst);
}
