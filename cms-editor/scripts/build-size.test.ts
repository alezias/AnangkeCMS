// Size budget of the editor. The browser downloads the editor from cms-server on every visit, so its weight is paid on
// each open. The test builds the editor fresh, with the options of `npm run build -w cms-editor`, into a temporary
// folder. It never reads dist/ or the build cache, so it cannot pass on a stale build. It sums the gzipped size of every
// JS and CSS file the build wrote (the entry, the lazy chunks and the stylesheet) into one total: each file is part of
// the same download, and one number keeps the budget record and the failure message simple.
// Each raise of the budget is asked first, and recorded with its reason in docs/development/quality-tooling.md; it is
// raised on purpose, in the pull request that needs it, not to make a failing test pass.
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { expect, it } from 'vitest';
import { buildEditor } from './build.ts';

/** Informational: the gzipped size of the editor build on the head that last changed it, when the budget was set.
 *  The assertion below checks the budget only, never this value. */
const MEASURED_GZIP_BYTES = 121282;
const BUDGET_GZIP_BYTES = 121582;

/** Builds the editor into a new folder and returns the summed gzipped size of its JS and CSS files. */
async function gzippedEditorBytes(): Promise<number> {
  const dir = await mkdtemp(join(tmpdir(), 'editor-build-size-'));
  try {
    await buildEditor(dir);
    const names = (await readdir(dir)).filter((name) =>
      /\.(js|css)$/.test(name),
    );
    if (!names.some((name) => name.endsWith('.js')))
      throw new Error(
        `the editor build wrote no JavaScript: ${names.join(', ')}`,
      );
    let total = 0;
    for (const name of names) {
      total += gzipSync(await readFile(join(dir, name))).length;
    }
    return total;
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

it(`editor build stays under ${BUDGET_GZIP_BYTES} bytes gzipped (measured ${MEASURED_GZIP_BYTES})`, async () => {
  const size = await gzippedEditorBytes();
  console.log(`editor: ${size} bytes gzipped`);
  expect(
    size,
    `editor build is ${size} bytes gzipped, budget ${BUDGET_GZIP_BYTES}. The budget is raised only after asking, on purpose, in the pull request that needs the growth, with its reason recorded in docs/development/quality-tooling.md; do not raise it just to pass this test.`,
  ).toBeLessThanOrEqual(BUDGET_GZIP_BYTES);
}, 60_000);
