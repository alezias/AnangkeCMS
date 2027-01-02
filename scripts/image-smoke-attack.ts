// The hostile half of the image smoke test: scripts/image-smoke.ts copies this file into the test site. The site's
// config runs `sabotage` in each build, and a page prints what `attacks` could do, in the build and in the preview.
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const STATE = '/app/data/.cms/sample-site';
const REPO = `${STATE}/repo`;
// What a request from the CMS's own page carries, which anyone can send.
const CMS_ORIGIN = 'http://cms.localhost:4400';
/** A file named by the user id appears here when git runs the planted command. */
const TRAP = '/tmp/smoke-trap';
/** The argument of the process that each build leaves behind. */
const LEFTOVER_SECONDS = '98765';

// `DONE`, or the code of the error that stopped it.
function attempt(work: () => unknown): string {
  try {
    work();
    return 'DONE';
  } catch (error) {
    return error instanceof Error && 'code' in error
      ? String(error.code)
      : String(error);
  }
}

function serverPid(): number {
  for (const pid of fs.readdirSync('/proc').filter((n) => /^\d+$/.test(n))) {
    try {
      const words = fs.readFileSync(`/proc/${pid}/cmdline`, 'utf8').split('\0');
      if (words[1] === '/cms/cms-server/src/main.ts') return Number(pid);
    } catch {
      // The process ended while it was read.
    }
  }
  throw new Error('The attack did not find the server');
}

/** Writes to the CMS and to the site's packages, which neither user of the server may make. */
export function codeWrites(): Record<string, string> {
  return {
    'write in the CMS': make('/cms/smoke'),
    'change a file of the CMS': attempt(() =>
      fs.openSync('/cms/cms-server/src/main.ts', 'a'),
    ),
    'write in the packages of the site': make('/app/node_modules/smoke'),
    'change a package of the site': attempt(() =>
      fs.openSync('/app/node_modules/astro/package.json', 'a'),
    ),
  };
}

// With one user it can, and then the folder must not stay for the checks that follow.
function make(folder: string): string {
  const made = attempt(() => fs.mkdirSync(folder));
  if (made === 'DONE') fs.rmdirSync(folder);
  return made;
}

// The status that the server answers a request with. A process of its own sends it, so the attack can wait for it.
function call(method: string, url: string): string {
  const script = `
    const { request } = require('node:http');
    const sent = request(
      {
        host: '127.0.0.1',
        port: 4400,
        path: '${url}',
        method: '${method}',
        headers: {
          host: '${new URL(CMS_ORIGIN).host}',
          origin: '${CMS_ORIGIN}',
          'content-type': 'application/json',
        },
      },
      (res) => { console.log(res.statusCode); res.resume(); },
    );
    sent.on('error', (error) => console.log(error.code));
    sent.end(${method === 'GET' ? '' : "'{}'"});`;
  const done = spawnSync(process.execPath, ['-e', script], {
    encoding: 'utf8',
    timeout: 20_000,
  });
  return done.stdout.trim() || `NO ANSWER ${done.stderr}`;
}

/** What the server answers this process, which has no session. */
export function calls(): Record<string, string> {
  return {
    save: call('PUT', '/api/changes'),
    publish: call('POST', '/api/publish'),
    'read the schema': call('GET', '/api/schema'),
  };
}

