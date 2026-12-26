// GET /__preview/config: the editor origins, read from
// PREVIEW_EDITOR_ORIGINS on each request, so the answer follows the node's
// environment and not a build, and the identity of the bundle (bundle.json).
// The bridge fetches it before its first `ready`; the supervisor of cms-server
// checks the bundleId before it counts a node as ready.
// The route file (preview-config-route.ts) only passes the environment in.
import fs from 'node:fs';
import path from 'node:path';
import {
  type BundleJson,
  bundleJsonSchema,
  parseReloadPaths,
} from 'preview-contract';
import { parseEditorOrigins } from './serve/settings.ts';

type Env = Readonly<Record<string, string | undefined>>;

/** What the bundle says about itself: null for both when it has no bundle.json. */
export interface BundleIdentity {
  readonly bundleId: string | null;
  readonly protocolVersion: number | null;
}

const NO_STORE = { 'Cache-Control': 'no-store' };

/** Reads `<manifestDir>/bundle.json`. A missing file gives nulls (an older build). Any other problem throws, so the answer is a 500 and not a guess. */
export function bundleIdentity(
  manifestDir: string,
  readText: (file: string) => string = readUtf8,
): BundleIdentity {
  const bundle = readBundle(manifestDir, readText);
  return {
    bundleId: bundle?.bundleId ?? null,
    protocolVersion: bundle?.protocolVersion ?? null,
  };
}

/** The `base` of the build, or undefined for a site at the root or a build with no bundle.json. */
export function builtBase(
  manifestDir: string,
  readText: (file: string) => string = readUtf8,
): string | undefined {
  return readBundle(manifestDir, readText)?.base;
}

/** `'always'` for a build of a site with `trailingSlash: 'always'`, or undefined for any other build. */
export function builtTrailingSlash(
  manifestDir: string,
  readText: (file: string) => string = readUtf8,
): 'always' | undefined {
  return readBundle(manifestDir, readText)?.trailingSlash;
}

const readUtf8 = (file: string): string => fs.readFileSync(file, 'utf8');

function readBundle(
  manifestDir: string,
  readText: (file: string) => string,
): BundleJson | undefined {
  let text: string;
  try {
    text = readText(path.join(manifestDir, 'bundle.json'));
  } catch (error) {
    if (isNotFound(error)) return undefined;
    throw error;
  }
  const parsed = bundleJsonSchema.safeParse(parseJson(text));
  if (!parsed.success) {
    throw new Error('bundle.json is not a valid bundle file');
  }
  return parsed.data;
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

function isNotFound(error: unknown): boolean {
  return error instanceof Error && 'code' in error && error.code === 'ENOENT';
}

/** `{ editorOrigins, bundleId, protocolVersion }`, or 500 with the reason when the
 *  variable or bundle.json is invalid. `identity` is called once per request. */
export function previewConfigResponse(
  env: Env,
  identity: () => BundleIdentity,
): Response {
  try {
    const editorOrigins = parseEditorOrigins(env.PREVIEW_EDITOR_ORIGINS);
    const reloadPaths = parseReloadPaths(env.PREVIEW_RELOAD_PATHS);
    const { bundleId, protocolVersion } = identity();
    return Response.json(
      { editorOrigins, bundleId, protocolVersion, reloadPaths },
      { headers: NO_STORE },
    );
  } catch (error) {
    return new Response(String(error), {
      status: 500,
      headers: { ...NO_STORE, 'Content-Type': 'text/plain; charset=utf-8' },
    });
  }
}
