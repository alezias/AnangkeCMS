// End-to-end: real builds of the sample site, with and without SAMPLE_SITE_FIXTURES, one after the other. A build without
// the flag has no fixture route, collection or document, whichever build ran before it; a flagged build has them, whichever
// ran before it. The builds share the content store of the site unless each flag keeps its own, so both orders are built.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';

const CMS_DIR = path.resolve(import.meta.dirname, '../..');
const RENDERER_DIR = path.resolve(CMS_DIR, '../preview-render-server');
// Astro goes to its background mode when it sees an AI agent; children get the markers cleared.
const AGENT_VARS = [
  'AI_AGENT',
  'CLAUDECODE',
  'CLAUDE_CODE_ENTRYPOINT',
  'CLAUDE_CODE_CHILD_SESSION',
  'CLAUDE_AGENT_SDK_VERSION',
];
const FIXTURE_ROUTES = [
  '/fixtures/[slug]',
  '/fixtures/blocks',
  '/fixtures/component-failure',
  '/fixtures/cross-doc',
  '/fixtures/empty-string',
  '/fixtures/help',
  '/fixtures/json-lookup',
  '/fixtures/load-failure',
  '/fixtures/meta',
  '/fixtures/post-[address]',
  '/fixtures/post-list',
  '/fixtures/price',
  '/fixtures/sections',
  '/fixtures/sorted',
];
const FIXTURE_DOCUMENTS = [
  'fixtures-help/welcome',
  'fixtures-meta/guide',
  'fixtures-sections/blocks',
  'fixtures-sections/sections',
  'fixtures-strict/valid',
  'fixtures-union/count-tally',
  'fixtures-union/link-home',
  'fixtures-union/text-note',
  'fixtures/define-vars',
];

fs.mkdirSync(path.join(CMS_DIR, '.build'), { recursive: true });
const work = fs.mkdtempSync(path.join(CMS_DIR, '.build', 'site-builds-'));
afterAll(() => fs.rmSync(work, { recursive: true, force: true }));

/** One real build of the sample: its manifest folder and everything it logged. */
interface Build {
  manifest: string;
  log: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function buildSample(name: string, flagged: boolean): Build {
  const out = path.join(work, name);
  const env: NodeJS.ProcessEnv = { ...process.env };
  for (const agent of AGENT_VARS) delete env[agent];
  delete env.SAMPLE_SITE_FIXTURES;
  if (flagged) env.SAMPLE_SITE_FIXTURES = '1';
  const build = spawnSync(
    process.execPath,
    [
      'src/build.ts',
      'sites/sample-site.config.ts',
      '--out',
      out,
      '--bundle-id',
      name,
    ],
    {
      cwd: RENDERER_DIR,
      env,
      encoding: 'utf8',
      timeout: 540_000,
      maxBuffer: 64 * 1024 * 1024,
    },
  );
  if (build.status !== 0)
    throw new Error(
      `The sample-site build ${name} failed (${build.status}):\n${build.stdout}\n${build.stderr}`,
    );
  return {
    manifest: path.join(out, 'manifest'),
    log: `${build.stdout}\n${build.stderr}`,
  };
}

/** The values of `field` in a manifest file that holds a list of records. */
function fieldsOf(build: Build, file: string, field: string): string[] {
  const list: unknown = JSON.parse(
    fs.readFileSync(path.join(build.manifest, file), 'utf8'),
  );
  if (!Array.isArray(list)) throw new Error(`${file} is not a list`);
  return list.map((item: unknown) => {
    if (!isRecord(item) || typeof item[field] !== 'string')
      throw new Error(`${file} has an entry without ${field}`);
    return item[field];
  });
}

function routesOf(build: Build): string[] {
  return fieldsOf(build, 'routes.json', 'pattern')
    .filter((pattern) => pattern.startsWith('/fixtures'))
    .sort();
}

function documentsOf(build: Build): string[] {
  return fieldsOf(build, 'documents.json', 'key')
    .filter((key) => key.startsWith('fixtures'))
    .sort();
}

function collectionsOf(build: Build): string[] {
  const schema: unknown = JSON.parse(
    fs.readFileSync(path.join(build.manifest, 'schema.json'), 'utf8'),
  );
  return isRecord(schema)
    ? Object.keys(schema)
        .filter((name) => name.startsWith('fixtures'))
        .sort()
    : [];
}

describe('the sample build with and without the flag, one after the other', () => {
  it('a demo build after a flagged one has no fixture route, collection or document, and logs no warning about them', () => {
    const flagged = buildSample('flagged-first', true);
    expect(routesOf(flagged)).toStrictEqual(FIXTURE_ROUTES);
    expect(collectionsOf(flagged)).toStrictEqual([
      'fixtures',
      'fixtures-help',
      'fixtures-meta',
      'fixtures-sections',
      'fixtures-strict',
      'fixtures-union',
    ]);
    expect(documentsOf(flagged)).toStrictEqual(FIXTURE_DOCUMENTS);

    const demo = buildSample('demo-after-flagged', false);
    expect(routesOf(demo)).toStrictEqual([]);
    expect(collectionsOf(demo)).toStrictEqual([]);
    expect(documentsOf(demo)).toStrictEqual([]);
    expect(demo.log).not.toContain('is not a collection of the build');
    expect(demo.log).not.toContain('matches no field');
  }, 900_000);

  it('a flagged build after a demo one has the fixture routes, the five collections and the fixture documents', () => {
    const flagged = buildSample('flagged-after-demo', true);
    expect(routesOf(flagged)).toStrictEqual(FIXTURE_ROUTES);
    expect(collectionsOf(flagged)).toStrictEqual([
      'fixtures',
      'fixtures-help',
      'fixtures-meta',
      'fixtures-sections',
      'fixtures-strict',
      'fixtures-union',
    ]);
    expect(documentsOf(flagged)).toStrictEqual(FIXTURE_DOCUMENTS);
  }, 600_000);
});
