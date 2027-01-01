// Builds a site for preview into a temporary folder, starts the real server on
// a free port and returns its URL. Shared by the end-to-end and browser suites
// (their global setups pick the site config). The usual .build/<site> output
// and a server already running on the usual port are left alone. An unchanged
// input reuses the last build (scripts/lib/build-cache.ts); NO_BUNDLE_CACHE=1
// builds every time.
import { type ChildProcess, spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { buildThroughCache } from '../../../scripts/lib/build-cache.ts';
import { previewBundleKey } from '../../../scripts/lib/bundle-keys.ts';

/** The preview-render-server folder: the working folder of every child process. */
export const SERVER_DIR = path.resolve(import.meta.dirname, '../..');
const REPO_DIR = path.resolve(SERVER_DIR, '..');
// Astro 7 sends `astro` commands to the background when it detects an AI
// agent (see the environment notes in docs/development.md); clear those markers for children.
const AGENT_VARS = [
  'AI_AGENT',
  'CLAUDECODE',
  'CLAUDE_CODE_ENTRYPOINT',
  'CLAUDE_CODE_CHILD_SESSION',
  'CLAUDE_AGENT_SDK_VERSION',
];

/** The file in a build folder that keeps what the build printed. It is part of the folder, so a build served from the
 *  cache has it too. */
export const BUILD_LOG = 'build.log';

export interface PreviewServer {
  baseUrl: string;
  buildDir: string;
  stop(): Promise<void>;
}

/** The environment for a child build or server: this process's variables plus
 *  `extra`, without the agent markers. */
export function childEnv(extra: NodeJS.ProcessEnv = {}): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env, ...extra };
  for (const name of AGENT_VARS) delete env[name];
  return env;
}

/** What a build of the sample site includes beyond the site itself. `fixtures`
 *  builds its test-only pages and collections (SAMPLE_SITE_FIXTURES=1); a build
 *  without it is the demo's. */
export interface PreviewBuildOptions {
  fixtures?: boolean;
}

/** `siteConfig` is relative to the preview-render-server folder. `serverEnv`
 *  goes to the running server only (the build does not read it): the editor
 *  origins are read at run time. `options` are for the build alone. */
export async function startPreviewServer(
  siteConfig: string,
  serverEnv: NodeJS.ProcessEnv = {},
  options: PreviewBuildOptions = {},
): Promise<PreviewServer> {
  // Inside the workspace, not the OS temp folder: the build resolves its npm
  // packages from node_modules, during prerendering and at runtime.
  fs.mkdirSync(path.join(SERVER_DIR, '.build'), { recursive: true });
  const buildDir = fs.mkdtempSync(path.join(SERVER_DIR, '.build', 'e2e-'));
  const env = childEnv({ PREVIEW_BUILD_DIR: buildDir, PREVIEW_DEV: '1' });
  // A developer's own setting must not add the fixtures to a build that did not ask for them.
  if (options.fixtures === true) env.SAMPLE_SITE_FIXTURES = '1';
  else delete env.SAMPLE_SITE_FIXTURES;

  try {
    await buildThroughCache({
      cacheRoot: path.join(SERVER_DIR, '.build', 'bundle-cache'),
      key: previewBundleKey(
        REPO_DIR,
        siteConfig,
        env.SAMPLE_SITE_FIXTURES ?? '',
        env.PREVIEW_DEV ?? '',
        env.CMS_LANGUAGE ?? '',
      ),
      target: buildDir,
      build: (dir) => {
        const build = spawnSync(
          process.execPath,
          ['src/build.ts', siteConfig],
          {
            cwd: SERVER_DIR,
            env: { ...env, PREVIEW_BUILD_DIR: dir },
            encoding: 'utf8',
            timeout: 180_000,
          },
        );
        if (build.status !== 0) {
          throw new Error(
            `Preview build failed (${build.status}):\n${build.stdout}\n${build.stderr}`,
          );
        }
        fs.writeFileSync(
          path.join(dir, BUILD_LOG),
          `${build.stdout}\n${build.stderr}`,
        );
      },
    });
  } catch (error) {
    fs.rmSync(buildDir, { recursive: true, force: true });
    throw error;
  }

  const port = await freePort();
  // --expose-gc lets /__dev/memory force a GC before it reports.
  const server = spawn(
    process.execPath,
    ['--expose-gc', 'src/start.ts', siteConfig],
    {
      cwd: SERVER_DIR,
      // PREVIEW_INSECURE: these tests run without the gate.
      env: {
        ...env,
        ...serverEnv,
        HOST: '127.0.0.1',
        PORT: String(port),
        PREVIEW_INSECURE: '1',
      },
      // stdin stays a pipe: start.ts exits when it closes (stdin-exit.ts).
      stdio: ['pipe', 'pipe', 'pipe'],
    },
  );
  let output = '';
  server.stdout?.on('data', (chunk) => (output += chunk));
  server.stderr?.on('data', (chunk) => (output += chunk));

  const baseUrl = `http://127.0.0.1:${port}`;
  await waitForServer(baseUrl, server, () => output);
  return {
    baseUrl,
    buildDir,
    stop: async () => {
      server.kill();
      fs.rmSync(buildDir, { recursive: true, force: true });
    },
  };
}

export interface BuiltNode {
  baseUrl: string;
  stop(): Promise<void>;
}

/** Starts the front server (src/start.ts) by hand on an existing build folder
 *  (`--out`), on a free port, with `env` on top of the child environment.
 *  `siteConfig` is relative to the preview-render-server folder. No
 *  rebuild. PREVIEW_INSECURE is left out of the inherited environment, so the node
 *  is gated unless `env` sets it. */
export async function startBuiltNode(
  outDir: string,
  env: NodeJS.ProcessEnv,
  siteConfig = 'sites/sample-site.config.ts',
): Promise<BuiltNode> {
  const inherited = childEnv();
  delete inherited.PREVIEW_INSECURE;
  const port = await freePort();
  const child = spawn(
    process.execPath,
    ['src/start.ts', siteConfig, '--out', outDir],
    {
      cwd: SERVER_DIR,
      env: { ...inherited, ...env, HOST: '127.0.0.1', PORT: String(port) },
      // stdin stays a pipe: start.ts exits when it closes (stdin-exit.ts).
      stdio: ['pipe', 'pipe', 'pipe'],
    },
  );
  let output = '';
  child.stdout?.on('data', (chunk) => (output += chunk));
  child.stderr?.on('data', (chunk) => (output += chunk));
  const baseUrl = `http://127.0.0.1:${port}`;
  await waitForServer(baseUrl, child, () => output);
  return {
    baseUrl,
    stop: async () => {
      if (child.exitCode !== null || child.signalCode !== null) return;
      const exited = once(child, 'exit');
      child.kill();
      await exited;
    },
  };
}

/** Asks the OS for a port that is free right now on 127.0.0.1. */
export function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.once('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const { port } = probe.address() as net.AddressInfo;
      probe.close(() => resolve(port));
    });
  });
}

/** Polls `baseUrl` until it answers. Throws when the child exits first or the
 *  timeout passes, with the child's output in the message. */
export async function waitForServer(
  baseUrl: string,
  server: ChildProcess,
  output: () => string,
  timeoutMs = 20_000,
) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (server.exitCode !== null)
      throw new Error(`Preview server exited:\n${output()}`);
    try {
      await fetch(baseUrl);
      return;
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
  }
  server.kill();
  throw new Error(
    `Preview server did not start within ${timeoutMs} ms:\n${output()}`,
  );
}
