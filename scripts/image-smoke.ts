// The smoke test of the container image (`npm run image:smoke`). It needs Docker, git and the npm registry.
// It builds the image and the image of a copy of the sample site, with one package more that a test page
// imports, starts it on a bare repo with a volume, and saves a document. Then it does the same shortly for a
// site with its own lockfile and an Astro that differs from the CMS's. Everything it makes is named
// anangke-image-smoke-* and removed at the end.
import { execFile } from 'node:child_process';
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

const ROOT = path.resolve(import.meta.dirname, '..');
const NAME = 'anangke-image-smoke';
const BASE_IMAGE = `${NAME}-base`;
const SITE_IMAGE = `${NAME}-site`;
const OWN_IMAGE = `${NAME}-own-astro`;
// A site with its own lockfile, which names this Astro.
const OWN_SITE = path.join(
  ROOT,
  'preview-render-server/test/fixtures/own-astro-site',
);
const OWN_ASTRO = '7.3.1';
const SERVER = `${NAME}-server`;
const SEED = `${NAME}-seed`;
const DATA_VOLUME = `${NAME}-data`;
const OWN_VOLUME = `${NAME}-own-data`;
const REMOTE_VOLUME = `${NAME}-remote`;
const OWN_REMOTE = `${NAME}-own-remote`;
const STATE_DIR = '/app/data/.cms/sample-site';
const REPO_DIR = `${STATE_DIR}/repo`;
// A package neither the CMS nor the sample site has, and one the image never gets.
const EXTRA = 'escape-goat';
const ABSENT = 'slugify';
const ENVIRONMENT = [
  '-e',
  'CMS_PUBLIC_URL=http://cms.localhost:4400',
  '-e',
  'PREVIEW_PUBLIC_URL=http://preview.localhost:4400',
  '-e',
  'SITE_REPO=file:///remote/site.git',
  '-e',
  'AUTH_MODE=link',
];
// The users of the image.
const NODE = 1000;
const SITE = 1001;
const NO_ABILITIES = '0000000000000000';
const ONE_USER = "The site's code runs as the user of the server";
const NOT_COPIED = new Set([
  'node_modules',
  'dist',
  '.astro',
  '.build',
  '.cms',
]);

interface Outcome {
  readonly code: number;
  readonly stdout: string;
  readonly output: string;
}

function attempt(
  command: string,
  args: readonly string[],
  input?: string,
): Promise<Outcome> {
  return new Promise((resolve) => {
    const child = execFile(
      command,
      [...args],
      {
        cwd: ROOT,
        maxBuffer: 64 * 1024 * 1024,
        // A hook's git variables would point the host's git at this checkout.
        env: Object.fromEntries(
          Object.entries(process.env).filter(
            ([name]) => !name.startsWith('GIT_'),
          ),
        ),
      },
      (error, stdout, stderr) =>
        resolve({
          code:
            error === null
              ? 0
              : typeof error.code === 'number'
                ? error.code
                : 1,
          stdout,
          output: `${stdout}${stderr}`,
        }),
    );
    child.stdin?.end(input);
  });
}

async function sh(
  command: string,
  args: readonly string[],
  input?: string,
): Promise<string> {
  const outcome = await attempt(command, args, input);
  if (outcome.code !== 0)
    throw new Error(
      `${command} ${args.join(' ')} failed (${outcome.code}):\n${outcome.output.slice(-4000)}`,
    );
  return outcome.stdout;
}

const docker = (...args: string[]) => sh('docker', args);

// Both streams: the server writes its warnings and errors to the second one.
const serverLogs = async () =>
  (await attempt('docker', ['logs', SERVER])).output;

function check(passed: boolean, what: string, detail: unknown = ''): void {
  if (!passed)
    throw new Error(
      `Failed: ${what}. ${JSON.stringify(detail).slice(0, 2000)}`,
    );
  console.log(`ok   ${what}`);
}

// The cookie of the session that the probes use.
let session = '';

async function probe<T>(step: string, argument = ''): Promise<T> {
  const source = await readFile(
    path.join(import.meta.dirname, 'image-smoke-probe.ts'),
    'utf8',
  );
  const printed = await sh(
    'docker',
    [
      'exec',
      '-i',
      '-u',
      'node',
      '-e',
      `SMOKE_STEP=${step}`,
      '-e',
      `SMOKE_ARGUMENT=${argument}`,
      '-e',
      `SMOKE_COOKIE=${session}`,
      SERVER,
      'node',
      '--input-type=module-typescript',
      '-',
    ],
    source,
  );
  return JSON.parse(printed.trim().split('\n').at(-1) ?? '') as T;
}

