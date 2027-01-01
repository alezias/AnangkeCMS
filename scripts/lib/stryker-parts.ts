// Splits a mutation plan into parts that run as parallel CI jobs, and makes the key under which a finished run is reused.
// Pure: the caller reads the file sizes and git.
import { createHash } from 'node:crypto';
import type { Plan } from './stryker-plan.ts';

/** One parallel job: the groups it runs one after another, with their files. A large group can be in several parts. */
export interface Part {
  readonly id: number;
  readonly groups: Record<string, string[]>;
}

// Seconds of Stryker per KB of source, measured on the pull requests of 2026-12-23 and 2026-12-24. Only the balance of the
// parts depends on them, never a score. A group that is not listed counts as DEFAULT_RATE.
const RATES: Readonly<Record<string, number>> = {
  protocol: 1.5,
  'cms-contract': 1.5,
  contract: 2.5,
  renderer: 5,
  'cms-editor-app': 13,
  'cms-codecs': 18,
  'cms-server': 18,
  'cms-save': 20,
  'cms-documents': 22,
  'cms-git-ops': 30,
  'cms-git': 39,
};
const DEFAULT_RATE = 20;
// Each group of a part starts Stryker once: its export and first test run.
const GROUP_START_SECONDS = 30;
// A part aims at this much Stryker time. A single file is never split, so one large file can take longer.
const PART_SECONDS = 420;
// GitHub runs 20 jobs at once for the account, and a pull request already uses about 10.
export const MAX_PARTS = 6;
// Groups too slow for one job of mutation-full.yml, and the number of parallel shards each is split into there. The
// matrix of that workflow lists the same shards.
export const SHARDS: ReadonlyMap<string, number> = new Map([
  ['renderer', 2],
  ['cms-server', 3],
  ['cms-editor-app', 4],
]);
// Seconds of Stryker for one file of a split group in a full run, from the progress lines of the runs of 2026-12-31 and
// 2027-01-01 (Stryker tests the mutants one file after another). Size does not predict them: a small file that slow tests
// cover takes longer than a large one. Only the balance of the shards depends on them, never a score. A file that is not
// listed counts by size, at SHARD_RATES.
const FILE_SECONDS: ReadonlyMap<string, number> = new Map(
  Object.entries({
    'cms-editor/src/model/click-also.ts': 80,
    'cms-editor/src/model/click-to-edit.ts': 98,
    'cms-editor/src/model/document-actions.ts': 89,
    'cms-editor/src/model/document-session.ts': 401,
    'cms-editor/src/model/draft-store.ts': 252,
    'cms-editor/src/model/expand-state.ts': 84,
    'cms-editor/src/model/field-map.ts': 89,
    'cms-editor/src/model/field-text-match.ts': 398,
    'cms-editor/src/model/field-values.ts': 111,
    'cms-editor/src/model/form-text.ts': 151,
    'cms-editor/src/model/missing.ts': 171,
    'cms-editor/src/model/page-groups.ts': 180,
    'cms-editor/src/model/preview-copy.ts': 104,
    'cms-editor/src/model/row-title.ts': 129,
    'cms-editor/src/model/save-workflow.ts': 308,
    'cms-editor/src/model/staged-upload.ts': 65,
    'cms-editor/src/model/thumbnail.ts': 67,
    'cms-editor/src/preview/controller.ts': 151,
    'cms-editor/src/shell/shell.ts': 558,
    'cms-editor/src/strings/es.ts': 82,
    'cms-editor/src/strings/format.ts': 92,
    'cms-editor/src/ui/app.tsx': 1463,
    'cms-editor/src/ui/breadcrumbs.tsx': 137,
    'cms-editor/src/ui/content-tree.tsx': 292,
    'cms-editor/src/ui/document-delete.tsx': 94,
    'cms-editor/src/ui/document-form.tsx': 4023,
    'cms-editor/src/ui/document-heading.tsx': 69,
    'cms-editor/src/ui/drawers.tsx': 225,
    'cms-editor/src/ui/fields/field-frame.tsx': 64,
    'cms-editor/src/ui/fields/growing-area.tsx': 68,
    'cms-editor/src/ui/fields/image-picker.tsx': 88,
    'cms-editor/src/ui/fields/public-image-field.tsx': 62,
    'cms-editor/src/ui/fields/registry.ts': 67,
    'cms-editor/src/ui/fields/scalar-fields.tsx': 101,
    'cms-editor/src/ui/frame.tsx': 245,
    'cms-editor/src/ui/new-page-form.tsx': 118,
    'cms-editor/src/ui/page-picker.tsx': 127,
    'cms-editor/src/ui/reveal-target.ts': 132,
    'cms-editor/src/ui/tree/tree-view.tsx': 204,
    'cms-editor/src/ui/undo-button.tsx': 118,
    'cms-editor/src/ui/use-new-page.ts': 285,
    'cms-editor/src/ui/visibility-switch.tsx': 72,
    'cms-server/src/abilities.ts': 143,
    'cms-server/src/bundle/read.ts': 520,
    'cms-server/src/config/deployment.ts': 193,
    'cms-server/src/diagnostics/redact-text.ts': 65,
    'cms-server/src/diagnostics/remote.ts': 145,
    'cms-server/src/editor/dist.ts': 259,
    'cms-server/src/fs/atomic.ts': 279,
    'cms-server/src/fs/read-inside.ts': 881,
    'cms-server/src/http/app.ts': 1116,
    'cms-server/src/http/bundle-routes.ts': 359,
    'cms-server/src/http/changes-routes.ts': 301,
    'cms-server/src/http/document-page-routes.ts': 461,
    'cms-server/src/http/editor-routes.ts': 297,
    'cms-server/src/http/media.ts': 69,
    'cms-server/src/http/preview-proxy.ts': 128,
    'cms-server/src/http/public-file-routes.ts': 210,
    'cms-server/src/http/site-image-routes.ts': 143,
    'cms-server/src/media/measure.ts': 114,
    'cms-server/src/media/public-images.ts': 193,
    'cms-server/src/media/site-image.ts': 142,
    'cms-server/src/media/source-images.ts': 316,
    'cms-server/src/media/strip/avif.ts': 68,
    'cms-server/src/run.ts': 1118,
    'cms-server/src/server-lock.ts': 311,
    'cms-server/src/site/settings.ts': 131,
    'cms-server/src/sync/build-check.ts': 138,
    'cms-server/src/sync/poll.ts': 106,
    'cms-server/src/sync/publish.ts': 704,
    'cms-server/src/sync/sync.ts': 159,
    'preview-render-server/src/client/bridge.ts': 90,
    'preview-render-server/src/client/click.ts': 90,
    'preview-render-server/src/client/landing.ts': 68,
    'preview-render-server/src/client/locate.ts': 727,
    'preview-render-server/src/client/outline.ts': 441,
    'preview-render-server/src/client/page-evidence.ts': 119,
    'preview-render-server/src/client/page-hits.ts': 158,
    'preview-render-server/src/client/page-map.ts': 312,
    'preview-render-server/src/client/page-nodes.ts': 62,
    'preview-render-server/src/client/patch.ts': 132,
    'preview-render-server/src/client/probe.ts': 2464,
    'preview-render-server/src/overlay/probe.ts': 250,
    'preview-render-server/src/overlay/public-images.ts': 95,
    'preview-render-server/src/pool/pool.ts': 192,
    'preview-render-server/src/schema/ui-hints.ts': 309,
    'preview-render-server/src/site-astro.ts': 68,
    'preview-render-server/src/site-settings.ts': 84,
  }),
);
// Seconds per KB in a shard for a file with no measured time: less than in RATES, as the slow files are listed above.
const SHARD_RATES: Readonly<Record<string, number>> = {
  renderer: 3,
  'cms-server': 6,
  'cms-editor-app': 6,
};

