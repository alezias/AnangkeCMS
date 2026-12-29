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
  ['cms-editor-app', 4],
]);

/** Splits the plan by file. The longest file goes first, each to the part that then ends soonest. No file, no part.
 *  `fixed` asks for that many parts instead of as many as the estimated time needs. */
export function splitPlan(
  plan: Plan,
  bytesOf: (file: string) => number,
  fixed?: number,
): Part[] {
  const jobs = Object.entries(plan.groups)
    .flatMap(([group, files]) =>
      files.map((file) => ({
        group,
        file,
        seconds: (bytesOf(file) / 1024) * (RATES[group] ?? DEFAULT_RATE),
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
