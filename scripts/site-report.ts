// `npm run site:report`: says how well the CMS fits a built site, and can draft its settings file.
// Usage: npm run site:report [-- <cms.config.ts>] [--bundle <folder>] [--draft <site folder>] [--strict]
// Without --bundle it reads the last bundle the CMS built from the config. The site's code runs in a child process with
// the environment a preview node gets, and what it prints goes to stderr, so stdout holds only the report.
import { fork } from 'node:child_process';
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

/** The folder of the last bundle cms-server built for this config. */
export async function lastBundle(
  configPath: string,
  env: NodeJS.ProcessEnv,
): Promise<string> {
  const deployment = readDeployment(env, checkDataDir);
  const config = await loadConfig(
    configPath,
    deployment.hosted ? deployment.overrides : undefined,
  );
  const dataDir =
    deployment.hosted && deployment.dataDir !== undefined
      ? deployment.dataDir
      : dirname(configPath);
  const manifest = lastBundleManifest(join(dataDir, '.cms'), config.site);
  if (manifest === undefined)
    throw new Error(
      `The CMS has no built bundle for "${config.site}" yet. Start it once (npm start), or pass --bundle <folder>.`,
    );
  return dirname(manifest);
}

/** Starts the render worker with the environment the CMS gives a preview node, its output on stderr. */
const spawnWorker: SpawnChild = (file, args, options) =>
  fork(file, args, {
    ...options,
    env: childEnvironment(process.env, 'node'),
    stdio: ['ignore', 2, 2, 'ipc'],
  });

export async function main(argv: string[], cwd: string): Promise<number> {
  try {
    const { config, bundle, draft, strict } = reportArguments(argv, cwd);
    const bundleDir = bundle ?? (await lastBundle(config, process.env));
    const { lines, exitCode } = await runReport({
      bundleDir,
      draftFolder: draft,
      strict,
      // At the lowest priority, so the site's renders take no processor time another process wants.
      createWorker: () =>
        createChildHandle(bundleDir, spawnWorker, undefined, true),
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