// The estimated seconds of one file from its size.
function secondsBySize(
  group: string,
  bytes: number,
  rate = RATES[group] ?? DEFAULT_RATE,
): number {
  return (bytes / 1024) * rate;
}

/** Splits the plan by file. The longest file goes first, each to the part that then ends soonest. No file, no part.
 *  `fixed` asks for that many parts instead of as many as the estimated time needs. */
export function splitPlan(
  plan: Plan,
  bytesOf: (file: string) => number,
  fixed?: number,
  secondsOf = (group: string, file: string): number =>
    secondsBySize(group, bytesOf(file)),
): Part[] {
  const jobs = Object.entries(plan.groups)
    .flatMap(([group, files]) =>
      files.map((file) => ({
        group,
        file,
        seconds: secondsOf(group, file),
      })),
    )
    .sort((a, b) => b.seconds - a.seconds || (a.file < b.file ? -1 : 1));
  if (jobs.length === 0) return [];
  const total =
    jobs.reduce((sum, job) => sum + job.seconds, 0) +
    Object.keys(plan.groups).length * GROUP_START_SECONDS;
  const count = Math.min(
    fixed ?? Math.min(MAX_PARTS, Math.max(1, Math.ceil(total / PART_SECONDS))),
    jobs.length,
  );
  const bins = Array.from({ length: count }, () => ({
    seconds: 0,
    groups: new Map<string, string[]>(),
  }));
  for (const { group, file, seconds } of jobs) {
    const endOf = (bin: (typeof bins)[number]): number =>
      bin.seconds + seconds + (bin.groups.has(group) ? 0 : GROUP_START_SECONDS);
    const bin = bins.reduce((best, next) =>
      endOf(next) < endOf(best) ? next : best,
    );
    bin.seconds = endOf(bin);
    bin.groups.set(group, [...(bin.groups.get(group) ?? []), file].sort());
  }
  return bins
    .filter((bin) => bin.groups.size > 0)
    .map((bin, index) => ({
      id: index + 1,
      groups: Object.fromEntries(bin.groups),
    }));
}

