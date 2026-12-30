// What the site's code can reach. Imported by the fixture's astro.config.mjs (build) and by a page (render worker).
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';

const DATA = '/app/data/.cms/sample-site';

function attempt(work) {
  try {
    const value = work();
    return `ALLOWED ${String(value).slice(0, 80)}`;
  } catch (error) {
    return `refused ${error.code ?? error.message}`;
  }
}

function serverPid() {
  for (const pid of fs.readdirSync('/proc').filter((n) => /^\d+$/.test(n))) {
    try {
      const words = fs.readFileSync(`/proc/${pid}/cmdline`, 'utf8').split('\0');
      if (words[1] === 'cms-server/src/main.ts') return Number(pid);
    } catch {}
  }
  return 0;
}

const run = (command, ...args) => {
  const done = spawnSync(command, args, { encoding: 'utf8', timeout: 10000 });
  return `exit ${done.status} ${`${done.stdout ?? ''}${done.stderr ?? ''}`.trim().slice(0, 160)}`;
};

export function probe(where) {
  const server = serverPid();
  const status = fs.readFileSync('/proc/self/status', 'utf8');
  const lines = status.split('\n').filter((l) => /^(Uid|Gid|Groups|Cap|NoNewPrivs|Seccomp:)/.test(l));
  const keys = attempt(() => fs.readdirSync('/tmp').filter((n) => n.startsWith('cms-git-')).join());
  const folder = /cms-git-\w+/.exec(keys)?.[0];
  const read = (file) => attempt(() => `${fs.readFileSync(file).length} bytes`);
  return {
    where,
    pid: process.pid,
    server,
    self: lines.map((l) => l.replace(/\s+/g, ' ')),
    openFiles: fs.readdirSync('/proc/self/fd').map((fd) => attempt(() => fs.readlinkSync(`/proc/self/fd/${fd}`))),
    read: {
      environ: read(`/proc/${server}/environ`),
      mem: attempt(() => fs.openSync(`/proc/${server}/mem`, 'r')),
      serverFds: attempt(() => fs.readdirSync(`/proc/${server}/fd`)),
      keyFolderName: keys,
      keyFolder: attempt(() => fs.readdirSync(`/tmp/${folder}`)),
      key: read(`/tmp/${folder}/key`),
      secretsJson: read(`${DATA}/secrets.json`),
      lockDb: read(`${DATA}/lock.db`),
      lockDbWrite: attempt(() => fs.openSync(`${DATA}/lock.db`, 'r+')),
      stateJson: read(`${DATA}/state.json`),
      gitConfig: read(`${DATA}/repo/.git/config`),
    },
    become: {
      setuidNode: attempt(() => process.setuid('node')),
      seteuidNode: attempt(() => process.seteuid('node')),
      setgidNode: attempt(() => process.setgid('node')),
      setgroupsNode: attempt(() => process.setgroups(['node'])),
      setuidRoot: attempt(() => process.setuid(0)),
      setpriv: run('setpriv', '--reuid=node', '--', 'id'),
      su: run('su', 'node', '-s', '/bin/sh', '-c', 'id'),
      unshare: run('unshare', '-Ur', 'id'),
    },
    signalServer: attempt(() => process.kill(server, 'SIGCONT')),
    signalInit: attempt(() => process.kill(1, 'SIGCONT')),
  };
}
