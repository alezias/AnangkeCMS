// A browser page for the tree view alone (3.11b): the component with a fixed sample, bundled with rolldown into one classic
// script that mounts into `#host`, and the editor's own shell.css. The editor does not use the tree yet, so the keyboard test
// (cms-server/test/browser) needs this page to reach the component in Chromium.
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { type OutputChunk, rolldown } from 'rolldown';

const VIEW = fileURLToPath(
  new URL('../src/ui/tree/tree-view.tsx', import.meta.url),
);
const STYLESHEET = fileURLToPath(
  new URL('../src/ui/shell.css', import.meta.url),
);
const HARNESS = 'tree-harness';

// The page keeps the selection and the expansion, as the editor does: the tree reports them and the page passes them back.
// The second row starts selected, so the tree is entered there. F2, pressed anywhere on the page, collapses the tree
// from outside it (a controlled update while the focus may be inside the tree).
const ENTRY = `
import { h, render } from 'preact';
import { useEffect, useState } from 'preact/hooks';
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
  const [selectedId, setSelectedId] = useState('b');
  const [expanded, setExpanded] = useState(new Set());
  useEffect(() => {
    const collapseAll = (event) => {
      if (event.key === 'F2') setExpanded(new Set());
    };
    document.addEventListener('keydown', collapseAll);
    return () => document.removeEventListener('keydown', collapseAll);
  }, []);
  return h(TreeView, {
    'aria-label': 'Sample tree',
    items,
    selectedId,
    onSelect: setSelectedId,
    expanded,
    onExpandedChange: setExpanded,
  });
}
render(h(Harness, null), document.getElementById('host'));
`;

export interface TreeHarness {
  /** The page's script: an IIFE with the tree, its sample and the mount. */
  readonly script: string;
  /** The editor's stylesheet, as the shell serves it. */
  readonly css: string;
}

/** The harness for one page: the bundled script and the real shell.css. */
export async function bundleTreeHarness(): Promise<TreeHarness> {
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
    return { script: chunk.code, css: await readFile(STYLESHEET, 'utf8') };
  } finally {
    await bundle.close();
  }
}