// The server and its preview node are up, or the container ended and says why.
async function ready(): Promise<void> {
  try {
    await probe('ready');
  } catch (error) {
    throw new Error(`${String(error)}\n${await serverLogs()}`);
  }
}

// Makes the first account of a new volume with the link in the log, as an owner does, and keeps its session.
async function signIn(name: string): Promise<void> {
  const token = /\/setup#([\w-]{43})/.exec(await serverLogs())?.[1];
  check(
    token !== undefined,
    `${name}: the log shows the link of the first start`,
  );
  session = await probe<string>('sign-in', token);
  check(
    session.startsWith('__Host-cms_session='),
    `${name}: the link makes the first account and signs it in`,
  );
}

// The command that prints a link for an owner works as the server's user, and gives nothing to the site's code.
async function checkLinkCommand(): Promise<void> {
  const linkAs = (user: string) =>
    attempt('docker', [
      ...['exec', '-u', user, SERVER],
      ...['node', '/cms/cms-server/src/sign-in-link.ts', 'cms.config.ts'],
    ]);
  const hasLink = ({ output }: Outcome) => output.includes('/sign-in#');
  const server = await linkAs('node');
  check(
    server.code === 0 && hasLink(server),
    "the command prints a link as the server's user",
    { code: server.code, link: hasLink(server) },
  );
  const site = await linkAs('site');
  check(
    site.code === 1 && site.stdout === '' && !hasLink(site),
    "the command fails as the user of the site's code, with no link",
    { code: site.code, link: hasLink(site) },
  );
  console.log(`     it says: ${site.output.trim()}`);
}

interface Running {
  readonly command: string;
  readonly uid: number;
  readonly effective: string;
  readonly bounding: string;
  readonly ownSession: boolean;
}

const users = () => probe<{ processes: Running[]; dataOwner: number }>('users');

// A command in the container as the user of the server.
const asNode = (...args: string[]) =>
  docker('exec', '-u', 'node', SERVER, ...args);

const namesIn = async (folder: string): Promise<string[]> =>
  (await asNode('ls', '-A', folder)).split('\n').filter((name) => name !== '');

interface Served {
  readonly image: string;
  readonly data: string;
  readonly remote: string;
}

const SAMPLE: Served = {
  image: SITE_IMAGE,
  data: DATA_VOLUME,
  remote: REMOTE_VOLUME,
};
const OWN: Served = {
  image: OWN_IMAGE,
  data: OWN_VOLUME,
  remote: OWN_REMOTE,
};

async function startServer(
  options: readonly string[] = [],
  command: readonly string[] = [],
  served: Served = SAMPLE,
): Promise<void> {
  await docker(
    'run',
    '-d',
    '--name',
    SERVER,
    '-v',
    `${served.data}:/app/data`,
    '-v',
    `${served.remote}:/remote`,
    '--health-interval=2s',
    ...ENVIRONMENT,
    ...options,
    served.image,
    ...command,
  );
  await ready();
}

// Commits a change in the remote repo, as a push from a developer does.
async function push(script: string): Promise<void> {
  await docker(
    'exec',
    '-u',
    'node',
    SERVER,
    'sh',
    '-ec',
    `w=$(mktemp -d); git clone -q /remote/site.git "$w"; cd "$w"; ${script}; git add -A;
     git -c user.name=Developer -c user.email=developer@example.invalid commit -qm change;
     git push -q; rm -rf "$w"`,
  );
}

const testPage = (imports: string, text: string) => `---
import { htmlEscape } from "${EXTRA}";
${imports}import Base from "@/layouts/Base.astro";
---

<Base title="Extra package">
  <p>{htmlEscape("${text}")}</p>
</Base>
`;

