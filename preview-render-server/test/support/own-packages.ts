// A fixture site with its own packages, laid out as the CMS has it: the packages in a folder of their own, and the
// clone and the bundles below it. It is outside this workspace, so nothing of it finds the workspace's packages.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { childEnv, SERVER_DIR, startBuiltNode } from './preview-server.ts';

const FIXTURES = path.resolve(import.meta.dirname, '../fixtures');
const NOT_SOURCE = new Set(['node_modules', 'dist', '.astro']);

export interface BuiltSite {
  baseUrl: string;
  /** The folder that holds the site, its bundle and, with its own packages, its node_modules. */
  root: string;
  bundle: string;
  /** What the build printed. */
  log: string;
  stop(): Promise<void>;
}

/** Builds the fixture `name` on its own packages, outside the workspace, and serves it. */
export function startWithOwnPackages(name: string): Promise<BuiltSite> {
  const packages = path.join(FIXTURES, name, 'node_modules');
  if (!fs.existsSync(path.join(packages, 'astro', 'package.json')))
    throw new Error(
      `The fixture ${name} has no Astro installed in ${packages}. Install its packages with: npm run fixture:deps`,
    );
  // The real path: a temp folder can be reached through another name, and a build names its files by their real path.
  const root = fs.realpathSync.native(
    fs.mkdtempSync(path.join(os.tmpdir(), 'cms-own-packages-')),
  );
  return buildAndServe(name, root, () =>
    // Real folders: Astro fails a build whose packages are behind a link.
    fs.cpSync(packages, path.join(root, 'node_modules'), {
      recursive: true,
      verbatimSymlinks: true,
      // The caches that a build leaves among the packages.
      filter: (source) => !/[\\/]node_modules[\\/]\.(?!bin)/.test(source),
    }),
  );
}

/** Builds the fixture `name` inside this workspace, on the workspace's packages, and serves it. */
export function startWithWorkspacePackages(name: string): Promise<BuiltSite> {
  const build = path.join(SERVER_DIR, '.build');
  fs.mkdirSync(build, { recursive: true });
  return buildAndServe(name, fs.mkdtempSync(path.join(build, 'e2e-')));
}

async function buildAndServe(
  name: string,
  root: string,
  install: () => void = () => {},
): Promise<BuiltSite> {
  try {
    install();
    const site = path.join(root, 'repo');
    const bundle = path.join(root, 'bundles', 'one');
    fs.cpSync(path.join(FIXTURES, name), site, {
      recursive: true,
      filter: (source) => !NOT_SOURCE.has(path.basename(source)),
    });
    // Beside the site and not in it: a package.json of the site can make it a CommonJS module.
    const config = path.join(root, 'site.config.mjs');
    fs.writeFileSync(
      config,
      "export default { root: './repo', regions: {}, port: 4520 };\n",
    );
    const build = spawnSync(
      process.execPath,
      [
        path.join(SERVER_DIR, 'src', 'build.ts'),
        config,
        '--root',
        site,
        '--out',
        bundle,
      ],
      {
        // The CMS builds a site in the site's folder.
        cwd: site,
        env: childEnv({ PREVIEW_DEV: '1' }),
        encoding: 'utf8',
        timeout: 180_000,
      },
    );
    const log = `${build.stdout}\n${build.stderr}`;
    if (build.status !== 0)
      throw new Error(`Preview build failed (${build.status}):\n${log}`);
    const node = await startBuiltNode(
      bundle,
      { PREVIEW_INSECURE: '1' },
      config,
    );
    return {
      baseUrl: node.baseUrl,
      root,
      bundle,
      log,
      stop: async () => {
        await node.stop();
        removeTree(root);
      },
    };
  } catch (error) {
    removeTree(root);
    throw error;
  }
}

/** Windows can hold a file of a process that has just ended for a moment. */
function removeTree(folder: string): void {
  fs.rmSync(folder, { recursive: true, force: true, maxRetries: 10 });
}
