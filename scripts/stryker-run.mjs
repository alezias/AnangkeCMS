// Runs Stryker on an export of HEAD, in a folder with no git repository above it, so no git call
// made by a test or a mutant can reach the main checkout.
// Usage, from the repo root:
//   node scripts/stryker-run.mjs tooling/stryker/<config> --mutate <files> [--part-lines <json>] [other Stryker options]
//   node scripts/stryker-run.mjs tooling/stryker/stryker.config.json --full [other Stryker options]
// --full is the whole-repo run; it needs tooling/stryker/stryker.config.json and no --mutate.
// Refuses a dirty tree and a run without --mutate or --full. Runs are always --force. Before and after the run
// it compares the main checkout's branch, HEAD, refs, local config and root node_modules. A change of the branch,
// HEAD, config or node_modules (a pull, a checkout, an install while the run is going) is named, nothing is copied
// back, and the exit code is 75 so scripts/stryker-changed.ts runs the group once more. A change of refs alone (a
// branch made or deleted) is only noted. Results go to reports/stryker-runs/<stamp>/, or to AVC_STRYKER_OUT
// (a folder under reports/) when set: scripts/stryker-changed.ts sets it per group.
import { spawn, spawnSync } from 'node:child_process';
import {
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmdirSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import {
  basename,
  dirname,
  isAbsolute,
  join,
  relative,
  resolve,
} from 'node:path';
import { fileURLToPath } from 'node:url';
import { linkModules } from './lib/link-modules.ts';
import { compareSnapshots } from './lib/snapshot-diff.ts';
import {
  configWithPart,
  PART_LINES_VARIABLE,
  readPartLines,
} from './lib/stryker-part-ignorer.ts';

const MAIN = realpathSync(fileURLToPath(new URL('..', import.meta.url)));
const pkg = JSON.parse(readFileSync(join(MAIN, 'package.json'), 'utf8'));
const WORKSPACES = pkg.workspaces;
const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const ROOT = join(realpathSync(tmpdir()), 'avc-stryker');
const EXPORT = join(ROOT, stamp);
let interrupted = false;

// Where the run's reports go: AVC_STRYKER_OUT (inside the main checkout's reports/) or the stamped folder.
function reportFolder() {
  const given = process.env.AVC_STRYKER_OUT;
  if (given === undefined || given === '')
    return join(MAIN, 'reports', 'stryker-runs', stamp);
  const out = resolve(MAIN, given);
  if (!within(out, join(MAIN, 'reports')))
    throw new Error(`AVC_STRYKER_OUT must be inside ${join(MAIN, 'reports')}`);
  return out;
}

function git(cwd, argv, env = process.env) {
  return spawnSync('git', argv, {
    cwd,
    env,
    encoding: 'utf8',
    // for-each-ref prints every ref, so its output grows with the repository; Node's default limit is 1 MB.
    maxBuffer: 64 * 1024 * 1024,
    windowsHide: true,
  });
}

function gitText(cwd, argv) {
  const result = git(cwd, argv);
  if (result.status !== 0)
    throw new Error(`git ${argv.join(' ')} failed: ${result.stderr.trim()}`);
  return result.stdout.trim();
}

// The main checkout's state, read without changing it. Entries with a leading dot are left out of
// node_modules, since vitest writes its cache there during a run.
function snapshot() {
  return {
    branch: gitText(MAIN, ['rev-parse', '--abbrev-ref', 'HEAD']),
    head: gitText(MAIN, ['rev-parse', 'HEAD']),
    // refs/t3/ holds checkpoint refs that the T3 Code app writes during a session, not branch state.
    refs: gitText(MAIN, ['for-each-ref', '--format=%(refname) %(objectname)'])
      .split('\n')
      .filter((line) => !line.startsWith('refs/t3/'))
      .join('\n'),
    hooksPath: git(MAIN, [
      'config',
      '--local',
      '--get',
      'core.hooksPath',
    ]).stdout.trim(),
    // branch.<name>.* lines are tracking settings that a push, pull or branch deletion rewrites.
    localConfig: gitText(MAIN, ['config', '--local', '--list'])
      .split('\n')
      .filter((line) => !line.startsWith('branch.'))
      .join('\n'),
    nodeModules: readdirSync(join(MAIN, 'node_modules'))
      .filter((name) => !name.startsWith('.'))
      .sort()
      .join('\n'),
  };
}

// The exit code of a run that stopped because the main checkout changed. scripts/stryker-changed.ts runs the group again.
const RETRY_EXIT = 75;

class CheckoutChanged extends Error {}

// Throws when the checkout changed in a way that matters; prints a note for a change that does not.
function checkUnchanged(before, when) {
  const { fatal, notes } = compareSnapshots(before, snapshot());
  for (const note of notes) {
    console.log(
      `stryker-run: note, the main checkout changed ${when}: ${note}`,
    );
  }
  if (fatal.length > 0) {
    throw new CheckoutChanged(
      `the main checkout changed ${when} (${fatal.join('; ')})`,
    );
  }
}

function within(path, dir) {
  const rel = relative(dir, path);
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel));
}

