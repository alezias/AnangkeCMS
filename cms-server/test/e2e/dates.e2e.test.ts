// End-to-end: what a save writes into a dated document, built by the site itself. The site's schema has a plain
// `z.date()`, which refuses a text. The bundle of the preview's build gives the schema and the documents, the planning
// stage of a save writes the files, and `astro build` runs on them as it does in the site's own deploy.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { bundleJsonSchema } from 'preview-contract';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type Bundle, readBundle } from '../../src/bundle/read.ts';
import { fileRead } from '../../src/documents/read.ts';
import type { SaveChange } from '../../src/save/body.ts';
import { planChanges } from '../../src/save/plan.ts';
import { saveContext } from '../helpers/save-context.ts';

const CMS_DIR = path.resolve(import.meta.dirname, '../..');
const RENDERER_DIR = path.resolve(CMS_DIR, '../preview-render-server');
const ASTRO_BIN = path.join(
  path.dirname(
    createRequire(path.join(RENDERER_DIR, 'package.json')).resolve(
      'astro/package.json',
    ),
  ),
  'bin/astro.mjs',
);
// Astro goes to its background mode when it sees an AI agent; children get the markers cleared.
const AGENT_VARS = [
  'AI_AGENT',
  'CLAUDECODE',
  'CLAUDE_CODE_ENTRYPOINT',
  'CLAUDE_CODE_CHILD_SESSION',
  'CLAUDE_AGENT_SDK_VERSION',
];
const YAML = 'title: Old\ndate: 2025-04-04 # first day\n';
const MARKDOWN = '---\ntitle: Old\ndate: 2025-04-04\n---\nText\n';
const SITE: Readonly<Record<string, string>> = {
  'astro.config.mjs': 'export default {};\n',
  'site.config.ts': "export default { root: '.', regions: {} };\n",
  'tsconfig.json': '{ "extends": "astro/tsconfigs/base" }\n',
  'src/content.config.ts': `import { defineCollection } from 'astro:content';
import { glob } from 'astro/loaders';
import { z } from 'astro/zod';

const schema = z.object({
  title: z.string(),
  date: z.date(),
  visits: z.array(z.object({ on: z.date() })).optional(),
});
const talks = defineCollection({
  loader: glob({ pattern: '**/*.yaml', base: 'src/content/talks' }),
  schema,
});
const walks = defineCollection({
  loader: glob({ pattern: '**/*.md', base: 'src/content/walks' }),
  schema,
});

export const collections = { talks, walks };
`,
  'src/pages/dates.json.ts': `import { getCollection } from 'astro:content';

export async function GET() {
  const all = [...(await getCollection('talks')), ...(await getCollection('walks'))];
  return Response.json(
    Object.fromEntries(all.map((entry) => [entry.collection + '/' + entry.id, entry.data])),
  );
}
`,
  'src/content/talks/touched.yaml': YAML,
  'src/content/talks/moved.yaml': YAML,
  'src/content/walks/touched.md': MARKDOWN,
  'src/content/walks/moved.md': MARKDOWN,
};

let work: string;
let site: string;
let bundle: Bundle;

/** Runs a Node program in the site's folder, and gives its exit code and all it printed. */
function runNode(args: readonly string[], cwd = site) {
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    ASTRO_TELEMETRY_DISABLED: '1',
  };
  for (const agent of AGENT_VARS) delete env[agent];
  const { status, stdout, stderr } = spawnSync(process.execPath, args, {
    cwd,
    env,
    encoding: 'utf8',
    timeout: 240_000,
  });
  return { status, output: `${stdout}\n${stderr}` };
}

/** The build of the preview, which is also the build of a publish's build check. */
function previewBuild(out: string) {
  return runNode(
    [
      'src/build.ts',
      path.join(site, 'site.config.ts'),
      '--out',
      out,
      '--bundle-id',
      path.basename(out),
    ],
    RENDERER_DIR,
  );
}

function textOf(file: string): string {
  return fs.readFileSync(path.join(site, file), 'utf8');
}

/** The value of a document as the editor holds it: what the API answers, through JSON. */
function editorValue(key: string): Record<string, unknown> {
  const { file, format } = bundle.documents.get(key) ?? {};
  if (file === undefined || format === undefined)
    throw new Error(`no document ${key}`);
  const outcome = fileRead(
    fs.readFileSync(path.join(site, file)),
    format,
  ).parse();
  if (outcome === null || 'error' in outcome)
    throw new Error(`${key} cannot be read`);
  return JSON.parse(JSON.stringify(outcome.value)) as Record<string, unknown>;
}

