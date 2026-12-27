import path from 'node:path';
import type { Plugin } from 'vite';
import { describe, expect, it, vi } from 'vitest';
import { middlewareProbe } from './middleware-probe.ts';

// What Rollup's module graph and Vite's resolver report for the middleware module: Astro's own import, the preview's
// middleware, and the module itself, which is not a file of the site.
const ASTRO_MIDDLEWARE = '/workspace/node_modules/astro/dist/middleware.js';
const ASTRO_MODULE = '\0virtual:astro:middleware';
const NO_MIDDLEWARE = '\0noop-middleware';
const OWN = path.resolve('preview', 'src', 'render-error-middleware.ts');
const root = path.resolve('notes-site');
const SITE_FILE = path.join(root, 'src', 'middleware.ts');

interface Graph {
  /** What `this.resolve` gives for each source; a source not here resolves to nothing. */
  resolved?: Map<string, string>;
  /** The imports of each module in the graph; a module not here is not in the graph. */
  modules?: Map<string, string[]>;
}

// The base graph of a site with no middleware: Astro resolves its module to the no-op module.
const noMiddleware = (): Graph => ({
  resolved: new Map([
    ['astro:middleware', ASTRO_MIDDLEWARE],
    ['virtual:astro:middleware', NO_MIDDLEWARE],
  ]),
  modules: new Map([[NO_MIDDLEWARE, []]]),
});

/** Runs the probe's buildEnd on a graph and returns the spy it calls, with the resolver spy. */
async function probe(graph: Graph, ownMiddleware = OWN) {
  const onMiddleware = vi.fn();
  const plugin: Plugin = middlewareProbe({ root, ownMiddleware, onMiddleware });
  const resolve = vi.fn(async (source: string) => {
    const id = graph.resolved?.get(source);
    return id === undefined ? null : { id };
  });
  const getModuleInfo = vi.fn((id: string) => {
    const importedIds = graph.modules?.get(id);
    return importedIds === undefined ? null : { importedIds };
  });
  const buildEnd = plugin.buildEnd as unknown as (
    this: unknown,
  ) => Promise<void>;
  await buildEnd.call({ resolve, getModuleInfo });
  return { onMiddleware, resolve };
}