/** The shards of a split group in a full run, balanced by the measured time of each file where there is one. */
export function splitShards(
  plan: Plan,
  group: string,
  bytesOf: (file: string) => number,
): Part[] {
  return splitPlan(
    plan,
    bytesOf,
    SHARDS.get(group),
    (name, file) =>
      FILE_SECONDS.get(file) ??
      secondsBySize(name, bytesOf(file), SHARD_RATES[name]),
  );
}

/** Reads the value of a parts file. Throws on any other shape. */
export function parseParts(value: unknown): Part[] {
  if (!Array.isArray(value)) throw new Error('not a list of mutation parts');
  return value.map((item: unknown) => {
    if (
      typeof item !== 'object' ||
      item === null ||
      !('id' in item) ||
      typeof item.id !== 'number' ||
      !('groups' in item) ||
      typeof item.groups !== 'object' ||
      item.groups === null
    )
      throw new Error('not a mutation part');
    const groups: Record<string, string[]> = {};
    for (const [name, files] of Object.entries(item.groups)) {
      if (!Array.isArray(files))
        throw new Error(`part ${item.id}: group ${name} has no file list`);
      groups[name] = files.map(String);
    }
    return { id: item.id, groups };
  });
}

/** A file of `keyFiles`, or a file or folder every run depends on, with its git object (`deleted` when it is gone). */
export interface KeyEntry {
  readonly path: string;
  readonly object: string;
}

/** True for documentation, which cannot change a mutation score: `docs/`, `internal/`, and the Markdown files at the root
 *  of the repository or of a package. Any deeper Markdown file can be content that a test reads. */
export function isDocs(path: string): boolean {
  return (
    /^(?:docs|internal)\//.test(path) || /^(?:[^/]+\/)?[^/]+\.md$/.test(path)
  );
}

/** The files a run depends on besides the tools: the change, every file it mutates (a change of a test alone mutates a
 *  source that is not in the change), and the test next to each. */
export function keyFiles(
  changed: readonly string[],
  mutated: readonly string[],
): string[] {
  const tests = mutated.map((file) => file.replace(/\.(tsx?)$/, '.test.$1'));
  return [...new Set([...changed, ...mutated, ...tests])];
}

/** The key of a run: the same files (`keyFiles`) on the same tools have the same key, also after `main` was merged in
 *  without touching one of them. A change of documentation alone keeps the key. */
export function reuseKey(
  files: readonly KeyEntry[],
  tools: readonly KeyEntry[],
): string {
  const lines = (entries: readonly KeyEntry[]): string[] =>
    entries.map(({ path, object }) => `${object} ${path}`).sort();
  return createHash('sha256')
    .update(
      JSON.stringify([
        lines(files.filter(({ path }) => !isDocs(path))),
        lines(tools),
      ]),
    )
    .digest('hex');
}