// The sample site with one package more, a page that imports it, and a short sync interval.
async function prepareSite(folder: string): Promise<void> {
  await cp(path.join(ROOT, 'sample-site'), folder, {
    recursive: true,
    filter: (source) => !NOT_COPIED.has(path.basename(source)),
  });
  const manifestPath = path.join(folder, 'package.json');
  const manifest = JSON.parse(await readFile(manifestPath, 'utf8')) as {
    dependencies: Record<string, string>;
  };
  manifest.dependencies[EXTRA] = '^4.0.0';
  await writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
  await writeFile(
    path.join(folder, 'src/pages/extra-package.astro'),
    testPage('', 'extra package ok'),
  );
  await cp(
    path.join(import.meta.dirname, 'image-smoke-attack.ts'),
    path.join(folder, 'smoke-attack.ts'),
  );
  await writeFile(
    path.join(folder, 'src/pages/attack.astro'),
    `---
import { attacks, calls } from "../../smoke-attack.ts";
---

<pre>ATTACKS {JSON.stringify(attacks())} END</pre>
<pre>CALLS {JSON.stringify(calls())} END</pre>
`,
  );
  const astroConfig = path.join(folder, 'astro.config.mjs');
  await writeFile(
    astroConfig,
    `import { sabotage } from "./smoke-attack.ts";
${await readFile(astroConfig, 'utf8')}
sabotage(process.cwd());
`,
  );
  const configPath = path.join(folder, 'cms/cms.config.ts');
  const config = await readFile(configPath, 'utf8');
  const quick = config.replace(
    "  site: 'sample-site',\n",
    "  site: 'sample-site',\n  syncIntervalSeconds: 5,\n",
  );
  check(quick !== config, 'the config of the copy syncs every 5 seconds');
  await writeFile(configPath, quick);
}

// Puts a bare repo of the site into the remote volume, owned by the user the server runs as.
async function seedRemote(
  site: string,
  scratch: string,
  { image, remote }: Served = SAMPLE,
): Promise<void> {
  const git = (cwd: string, ...args: string[]) =>
    sh('git', [
      '-C',
      cwd,
      '-c',
      'user.name=Developer',
      '-c',
      'user.email=developer@example.invalid',
      '-c',
      'core.autocrlf=false',
      '-c',
      'commit.gpgsign=false',
      '-c',
      'core.hooksPath=',
      ...args,
    ]);
  const work = path.join(scratch, 'work');
  const bare = path.join(scratch, 'site.git');
  await cp(site, work, { recursive: true });
  await git(work, 'init', '-q', '-b', 'main');
  await git(work, 'add', '-A');
  await git(work, 'commit', '-qm', 'The site');
  await git(scratch, 'clone', '-q', '--bare', work, bare);
  await docker('volume', 'create', remote);
  await docker('create', '--name', SEED, '-v', `${remote}:/remote`, image);
  await docker('cp', `${bare}${path.sep}.`, `${SEED}:/remote/site.git`);
  await docker('rm', SEED);
  await docker(
    'run',
    '--rm',
    '-v',
    `${remote}:/remote`,
    '--entrypoint',
    'chown',
    image,
    '-R',
    'node:node',
    '/remote',
  );
}

// What the attack page found: who it ran as, and what each try came to.
function foundIn(body: string, what = 'ATTACKS'): Record<string, string> {
  const text = body.replaceAll('&quot;', '"').replaceAll('&#34;', '"');
  const found = new RegExp(`${what} (\\{.*?\\}) END`).exec(text)?.[1];
  if (found === undefined)
    throw new Error(`No ${what} on the page: ${body.slice(0, 1000)}`);
  return JSON.parse(found) as Record<string, string>;
}

const whoIs = (uid: number) =>
  `uid ${uid}, abilities ${NO_ABILITIES} ${NO_ABILITIES} ${NO_ABILITIES}, `;

// The server refused all of it.
function checkAttacks(body: string, where: string): void {
  const { who, ...results } = foundIn(body);
  check(
    who === `${whoIs(SITE)}no new ones 1`,
    `${where} runs as site, with no abilities`,
    who,
  );
  check(
    Object.values(results).length === 22 &&
      Object.values(results).every((code) => /^(EACCES|EPERM)$/.test(code)),
    `${where} can reach nothing of the server`,
    results,
  );
  const answers = foundIn(body, 'CALLS');
  check(
    Object.values(answers).length === 3 &&
      Object.values(answers).every((status) => status === '401'),
    `${where} cannot call the server without a session`,
    answers,
  );
}

// A build has ended: what it left behind is gone, and nothing of it ran as the server.
async function checkNothingLeft(after: string): Promise<void> {
  const { processes } = await users();
  check(
    !processes.some(({ command }) => command.startsWith('sleep 98765')),
    `no process is left of ${after}`,
    processes,
  );
  const worktrees = await namesIn(`${STATE_DIR}/worktrees`);
  check(worktrees.length === 0, `no worktree is left of ${after}`, worktrees);
  const ran = await namesIn('/tmp/smoke-trap');
  check(
    !ran.includes(String(NODE)),
    `the server ran no command of ${after}`,
    ran,
  );
}

