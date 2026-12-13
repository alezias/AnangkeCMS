// A browser page for the tree view alone (3.11b): the component with a fixed sample, bundled with rolldown into one classic
// script that mounts into `#host`. The editor does not use the tree yet, so the keyboard test (cms-server/test/browser) needs
// this page to reach the component in Chromium.
import { fileURLToPath } from 'node:url';
import { type OutputChunk, rolldown } from 'rolldown';

const VIEW = fileURLToPath(
  new URL('../src/ui/tree/tree-view.tsx', import.meta.url),
);
const HARNESS = 'tree-harness';

// The selection is the page's, as in the editor: the page keeps the selected id and passes it back.
const ENTRY = `
import { h, render } from 'preact';
import { useState } from 'preact/hooks';
import { TreeView } from ${JSON.stringify(VIEW)};

const items = [
  { id: 'a', label: 'Alpha', children: [
    { id: 'a1', label: 'Apple' },
    { id: 'a2', label: 'Apricot', children: [{ id: 'a2x', label: 'Almond' }] },
  ] },
  { id: 'b', label: 'Bravo' },
  { id: 'c', label: 'Charlie', children: [{ id: 'c1', label: 'Cherry' }] },
];

function Harness() {
  const [selectedId, setSelectedId] = useState(undefined);
  return h(TreeView, { 'aria-label': 'Sample tree', items, selectedId, onSelect: setSelectedId });
}
render(h(Harness, null), document.getElementById('host'));
`;

/** The bundle of the page's script: an IIFE with the tree, its sample and the mount. */
export async function bundleTreeHarness(): Promise<string> {
  const bundle = await rolldown({
    input: HARNESS,
    platform: 'browser',
    logLevel: 'silent',
    plugins: [
      {
        name: 'tree-harness',
        resolveId(source, importer) {
          if (source === HARNESS) return HARNESS;
          // The entry's own imports resolve from the view's folder, where preact is installed.
          if (importer === HARNESS) return this.resolve(source, VIEW);
          return null;
        },
        load(id) {
          return id === HARNESS ? ENTRY : null;
        },
      },
    ],
  });
  try {
    const { output } = await bundle.generate({ format: 'iife' });
    const chunk = output.find(
      (item): item is OutputChunk => item.type === 'chunk',
    );
    if (chunk === undefined) throw new Error('rolldown produced no chunk');
    return chunk.code;
  } finally {
    await bundle.close();
  }
}
