// The smoke test of the container image (`npm run image:smoke`). It needs Docker, git and the npm registry.
// It builds the image and the image of a copy of the sample site, with one package more that a test page
// imports, starts it on a bare repo with a volume, and saves a document. Everything it makes is named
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
const SERVER = `${NAME}-server`;
const SEED = `${NAME}-seed`;
const DATA_VOLUME = `${NAME}-data`;
const REMOTE_VOLUME = `${NAME}-remote`;
const REPO_DIR = '/app/data/.cms/sample-site/repo';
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
];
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
async function seedRemote(site: string, scratch: string): Promise<void> {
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
  await docker('volume', 'create', REMOTE_VOLUME);
  await docker(
    'create',
    '--name',
    SEED,
    '-v',
    `${REMOTE_VOLUME}:/remote`,
    SITE_IMAGE,
  );
  await docker('cp', `${bare}${path.sep}.`, `${SEED}:/remote/site.git`);
  await docker('rm', SEED);
  await docker(
    'run',
    '--rm',
    '-v',
    `${REMOTE_VOLUME}:/remote`,
    '--entrypoint',
    'chown',
    SITE_IMAGE,
    '-R',
    'node:node',
    '/remote',
  );
}

async function smoke(scratch: string): Promise<void> {
  console.log('Building the image');
  await docker('build', '-t', BASE_IMAGE, '.');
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
  await docker(
    'build',
    '-f',
    path.join(site, 'cms', 'Dockerfile'),
    '--build-arg',
    `CMS_IMAGE=${BASE_IMAGE}`,
    '-t',
    SITE_IMAGE,
    site,
  );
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
  await docker('volume', 'create', DATA_VOLUME);
  await docker(
    'run',
    '-d',
    '--name',
    SERVER,
    '-v',
    `${DATA_VOLUME}:/app/data`,
    '-v',
    `${REMOTE_VOLUME}:/remote`,
    '--health-interval=2s',
    ...ENVIRONMENT,
    SITE_IMAGE,
  );
  await ready();
  check(true, '/readyz answers 200');

  const users = await probe<{ server: number[]; dataOwner: number }>('users');
  check(
    users.server.length === 1 &&
      users.server[0] === 1000 &&
      users.dataOwner === 1000,
    'the server runs as node, which owns the volume',
    users,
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

  await docker('restart', SERVER);
  await ready();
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
}

// Only what this test names. A missing object is not an error.
async function remove(): Promise<void> {
  await attempt('docker', ['rm', '-f', SERVER, SEED]);
  await attempt('docker', ['volume', 'rm', DATA_VOLUME, REMOTE_VOLUME]);
  await attempt('docker', ['rmi', SITE_IMAGE, BASE_IMAGE]);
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
