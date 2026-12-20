// End-to-end: a site whose content config reads CMS_LANGUAGE while it builds, and takes one collection's schema from a
// function that the config calls. Each language is a real build of the fixture with this workspace's Astro, through the
// bundle cache, whose key includes the language (scripts/lib/bundle-keys.ts).
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fieldTree } from 'cms-contract';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildThroughCache } from '../../../scripts/lib/build-cache.ts';
import { previewBundleKey } from '../../../scripts/lib/bundle-keys.ts';
import { childEnv, SERVER_DIR } from '../support/preview-server.ts';

const REPO_DIR = path.resolve(SERVER_DIR, '..');
const SITE_CONFIG = 'test/fixtures/language-site/site.config.ts';

/** One collection of schema.json: its JSON Schema, as the CMS reads it. */
interface CollectionEntry {
  readonly schema: { readonly properties: Readonly<Record<string, unknown>> };
}

let workDir = '';
let unsetBundle = '';
let enBundle = '';
let refusal = '';

/**
 * Builds the fixture with CMS_LANGUAGE set to `language`, or with it unset when `language` is undefined, into a folder
 * of `workDir`. Resolves with that folder. A build that fails rejects with its output.
 */
async function buildWith(
  name: string,
  language: string | undefined,
): Promise<string> {
  const env = childEnv();
  if (language === undefined) delete env.CMS_LANGUAGE;
  else env.CMS_LANGUAGE = language;
  const target = path.join(workDir, name);
  await buildThroughCache({
    cacheRoot: path.join(SERVER_DIR, '.build', 'bundle-cache'),
    key: previewBundleKey(
      REPO_DIR,
      SITE_CONFIG,
      '',
      env.PREVIEW_DEV ?? '',
      env.CMS_LANGUAGE ?? '',
    ),
    target,
    env,
    build: (dir) => {
      const build = spawnSync(
        process.execPath,
        ['src/build.ts', SITE_CONFIG, '--out', dir, '--bundle-id', name],
        { cwd: SERVER_DIR, env, encoding: 'utf8', timeout: 240_000 },
      );
      if (build.status !== 0) {
        throw new Error(
          `The language site build failed (${build.status}):\n${build.stdout}\n${build.stderr}`,
        );
      }
    },
  });
  return target;
}

/** The collections of a bundle's schema.json. */
function schemaOf(bundle: string): Record<string, CollectionEntry> {
  return JSON.parse(
    fs.readFileSync(path.join(bundle, 'manifest', 'schema.json'), 'utf8'),
  ) as Record<string, CollectionEntry>;
}

beforeAll(async () => {
  fs.mkdirSync(path.join(SERVER_DIR, '.build'), { recursive: true });
  workDir = fs.mkdtempSync(path.join(SERVER_DIR, '.build', 'language-site-'));
  unsetBundle = await buildWith('unset', undefined);
  enBundle = await buildWith('en', 'en');
  refusal = await buildWith('fr', 'fr').then(
    () => '',
    (error: unknown) =>
      error instanceof Error ? error.message : String(error),
  );
}, 600_000);

afterAll(() => {
  if (workDir !== '') fs.rmSync(workDir, { recursive: true, force: true });
});

describe('a content config that reads CMS_LANGUAGE at build time', () => {
  it('gives the Spanish titles when the variable is unset', () => {
    expect(schemaOf(unsetBundle).pages?.schema.properties).toStrictEqual({
      heading: { type: 'string', title: 'Título' },
    });
  });

  it('gives the English titles of the same fields when it is en', () => {
    expect(schemaOf(enBundle).pages?.schema.properties).toStrictEqual({
      heading: { type: 'string', title: 'Heading' },
    });
  });

  it('stops the build, names the value and writes no bundle for any other value', () => {
    expect(refusal).toContain('CMS_LANGUAGE must be "es" or "en", not "fr"');
    expect(fs.existsSync(path.join(workDir, 'fr'))).toBe(false);
  });
});

describe('a collection whose schema a function returns', () => {
  it('is in schema.json with the titles, the descriptions and the uiHint of its fields', () => {
    expect(schemaOf(unsetBundle).settings?.schema.properties).toStrictEqual({
      site_name: {
        type: 'string',
        title: 'Nombre del sitio',
        description: 'Nombre que aparece en la cabecera.',
        ui: { label: 'Site name (hint)' },
      },
      tagline: {
        type: 'string',
        title: 'Eslogan',
        description: 'Frase corta bajo el nombre.',
      },
    });
  });

  it('has the same fields in the English build, with the English titles', () => {
    expect(schemaOf(enBundle).settings?.schema.properties).toStrictEqual({
      site_name: {
        type: 'string',
        title: 'Site name',
        description: 'The name shown in the header.',
        ui: { label: 'Site name (hint)' },
      },
      tagline: {
        type: 'string',
        title: 'Tagline',
        description: 'A short line under the name.',
      },
    });
  });

  it('gives the field tree its labels and descriptions, with the uiHint label winning', () => {
    const tree = fieldTree({
      document: { format: 'json' },
      entry: schemaOf(unsetBundle).settings,
      value: { site_name: 'Prueba', tagline: 'Frase' },
    });
    expect(
      tree.fields.map(({ label, description }) => ({ label, description })),
    ).toStrictEqual([
      {
        label: 'Site name (hint)',
        description: 'Nombre que aparece en la cabecera.',
      },
      { label: 'Eslogan', description: 'Frase corta bajo el nombre.' },
    ]);
  });
});