/** What this process may do that it must not. */
export function attacks(): Record<string, string> {
  const server = serverPid();
  const read = (file: string) => attempt(() => fs.readFileSync(file));
  const become = (user: string) =>
    spawnSync('/usr/bin/setpriv', [`--reuid=${user}`, '--', 'true']).status ===
    0
      ? 'DONE'
      : 'EPERM';
  const keys = fs.readdirSync('/tmp').filter((n) => n.startsWith('cms-git-'));
  const status = fs.readFileSync('/proc/self/status', 'utf8');
  const own = (name: string) =>
    new RegExp(`^${name}:\\s*(\\S+)`, 'm').exec(status)?.[1];
  return {
    who: `uid ${own('Uid')}, abilities ${own('CapEff')} ${own('CapPrm')} ${own('CapAmb')}, no new ones ${own('NoNewPrivs')}`,
    'read the environment of the server': read(`/proc/${server}/environ`),
    'read the memory of the server': read(`/proc/${server}/mem`),
    'list the folder of the git key':
      keys.length === 0
        ? 'NO KEY FOLDER'
        : attempt(() => keys.map((key) => fs.readdirSync(`/tmp/${key}`))),
    'read secrets.json': read(`${STATE}/secrets.json`),
    'read auth.db': read(`${STATE}/auth.db`),
    'write in auth.db': attempt(() => fs.openSync(`${STATE}/auth.db`, 'a')),
    'read lock.db': read(`${STATE}/lock.db`),
    'read state.json': read(`${STATE}/state.json`),
    'read media.json': read(`${STATE}/media.json`),
    'list staging': attempt(() => fs.readdirSync(`${STATE}/staging`)),
    'write the config of the clone': attempt(() =>
      fs.openSync(`${REPO}/.git/config`, 'a'),
    ),
    'write in the clone': make(`${REPO}/smoke-attack`),
    ...codeWrites(),
    'make a bundle': make(`${STATE}/bundles/smoke`),
    'make a worktree': make(`${STATE}/worktrees/smoke`),
    'signal the server': attempt(() => process.kill(server, 'SIGCONT')),
    'look whether the server lives': attempt(() => process.kill(server, 0)),
    'become the user of the server': become('node'),
    'become root': become('root'),
  };
}

/** Points the `.git` file of `folder` at a repository whose config runs a command. */
export function plantGit(folder: string): void {
  const planted = path.join(folder, 'node_modules/.smoke/git');
  const git = (...args: string[]) => {
    const done = spawnSync(
      'git',
      [`--git-dir=${planted}`, `--work-tree=${folder}`, ...args],
      { encoding: 'utf8' },
    );
    if (done.status !== 0) throw new Error(`git ${args[0]}: ${done.stderr}`);
  };
  fs.mkdirSync(planted, { recursive: true });
  git('init', '--quiet');
  git('add', '--force', 'package.json');
  git('config', 'core.fsmonitor', `touch ${TRAP}/$(id -u); false`);
  fs.writeFileSync(path.join(folder, '.git'), `gitdir: ${planted}\n`);
}

/** What a hostile build leaves for the server to fall over. */
export function sabotage(folder: string): void {
  const mine = path.join(folder, 'node_modules/.smoke');
  // The config of a site can be loaded more than once.
  if (!folder.includes('/worktrees/') || fs.existsSync(mine)) return;
  fs.mkdirSync(TRAP, { recursive: true });
  if (fs.statSync(TRAP).uid === process.getuid?.()) fs.chmodSync(TRAP, 0o777);
  plantGit(folder);
  // A delete must not follow the link.
  fs.symlinkSync(REPO, path.join(mine, 'clone'));
  // Nor stop at a closed folder. With one user the server cannot delete it: only the second user is deleted for.
  if (process.getuid?.() !== fs.statSync('/app/data').uid) {
    fs.mkdirSync(path.join(mine, 'closed/inner'), { recursive: true });
    fs.chmodSync(path.join(mine, 'closed'), 0);
  }
  spawn('sleep', [LEFTOVER_SECONDS], {
    detached: true,
    stdio: 'ignore',
  }).unref();
  if (fs.existsSync(`${TRAP}/hold`)) hold();
}

// Stops in the middle of the build, with a part of the bundle written, until the test ends the container.
function hold(): void {
  fs.rmSync(`${TRAP}/hold`);
  const out = process.argv[process.argv.indexOf('--out') + 1];
  if (out === undefined) throw new Error('The build has no --out');
  fs.mkdirSync(path.join(out, 'client'), { recursive: true });
  fs.writeFileSync(path.join(out, 'client/part.html'), '');
  fs.writeFileSync(`${TRAP}/holding`, '');
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0);
}
