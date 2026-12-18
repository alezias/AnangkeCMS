// End-to-end: what the built server loads for /__preview/config, and when the site's astro.config is loaded. The node
// answers the config route before a render worker is ready, so its module graph must not hold the site's astro.config
// (with AstroWind that config pulls in about 1,400 modules). The walk follows the static imports of the built chunks; a
// dynamic import is loaded only when its code runs, so it is not followed.
import fs from 'node:fs';
import path from 'node:path';
import { init, parse } from 'es-module-lexer';
import { describe, expect, inject, it } from 'vitest';

const CHUNKS = path.join(inject('buildDir'), 'sample-site', 'server', 'chunks');
// A string only the sample site's astro.config holds: the name of its fixture-pages integration.
const CONFIG_MARKER = '"sample-site-fixtures"';

/** The one built chunk whose name starts with `prefix`. */
function chunk(prefix: string): string {
  const names = fs
    .readdirSync(CHUNKS)
    .filter((name) => name.startsWith(prefix) && name.endsWith('.mjs'));
  expect(names).toHaveLength(1);
  return path.join(CHUNKS, names[0]!);
}

/** Every chunk file that `entry` loads through static imports, `entry` included. */
function staticGraph(entry: string): Set<string> {
  const seen = new Set<string>();
  const queue = [entry];
  while (queue.length > 0) {
    const file = queue.pop()!;
    if (seen.has(file)) continue;
    seen.add(file);
    const [imports] = parse(fs.readFileSync(file, 'utf8'));
    for (const record of imports) {
      // `import x from` and `export * from`; a dynamic import or import.meta has another type.
      if (record.type !== 'static' && record.type !== 'reexport-star') continue;
      if (record.specifier.startsWith('.'))
        queue.push(path.resolve(path.dirname(file), record.specifier));
    }
  }
  return seen;
}

// The keys of the pages map that only virtual:preview-site holds ("/src/pages/index.astro"). The bundler may merge that
// module into another chunk, so it is found by what it holds, not by its chunk name.
const PAGES_MARKER = '"/src/pages/';

/** The files of `files` whose text holds `marker`. */
const holds = (files: Set<string>, marker: string) =>
  [...files].filter((file) => fs.readFileSync(file, 'utf8').includes(marker));

describe('the module graph of the built preview routes', () => {
  it('the config route loads neither the site astro.config nor virtual:preview-site', async () => {
    await init;
    const graph = staticGraph(chunk('preview-config-route_'));
    expect(holds(graph, CONFIG_MARKER)).toEqual([]);
    expect(holds(graph, PAGES_MARKER)).toEqual([]);
  });

  it('the render route does load virtual:preview-site (the control for the check above)', async () => {
    await init;
    expect(
      holds(staticGraph(chunk('render-route_')), PAGES_MARKER).length,
    ).toBeGreaterThan(0);
  });

  it.each(['render-route_', 'validate-route_', 'warmup-route_'])(
    '%s does not load the site astro.config when it loads',
    async (prefix) => {
      await init;
      expect(holds(staticGraph(chunk(prefix)), CONFIG_MARKER)).toEqual([]);
    },
  );

  it('only the Markdown module loads the astro.config (the control: the walk finds it where it is)', async () => {
    await init;
    expect(
      holds(staticGraph(chunk('_virtual_preview-markdown_')), CONFIG_MARKER)
        .length,
    ).toBeGreaterThan(0);
  });
});
