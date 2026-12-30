// Runs a site's preview build: static pages plus the preview routes, in one
// plain Node process (no Vite, no compiler). The build's middleware handler runs
// behind the front server.
import { freemem } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  parseReloadPaths,
  reloadPathsEnvironment,
  resolveRenderIsolation,
} from 'preview-contract';
import { createAddressBook } from './book/address-book.ts';
import { checkJobOf } from './check-page.ts';
import { choosePort, parseCliOptions } from './cli-options.ts';
import { type AdapterHandler, ownRoutesHandler } from './own-routes.ts';
import { createRenderPool } from './pool/pool.ts';
import {
  FOOTPRINT,
  fitsExtraWorker,
  readMemoryCap,
  sizeSpares,
} from './pool/sizing.ts';
import { childFactory } from './pool/worker-host.ts';
import { builtBase, builtTrailingSlash } from './preview-config.ts';
import { createBuiltPages, readBuiltRoutes } from './reload/built.ts';
import { createReloadMarks } from './reload/marks.ts';
import { createFrontServer } from './serve/front-server.ts';
import { createGate } from './serve/gate.ts';
import { parseEditorOrigins, readServeSettings } from './serve/settings.ts';
import { loadSiteConfig } from './site-config.ts';
import { reloadEnvironmentWith } from './site-settings.ts';
import { exitWhenStdinCloses } from './stdin-exit.ts';
import {
  emitTiming,
  megabytes,
  timingEnabled,
  timingFigure,
  timingLine,
} from './timing.ts';

// --root and --out pick the site folder and the output folder (see
// resolveSiteConfig). --port sets the port ahead of PORT and the config's port.
const options = parseCliOptions(process.argv.slice(2));
// --dev (or PREVIEW_DEV=1) turns on the [timing] lines, as it does for the build (build.ts). They go to stderr.
if (options.dev) process.env.PREVIEW_DEV = '1';
const timing = timingEnabled(process.env)
  ? (line: string) => console.error(line)
  : undefined;
const site = await loadSiteConfig(options.configPath, undefined, {
  root: options.root,
  out: options.out,
});

process.env.HOST ??= 'localhost';
// cms-server sets PREVIEW_RELOAD_PATHS from the same site config. A standalone start takes the config's own list when
// the variable is absent; a variable that is set (even empty, for no marked pages) wins.
process.env.PREVIEW_RELOAD_PATHS ??= reloadPathsEnvironment(site.reload ?? []);
// The pages the site's own settings file marks come with the bundle, and are added to them.
process.env.PREVIEW_RELOAD_PATHS = reloadEnvironmentWith(
  process.env.PREVIEW_RELOAD_PATHS,
  site.manifestDir,
);
process.env.PORT = choosePort(options.port, process.env.PORT, site.port);

// Refuses to start before the build is loaded when the environment is not safe.
const settings = readServeSettings(process.env);
const gate = createGate(settings.gate);
// Reload mode: the pages that reload instead of patch, and the built HTML a reload starts from (reload/).
const base = builtBase(site.manifestDir);
const trailingSlash = builtTrailingSlash(site.manifestDir);
const routes = readBuiltRoutes(site.manifestDir);
const reload = createReloadMarks({
  base,
  paths: parseReloadPaths(process.env.PREVIEW_RELOAD_PATHS),
  builtPage: createBuiltPages({
    clientDir: path.join(site.outDir, 'client'),
    routes,
    base,
  }),
});

// A standalone build listens on import unless this is set; it must not listen here,
// so the front server is the only listener and the mode check below can run.
process.env.ASTRO_NODE_AUTOSTART = 'disabled';
// The bundle read is timed only with the switch on; a read that fails is not timed (the start fails anyway).
const bundleStart =
  timing === undefined
    ? undefined
    : { begun: performance.now(), free: timingFigure(freemem) };
const entry: { handler?: unknown; options?: { mode?: unknown } } = await import(
  pathToFileURL(path.join(site.outDir, 'server/entry.mjs')).href
);
if (timing !== undefined && bundleStart !== undefined) {
  emitTiming(timing, () =>
    timingLine('bundle', Math.round(performance.now() - bundleStart.begun), {
      rss: megabytes(process.memoryUsage.rss()),
      free:
        bundleStart.free === undefined
          ? undefined
          : megabytes(bundleStart.free),
    }),
  );
}
if (
  typeof entry.handler !== 'function' ||
  entry.options?.mode !== 'middleware'
) {
  throw new Error(
    'The build is not in middleware mode: rebuild the preview, since start.ts needs the adapter in mode middleware',
  );
}

// Every render runs in a child process; this process keeps the other routes. The spares are cut down to
// what the machine's memory holds.
const isolation = resolveRenderIsolation(site.renderIsolation);
const cap = readMemoryCap();
const sizing = sizeSpares(isolation.spares, cap.bytes, FOOTPRINT);
if (sizing.reason !== null) {
  console.error(
    `[preview] renderIsolation.spares: ${sizing.reason} (${cap.source})`,
  );
}
// Every address with its own document, and samples of the pages: built while the editing session is quiet.
// The address book is built in a worker beside the others, so only a machine with memory for it builds one.
const addressBook = createAddressBook(
  routes,
  base,
  fitsExtraWorker(sizing.spares, cap.bytes, FOOTPRINT),
);
const pool = createRenderPool({
  background: addressBook,
  mode: isolation.mode,
  spares: sizing.spares,
  idleMs: isolation.idleMinutes * 60_000,
  // The check renders the page the site's own routes give it under its base (check-page.ts).
  check: checkJobOf(routes, {
    base: base ?? '/',
    trailingSlash: trailingSlash ?? 'ignore',
  }),
  createWorker: childFactory(site.outDir, timing),
  timing,
});
const server = createFrontServer({
  clientDir: path.join(site.outDir, 'client'),
  handler: ownRoutesHandler(entry.handler as AdapterHandler, trailingSlash),
  csp: settings.csp,
  editorOrigins: parseEditorOrigins(process.env.PREVIEW_EDITOR_ORIGINS),
  base,
  routes,
  gate,
  pool,
  reload,
  addressBook: () => addressBook.read(),
});
server.listen(Number(process.env.PORT), process.env.HOST);
// cms-server holds the other end of stdin, so this node ends with cms-server (stdin-exit.ts).
// The workers end first; a worker that does not end is not waited for (the reaper kills it when this process ends).
const SHUTDOWN_MS = 3000;
exitWhenStdinCloses(process.stdin, () => {
  setTimeout(() => process.exit(0), SHUTDOWN_MS).unref();
  void pool.close().finally(() => process.exit(0));
});