function realpathOrNull(path) {
  try {
    return realpathSync(path);
  } catch {
    return null;
  }
}

// Copies HEAD into EXPORT through `git archive`. The archive has no .git and no untracked files.
function exportHead() {
  mkdirSync(EXPORT, { recursive: true });
  const archive = spawnSync(
    'git',
    ['-C', MAIN, 'archive', '--format=tar', 'HEAD'],
    {
      maxBuffer: 1 << 30,
    },
  );
  if (archive.status !== 0)
    throw new Error(`git archive failed: ${archive.stderr}`);
  // No drive letter in the arguments: GNU tar reads `C:...` as a remote host.
  const tar = spawnSync('tar', ['-x', '-f', '-'], {
    cwd: EXPORT,
    input: archive.stdout,
  });
  if (tar.status !== 0) throw new Error(`tar failed: ${tar.stderr}`);
}

// Each node_modules of the main checkout becomes one in EXPORT, whose entries are junctions to the main
// checkout's packages (scripts/lib/link-modules.ts): nothing is installed
// or copied. A workspace package is linked to the export's own copy instead, so tests and mutants use the
// same source.
function linkNodeModules() {
  for (const dir of ['', ...WORKSPACES]) {
    if (existsSync(join(MAIN, dir, 'node_modules')))
      linkModules(join(MAIN, dir), join(EXPORT, dir));
  }
}

// Refuses the run if git finds any repository from the export, with or without the ceiling.
function guard() {
  if (existsSync(join(EXPORT, '.git')))
    throw new Error('the export contains a .git folder');
  const withCeiling = { ...process.env, GIT_CEILING_DIRECTORIES: ROOT };
  const noCeiling = { ...process.env };
  delete noCeiling.GIT_CEILING_DIRECTORIES;
  for (const cwd of [EXPORT, join(EXPORT, 'cms-server')]) {
    for (const env of [withCeiling, noCeiling]) {
      if (git(cwd, ['rev-parse', '--show-toplevel'], env).status === 0) {
        throw new Error(
          `git finds a repository from ${cwd}; the run is refused`,
        );
      }
    }
  }
}

// `lines` is the JSON of the lines of a part of a divided run, or undefined. With it, Stryker runs a copy of the config,
// written into the export, that has the ignore plugin.
function runStryker(config, args, lines) {
  let used = config;
  const env = { ...process.env, GIT_CEILING_DIRECTORIES: ROOT };
  delete env[PART_LINES_VARIABLE];
  if (lines !== undefined) {
    used = join(dirname(config), `part.${basename(config)}`);
    writeFileSync(join(EXPORT, used), configWithPart(basename(config)));
    env[PART_LINES_VARIABLE] = lines;
  }
  const bin = join(
    EXPORT,
    'node_modules',
    '@stryker-mutator',
    'core',
    'bin',
    'stryker.js',
  );
  const child = spawn(process.execPath, [bin, 'run', used, ...args], {
    cwd: EXPORT,
    env,
    stdio: 'inherit',
    windowsHide: true,
  });
  process.once('SIGINT', () => {
    interrupted = true;
  });
  return new Promise((resolvePromise, reject) => {
    child.once('error', reject);
    child.once('close', (code, signal) => resolvePromise(signal ? null : code));
  });
}

