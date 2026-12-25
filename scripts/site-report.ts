// `npm run site:report`: says how well the CMS fits a built site, and can draft its settings file.
// Usage: npm run site:report [-- <cms.config.ts>] [--bundle <folder>] [--draft <site folder>] [--strict]
// Without --bundle it reads the last bundle the CMS built from the config. The site's code runs in a child process with
// the environment a preview node gets, in the site's working copy as the preview runs it (with --bundle, in the folder
// the command runs from when there is no such copy), and what it prints goes to stderr, so stdout holds only the report.
import { fork } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { ownDocumentOf } from '../cms-editor/src/model/page-owner.ts';
import { checkDataDir } from '../cms-server/src/config/data-dir.ts';
import { readDeployment } from '../cms-server/src/config/deployment.ts';
import { loadConfig } from '../cms-server/src/config/load.ts';
import { childEnvironment } from '../cms-server/src/preview/child-env.ts';
import {
  createChildHandle,
  type SpawnChild,
} from '../preview-render-server/src/pool/worker-host.ts';
import { runReport } from '../preview-render-server/src/report/run.ts';
import { lastBundleManifest } from './doctor.ts';

export interface ReportArguments {
  config: string;
  bundle?: string | undefined;
  draft?: string | undefined;
  strict: boolean;
}

/** The command line, with its paths made absolute against `cwd`. */
export function reportArguments(argv: string[], cwd: string): ReportArguments {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      bundle: { type: 'string' },
      draft: { type: 'string' },
      strict: { type: 'boolean', default: false },
    },
  });
  if (positionals.length > 1)
    throw new Error(
      `Only one config file can be given: ${positionals.join(' ')}`,
    );
  const absolute = (value: string | undefined): string | undefined =>
    value === undefined ? undefined : resolve(cwd, value);
  return {
    config: resolve(cwd, positionals[0] ?? 'cms.config.ts'),
    bundle: absolute(values.bundle),
    draft: absolute(values.draft),
    strict: values.strict === true,
  };
}

/** A site as its config names it, with the folders the CMS keeps it in. */
interface Site {
  name: string;
  /** The CMS's own folder for the config (`.cms`): the site's state and bundles are under it. */
  cmsFolder: string;
  /** The site's working copy, where the CMS builds it and runs its preview: the folder its files are read from. */
  siteFolder: string;
}

/** The site of a config file, with the folders cms-server gives it (`repo/<siteDir>` in the working copy). */
export async function readSite(
  configPath: string,
  env: NodeJS.ProcessEnv,
): Promise<Site> {
  const deployment = readDeployment(env, checkDataDir);
  const config = await loadConfig(
    configPath,
    deployment.hosted ? deployment.overrides : undefined,
  );
  const dataDir =
    deployment.hosted && deployment.dataDir !== undefined
      ? deployment.dataDir
      : dirname(configPath);
  const cmsFolder = join(dataDir, '.cms');
  return {
    name: config.site,
    cmsFolder,
    siteFolder: join(cmsFolder, config.site, 'repo', config.siteDir),
  };
}

/** The folder of the last bundle cms-server built for the site. */
export function lastBundleOf(site: Site): string {
  const manifest = lastBundleManifest(site.cmsFolder, site.name);
  if (manifest === undefined)
    throw new Error(
      `The CMS has no built bundle for "${site.name}" yet. Start it once (npm start), or pass --bundle <folder>.`,
    );
  return dirname(manifest);
}

/** Starts a render worker with the environment the CMS gives a preview node, in the site's folder as the preview node
 *  runs in it, so a file the site reads by a relative path is found. Its output goes to stderr. */
export function spawnWorkerIn(siteFolder: string): SpawnChild {
  return (file, args, options) =>
    fork(file, args, {
      ...options,
      cwd: siteFolder,
      env: childEnvironment(process.env, 'node'),
      stdio: ['ignore', 2, 2, 'ipc'],
    });
}

/** Where the render workers run, and a line for stderr when that is not the site's working copy. */
interface Workers {
  folder: string;
  note?: string;
}

/** Without --bundle: the last bundle the CMS built for the config, and the working copy the workers run in. */
async function lastBuildOf(
  configPath: string,
  env: NodeJS.ProcessEnv,
): Promise<{ bundleDir: string; workers: Workers }> {
  const site = await readSite(configPath, env);
  // The working copy is made when the CMS starts; without it the workers could not start in it.
  if (!existsSync(site.siteFolder))
    throw new Error(
      `The site's folder ${site.siteFolder} is not there. Start the CMS once (npm start): it makes the working copy the report runs in.`,
    );
  return {
    bundleDir: lastBundleOf(site),
    workers: { folder: site.siteFolder },
  };
}

/** With --bundle: the workers run in the site's working copy when the config is there and the folder too. Otherwise they
 *  run in the folder the command is run from, and the note says so. A config that exists but cannot be read is an error. */
export async function workersForBundle(
  configPath: string,
  env: NodeJS.ProcessEnv,
  cwd: string,
): Promise<Workers> {
  if (!existsSync(configPath))
    return {
      folder: cwd,
      note: `No config file at ${configPath}: the render workers run in ${cwd}, not in the site's working copy.`,
    };
  const { siteFolder } = await readSite(configPath, env);
  if (!existsSync(siteFolder))
    return {
      folder: cwd,
      note: `The site's working copy ${siteFolder} is not there: the render workers run in ${cwd}.`,
    };
  return { folder: siteFolder };
}

export async function main(argv: string[], cwd: string): Promise<number> {
  try {
    const { config, bundle, draft, strict } = reportArguments(argv, cwd);
    const { bundleDir, workers } =
      bundle === undefined
        ? await lastBuildOf(config, process.env)
        : {
            bundleDir: bundle,
            workers: await workersForBundle(config, process.env, cwd),
          };
    if (workers.note !== undefined) console.error(workers.note);
    const { lines, exitCode } = await runReport({
      bundleDir,
      draftFolder: draft,
      strict,
      // At the lowest priority, so the site's renders take no processor time another process wants.
      createWorker: () =>
        createChildHandle(
          bundleDir,
          spawnWorkerIn(workers.folder),
          undefined,
          true,
        ),
      ownDocument: ownDocumentOf,
    });
    for (const line of lines) console.log(line);
    return exitCode;
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    return 1;
  }
}

if (
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
  // npm runs a script from the root; INIT_CWD is the folder the command was typed in.
  process.exitCode = await main(
    process.argv.slice(2),
    process.env.INIT_CWD ?? process.cwd(),
  );
}
