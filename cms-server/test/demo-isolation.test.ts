// The demo next to a connected site: a second bare remote plays the real site, with a cms.config.ts that names it. The
// demo runs with its real files and git calls, publishes through the real CMS, and is then reset. Nothing of the real
// site may change. The preview node, the editor's build and doctor are stand-ins.
import { existsSync } from 'node:fs';
import { cp, mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join, relative } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import {
  type DemoDeps,
  demoPathsOf,
  realDemoDeps,
  realResetDeps,
  resetDemo,
  runDemo,
} from '../../scripts/demo.ts';
import { loadConfig } from '../src/config/load.ts';
import { ensureRepo } from '../src/git/repo.ts';
import { type Running, realDeps, run } from '../src/run.ts';
import { startServer } from '../src/server.ts';
import { FIXTURE_BUNDLE } from './helpers/bundle.ts';
import {
  git,
  makeTestRoot,
  removeTestRoot,
  seedRemote,
} from './helpers/git.ts';
import { fetchLocal } from './helpers/local-fetch.ts';
import { silentLog } from './helpers/repo.ts';

// Many git calls and two starts of the CMS.
vi.setConfig({ testTimeout: 120_000 });

const EXAMPLE = fileURLToPath(
  new URL('../../cms.config.example.ts', import.meta.url),
);
const SITE_SOURCE = fileURLToPath(
  new URL('./fixtures/bundle-src/src/', import.meta.url),
);
const ANA = 'src/content/authors/ana-torres.json';
const CMS_ORIGIN = 'http://cms.localhost:4600';

/** Every file under `folder`, by relative path, with its bytes. */
async function bytesOf(folder: string): Promise<Record<string, string>> {
  const found: Array<[string, string]> = [];
  for (const entry of await readdir(folder, {
    recursive: true,
    withFileTypes: true,
  })) {
    if (!entry.isFile()) continue;
    const path = join(entry.parentPath, entry.name);
    found.push([
      relative(folder, path),
      (await readFile(path)).toString('base64'),
    ]);
  }
  return Object.fromEntries(found.sort(([a], [b]) => a.localeCompare(b)));
}

/** Commits a new author name on cms/work, as a save does. */
async function save(repoDir: string, name: string): Promise<void> {
  const file = join(repoDir, ANA);
  const ana = JSON.parse(await readFile(file, 'utf8'));
  await writeFile(file, `${JSON.stringify({ ...ana, name }, null, 2)}\n`);
  await git(repoDir, ['add', '--all']);
  await git(repoDir, ['commit', '--message', `cms: save ${name}`]);
}

/** A preview node that finds every document valid. */
async function fakeNode(): Promise<Server> {
  const node = createServer((_request, response) => {
    response.writeHead(200, { 'content-type': 'application/json' });
    response.end('{"valid":true}');
  });
  await new Promise<void>((done) => node.listen(0, '127.0.0.1', done));
  return node;
}

const portOf = (server: Server): number =>
  (server.address() as AddressInfo).port;

/**
 * The demo's deps with the real files, git and CMS. `whileRunning` gets the CMS's address once it listens; the CMS
 * stops when it is done.
 */
function demoDepsOf(
  bundleDir: string,
  nodePort: number,
  whileRunning: (base: string) => Promise<void>,
): DemoDeps {
  let running: Running;
  return {
    ...realDemoDeps,
    doctor: () => 0,
    buildEditor: () => 0,
    startCms: (configPath, env) => {
      const started = run(['--bundle', bundleDir, configPath], env, {
        ...realDeps,
        // The ports of the config are those of a running CMS, so the test uses others.
        loadConfig: async (path) => ({
          ...(await loadConfig(path)),
          origins: {
            cms: CMS_ORIGIN,
            preview: `http://127.0.0.1:${nodePort}`,
          },
        }),
        openEditorDist: async () => ({
          html: async () => '',
          file: async () => undefined,
        }),
        startServer: (appDeps) => startServer(appDeps, 0),
        createSupervisor: () => ({
          start: async () => ({ ok: true }),
          swap: async () => ({ ok: true }),
          stop: async () => {},
          status: () => ({
            state: 'ready',
            port: nodePort,
            bundleId: null,
            launches: 1,
            failures: 0,
            error: null,
          }),
          pid: () => undefined,
        }),
        readReloadPages: async () => [],
        readRenderIsolation: async () => ({
          mode: 'auto',
          spares: 2,
          idleMinutes: 15,
        }),
        logger: silentLog(),
      });
      return {
        stopped: started.then(async (value) => {
          running = value;
          try {
            await whileRunning(`http://127.0.0.1:${portOf(running.server)}`);
          } finally {
            await running.stop();
          }
          return 0;
        }),
      };
    },
    waitForEditor: async () => true,
    print: () => {},
  };
}

