// Size budget of the chunk that says what a click in the preview stands for. It loads when edit-clicks turns on. It must
// import nothing: a chunk with an import of its own makes the site's bundler add preload links to the page's <head>.
// Raise the budget on purpose, not to make a failing test pass.
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { rolldown } from 'rolldown';
import { expect, it } from 'vitest';

const BRIDGE = new URL('./bridge.ts', import.meta.url);
/** Informational: the gzipped size measured on the head that last changed the chunk. The assertion below checks the
 *  budget only, never this value. */
const MEASURED_GZIP_BYTES = 1972;
const BUDGET_GZIP_BYTES = 2050;

async function clickChunk(): Promise<{ code: Buffer; imports: string[] }> {
  const bundle = await rolldown({
    input: fileURLToPath(BRIDGE),
    platform: 'browser',
    logLevel: 'warn',
  });
  const { output } = await bundle.generate({ format: 'esm', minify: true });
  await bundle.close();
  const chunk = output.find(
    (item) => item.type === 'chunk' && item.fileName.startsWith('click-'),
  );
  if (chunk?.type !== 'chunk') throw new Error('the click chunk is missing');
  return {
    code: Buffer.from(chunk.code),
    imports: [...chunk.imports, ...chunk.dynamicImports],
  };
}

it(`click chunk imports nothing and stays under ${BUDGET_GZIP_BYTES} bytes gzipped (measured ${MEASURED_GZIP_BYTES})`, async () => {
  const { code, imports } = await clickChunk();
  const size = gzipSync(code).length;
  console.log(`click chunk: ${size} bytes gzipped`);
  expect(imports).toEqual([]);
  expect(
    size,
    `click chunk is ${size} bytes gzipped, budget ${BUDGET_GZIP_BYTES}`,
  ).toBeLessThanOrEqual(BUDGET_GZIP_BYTES);
}, 30_000);
