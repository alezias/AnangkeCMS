// Per-request state of the content overlay. It lives in
// AsyncLocalStorage, not in a global, so concurrent renders never see each
// other's drafts.
import { AsyncLocalStorage } from 'node:async_hooks';
import type { ImagePlaceholder } from 'preview-protocol';
import type { ProbeState } from './probe.ts';

/** What the editor or the CMS app knows about an image that the bundle
 *  doesn't contain: where it is, and its measures. */
export interface MediaEntry {
  url: string;
  width: number;
  height: number;
  format: string;
}

/** Image reference (a staging URL or a project path) to its entry. */
export type MediaMap = Record<string, MediaEntry>;

export interface OverlayContext {
  /** Document key to its raw value; `null` means the document is removed. JSON
   *  and YAML documents are the raw object, Markdown and MDX ones `{ data, body }`. */
  documents: Record<string, unknown>;
  media: MediaMap;
  /** What the render read, as `collection` (a whole collection),
   *  `collection/id` or `data:<path>`. */
  reads: Set<string>;
  /** Keys of the entries that exist and that the page asked for by name while it rendered. */
  named: Set<string>;
  /** Set while getStaticPaths runs: takes the names of the collections it reads whole. */
  pathReads?: Set<string>;
  /** Known gaps that applied to this render (`mdx-body`, `schema-refinement`, `image-placeholder`). */
  limits: Set<string>;
  /** Parsed drafts by document key, so one render parses each once. Only a render shows a placeholder for an empty or
   *  unresolved image; a save's check refuses it. */
  parsed: Map<string, unknown>;
  /** The probe render's token state, present only on a probe render. */
  probeState?: ProbeState;
  /** Set while a page's modules load: what module code reads may outlive the request. */
  loading?: true;
  /** Probed entries by document key, so a document read twice keeps its tokens. */
  probed: Map<string, unknown>;
  imagePlaceholders: boolean;
  /** The image placeholders of the render: the `src` each one received (`""` for an empty image), once per value. */
  placeholders: ImagePlaceholder[];
  /** Keys that exist although the build lacks them, and built keys that are gone: for `reference()` checks only. */
  unbuilt: { added: ReadonlySet<string>; removed: ReadonlySet<string> };
}

const storage = new AsyncLocalStorage<OverlayContext>();

export function createOverlayContext(
  input: {
    documents?: Record<string, unknown>;
    media?: MediaMap;
    probeState?: ProbeState;
    imagePlaceholders?: boolean;
    unbuilt?: { added: string[]; removed: string[] } | undefined;
  } = {},
): OverlayContext {
  return {
    documents: input.documents ?? {},
    media: input.media ?? {},
    reads: new Set(),
    named: new Set(),
    limits: new Set(),
    parsed: new Map(),
    ...(input.probeState === undefined ? {} : { probeState: input.probeState }),
    probed: new Map(),
    imagePlaceholders: input.imagePlaceholders ?? false,
    placeholders: [],
    unbuilt: {
      added: new Set(input.unbuilt?.added),
      removed: new Set(input.unbuilt?.removed),
    },
  };
}

/** Runs `fn` (and everything it awaits) with `context` as the current overlay. */
export function runWithOverlay<T>(context: OverlayContext, fn: () => T): T {
  return storage.run(context, fn);
}

/** Runs `load`, which imports site modules, within the current overlay. Module code runs once per process, and a value it
 *  keeps is there for every later render, so the overlay says that a load is in progress. */
export function runModuleLoad<T>(load: () => T): T {
  const context = currentOverlay();
  return context === undefined
    ? load()
    : storage.run({ ...context, loading: true }, load);
}

/** Runs a page's getStaticPaths within the current overlay, keeping its reads apart from the render's: `pathReads` takes
 *  the collections it reads whole, and what it asks for by name is not a read of the page. */
export function runStaticPaths<T>(pathReads: Set<string>, paths: () => T): T {
  const context = currentOverlay();
  return context === undefined
    ? paths()
    : storage.run({ ...context, pathReads }, paths);
}

/** The overlay of the render in progress; undefined outside a preview render. */
export function currentOverlay(): OverlayContext | undefined {
  return storage.getStore();
}

/** True if the document has an entry in the overlay (also when it is `null`). */
export function hasDocument(context: OverlayContext, key: string): boolean {
  return Object.hasOwn(context.documents, key);
}
