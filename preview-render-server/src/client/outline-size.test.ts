// Size budget of the chunk that draws the outline in the page. It loads on the first highlight that draws it, or the
// first render with an added item to mark.
// Raise the budget on purpose, not to make a failing test pass.
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { rolldown } from 'rolldown';
import { expect, it } from 'vitest';

const BRIDGE = new URL('./bridge.ts', import.meta.url);
const BUDGET_GZIP_BYTES = 3553;

async function bundledOutlineChunk(): Promise<Buffer> {
  const bundle = await rolldown({
    input: fileURLToPath(BRIDGE),
    platform: 'browser',
    logLevel: 'warn',
  });
  const { output } = await bundle.generate({ format: 'esm', minify: true });
  await bundle.close();
  const chunk = output.find(
    (item) => item.type === 'chunk' && item.fileName.startsWith('outline-'),
  );
  if (chunk?.type !== 'chunk') throw new Error('the outline chunk is missing');
  return Buffer.from(chunk.code);
}

it(`outline chunk stays under ${BUDGET_GZIP_BYTES} bytes gzipped`, async () => {
  const size = gzipSync(await bundledOutlineChunk()).length;
  console.log(`outline chunk: ${size} bytes gzipped`);
  expect(
    size,
    `outline chunk is ${size} bytes gzipped, budget ${BUDGET_GZIP_BYTES}`,
  ).toBeLessThanOrEqual(BUDGET_GZIP_BYTES);
}, 30_000);
