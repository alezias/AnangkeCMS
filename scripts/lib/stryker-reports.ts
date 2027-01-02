// Reads the per-group Stryker reports and writes the verdict. Shared by
// scripts/stryker-changed.ts (plans, runs, judges) and scripts/stryker-summary.ts (judges a finished run).
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Mutant } from './stryker-cuts.ts';
import {
  isMutant,
  joinMutants,
  type PartResult,
  type Reported,
} from './stryker-join.ts';
import {
  fileOfEntry,
  type Part,
  parseParts,
  rangeOfEntry,
} from './stryker-parts.ts';
import { GROUP_NAMES, groupOf, type Plan } from './stryker-plan.ts';
import {
  countsByFile,
  FILE_FLOOR,
  judge,
  type Mode,
  type MutantCounts,
  OVERALL_FLOOR,
  parseWaivers,
  type Verdict,
  type Waiver,
} from './stryker-score.ts';

export const REPO_ROOT = fileURLToPath(new URL('../..', import.meta.url));
// Each group's run writes here: <REPORT_ROOT>/<group>/mutation/triage-<group>.json. plan.json sits beside them.
export const REPORT_ROOT = join(REPO_ROOT, 'reports', 'mutation-diff');
// The parts of a run that CI split into parallel jobs. Without the file the run was one job.
export const PARTS_FILE = join(REPORT_ROOT, 'parts.json');
// The mutants the plan counted for each file it divided.
export const DIVIDED_FILE = join(REPORT_ROOT, 'divided.json');
export const WAIVERS_FILE = join(REPO_ROOT, 'tooling', 'mutation-waivers.json');
const REPORT = /(?:^|\/)mutation\/triage-([a-z-]+)\.json$/;

// Every group report under root, found by its path (`<anything>/mutation/triage-<group>.json`).
export function findReports(
  root: string,
): Array<{ group: string; file: string }> {
  if (!existsSync(root)) return [];
  const found: Array<{ group: string; file: string }> = [];
  for (const relative of readdirSync(root, { recursive: true }).map(String)) {
    const match = REPORT.exec(relative.replaceAll('\\', '/'));
    if (match?.[1] !== undefined)
      found.push({ group: match[1], file: join(root, relative) });
  }
  return found.sort((a, b) => a.group.localeCompare(b.group));
}

/** A run that divided files over parts: the parts, and the mutants the plan counted for each of those files. */
export interface Divided {
  readonly parts: readonly Part[];
  readonly mutants: ReadonlyMap<string, readonly Mutant[]>;
}

// The mutants of one file in one report, or none when there is no report or the file is not in it.
function mutantsIn(report: string, file: string): Reported[] {
  if (!existsSync(report)) return [];
  const value: unknown = JSON.parse(readFileSync(report, 'utf8'));
  // Throws on any other shape than a report with statuses.
  countsByFile(value);
  const { files } = value as { files: Record<string, { mutants: unknown[] }> };
  const entry = Object.entries(files).find(
    ([name]) => name.replaceAll('\\', '/') === file,
  );
  return (entry?.[1].mutants ?? []).filter(
    (mutant): mutant is Reported => isMutant(mutant) && 'status' in mutant,
  );
}

// What each part that has lines of `file` left of it.
function partResults(
  root: string,
  file: string,
  parts: readonly Part[],
): PartResult[] {
  return parts.flatMap(({ id, groups }) =>
    Object.entries(groups).flatMap(([group, entries]) => {
      const ranges = entries
        .filter((entry) => fileOfEntry(entry) === file)
        .map(rangeOfEntry)
        .filter((range) => range !== undefined);
      if (ranges.length === 0) return [];
      const report = join(
        partFolder(root, id),
        group,
        'mutation',
        `triage-${group}.json`,
      );
      return [{ part: id, ranges, mutants: mutantsIn(report, file) }];
    }),
  );
}

// The counts of every file in every group report, and the groups that reported. A file is in one report, but one that is
// divided over parts is in the report of each, and is joined mutant by mutant.
export function loadCounts(
  root: string,
  divided?: Divided,
): {
  counts: Map<string, MutantCounts>;
  reported: Set<string>;
  failures: string[];
} {
  const counts = new Map<string, MutantCounts>();
  const reported = new Set<string>();
  const failures: string[] = [];
  const shared = dividedFiles(divided?.parts ?? []);
  const groupOfReport = new Map<string, string>();
  for (const { group, file } of findReports(root)) {
    reported.add(group);
    const report: unknown = JSON.parse(readFileSync(file, 'utf8'));
    for (const [name, tally] of countsByFile(report)) {
      const before = groupOfReport.get(name);
      if (before !== undefined && (before !== group || !shared.has(name)))
        throw new Error(`${name} is in two group reports`);
      groupOfReport.set(name, group);
      if (!shared.has(name)) counts.set(name, tally);
    }
  }
  for (const file of shared) {
    const planned = divided?.mutants.get(file);
    if (planned === undefined || planned.length === 0) {
      failures.push(`the plan has no mutants of ${file}, which it divided`);
      continue;
    }
    const joined = joinMutants(
      file,
      planned,
      partResults(root, file, divided?.parts ?? []),
    );
    counts.set(file, joined.counts);
    failures.push(...joined.failures);
  }
  return { counts, reported, failures };
}