describe('middlewareProbe', () => {
  it('is a plugin named for the probe', () => {
    expect(
      middlewareProbe({ root, ownMiddleware: OWN, onMiddleware: vi.fn() }).name,
    ).toBe('preview-render-server:middleware-probe');
  });

  it('calls nothing for a site with no middleware', async () => {
    const { onMiddleware } = await probe(noMiddleware());
    expect(onMiddleware).toHaveBeenCalledTimes(0);
  });

  it("calls nothing when the module holds only Astro's import and the preview's own middleware", async () => {
    const graph = noMiddleware();
    graph.modules = new Map([[ASTRO_MODULE, [OWN, ASTRO_MIDDLEWARE]]]);
    graph.resolved?.set('virtual:astro:middleware', ASTRO_MODULE);
    const { onMiddleware } = await probe(graph);
    expect(onMiddleware).toHaveBeenCalledTimes(0);
  });

  it("calls once for the site's own middleware, which Astro's module imports", async () => {
    const graph = noMiddleware();
    graph.resolved?.set('virtual:astro:middleware', ASTRO_MODULE);
    graph.resolved?.set(path.join(root, 'src', 'middleware'), SITE_FILE);
    graph.modules = new Map([
      [ASTRO_MODULE, [OWN, ASTRO_MIDDLEWARE, SITE_FILE]],
    ]);
    const { onMiddleware } = await probe(graph);
    expect(onMiddleware).toHaveBeenCalledTimes(1);
  });

  it('calls once for an entry an integration added, when the site has none of its own', async () => {
    const graph = noMiddleware();
    graph.resolved?.set('virtual:astro:middleware', ASTRO_MODULE);
    const entry = path.resolve(
      'notes-site',
      'node_modules',
      'notes-integration',
      'middleware.js',
    );
    graph.modules = new Map([[ASTRO_MODULE, [OWN, ASTRO_MIDDLEWARE, entry]]]);
    const { onMiddleware } = await probe(graph);
    expect(onMiddleware).toHaveBeenCalledTimes(1);
  });

  it("calls once for another package's file with the preview's file name", async () => {
    const graph = noMiddleware();
    graph.resolved?.set('virtual:astro:middleware', ASTRO_MODULE);
    const other = '/workspace/node_modules/other/render-error-middleware.ts';
    graph.modules = new Map([[ASTRO_MODULE, [OWN, ASTRO_MIDDLEWARE, other]]]);
    const { onMiddleware } = await probe(graph);
    expect(onMiddleware).toHaveBeenCalledTimes(1);
  });

  it('recognises the preview file written with backslashes and another drive-letter case', async () => {
    const graph = noMiddleware();
    graph.resolved?.set('virtual:astro:middleware', ASTRO_MODULE);
    graph.modules = new Map([
      [
        ASTRO_MODULE,
        ['c:/preview/src/render-error-middleware.ts', ASTRO_MIDDLEWARE],
      ],
    ]);
    const { onMiddleware } = await probe(
      graph,
      'C:\\preview\\src\\render-error-middleware.ts',
    );
    expect(onMiddleware).toHaveBeenCalledTimes(0);
  });

  it("looks for the site's middleware where Astro resolves it, and only there", async () => {
    const { resolve } = await probe(noMiddleware());
    expect(resolve.mock.calls.map(([source]) => source)).toStrictEqual([
      path.join(root, 'src', 'middleware'),
      'astro:middleware',
      'virtual:astro:middleware',
    ]);
  });

  it("calls nothing when Astro's middleware module is not in the graph", async () => {
    const graph = noMiddleware();
    graph.resolved?.set('virtual:astro:middleware', ASTRO_MODULE);
    graph.modules = new Map();
    const { onMiddleware } = await probe(graph);
    expect(onMiddleware).toHaveBeenCalledTimes(0);
  });

  it('calls nothing when Astro does not resolve its middleware module', async () => {
    const graph: Graph = { resolved: new Map(), modules: new Map() };
    const { onMiddleware } = await probe(graph);
    expect(onMiddleware).toHaveBeenCalledTimes(0);
  });

  it('reads nothing and calls nothing when the build has failed', async () => {
    const onMiddleware = vi.fn();
    const resolve = vi.fn(async () => ({ id: SITE_FILE }));
    const getModuleInfo = vi.fn(() => ({ importedIds: [ASTRO_MIDDLEWARE] }));
    const plugin = middlewareProbe({
      root,
      ownMiddleware: OWN,
      onMiddleware,
    });
    const buildEnd = plugin.buildEnd as unknown as (
      this: unknown,
      error?: Error,
    ) => Promise<void>;
    await expect(
      buildEnd.call({ resolve, getModuleInfo }, new Error('build failed')),
    ).resolves.toBeUndefined();
    expect(resolve).toHaveBeenCalledTimes(0);
    expect(getModuleInfo).toHaveBeenCalledTimes(0);
    expect(onMiddleware).toHaveBeenCalledTimes(0);
  });

  it('swallows a failure to resolve a module, and says nothing', async () => {
    const onMiddleware = vi.fn();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const plugin = middlewareProbe({ root, ownMiddleware: OWN, onMiddleware });
    const buildEnd = plugin.buildEnd as unknown as (
      this: unknown,
    ) => Promise<void>;
    const context = {
      resolve: vi.fn(async () => {
        throw new Error('resolver unavailable');
      }),
      getModuleInfo: vi.fn(() => null),
    };
    await expect(buildEnd.call(context)).resolves.toBeUndefined();
    expect(onMiddleware).toHaveBeenCalledTimes(0);
    expect(warn).toHaveBeenCalledTimes(0);
    expect(error).toHaveBeenCalledTimes(0);
    warn.mockRestore();
    error.mockRestore();
  });

  it('swallows a failure to read the module graph, and says nothing', async () => {
    const onMiddleware = vi.fn();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const plugin = middlewareProbe({ root, ownMiddleware: OWN, onMiddleware });
    const buildEnd = plugin.buildEnd as unknown as (
      this: unknown,
    ) => Promise<void>;
    const context = {
      resolve: vi.fn(async (source: string) => ({ id: source })),
      getModuleInfo: vi.fn(() => {
        throw new Error('graph unavailable');
      }),
    };
    await expect(buildEnd.call(context)).resolves.toBeUndefined();
    expect(onMiddleware).toHaveBeenCalledTimes(0);
    expect(warn).toHaveBeenCalledTimes(0);
    expect(error).toHaveBeenCalledTimes(0);
    warn.mockRestore();
    error.mockRestore();
  });
});