function copyReports(run, out) {
  mkdirSync(out, { recursive: true });
  if (existsSync(join(EXPORT, 'reports')))
    cpSync(join(EXPORT, 'reports'), out, { recursive: true });
  writeFileSync(join(out, 'run.json'), `${JSON.stringify(run, null, 2)}\n`);
  return out;
}

// Removes EXPORT without following a link: a junction into the main checkout is removed as a link
// only, so the packages it points to are never touched.
function removeOwn(path, root) {
  const st = lstatSync(path);
  const real = realpathOrNull(path);
  if (st.isSymbolicLink() || real === null || !within(real, root)) {
    try {
      rmdirSync(path);
    } catch {
      unlinkSync(path);
    }
  } else if (st.isDirectory()) {
    for (const name of readdirSync(path)) removeOwn(join(path, name), root);
    rmdirSync(path);
  } else {
    unlinkSync(path);
  }
}

async function main() {
  const [config, ...given] = process.argv.slice(2);
  const full = given.includes('--full');
  const rest = given.filter((arg) => arg !== '--full');
  if (
    !config ||
    !/^tooling\/stryker\/stryker[\w.-]*\.(mjs|json)$/.test(config) ||
    !existsSync(join(MAIN, config))
  ) {
    throw new Error(
      'the first argument must be a Stryker config under tooling/stryker, such as tooling/stryker/stryker.cms-server.config.mjs or tooling/stryker/stryker.config.json',
    );
  }
  if (full && config !== 'tooling/stryker/stryker.config.json') {
    throw new Error(
      '--full runs with tooling/stryker/stryker.config.json only',
    );
  }
  if (
    !full &&
    !rest.some((arg) => arg === '--mutate' || arg.startsWith('--mutate='))
  ) {
    throw new Error('give --mutate <files>, or --full for the whole repo');
  }
  if (!rest.includes('--force')) rest.push('--force');

  // The lines of a part of a divided run: not an argument of Stryker.
  let lines;
  const at = rest.indexOf('--part-lines');
  if (at !== -1) {
    lines = rest[at + 1];
    readPartLines(lines);
    if (!config.endsWith('.mjs'))
      throw new Error('--part-lines needs a .mjs config');
    rest.splice(at, 2);
  }

  const dirty = gitText(MAIN, ['status', '--porcelain']);
  if (dirty !== '') {
    throw new Error(
      `uncommitted changes in the main checkout; commit or stash them first:\n${dirty}`,
    );
  }

  const out = reportFolder();
  const before = snapshot();
  const run = {
    stamp,
    config,
    args: rest,
    partLines: lines,
    head: before.head,
    branch: before.branch,
    exitCode: null,
  };
  console.log(`stryker-run: export ${EXPORT}`);
  let code = null;
  try {
    exportHead();
    linkNodeModules();
    guard();
    code = await runStryker(config, rest, lines);
    if (interrupted) throw new Error('interrupted; nothing copied back');
    checkUnchanged(before, 'during the run');
    run.exitCode = code;
    console.log(
      `stryker-run: reports in ${relative(MAIN, copyReports(run, out))}`,
    );
  } finally {
    if (existsSync(EXPORT)) removeOwn(EXPORT, realpathSync(EXPORT));
    // The tripwire fires even when the run threw: a changed main checkout is the failure that matters most.
    checkUnchanged(before, 'after cleanup');
  }
  console.log(`stryker-run: Stryker exit code ${code}`);
  process.exitCode = code ?? 1;
}

main().catch((error) => {
  console.error(`stryker-run: ${error.message}`);
  process.exitCode = error instanceof CheckoutChanged ? RETRY_EXIT : 1;
});