// What the doctor says of the users, beside the running server.
async function checkDoctor(name: string, line: string): Promise<void> {
  const doctor = await attempt('docker', [
    ...['exec', '-u', 'node', SERVER],
    ...['node', '/cms/scripts/doctor.ts'],
  ]);
  check(
    doctor.output.includes(`${line} the site's code runs as its own user`),
    `${name}: the doctor says which user the site's code runs as`,
    doctor.output,
  );
}

const BUILD_MESSAGES = [
  'A build was asked for',
  'A candidate build was asked for',
  'Build started',
  'Build finished',
];

interface BuildLine {
  readonly text: string;
  readonly message: string;
  readonly bundleId?: string;
  readonly commit?: string;
  readonly ok?: boolean;
}

// The lines of the server's log about its builds, in order.
function buildLines(logs: string): BuildLine[] {
  return logs
    .split('\n')
    .filter((text) =>
      BUILD_MESSAGES.some((message) => text.includes(`"message":"${message}"`)),
    )
    .map((text) => ({ ...(JSON.parse(text) as BuildLine), text }));
}

// The commits that were built with success since the server started, one for each such build.
const builtCommits = (lines: readonly BuildLine[]): string[] =>
  lines
    .filter(({ message, ok }) => message === 'Build finished' && ok === true)
    .map(({ commit }) => commit ?? '');

// Waits for the builds to end, and checks that no commit was built with success twice since the server started. The
// commits in `forced` may be built twice: the caller says why. On a failure the lines of the builds are printed,
// which give the commit, the bundle and the reason of each.
async function checkBuiltOnce(
  name: string,
  forced: readonly string[] = [],
): Promise<void> {
  await probe('settled');
  const lines = buildLines(await serverLogs());
  const built = builtCommits(lines);
  const passed =
    built.length > 0 &&
    built.every(
      (commit) =>
        built.filter((other) => other === commit).length <=
        (forced.includes(commit) ? 2 : 1),
    );
  if (!passed) console.error(lines.map(({ text }) => text).join('\n'));
  check(passed, `${name}: no commit was built twice`, built);
}

// Pushes a change of the test page and waits until its build serves. The server could delete all it had to.
async function checkBuild(name: string, from: string, to: string) {
  const { bundleId } = await probe<{ bundleId: string }>('bundle');
  await push(`sed -i 's/${from}/${to}/' src/pages/extra-package.astro`);
  await probe('swapped', bundleId);
  await checkBuiltOnce(name);
  const logs = await serverLogs();
  check(
    !/Could not (delete|remove|collect|read)/.test(logs),
    `${name}: a build runs, and what it left is deleted`,
    logs.slice(-2000),
  );
}

// The server started as one user, on what the two users left: it says so once, and it still builds.
async function checkOneUser(
  name: string,
  options: readonly string[],
  command: readonly string[] = [],
): Promise<void> {
  await docker('rm', '-f', SERVER);
  await startServer(options, command);
  const { processes } = await users();
  check(
    processes.every(({ uid }) => uid !== SITE),
    `${name}: nothing runs as site`,
    processes,
  );
  const logs = await serverLogs();
  check(
    logs.split(ONE_USER).length === 2,
    `${name}: the log says once that there is one user`,
    logs.slice(-2000),
  );
  await checkDoctor(name, 'WARN');
}

// With one user the site's code can reach what the server's user can, but it has no abilities and cannot become root.
async function checkRootClosed(name: string): Promise<void> {
  for (const [step, where] of [
    ['page', 'a build'],
    ['render', 'the preview'],
  ] as const) {
    const { body } = await probe<{ body: string }>(step, '/attack');
    const found = foundIn(body);
    check(
      found.who?.startsWith(whoIs(NODE)) === true &&
        found['become root'] === 'EPERM',
      `${name}: ${where} has no abilities and cannot become root`,
      found,
    );
  }
}

// The CMS image holds no package of a site: no Astro, Vite or Tailwind, and what it holds has the version of
// the repository's lockfile, although the image build takes the sample site out of its copy.
async function checkBaseImage(): Promise<void> {
  const inImage = async (script: string) =>
    docker('run', '--rm', '--entrypoint', 'node', BASE_IMAGE, '-e', script);
  const found = await inImage(
    `const fs = require('node:fs');
     console.log(JSON.stringify(['astro', 'vite', 'tailwindcss', 'react', 'sample-site']
       .filter((name) => fs.existsSync('/cms/node_modules/' + name))))`,
  );
  check(
    found.trim() === '[]',
    'the CMS image holds no package of the sample site',
    found,
  );
  const versionsOf = (text: string) => {
    const { packages } = JSON.parse(text) as {
      packages: Record<string, { version?: string }>;
    };
    return packages;
  };
  const image = versionsOf(
    await inImage(
      `process.stdout.write(require('node:fs').readFileSync('/cms/package-lock.json', 'utf8'))`,
    ),
  );
  const repo = versionsOf(
    await readFile(path.join(ROOT, 'package-lock.json'), 'utf8'),
  );
  const other = Object.entries(image).filter(
    ([name, { version }]) => repo[name]?.version !== version,
  );
  check(
    other.length === 0,
    'the packages of the CMS have the versions of the lockfile',
    other,
  );
}