describe('the demo beside a connected site', () => {
  it('publishes to its own remote, keeps its changes, and leaves the site alone, also when it is reset', async () => {
    const root = await makeTestRoot();
    const node = await fakeNode();
    try {
      const paths = demoPathsOf(root);
      await cp(SITE_SOURCE, join(paths.siteDir, 'src'), { recursive: true });
      await cp(EXAMPLE, paths.example);
      const bundleDir = join(root, 'build');
      await cp(FIXTURE_BUNDLE, join(bundleDir, 'manifest'), {
        recursive: true,
      });

      // The real site: its remote, its config, and a clone with a save that is not published.
      const realRoot = join(root, 'real');
      await mkdir(realRoot);
      const realRemote = await seedRemote(realRoot, { source: 'git-site' });
      const realUrl = pathToFileURL(realRemote).href;
      await writeFile(
        paths.ownConfig,
        [
          'export default {',
          "  site: 'sample-site',",
          `  remote: ${JSON.stringify(realUrl)},`,
          "  previewSiteConfig: 'preview-render-server/sites/sample-site.config.ts',",
          "  origins: { cms: 'http://cms.localhost:4600', preview: 'http://preview.localhost:4601' },",
          '};',
          '',
        ].join('\n'),
      );
      const realState = await ensureRepo({
        config: await loadConfig(paths.ownConfig),
        cmsDir: join(root, '.cms'),
        log: silentLog(),
      });
      await writeFile(join(realState.repoDir, 'unpublished.txt'), 'kept\n');
      await git(realState.repoDir, ['add', '--all']);
      await git(realState.repoDir, ['commit', '--message', 'cms: save']);
      const realStateDir = join(root, '.cms', 'sample-site');
      const before = {
        config: await readFile(paths.ownConfig),
        remote: await bytesOf(realRemote),
        state: await bytesOf(realStateDir),
      };

      // A shell that is set up for a hosted install of the real site.
      const env = {
        ...process.env,
        CMS_PUBLIC_URL: 'http://cms.localhost',
        PREVIEW_PUBLIC_URL: 'http://preview.localhost',
        SITE_REPO: realUrl,
        SITE_ID: 'sample-site',
        DATA_DIR: root,
      };
      const clone = join(paths.stateDir, 'repo');
      const publish = demoDepsOf(bundleDir, portOf(node), async (base) => {
        await save(clone, 'Ana Published');
        const response = await fetchLocal(`${base}/api/publish`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: '{}',
        });
        expect(response.status).toBe(200);
        await save(clone, 'Ana Unpublished');
      });
      expect(await runDemo(paths, publish, env)).toBe(0);

      expect(await git(paths.remoteDir, ['show', `main:${ANA}`])).toContain(
        'Ana Published',
      );
      expect(paths.stateDir).not.toBe(realStateDir);
      expect(existsSync(join(clone, '.git'))).toBe(true);
      const demoRemote = await bytesOf(paths.remoteDir);

      // A second run keeps what the first one published and saved.
      let secondRuns = 0;
      const again = demoDepsOf(bundleDir, portOf(node), async () => {
        secondRuns += 1;
        expect(await readFile(join(clone, ANA), 'utf8')).toContain(
          'Ana Unpublished',
        );
      });
      expect(await runDemo(paths, again, env)).toBe(0);
      expect(secondRuns).toBe(1);
      expect(await bytesOf(paths.remoteDir)).toStrictEqual(demoRemote);

      const reset = { ...realResetDeps, print: () => {} };
      expect(
        await resetDemo(paths, { ...reset, ask: async () => 'n' }, false),
      ).toBe(0);
      expect(existsSync(clone)).toBe(true);
      expect(existsSync(paths.config)).toBe(true);
      expect(await bytesOf(paths.remoteDir)).toStrictEqual(demoRemote);

      expect(await resetDemo(paths, reset, true)).toBe(0);
      expect(existsSync(paths.stateDir)).toBe(false);
      expect(existsSync(paths.remoteDir)).toBe(false);
      expect(existsSync(paths.config)).toBe(false);

      expect({
        config: await readFile(paths.ownConfig),
        remote: await bytesOf(realRemote),
        state: await bytesOf(realStateDir),
      }).toStrictEqual(before);
    } finally {
      node.close();
      await removeTestRoot(root);
    }
  });
});
