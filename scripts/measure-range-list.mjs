// The document list of a collection with many documents, for a range of sites. Not a gate: run it by hand.
// Makes a copy of cms-server's bundle fixture (documents, schema) and of its working copy under .cms/, adds `--posts=N`
// generated posts to the collection `blog`, then asks cms-server's own app for the list: GET /api/documents?collection=blog,
// which reads each document's file from the working copy. No server and no git: the app is built in this process.
// Prints the median time of `--runs=R` requests (after one untimed request) and how many documents the list holds.
//   node scripts/measure-range-list.mjs [--posts=N] [--runs=R]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CMS_DIR = path.join(ROOT, 'cms-server');
const FIXTURE_BUNDLE = path.join(CMS_DIR, 'test/fixtures/bundle');
const FIXTURE_SOURCE = path.join(CMS_DIR, 'test/fixtures/bundle-src/src');
const DEFAULT_POSTS = 1000;
const DEFAULT_RUNS = 10;
const REVISION = '0123456789abcdef';

function argsFromCommandLine(args) {
  const options = { posts: DEFAULT_POSTS, runs: DEFAULT_RUNS };
  for (const arg of args) {
    const match = /^--(posts|runs)=(\d+)$/.exec(arg);
    if (!match || Number(match[2]) < 1) {
      console.error(
        `Unknown argument "${arg}". Usage: node scripts/measure-range-list.mjs [--posts=N] [--runs=R] (both >= 1).`,
      );
      process.exit(2);
    }
    options[match[1]] = Number(match[2]);
  }
  return options;
}

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

const { posts: POSTS, runs: RUNS } = argsFromCommandLine(process.argv.slice(2));
const { createTestApp, fakeAppDeps } = await import(
  pathToFileURL(path.join(CMS_DIR, 'test/helpers/app-deps.ts')).href
);
const { createBundleStore } = await import(
  pathToFileURL(path.join(CMS_DIR, 'src/bundle/store.ts')).href
);
const { directoryBundleSource } = await import(
  pathToFileURL(path.join(CMS_DIR, 'src/bundle/source.ts')).href
);

// The copies sit in .cms/ (gitignored, cms-server's own folder for working copies and bundles).
const workRoot = path.join(ROOT, '.cms');
fs.mkdirSync(workRoot, { recursive: true });
const workDir = fs.mkdtempSync(path.join(workRoot, 'range-list-'));
const bundleDir = path.join(workDir, 'bundle');
const siteDir = path.join(workDir, 'site');

try {
  fs.cpSync(FIXTURE_BUNDLE, bundleDir, { recursive: true });
  fs.cpSync(FIXTURE_SOURCE, path.join(siteDir, 'src'), { recursive: true });

  const generatedDir = path.join(siteDir, 'src/content/blog/generated');
  fs.mkdirSync(generatedDir, { recursive: true });
  const records = JSON.parse(
    fs.readFileSync(path.join(bundleDir, 'documents.json'), 'utf8'),
  );
  const fixtureBlog = records.filter((record) =>
    record.key.startsWith('blog/'),
  ).length;
  for (let i = 1; i <= POSTS; i++) {
    const n = String(i).padStart(3, '0');
    const file = `src/content/blog/generated/post-${n}.md`;
    fs.writeFileSync(
      path.join(siteDir, file),
      `---\ntitle: "Generated post ${n}"\ndescription: "Generated for scale tests."\ndate: 2024-01-01\ndraft: false\n---\n\nBody of post ${n}.\n`,
    );
    records.push({
      key: `blog/generated/post-${n}`,
      file,
      format: 'md',
      buildTime: false,
      revision: REVISION,
    });
  }
  fs.writeFileSync(
    path.join(bundleDir, 'documents.json'),
    JSON.stringify(records),
  );

  const app = createTestApp({
    ...fakeAppDeps(),
    bundle: createBundleStore(directoryBundleSource(bundleDir)),
    workingCopy: siteDir,
  });
  const listOnce = async () => {
    const started = performance.now();
    const res = await app.request('/api/documents?collection=blog');
    const elapsed = performance.now() - started;
    if (res.status !== 200) throw new Error(`list answered ${res.status}`);
    const body = await res.json();
    return { ms: elapsed, documents: body.documents.length };
  };

  await listOnce(); // first request is untimed (cold reads, the bundle loads)
  const samples = [];
  let listed = 0;
  for (let i = 0; i < RUNS; i++) {
    const sample = await listOnce();
    samples.push(sample.ms);
    listed = sample.documents;
  }
  console.log(
    `collection blog: ${POSTS} generated posts + ${fixtureBlog} fixture documents, ${RUNS} requests after one untimed, ${process.platform}`,
  );
  console.log(
    `GET /api/documents?collection=blog: median ${median(samples).toFixed(1)} ms, ${listed} documents listed`,
  );
} finally {
  fs.rmSync(workDir, { recursive: true, force: true });
}
