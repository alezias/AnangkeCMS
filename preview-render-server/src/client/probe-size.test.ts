// Size budget of the bridge's lazy probe chunk. The chunk loads on the first edit-click page, so it is
// off the entry's budget, but it still travels to the browser. Raise the budget on purpose, not to make a
// failing test pass.
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { rolldown } from 'rolldown';
import { expect, it } from 'vitest';

const BRIDGE = new URL('./bridge.ts', import.meta.url);
// Raised from 16516 to the measured 16621 plus 300, for the clicks on embedded frames: the sheet that takes their pointer
// away and the question of what is on top at a point. Raised from 16921 to the measured 17381 plus 300, for the event
// that tells the site's scripts which field is being edited, and its wait.
const BUDGET_GZIP_BYTES = 17681;

async function bundledProbeChunk(): Promise<Buffer> {
  const bundle = await rolldown({
    input: fileURLToPath(BRIDGE),
    platform: 'browser',
    logLevel: 'warn',
  });
  const { output } = await bundle.generate({ format: 'esm', minify: true });
  await bundle.close();
  const chunk = output.find(
    (item) => item.type === 'chunk' && item.fileName.startsWith('probe-'),
  );
  if (chunk?.type !== 'chunk') throw new Error('the probe chunk is missing');
  return Buffer.from(chunk.code);
}

it(`probe chunk stays under ${BUDGET_GZIP_BYTES} bytes gzipped`, async () => {
  const size = gzipSync(await bundledProbeChunk()).length;
  console.log(`probe chunk: ${size} bytes gzipped`);
  expect(
    size,
    `probe chunk is ${size} bytes gzipped, budget ${BUDGET_GZIP_BYTES}`,
  ).toBeLessThanOrEqual(BUDGET_GZIP_BYTES);
}, 30_000);