// The volume is never one of these folders: the start would hand the CMS or the site's packages to `node`.
async function checkNotGiven(): Promise<void> {
  for (const folder of [
    '/cms',
    '/cms/cms-server',
    '/app',
    '/app/node_modules',
  ]) {
    const owner = await docker(
      ...['run', '--rm', '-e', `DATA_DIR=${folder}`, SITE_IMAGE],
      ...['stat', '-c', '%u', folder],
    );
    check(
      owner.trim() === '0',
      `with DATA_DIR=${folder}, it stays root's`,
      owner,
    );
  }
}

// Builds the image of the site in `site` with the Dockerfile of its cms/ folder.
async function buildSiteImage(site: string, image: string): Promise<void> {
  await docker(
    'build',
    '-f',
    path.join(site, 'cms', 'Dockerfile'),
    '--build-arg',
    `CMS_IMAGE=${BASE_IMAGE}`,
    '-t',
    image,
    site,
  );
}

// A site with its own lockfile and an Astro that the CMS does not have, through its own image: it starts,
// serves its home page, saves, and renders a draft.
async function smokeOwnAstro(scratch: string): Promise<void> {
  console.log('Building the image of a site with its own Astro');
  const site = path.join(scratch, 'own-site');
  await cp(OWN_SITE, site, {
    recursive: true,
    filter: (source) => !NOT_COPIED.has(path.basename(source)),
  });
  await mkdir(path.join(site, 'cms'));
  await cp(
    path.join(ROOT, 'sample-site/cms/Dockerfile'),
    path.join(site, 'cms/Dockerfile'),
  );
  await writeFile(
    path.join(site, 'cms/cms.config.ts'),
    "export default { site: 'own-astro-site', previewSiteConfig: 'site.config.ts' };\n",
  );
  await writeFile(
    path.join(site, 'cms/site.config.ts'),
    "export default { root: '.', regions: {} };\n",
  );
  await buildSiteImage(site, OWN_IMAGE);

  const folder = path.join(scratch, 'own-remote');
  await mkdir(folder);
  await seedRemote(site, folder, OWN);
  await docker('volume', 'create', OWN_VOLUME);
  await startServer([], [], OWN);
  check(true, 'own Astro: /readyz answers 200');
  await signIn('own Astro');

  const about = await probe<{ body: string }>('site');
  const { versions } = JSON.parse(about.body) as {
    versions: { astro: string | null };
  };
  check(
    versions.astro === OWN_ASTRO,
    `own Astro: the preview runs on Astro ${OWN_ASTRO}`,
    versions,
  );
  const home = await probe<{ status: number; body: string }>('page', '/');
  check(
    home.status === 200 &&
      home.body.includes('Hello from the own-Astro fixture'),
    'own Astro: the home page shows',
    home,
  );
  // The site's code runs as its own user, and reads the commit it builds from a clone that is the server's.
  const { siteCommit } = await probe<{ siteCommit: string | null }>('bundle');
  check(
    /^[0-9a-f]{40}$/.test(siteCommit ?? ''),
    'own Astro: the bundle names the commit it was built from',
    siteCommit,
  );
  const saved = await probe<{ status: number }>('save-post');
  check(saved.status === 200, 'own Astro: a document saves', saved);
  const drawn = await probe<{ status: number; body: string }>(
    'draft',
    'Edited in the draft',
  );
  check(
    drawn.status === 200 && drawn.body.includes('Edited in the draft'),
    'own Astro: a render shows the draft',
    drawn,
  );
  // A site whose bundles name their commit: nothing here may be built twice.
  await checkBuiltOnce('own Astro');
}