/** The mutants of each divided file as the plan wrote them. Empty without the file. Throws on any other shape. */
export function readDivided(file: string): Map<string, Mutant[]> {
  if (!existsSync(file)) return new Map();
  const value: unknown = JSON.parse(readFileSync(file, 'utf8'));
  if (typeof value !== 'object' || value === null || Array.isArray(value))
    throw new Error(`${file} is not a list of mutants per file`);
  return new Map(
    Object.entries(value).map(([name, mutants]) => {
      if (!Array.isArray(mutants) || !mutants.every(isMutant))
        throw new Error(`${file}: ${name} has no list of mutants`);
      return [name, mutants];
    }),
  );
}

export function partFolder(root: string, id: number): string {
  return join(root, `part-${id}`);
}

/** The parts of a split run, or undefined when there is no parts file. */
export function readParts(file: string): Part[] | undefined {
  if (!existsSync(file)) return undefined;
  return parseParts(JSON.parse(readFileSync(file, 'utf8')));
}

/** The files that the parts have only ranges of. */
export function dividedFiles(parts: readonly Part[]): Set<string> {
  return new Set(
    parts
      .flatMap((part) => Object.values(part.groups).flat())
      .filter((entry) => rangeOfEntry(entry) !== undefined)
      .map(fileOfEntry),
  );
}

/** What the parts of a plan do not cover. Every planned file must be in them once: whole, or as ranges that follow each
 *  other from its first line to its last. */
export function coverageFailures(
  plan: Plan,
  parts: readonly Part[],
  linesOf: (file: string) => number,
): string[] {
  return Object.entries(plan.groups).flatMap(([group, files]) =>
    files.flatMap((file) => {
      const entries = parts
        .flatMap((part) => part.groups[group] ?? [])
        .filter((entry) => fileOfEntry(entry) === file);
      if (entries.length === 0) return [`${file} is in no part`];
      if (entries.length === 1 && entries[0] === file) return [];
      const ranges = entries
        .map((entry) => rangeOfEntry(entry))
        .filter((range) => range !== undefined)
        .sort((a, b) => a.from - b.from);
      const lines = linesOf(file);
      // Each range starts on the line after the one before it: no gap and no line twice.
      const follow = ranges.every(
        ({ from }, index) => from === (ranges[index - 1]?.to ?? 0) + 1,
      );
      if (
        follow &&
        ranges.length === entries.length &&
        ranges.at(-1)?.to === lines
      )
        return [];
      return [
        `${file} is not in the parts once and whole: they have ${entries.join(', ')} of its ${lines} lines`,
      ];
    }),
  );
}

/** What a split run left out: every group of every part needs its own report. Another part's report of the same group does
 *  not stand for it, and its files would otherwise read "no mutants". */
export function missingReports(root: string, parts: readonly Part[]): string[] {
  return parts.flatMap(({ id, groups }) =>
    Object.keys(groups)
      .filter(
        (group) =>
          !existsSync(
            join(
              partFolder(root, id),
              group,
              'mutation',
              `triage-${group}.json`,
            ),
          ),
      )
      .map(
        (group) =>
          `no Stryker report for group ${group} of part ${id}: the run did not finish`,
      ),
  );
}

/** The folder of one shard of a group in a full run. The shard's artifact has the same name, so the merge job finds the
 *  downloaded files at the same path. */
export function shardFolder(
  root: string,
  group: string,
  shard: number,
): string {
  return join(root, `mutation-${group}-${shard}`);
}

/** What the shards of one group left out or did twice. Every shard needs its own report, and the files the shards were
 *  given (each shard's plan.json) must be the files of the group, each in one shard. */
export function shardFailures(
  root: string,
  group: string,
  shards: number,
  files: readonly string[],
): string[] {
  const failures: string[] = [];
  const given = new Map<string, number>();
  for (let shard = 1; shard <= shards; shard += 1) {
    const folder = shardFolder(root, group, shard);
    if (!existsSync(join(folder, group, 'mutation', `triage-${group}.json`)))
      failures.push(
        `no Stryker report for group ${group} of shard ${shard}: the run did not finish`,
      );
    const plan = join(folder, 'plan.json');
    if (!existsSync(plan)) continue;
    for (const file of readPlan(plan).groups[group] ?? [])
      given.set(file, (given.get(file) ?? 0) + 1);
  }
  for (const file of files) {
    const times = given.get(file) ?? 0;
    if (times !== 1)
      failures.push(
        `${file} is in ${times} shards of group ${group}, not in 1`,
      );
  }
  for (const file of given.keys())
    if (!files.includes(file))
      failures.push(`${file} is in a shard but not in group ${group}`);
  return failures;
}

