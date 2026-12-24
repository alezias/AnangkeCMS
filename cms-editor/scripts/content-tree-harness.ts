// A browser page for the content tree alone (the side panel's "All site content" tab): the component with a fixed fixture of 1,000
// documents in ten folders, bundled with rolldown into one classic script that mounts into `#host`, and the editor's own
// shell.css. The reads answer at once and are counted on `window.reads`, so the browser suite can time what the tree does
// with its rows, and check that it reads a collection only when it opens. The real editor mounts the same component
// (cms-editor/src/ui/content-tree.tsx) with the API's reads.
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { type OutputChunk, rolldown } from 'rolldown';

const COMPONENT = fileURLToPath(
  new URL('../src/ui/content-tree.tsx', import.meta.url),
);
const STRINGS = fileURLToPath(new URL('../src/strings/en.ts', import.meta.url));
const STYLESHEET = fileURLToPath(
  new URL('../src/ui/shell.css', import.meta.url),
);
const HARNESS = 'content-tree-harness';

// 997 documents in ten folders, and three with a state: one unsaved (its draft is dirty), one read-only, one that does not
// parse. The accented title is for the search that ignores accents.
const ENTRY = `
import { h, render } from 'preact';
import { ContentTree } from ${JSON.stringify(COMPONENT)};
import { en } from ${JSON.stringify(STRINGS)};

const FOLDERS = ['garden', 'kitchen', 'travel', 'studio', 'notes', 'archive', 'press', 'shop', 'lab', 'misc'];
const documents = [];
for (let n = 0; n < 997; n += 1) {
  documents.push({
    key: 'posts/' + FOLDERS[n % 10] + '/post-' + n,
    revision: 'r' + n,
    format: 'md',
    editable: true,
    buildTime: false,
    title: 'Post ' + n,
  });
}
documents.push(
  { key: 'posts/garden/abaco', revision: 'r1', format: 'md', editable: true, buildTime: false, title: 'Ábaco' },
  { key: 'posts/notes/locked', revision: 'r2', format: 'md', editable: false, buildTime: false, title: 'Locked' },
  { key: 'posts/notes/broken', revision: null, format: 'md', editable: true, buildTime: false, title: 'Broken', error: true },
);

window.reads = { schema: 0, lists: 0 };
window.opened = [];
const readSchema = async () => {
  window.reads.schema += 1;
  return { ok: true, body: { collections: [{ name: 'posts' }] } };
};
const listCollection = async (name) => {
  window.reads.lists += 1;
  return { ok: true, body: { documents: name === 'posts' ? documents : [] } };
};

// The tree is drawn with its tab hidden, as in the editor until the user chooses it; showTree() is that choice.
const draw = (active) =>
  render(
    h(ContentTree, {
      strings: en,
      active,
      readSchema,
      listCollection,
      dirty: ['posts/garden/abaco'],
      errored: [],
      onOpen: (key) => window.opened.push(key),
    }),
    document.getElementById('host'),
  );
window.showTree = () => draw(true);
draw(false);
`;

export interface ContentTreeHarness {
  /** The page's script: an IIFE with the component, its fixture and the mount. */
  readonly script: string;
  /** The editor's stylesheet, as the shell serves it. */
  readonly css: string;
}

/** The harness for one page: the bundled script and the real shell.css. */
export async function bundleContentTreeHarness(): Promise<ContentTreeHarness> {
  const bundle = await rolldown({
    input: HARNESS,
    platform: 'browser',
    logLevel: 'silent',
    plugins: [
      {
        name: 'content-tree-harness',
        resolveId(source, importer) {
          if (source === HARNESS) return HARNESS;
          // The entry's own imports resolve from the component's folder, where preact is installed.
          if (importer === HARNESS) return this.resolve(source, COMPONENT);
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
