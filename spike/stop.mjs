// Runs as the server does (node, three abilities): the real supervisor and the real build spawn, each stopped in turn.
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import { defaultSpawn, signalProcessGroup } from '/app/cms-server/src/preview/build-commit.ts';
import { createSupervisor } from '/app/cms-server/src/preview/supervisor.ts';

const { asSiteUser } = await import('/app/cms-server/src/preview/site-user.ts');
const DATA = '/app/data/.cms/sample-site';
const siteProcesses = () => fs.readdirSync('/proc').filter((n) => /^\d+$/.test(n)).flatMap((pid) => {
  try {
    const status = fs.readFileSync(`/proc/${pid}/status`, 'utf8');
    if (!/^Uid:\s+1001/m.test(status) || /^State:\s+Z/m.test(status)) return [];
    return [`${pid}:${fs.readFileSync(`/proc/${pid}/cmdline`, 'utf8').split('\0').slice(0, 3).map((w) => w.split('/').pop()).join(' ')}`];
  } catch { return []; }
});
const report = (what) => console.log(what.padEnd(46), JSON.stringify(siteProcesses()));
const id = fs.readdirSync(`${DATA}/bundles`).find((n) => !n.endsWith('-regions'));
const make = () => createSupervisor({
  port: 4530, site: 'sample-site', editorOrigin: 'http://cms.localhost:4400',
  secrets: { previewTokenSecret: 'a'.repeat(64), previewInternalSecret: 'b'.repeat(64) },
  siteConfig: '/app/site.config.ts', siteFolder: `${DATA}/repo`,
});
const bundle = { bundleId: id, dir: `${DATA}/bundles/${id}` };
const warm = async () => {
  const answer = await fetch('http://127.0.0.1:4530/__preview/warm', { method: 'POST', headers: { authorization: `Bearer ${'b'.repeat(64)}` } });
  console.log('warm', answer.status);
  await sleep(500);
};

report('before');
const one = make();
console.log('start', JSON.stringify(await one.start(bundle)));
await warm();
report('node and workers up');
let begun = Date.now();
await one.stop();
await sleep(300);
report(`supervisor.stop() took ${Date.now() - begun - 300} ms`);

const two = make();
await two.start(bundle);
await warm();
report('second node up');
const node = Number(siteProcesses().find((p) => p.includes('start.ts')).split(':')[0]);
process.kill(node, 'SIGKILL');
await sleep(700);
report('700 ms after SIGKILL of the node');
await two.stop();
report('stopped');

const tree = defaultSpawn(process.execPath, ['-e', "require('child_process').spawn('sleep',['300'],{stdio:'inherit'});setInterval(()=>{},1000)"], { cwd: '/tmp', env: { PATH: process.env.PATH } });
await sleep(600);
report('a build with a child of its own');
signalProcessGroup(tree.pid);
const ended = await tree.exited;
await sleep(200);
report(`group kill: ${ended.signal}`);

const away = defaultSpawn(process.execPath, ['-e', "require('child_process').spawn('sleep',['301'],{stdio:'ignore',detached:true}).unref()"], { cwd: '/tmp', env: { PATH: process.env.PATH } });
await away.exited;
signalProcessGroup(away.pid);
await sleep(200);
report('a build that left a process in a new session');
for (const p of siteProcesses()) process.kill(Number(p.split(':')[0]), 'SIGKILL');
await sleep(200);
report('killed by pid');

const code = "for (const s of [0,'SIGTERM','SIGKILL','SIGCONT']) { try { process.kill(process.ppid,s); console.log(s,'ALLOWED') } catch (e) { console.log(s,e.code) } }";
for (const detached of [false, true]) {
  const c = asSiteUser(process.execPath, ['-e', code]);
  const done = await new Promise((resolve) => {
    const p = spawn(c.command, c.args, { detached, stdio: ['ignore', 'pipe', 'inherit'] });
    let out = '';
    p.stdout.on('data', (d) => { out += d; });
    p.on('close', () => resolve(out));
  });
  console.log(`site signals the server, own session ${detached}:`, done.trim().replaceAll('\n', ', '));
}
const sh = (...a) => { const r = spawnSync(a[0], a.slice(1), { encoding: 'utf8' }); return `${r.stdout}${r.stderr}`.trim().split('\n')[0]; };
console.log('git child of the server:', sh('git', '-c', 'alias.x=!grep CapEff /proc/self/status', 'x'));
console.log('server turns into root:', sh('setpriv', '--reuid=0', '--regid=0', '--clear-groups', 'sh', '-c', 'echo "$(id) $(grep CapEff /proc/self/status) $(head -c 12 /etc/shadow)"'));
process.exit(0);