export function readWaivers(file: string): Waiver[] {
  if (!existsSync(file)) return [];
  return parseWaivers(JSON.parse(readFileSync(file, 'utf8')));
}

export function writePlan(
  root: string,
  plan: Plan & { base: string; mergeBase: string | undefined },
): string {
  mkdirSync(root, { recursive: true });
  const file = join(root, 'plan.json');
  writeFileSync(file, `${JSON.stringify(plan, null, 2)}\n`);
  return file;
}

// Reads the plan that stryker-changed wrote. Throws on any other shape.
export function readPlan(file: string): Plan {
  if (!existsSync(file))
    throw new Error(`${file} is missing: run scripts/stryker-changed.ts first`);
  const value: unknown = JSON.parse(readFileSync(file, 'utf8'));
  if (
    typeof value !== 'object' ||
    value === null ||
    !('groups' in value) ||
    !('dropped' in value)
  ) {
    throw new Error(`${file} is not a mutation plan`);
  }
  const { groups, dropped } = value;
  if (
    typeof groups !== 'object' ||
    groups === null ||
    !Array.isArray(dropped)
  ) {
    throw new Error(`${file} is not a mutation plan`);
  }
  const planned: Record<string, string[]> = {};
  for (const [name, files] of Object.entries(groups)) {
    if (!Array.isArray(files))
      throw new Error(`${file}: group ${name} has no file list`);
    const list: string[] = [];
    for (const item of files) {
      if (typeof item !== 'string')
        throw new Error(`${file}: group ${name} has a file that is not a path`);
      list.push(item);
    }
    planned[name] = list;
  }
  return { groups: planned, dropped: dropped.map(String) };
}

// Judges a finished run. diff: the planned groups and files must all report. full: every group must report.
export function judgeRun(options: {
  mode: Mode;
  root: string;
  plan: Plan | undefined;
  waivers: readonly Waiver[];
  // The parts of a split run and the mutants of the files they divide.
  divided?: Divided;
}): Verdict {
  const { counts, reported, failures } = loadCounts(
    options.root,
    options.divided,
  );
  const expected =
    options.mode === 'full'
      ? new Map(
          GROUP_NAMES.map((group) => [
            group,
            [...counts.keys()].filter((file) => groupOf(file) === group).sort(),
          ]),
        )
      : new Map(Object.entries(options.plan?.groups ?? {}));
  const verdict = judge({
    mode: options.mode,
    expected,
    reported,
    counts,
    waivers: options.waivers,
  });
  return { ...verdict, failures: [...failures, ...verdict.failures] };
}

function statusText(row: Verdict['rows'][number]): string {
  const label = {
    pass: 'pass',
    fail: 'FAIL',
    'under-80': 'under 80',
    'no-mutants': 'no mutants',
  }[row.status];
  return row.waived ? `${label} (waived)` : label;
}

function renderMarkdown(verdict: Verdict, mode: Mode): string {
  const title =
    mode === 'diff'
      ? 'Mutation testing: changed files'
      : 'Mutation testing: full run';
  const overall =
    verdict.overall === undefined
      ? 'no valid mutant'
      : `${verdict.overall.toFixed(2)}% (floor ${OVERALL_FLOOR})`;
  const lines = [
    `### ${title}`,
    '',
    `Overall: ${overall}. Per-file floor ${FILE_FLOOR}${mode === 'full' ? ' (listed only)' : ''}.`,
    '',
    '| File | Group | Score | Killed / valid | Floor | Status |',
    '| --- | --- | ---: | ---: | ---: | --- |',
  ];
  for (const row of verdict.rows) {
    const score = row.score === undefined ? '-' : row.score.toFixed(2);
    lines.push(
      `| ${row.file} | ${row.group} | ${score} | ${row.detected} / ${row.valid} | ${row.floor} | ${statusText(row)} |`,
    );
  }
  if (verdict.failures.length > 0) {
    lines.push(
      '',
      '**Failures**',
      ...verdict.failures.map((failure) => `- ${failure}`),
    );
  }
  return `${lines.join('\n')}\n`;
}

// Prints the table, writes summary.json beside the reports, and adds the table to the CI job summary.
export function publish(verdict: Verdict, mode: Mode, root: string): void {
  const markdown = renderMarkdown(verdict, mode);
  console.log(`\n${markdown}`);
  mkdirSync(root, { recursive: true });
  writeFileSync(
    join(root, 'summary.json'),
    `${JSON.stringify({ mode, ...verdict }, null, 2)}\n`,
  );
  const step = process.env.GITHUB_STEP_SUMMARY;
  if (step !== undefined && step !== '') appendFileSync(step, markdown);
}
