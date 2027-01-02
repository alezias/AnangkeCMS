// The browser rig: the CMS on cms.localhost and its gated preview node on preview.localhost, started
// from the built sample-site bundle (no build). Shared by the browser specs. Two host names, so the preview cookie is the
// preview's own.
import { cp, readFile, writeFile } from 'node:fs/promises';
import net from 'node:net';
import path from 'node:path';
import { expect, vi } from 'vitest';
import type { AuthStore } from '../../src/auth/store.ts';
import { type CmsConfig, parseConfig } from '../../src/config/schema.ts';
import { type Running, realDeps, run } from '../../src/run.ts';
import { instrumentLaunchWithFont } from '../helpers/browser-test-font.ts';
import { failureRecorderFromEnv } from '../helpers/failure-diagnostics.ts';
import {
  git,
  makeTestRoot,
  removeTestRoot,
  type SeedSource,
  seedRemote,
} from '../helpers/git.ts';

// Every Chromium launched by a spec gets the fixed wide test font, unless BROWSER_TEST_FONT=off.
instrumentLaunchWithFont();

// With BROWSER_FAILURE_DIR set, this also makes every Chromium launched by a spec keep its failure diagnostics.
const failures = failureRecorderFromEnv();

const CMS_DIR = path.resolve(import.meta.dirname, '../..');
const RENDERER_DIR = path.resolve(CMS_DIR, '../preview-render-server');

/** A port that is free right now on 127.0.0.1. */
function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.once('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const { port } = probe.address() as net.AddressInfo;
      probe.close(() => resolve(port));
    });
  });
}

/** A copy of `bundle` in `target` that names the commit of `remote` as the one it was built from. */
async function bundleBuiltFrom(
  bundle: string,
  target: string,
  remote: string,
): Promise<string> {
  await cp(bundle, target, { recursive: true });
  const file = path.join(target, 'manifest', 'bundle.json');
  const identity = JSON.parse(await readFile(file, 'utf8'));
  const siteCommit = (await git(remote, ['rev-parse', 'main'])).trim();
  await writeFile(file, JSON.stringify({ ...identity, siteCommit }));
  return target;
}

export interface Rig {
  readonly running: Running;
  readonly cmsOrigin: string;
  readonly previewOrigin: string;
  readonly remote: string;
}

/**
 * Starts the CMS and its preview node from `bundle` (undefined: the CMS builds the site), then runs `check`. Both are
 * stopped, and the repo removed, whatever `check` does.
 */
export async function withRig(
  bundle: string | undefined,
  check: (rig: Rig) => Promise<void>,
  options: {
    readonly labels?: Readonly<Record<string, string>>;
    /** The bundle says it was built from the first commit of the test's remote, as one that the CMS built does. */
    readonly builtFromRemote?: boolean;
    /** Gives the server a sign-in, whose accounts are this store's. */
    readonly accounts?: AuthStore;
    /** Changes the copied site before the repo starts, so a spec has content the sample site does not. */
    readonly edit?: ((siteFolder: string) => Promise<void>) | undefined;
    /** Another site than sample-site: its folder, its preview config from the preview node's folder, and its permalinks. */
    readonly site?: {
      readonly source: SeedSource;
      readonly config: string;
      readonly permalinks: Readonly<Record<string, string>>;
    };
  } = {},
): Promise<void> {
  const root = await makeTestRoot();
  const configPath = path.join(root, 'cms.config.ts');
  const cmsPort = await freePort();
  // The probe is closed before the second call, so the system can give the same port twice.
  let previewPort = await freePort();
  while (previewPort === cmsPort) previewPort = await freePort();
  const cmsOrigin = `http://cms.localhost:${cmsPort}`;
  const previewOrigin = `http://preview.localhost:${previewPort}`;
  const { site } = options;
  const siteConfig = site?.config ?? 'sites/sample-site.config.ts';
  const remote = await seedRemote(root, {
    edit: options.edit,
    source: site?.source ?? 'sample-site',
  });
  const served =
    bundle !== undefined && options.builtFromRemote === true
      ? await bundleBuiltFrom(bundle, path.join(root, 'bundle'), remote)
      : bundle;
  const config: CmsConfig = parseConfig({
    site: 'sample-site',
    remote,
    previewSiteConfig: `preview-render-server/${siteConfig}`,
    origins: { cms: cmsOrigin, preview: previewOrigin },
    // On sample-site the blog posts have their page at /blog/<id>; no other collection has a permalink.
    collections: {
      ...Object.fromEntries(
        Object.entries(site?.permalinks ?? { blog: '/blog/{id}' }).map(
          ([name, permalink]) => [name, { permalink }],
        ),
      ),
      ...Object.fromEntries(
        Object.entries(options.labels ?? {}).map(([name, label]) => [
          name,
          { label },
        ]),
      ),
    },
  });
  const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
  let running: Running | undefined;
  let failed = true;
  try {
    running = await run(
      [...(served === undefined ? [] : ['--bundle', served]), configPath],
      {},
      {
        ...realDeps,
        loadConfig: () =>
          Promise.resolve({
            ...config,
            previewSiteConfig: path.join(RENDERER_DIR, siteConfig),
          }),
        logger,
        startServer: (deps, port, preview) =>
          realDeps.startServer(
            options.accounts === undefined
              ? deps
              : {
                  ...deps,
                  signIn: {
                    store: options.accounts,
                    log: logger,
                    siteName: config.site,
                  },
                },
            port,
            preview,
          ),
      },
    );
    await check({ running, cmsOrigin, previewOrigin, remote });
    failed = false;
  } finally {
    // Before the servers stop, so the pages are captured as the test left them.
    await failures?.finish(expect.getState().currentTestName ?? 'test', failed);
    await running?.stop();
    await removeTestRoot(root);
  }
}
