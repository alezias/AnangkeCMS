// `npm run demo`: the first run of the CMS on the sample site, in one command. It makes a local bare remote from
// sample-site, runs `doctor` and writes cms.demo.config.ts for it (each only when it is missing, so a second run reuses
// them and the clone), builds the editor, starts cms-server and prints the editor's URL.
// The demo never reads or writes cms.config.ts, which may name a real site. It has its own config, site id and remote, and
// it starts only with those. `npm run demo:reset` deletes what the demo made, and nothing else. Every outside call
// is a field of DemoDeps or ResetDeps; the real ones are the default, so the tests drive each step.
// Usage: npm run demo, npm run demo:reset [-- --yes]
import {
  type ChildProcess,
  execFileSync,
  spawn,
  spawnSync,
} from 'node:child_process';
import {
  existsSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { pathToFileURL } from 'node:url';
import {
  envWithout,
  GIT_REPOSITORY_VARIABLES,
  renderConfig,
  seedRemote,
} from '../cms-server/scripts/dev-remote.ts';
import { DEPLOYMENT_VARIABLES } from '../cms-server/src/config/deployment.ts';
import { loadConfig } from '../cms-server/src/config/load.ts';
import type { Env } from '../cms-server/src/config/secrets.ts';

const REPO = resolve(import.meta.dirname, '..');
/** How long the editor may take to answer once the CMS is started, in milliseconds. */
export const EDITOR_WAIT_MS = 60_000;
const POLL_MS = 500;
/** The demo's site id, so its state folder and the drafts in the browser are its own. */
export const DEMO_SITE = 'demo';
const DEMO_REMOTE_NAME = 'demo-remote.git';
// The first comment block of the example tells how to make cms.config.ts, which the demo's config is not.
const LEADING_COMMENT = /^(?:\/\/[^\n]*\n)+/;
const CONFIG_HEADER = [
  '// Written by `npm run demo`, and read only by it. `npm run demo:reset` deletes it.',
  '// Keep `site` and `remote` as they are: the demo does not start on any other.',
  '',
].join('\n');
const USAGE = 'Usage: node scripts/demo.ts [reset [--yes]]';
/**
 * The start of the name a reset gives the state folder while it deletes it. A name that starts with a dot is no site id
 * (those are lower-case letters, digits and dashes), so no config names that folder.
 */
const REMOVING_PREFIX = '.demo-removing-';

/** The files and folders of a demo. */
export interface DemoPaths {
  readonly remoteDir: string;
  readonly siteDir: string;
  readonly config: string;
  readonly example: string;
  /** Where cms-server keeps the demo's clone, builds and saves. */
  readonly stateDir: string;
  /** The config of the user's own site. The demo only looks whether it exists. */
  readonly ownConfig: string;
}

/** What the demo checks in its config before it starts the CMS on it. */
export interface DemoSettings {
  readonly site: string;
  readonly remote: string;
  /** `origins.cms`. */
  readonly cmsOrigin: string;
}

/** A started CMS. `stopped` resolves with its exit code when it ends. */
export interface CmsHandle {
  readonly stopped: Promise<number>;
}

/** Every outside call of the demo. `realDemoDeps` holds the real ones. */
export interface DemoDeps {
  /** Runs `doctor` on the config and returns its exit code. */
  doctor(configPath: string, env: Env): number;
  /** Makes the bare remote from the site's folder when it is missing (dev-remote.ts). */
  seedRemote(remoteDir: string, siteDir: string): void;
  exists(path: string): boolean;
  readFile(path: string): string;
  writeFile(path: string, text: string): void;
  /** Builds the editor into cms-editor/dist/ and returns the build's exit code. */
  buildEditor(): number;
  settingsOf(configPath: string): Promise<DemoSettings>;
  startCms(configPath: string, env: Env): CmsHandle;
  /** Resolves true once the editor answers on the CMS port, false when the CMS stops first or the wait runs out. */
  waitForEditor(origin: string, cms: CmsHandle): Promise<boolean>;
  print(line: string): void;
}

/** Every outside call of the reset. `realResetDeps` holds the real ones. */
export interface ResetDeps {
  exists(path: string): boolean;
  /** The names in a folder, or none when the folder is missing. */
  entries(dir: string): string[];
  /** The `origin` address of the clone at `repoDir`, or undefined when it cannot be read. */
  cloneOrigin(repoDir: string): string | undefined;
  /** Asks a question and resolves with the answer, or with '' when there is none. */
  ask(question: string): Promise<string>;
  /** Renames a file or a folder. */
  rename(from: string, to: string): void;
  /** Deletes a file or a folder with everything in it. */
  remove(path: string): void;
  print(line: string): void;
}

/** The paths of a demo under the repo root `root`. */
export function demoPathsOf(root: string): DemoPaths {
  return {
    remoteDir: join(root, '.dev', DEMO_REMOTE_NAME),
    siteDir: join(root, 'sample-site'),
    config: join(root, 'cms.demo.config.ts'),
    example: join(root, 'cms.config.example.ts'),
    stateDir: join(root, '.cms', DEMO_SITE),
    ownConfig: join(root, 'cms.config.ts'),
  };
}

/**
 * The environment without the deployment variables, which replace the remote and the site of a config, and without the
 * variables that point git at another repository. A shell set up for a real site would otherwise send the demo there.
 */
export function demoEnv(env: Env): Env {
  return envWithout(env, [
    ...DEPLOYMENT_VARIABLES,
    ...GIT_REPOSITORY_VARIABLES,
  ]);
}

/**
 * Runs the demo and returns its exit code. A failed check or a failed editor build stops it before the CMS starts. Once
 * the editor answers, the exit code is the CMS's own, when it stops.
 */
export async function runDemo(
  paths: DemoPaths,
  deps: DemoDeps,
  env: Env = process.env,
): Promise<number> {
  const childEnv = demoEnv(env);
  // The remote comes before doctor, whose remote check needs it. A new remote is not made under a clone, because the
  // clone's history would not be the remote's.
  if (!deps.exists(paths.remoteDir)) {
    const repoDir = join(paths.stateDir, 'repo');
    if (deps.exists(join(repoDir, '.git'))) {
      deps.print(
        `${paths.remoteDir} is missing, but the clone in ${repoDir} is still there. A new remote shares no history with that clone, so the demo does not make one. Run npm run demo:reset, then npm run demo.`,
      );
      return 1;
    }
    try {
      deps.seedRemote(paths.remoteDir, paths.siteDir);
    } catch (error) {
      deps.print(
        `The demo's remote could not be made at ${paths.remoteDir}: ${(error as Error).message}. Fix the problem, then run npm run demo again.`,
      );
      return 1;
    }
  }
  if (deps.doctor(paths.config, childEnv) !== 0) {
    deps.print(
      'The checks above failed. Fix each FAIL line, then run npm run demo again.',
    );
    return 1;
  }
  if (deps.exists(paths.ownConfig)) {
    deps.print(
      `The demo does not use ${paths.ownConfig}; npm start opens the site it names.`,
    );
  }
  const remote = pathToFileURL(paths.remoteDir).href;
  if (deps.exists(paths.config)) {
    deps.print(`Kept ${paths.config}.`);
  } else {
    const example = deps
      .readFile(paths.example)
      .replace(LEADING_COMMENT, () => CONFIG_HEADER);
    deps.writeFile(paths.config, renderConfig(example, remote, DEMO_SITE));
    deps.print(`Wrote ${paths.config} for the sample site's remote.`);
  }
  const settings = await deps.settingsOf(paths.config);
  if (settings.site !== DEMO_SITE || settings.remote !== remote) {
    deps.print(
      `${paths.config} must name the site "${DEMO_SITE}" and the remote ${remote}, so the demo does not start. Run npm run demo:reset, then npm run demo.`,
    );
    return 1;
  }
  if (deps.buildEditor() !== 0) {
    deps.print(
      'The editor did not build: read the error above, then run npm run demo again.',
    );
    return 1;
  }
  const origin = settings.cmsOrigin;
  const cms = deps.startCms(paths.config, childEnv);
  if (await deps.waitForEditor(origin, cms)) {
    deps.print(
      `Editor: ${new URL('/', origin).href}  (press Ctrl+C to stop the CMS)`,
    );
  } else {
    deps.print(
      `The editor did not answer at ${new URL('/', origin).href}. Read the messages above for the reason.`,
    );
  }
  return cms.stopped;
}

/** True when the clone's `origin` is a demo remote, in this folder or in one the repo was moved from. */
function isDemoRemote(origin: string): boolean {
  return (
    origin.startsWith('file:') && origin.endsWith(`/.dev/${DEMO_REMOTE_NAME}`)
  );
}

/** True when a name is one a reset gives a state folder while it deletes it: the prefix and a number. */
function isRemovingName(name: string): boolean {
  return (
    name.startsWith(REMOVING_PREFIX) &&
    /^\d+$/.test(name.slice(REMOVING_PREFIX.length))
  );
}

/** The first name of the form `REMOVING_PREFIX` and a number that none of `names` has. */
function removingNameOf(names: readonly string[]): string {
  let number = 1;
  while (names.includes(`${REMOVING_PREFIX}${number}`)) number += 1;
  return `${REMOVING_PREFIX}${number}`;
}

/**
 * Deletes the demo's state, remote and config, and returns the exit code. It lists them first and asks, unless `yes`.
 * The state folder is renamed to a dot name before anything is deleted, and that name is deleted, so a delete that stops
 * half way is finished by the next reset. A clone of another remote is neither renamed nor deleted: another config then
 * uses the demo's site id.
 */
export async function resetDemo(
  paths: DemoPaths,
  deps: ResetDeps,
  yes: boolean,
): Promise<number> {
  const parent = dirname(paths.stateDir);
  const names = deps.entries(parent);
  const repoDir = join(paths.stateDir, 'repo');
  const found: string[] = [];
  const keep = (path: string) =>
    deps.print(
      `Kept ${path}: its clone is not a clone of the demo's remote, so it may hold another site's saves.`,
    );
  if (deps.exists(paths.stateDir)) {
    // With no clone there is no save to lose.
    const ours =
      !deps.exists(join(repoDir, '.git')) ||
      isDemoRemote(deps.cloneOrigin(repoDir) ?? '');
    if (ours) {
      found.push(paths.stateDir);
    } else {
      keep(paths.stateDir);
    }
  }
  // A folder an earlier reset renamed. Its delete may have taken the clone's config, so only a readable origin of another
  // remote keeps it.
  for (const name of names.filter(isRemovingName)) {
    const renamed = join(parent, name);
    const origin = deps.cloneOrigin(join(renamed, 'repo'));
    if (origin === undefined || isDemoRemote(origin)) {
      found.push(renamed);
    } else {
      keep(renamed);
    }
  }
  // The config goes last, so a reset that stops half way still has something to say what the demo was.
  for (const path of [paths.remoteDir, paths.config]) {
    if (deps.exists(path)) found.push(path);
  }
  if (found.length === 0) {
    deps.print('There is nothing of the demo to delete.');
    return 0;
  }
  deps.print(
    'This deletes the demo, with everything saved and published in it. Stop the demo first.',
  );
  for (const path of found) deps.print(`  ${path}`);
  if (!yes) {
    const answer = await deps.ask('Delete these? (y/N) ');
    if (!/^y(es)?$/i.test(answer.trim())) {
      deps.print('Nothing was deleted.');
      return 0;
    }
  }
  // The state is first in `found`. It is renamed before anything is deleted, so a rename that fails deletes nothing.
  if (found[0] === paths.stateDir) {
    const removing = join(parent, removingNameOf(names));
    try {
      deps.rename(paths.stateDir, removing);
    } catch (error) {
      deps.print(
        `Could not rename ${paths.stateDir}: ${(error as Error).message}. Nothing was deleted. Stop the demo, then run npm run demo:reset again.`,
      );
      return 1;
    }
    found[0] = removing;
  }
  for (const path of found) {
    try {
      deps.remove(path);
    } catch (error) {
      deps.print(
        `Could not delete ${path}: ${(error as Error).message}. Stop the demo, then run npm run demo:reset again.`,
      );
      return 1;
    }
  }
  deps.print('Deleted. npm run demo makes a new demo.');
  return 0;
}

/** True when a GET to `url` gets a 2xx answer. A connection that is refused is not an answer. */
async function answers(url: string): Promise<boolean> {
  try {
    const response = await fetch(url);
    await response.body?.cancel();
    return response.ok;
  } catch {
    return false;
  }
}

/**
 * Polls the editor's page on the CMS port until it answers, the CMS stops, or `waitMs` passes. The request goes to
 * 127.0.0.1, because not every system resolves `*.localhost`; the Host header is then 127.0.0.1, which the CMS allows.
 */
export async function waitForEditor(
  origin: string,
  cms: CmsHandle,
  waitMs: number = EDITOR_WAIT_MS,
): Promise<boolean> {
  let stopped = false;
  void cms.stopped.then(() => {
    stopped = true;
  });
  const url = new URL('/', origin);
  url.hostname = '127.0.0.1';
  const deadline = Date.now() + waitMs;
  while (!stopped && Date.now() < deadline) {
    if (await answers(url.href)) return true;
    await new Promise((done) => setTimeout(done, POLL_MS));
  }
  return false;
}

/** Runs a script with Node in the repo root, and returns its exit code (1 when it was ended by a signal). */
function runNode(
  script: string,
  args: readonly string[] = [],
  env: Env = process.env,
): number {
  return (
    spawnSync(process.execPath, [script, ...args], {
      cwd: REPO,
      env: { ...env },
      stdio: 'inherit',
      windowsHide: true,
    }).status ?? 1
  );
}

/** Starts cms-server on the config. Its log goes to this terminal; the exit code is its own. */
function startCmsProcess(configPath: string, env: Env): CmsHandle {
  const child: ChildProcess = spawn(
    process.execPath,
    [join(REPO, 'cms-server', 'src', 'main.ts'), configPath],
    { cwd: REPO, env: { ...env }, stdio: 'inherit', windowsHide: true },
  );
  return {
    stopped: new Promise((done) => {
      child.once('exit', (code) => done(code ?? 1));
      child.once('error', () => done(1));
    }),
  };
}

/** The `origin` address in the clone's own config file, so git never looks for a repo above the folder. */
function cloneOrigin(repoDir: string): string | undefined {
  try {
    return execFileSync(
      'git',
      [
        'config',
        '--file',
        join(repoDir, '.git', 'config'),
        '--get',
        'remote.origin.url',
      ],
      { encoding: 'utf8', stdio: 'pipe', windowsHide: true },
    ).trim();
  } catch {
    return undefined;
  }
}

/** Asks on the terminal. A closed input answers ''. */
export function askOn(
  question: string,
  input: NodeJS.ReadableStream = process.stdin,
  output: NodeJS.WritableStream = process.stdout,
): Promise<string> {
  return new Promise((done) => {
    const lines = createInterface({ input, output });
    lines.once('close', () => done(''));
    lines.question(question, (answer) => {
      done(answer);
      lines.close();
    });
  });
}

export const realDemoDeps: DemoDeps = {
  doctor: (configPath, env) =>
    runNode(join(REPO, 'scripts', 'doctor.ts'), [configPath], env),
  seedRemote,
  exists: existsSync,
  readFile: (path) => readFileSync(path, 'utf8'),
  writeFile: (path, text) => writeFileSync(path, text, 'utf8'),
  buildEditor: () => runNode(join(REPO, 'cms-editor', 'scripts', 'build.ts')),
  settingsOf: async (path) => {
    const { site, remote, origins } = await loadConfig(path);
    return { site, remote, cmsOrigin: origins.cms };
  },
  startCms: startCmsProcess,
  waitForEditor,
  print: (line) => console.log(line),
};

export const realResetDeps: ResetDeps = {
  exists: existsSync,
  entries: (dir) => (existsSync(dir) ? readdirSync(dir) : []),
  cloneOrigin,
  ask: (question) => askOn(question),
  rename: renameSync,
  remove: (path) =>
    rmSync(path, {
      recursive: true,
      force: true,
      maxRetries: 10,
      retryDelay: 200,
    }),
  print: (line) => console.log(line),
};

/** Runs the command the arguments name, and returns its exit code. */
export function main(
  args: readonly string[],
  paths: DemoPaths,
  demo: DemoDeps = realDemoDeps,
  reset: ResetDeps = realResetDeps,
): Promise<number> {
  if (args.length === 0) return runDemo(paths, demo);
  const [command, flag, ...rest] = args;
  if (
    command === 'reset' &&
    (flag === undefined || flag === '--yes') &&
    rest.length === 0
  ) {
    return resetDemo(paths, reset, flag === '--yes');
  }
  reset.print(`Unknown arguments: ${args.join(' ')}. ${USAGE}`);
  return Promise.resolve(1);
}

if (
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
  process.exitCode = await main(process.argv.slice(2), demoPathsOf(REPO));
}