/** Plans the changes as a save does, and writes the planned files. */
async function save(changes: readonly SaveChange[]): Promise<void> {
  const ctx = saveContext({
    siteFolder: site,
    bundle,
    documents: bundle.documents,
    changes,
  });
  expect(await planChanges(ctx)).toBeUndefined();
  for (const op of ctx.plan)
    if (op.op === 'write') fs.writeFileSync(path.join(site, op.path), op.text);
}

function changed(document: string, data: unknown): SaveChange {
  return { document, baseRevision: 'r', deleted: false, data };
}

function created(document: string, data: unknown): SaveChange {
  return { document, baseRevision: null, deleted: false, data };
}

beforeAll(async () => {
  fs.mkdirSync(path.join(CMS_DIR, '.build'), { recursive: true });
  work = fs.mkdtempSync(path.join(CMS_DIR, '.build', 'dates-e2e-'));
  site = path.join(work, 'site');
  for (const [file, text] of Object.entries(SITE)) {
    fs.mkdirSync(path.dirname(path.join(site, file)), { recursive: true });
    fs.writeFileSync(path.join(site, file), text);
  }
  const out = path.join(work, 'first');
  const build = previewBuild(out);
  if (build.status !== 0) throw new Error(build.output);
  const manifest = path.join(out, 'manifest');
  bundle = await readBundle(
    manifest,
    bundleJsonSchema.parse(
      JSON.parse(fs.readFileSync(path.join(manifest, 'bundle.json'), 'utf8')),
    ),
  );
});

afterAll(() => {
  fs.rmSync(work, { recursive: true, force: true });
});

describe('a site whose schema has a plain z.date()', () => {
  it('builds after a save of another field, of a date and of a new document', async () => {
    const day = '2025-05-05';
    const visits = [{ on: '2025-06-06T10:30:00.000Z' }];
    const walk = editorValue('walks/touched');
    const walkData = walk.data as Record<string, unknown>;
    expect(walkData.date).toBe('2025-04-04T00:00:00.000Z');
    await save([
      changed('talks/touched', {
        ...editorValue('talks/touched'),
        title: 'New',
      }),
      changed('walks/touched', {
        ...walk,
        data: { ...walkData, title: 'New' },
      }),
      changed('talks/moved', { title: 'Old', date: `${day}T00:00:00.000Z` }),
      changed('walks/moved', {
        data: { title: 'Old', date: `${day}T00:00:00.000Z` },
        body: 'Text\n',
      }),
      created('talks/new', { title: day, date: day, visits }),
      created('walks/new', {
        data: { title: day, date: day, visits },
        body: 'Text\n',
      }),
    ]);
    expect(textOf('src/content/talks/touched.yaml')).toBe(
      YAML.replace('Old', 'New'),
    );
    expect(textOf('src/content/walks/touched.md')).toBe(
      MARKDOWN.replace('Old', 'New'),
    );
    expect(textOf('src/content/talks/moved.yaml')).toBe(
      YAML.replace('2025-04-04', day),
    );
    expect(textOf('src/content/walks/moved.md')).toBe(
      MARKDOWN.replace('2025-04-04', day),
    );

    const build = runNode([ASTRO_BIN, 'build']);
    expect(build.status, build.output).toBe(0);
    const old = '2025-04-04T00:00:00.000Z';
    const next = `${day}T00:00:00.000Z`;
    expect(JSON.parse(textOf('dist/dates.json'))).toStrictEqual({
      'talks/touched': { title: 'New', date: old },
      'talks/moved': { title: 'Old', date: next },
      'talks/new': { title: day, date: next, visits },
      'walks/touched': { title: 'New', date: old },
      'walks/moved': { title: 'Old', date: next },
      'walks/new': { title: day, date: next, visits },
    });
  });

  it('does not build with the date as text, and neither does the build of the build check', () => {
    fs.writeFileSync(
      path.join(site, 'src/content/talks/touched.yaml'),
      'title: New\ndate: "2025-04-04T00:00:00.000Z"\n',
    );
    for (const build of [
      runNode([ASTRO_BIN, 'build']),
      previewBuild(path.join(work, 'text')),
    ]) {
      expect(build.status, build.output).toBe(1);
      expect(build.output).toContain('talks → touched');
    }
  });
});