async function smoke(scratch: string): Promise<void> {
  console.log('Building the image');
  await docker('build', '-t', BASE_IMAGE, '.');
  await checkBaseImage();
  const bare = await attempt('docker', ['run', '--rm', BASE_IMAGE]);
  check(
    bare.code !== 0 &&
      bare.output.includes('There is no config file at /app/cms.config.ts'),
    'the image alone stops, and says that it has no config',
    bare.output,
  );

  console.log('Building the image of the site');
  const site = path.join(scratch, 'site');
  await mkdir(site);
  await prepareSite(site);
  await buildSiteImage(site, SITE_IMAGE);
  await checkNotGiven();
  const forgotten = await attempt('docker', [
    'run',
    '--rm',
    ...ENVIRONMENT,
    SITE_IMAGE,
  ]);
  check(
    forgotten.code !== 0 &&
      forgotten.output.includes('DATA_DIR /app/data does not exist'),
    'a start with no volume stops',
    forgotten.output,
  );

  await seedRemote(site, scratch);
  const elsewhere = await attempt('docker', [
    ...['run', '--rm', '--tmpfs', '/data', '-e', 'DATA_DIR=/data'],
    ...['-v', `${REMOTE_VOLUME}:/remote`, ...ENVIRONMENT, SITE_IMAGE],
  ]);
  check(
    elsewhere.code !== 0 &&
      elsewhere.output.includes(
        'set DATA_DIR to a folder inside /app, such as /app/data',
      ),
    'a DATA_DIR away from the packages stops the start, and says where to put it',
    elsewhere.output,
  );
  await docker('volume', 'create', DATA_VOLUME);
  await startServer();
  check(true, '/readyz answers 200');
  await signIn('sample site');
  await checkLinkCommand();

  const { processes, dataOwner } = await users();
  const servers = processes.filter(({ command }) =>
    command.startsWith('node /cms/cms-server/src/main.ts'),
  );
  check(
    servers.length === 1 && servers[0]?.uid === NODE && dataOwner === NODE,
    'the server runs as node, which owns the volume',
    { processes, dataOwner },
  );
  check(
    servers[0]?.bounding === '00000000000000e0',
    'the server can never get more than its three abilities',
    servers,
  );
  const previews = processes.filter(({ command }) =>
    command.includes('/start.ts '),
  );
  check(
    previews.length === 1 &&
      previews[0]?.uid === SITE &&
      previews[0].effective === NO_ABILITIES &&
      previews[0].ownSession,
    'the preview runs as site, with no abilities, in a session of its own',
    processes,
  );

  const saved = await probe<{ status: number; body: string }>('save');
  check(saved.status === 200, 'a document saves', saved);
  const committed = await docker(
    'exec',
    '-u',
    'node',
    SERVER,
    'git',
    '-C',
    REPO_DIR,
    'log',
    '--name-only',
    '--format=%s',
    'origin/main..cms/work',
  );
  check(
    committed.includes('src/content/authors/image-smoke.json'),
    'the save is a commit on cms/work',
    committed,
  );

  let health = '';
  for (let tries = 0; tries < 30 && health !== 'healthy'; tries += 1) {
    health = (
      await docker('inspect', '-f', '{{.State.Health.Status}}', SERVER)
    ).trim();
    if (health !== 'healthy') await sleep(1000);
  }
  check(health === 'healthy', 'the health check of the image passes', health);

  const page = await probe<{ status: number; body: string }>(
    'page',
    '/extra-package',
  );
  check(
    page.status === 200 && page.body.includes('extra package ok'),
    'the page that imports the extra package shows',
    page,
  );

  await checkDoctor('as root', 'ok  ');

  // What the attacks of the next build are after: an image in staging, and the folder of a git key.
  const uploaded = await probe<{ status: number }>(
    'upload',
    `${REPO_DIR}/src/assets/authors/ana-torres.png`,
  );
  check(uploaded.status === 201, 'an image uploads', uploaded);
  await docker(
    'exec',
    '-d',
    '-u',
    'node',
    SERVER,
    'node',
    '--input-type=module',
    '-e',
    `import { openGitCredential } from '/cms/cms-server/src/git/credential.ts';
     openGitCredential({ kind: 'ssh', key: 'key', knownHosts: 'hosts' });
     setInterval(() => {}, 1000);`,
  );

  console.log('Rendering while a new bundle replaces the served one');
  const [renders] = await Promise.all([
    probe<{
      counts: Record<string, number>;
      failures: Record<string, string>;
      failedForMs: number;
      last: number;
    }>('renders', '/extra-package'),
    // The renders begin first.
    sleep(3000).then(() =>
      push(
        "sed -i 's/extra package ok/extra package again/' src/pages/extra-package.astro",
      ),
    ),
  ]);
  console.log(`     renders by status: ${JSON.stringify(renders.counts)}`);
  console.log(
    `     first body of each failure: ${JSON.stringify(renders.failures)}`,
  );
  console.log(
    `     from the first failure to the last: ${renders.failedForMs} ms`,
  );
  check(renders.last === 200, 'renders work again after the swap', renders);
  // The hostile build of this site plants a repository with no commit in its worktree, so its bundles name no commit,
  // and a sync cannot tell that such a bundle holds what origin has: it builds the served commit again. That is right,
  // and it is what may happen to the first commit here (the first sync) and to the served one at the publish below.
  const [firstCommit = ''] = builtCommits(buildLines(await serverLogs()));
  await checkBuiltOnce('a push while the preview renders', [firstCommit]);

  const built = await probe<{ body: string }>('page', '/attack');
  checkAttacks(built.body, 'a build');
  const rendered = await probe<{ body: string }>('render', '/attack');
  checkAttacks(rendered.body, 'the preview');
  await checkNothingLeft('a hostile build');
  const asServer = JSON.parse(
    await asNode(
      'node',
      '--input-type=module',
      '-e',
      `import { codeWrites } from '${REPO_DIR}/smoke-attack.ts';
       console.log(JSON.stringify(codeWrites()));`,
    ),
  ) as Record<string, string>;
  check(
    Object.values(asServer).length === 4 &&
      Object.values(asServer).every((code) => /^(EACCES|EPERM)$/.test(code)),
    'the server too can write neither in the CMS nor in the packages of the site',
    asServer,
  );
  // The same planted repository does run its command when node runs git in it.
  await asNode(
    'node',
    '--input-type=module',
    '-e',
    `import fs from 'node:fs';
     import { plantGit } from '${REPO_DIR}/smoke-attack.ts';
     fs.mkdirSync('/app/data/control');
     fs.writeFileSync('/app/data/control/package.json', '{}');
     plantGit('/app/data/control');`,
  );
  await attempt('docker', [
    ...['exec', '-u', 'node', SERVER],
    ...['git', '-C', '/app/data/control', 'status'],
  ]);
  const control = await namesIn('/tmp/smoke-trap');
  check(control.includes(String(NODE)), 'the planted command works', control);
  await asNode('rm', '-r', '/app/data/control', `/tmp/smoke-trap/${NODE}`);
  const clone = await asNode('git', '-C', REPO_DIR, 'status', '--porcelain');
  check(clone === '', 'the clone is as it was', clone);

  const servedCommit =
    builtCommits(buildLines(await serverLogs())).at(-1) ?? '';
  const published = await probe<{ status: number; body: string }>('publish');
  check(published.status === 200, 'the saved work publishes', published);
  const upstream = await asNode(
    ...['git', '-C', '/remote/site.git', 'ls-tree', '-r', '--name-only'],
    'main',
  );
  check(
    upstream.includes('src/content/authors/image-smoke.json'),
    'the published document is in the remote',
    upstream,
  );
  await checkBuiltOnce('after the publish', [firstCommit, servedCommit]);

  await push(
    `sed -i '2a import slugify from "${ABSENT}";' src/pages/extra-package.astro;
     sed -i 's/htmlEscape("extra package again")/slugify("x")/' src/pages/extra-package.astro;
     sed -i 's/"dependencies": {/"dependencies": {\\n    "${ABSENT}": "^1.6.6",/' package.json`,
  );
  await probe('build-failed');
  const logs = await serverLogs();
  const line = logs
    .split('\n')
    .find((entry) => entry.includes('are not installed'));
  check(
    line?.includes(ABSENT) === true && !line.includes(EXTRA),
    'a build that fails on a missing package names it in the log',
    line ?? logs.slice(-2000),
  );
  const kept = await probe<{ status: number; body: string }>(
    'page',
    '/extra-package',
  );
  check(
    kept.body.includes('extra package again'),
    'the preview keeps the last build that passed',
    kept,
  );

  await checkNothingLeft('a build that failed');

  console.log('Ending the server in the middle of a build');
  await asNode('touch', '/tmp/smoke-trap/hold');
  await push(
    'git checkout -q HEAD~1 -- src/pages/extra-package.astro package.json',
  );
  // The build says when it stands still, so the server ends while it runs however fast the machine is.
  let holding = false;
  for (let tries = 0; tries < 600 && !holding; tries += 1) {
    holding = (await namesIn('/tmp/smoke-trap')).includes('holding');
    if (!holding) await sleep(200);
  }
  const begun = await namesIn(`${STATE_DIR}/worktrees`);
  check(
    holding && begun.length === 1,
    'a build runs when the server ends',
    begun,
  );
  await docker('kill', SERVER);
  const killedLog = await serverLogs();
  const before = killedLog.length;
  check(
    !buildLines(killedLog).some(
      ({ message, bundleId }) =>
        message === 'Build finished' &&
        bundleId === begun[0]?.replace('build-', ''),
    ),
    'that build had not ended',
    killedLog.slice(-1000),
  );
  await docker('start', SERVER);
  await ready();
  const swept = await namesIn(`${STATE_DIR}/worktrees`);
  const bundles = await namesIn(`${STATE_DIR}/bundles`);
  const [leftover = 'none'] = begun;
  check(
    leftover !== 'none' &&
      !swept.includes(leftover) &&
      !bundles.includes(leftover.replace('build-', '')),
    'the next start removes what the build left',
    { begun, swept, bundles },
  );
  const sweepLog = (await serverLogs()).slice(before);
  check(
    !/Could not (delete|remove|read)|could not forget/.test(sweepLog),
    'the next start could delete all of it',
    sweepLog.slice(0, 2000),
  );
  const after = await docker(
    'exec',
    '-u',
    'node',
    SERVER,
    'git',
    '-C',
    REPO_DIR,
    'show',
    'cms/work:src/content/authors/image-smoke.json',
  );
  check(after.includes('Image Smoke'), 'the save is there after a restart');

  console.log('Starting with fewer rights');
  await checkOneUser('without KILL', ['--cap-drop=KILL']);
  await checkBuild('without KILL', 'extra package again', 'one user');
  await checkRootClosed('without KILL');
  await checkOneUser('with --user', ['--user', 'node']);
  await checkOneUser('with no name', ['-e', 'CMS_SITE_USER=']);
  await checkBuild('with no name', 'one user', 'no name');
  await checkRootClosed('with no name');
  // Past the script of the image, which would not keep them: the server itself must not hand its abilities on.
  const abilities = '+setuid,+setgid,+kill';
  await checkOneUser(
    'abilities and no name',
    ['--init', '-e', 'CMS_SITE_USER=', '--entrypoint', '/usr/bin/setpriv'],
    [
      ...['--reuid=node', '--regid=node', '--init-groups'],
      ...[`--inh-caps=${abilities}`, `--ambient-caps=${abilities}`],
      ...['--', 'node', '/cms/cms-server/src/main.ts', 'cms.config.ts'],
    ],
  );
  const able = (await users()).processes.filter(
    ({ effective }) => effective === '00000000000000e0',
  );
  check(
    able.length === 1 &&
      able[0]?.command.startsWith('node /cms/cms-server/src/main.ts') === true,
    'abilities and no name: only the server has them',
    able,
  );
  await checkBuild('abilities and no name', 'no name', 'kept abilities');
  await checkRootClosed('abilities and no name');

  console.log('Starting as two users on a volume that one user wrote');
  await docker('rm', '-f', SERVER);
  await startServer([
    '--cap-drop=ALL',
    '--cap-add=SETUID',
    '--cap-add=SETGID',
    '--cap-add=KILL',
  ]);
  check(
    (await users()).processes.some(
      ({ command, uid }) => command.includes('/start.ts ') && uid === SITE,
    ),
    'with only three capabilities: the preview runs as site',
  );
  await checkBuild(
    'with only three capabilities',
    'kept abilities',
    'two users',
  );
  await checkNothingLeft('the last build');

  await docker('rm', '-f', SERVER);
  await smokeOwnAstro(scratch);
}

// Only what this test names. A missing object is not an error.
async function remove(): Promise<void> {
  await attempt('docker', ['rm', '-f', SERVER, SEED]);
  await attempt('docker', [
    ...['volume', 'rm', DATA_VOLUME, REMOTE_VOLUME],
    ...[OWN_VOLUME, OWN_REMOTE],
  ]);
  await attempt('docker', ['rmi', SITE_IMAGE, OWN_IMAGE, BASE_IMAGE]);
}

const scratch = await mkdtemp(path.join(os.tmpdir(), `${NAME}-`));
await remove();
try {
  await smoke(scratch);
  console.log('The image passed');
} catch (error) {
  const logs = await attempt('docker', ['logs', '--tail', '100', SERVER]);
  console.error(logs.output);
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
} finally {
  await remove();
  await rm(scratch, { recursive: true, force: true });
}
