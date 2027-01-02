// Judges a finished mutation run from its group reports. Usage, from the repo root:
//   node scripts/stryker-summary.ts          the changed set, against reports/mutation-diff/plan.json (and parts.json)
//   node scripts/stryker-summary.ts --full   every group of a full run; the overall floor blocks, and so does a shard of a
//                                            split group with no report, or a file of that group not in exactly one shard
// Writes reports/mutation-diff/summary.json and, in CI, the table to the job summary. Exits 1 on a failure.
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { lineCountOf } from './lib/stryker-cuts.ts';
import { SHARDS } from './lib/stryker-parts.ts';
import {
  coverageFailures,
  DIVIDED_FILE,
  judgeRun,
  missingReports,
  PARTS_FILE,
  publish,
  REPO_ROOT,
  REPORT_ROOT,
  readDivided,
  readParts,
  readPlan,
  readWaivers,
  shardFailures,
  WAIVERS_FILE,
} from './lib/stryker-reports.ts';
import { computePlan, parseOptions } from './stryker-changed.ts';

// Every split group against the files it has in this checkout.
function allShardFailures(): string[] {
  return [...SHARDS].flatMap(([group, shards]) => {
    const { groups } = computePlan(parseOptions(['--all', '--group', group]));
    return shardFailures(REPORT_ROOT, group, shards, groups[group] ?? []);
  });
}

export function main(args: readonly string[]): number {
  const full = args.includes('--full');
  const unknown = args.filter((arg) => arg !== '--full');
  if (unknown.length > 0)
    throw new Error(`unknown option: ${unknown.join(' ')}`);
  const mode = full ? 'full' : 'diff';
  const plan = full ? undefined : readPlan(join(REPORT_ROOT, 'plan.json'));
  const parts = full ? undefined : readParts(PARTS_FILE);
  const judged = judgeRun({
    mode,
    root: REPORT_ROOT,
    plan,
    waivers: readWaivers(WAIVERS_FILE),
    divided:
      parts === undefined
        ? undefined
        : { parts, mutants: readDivided(DIVIDED_FILE) },
  });
  let missing: string[];
  if (plan === undefined) missing = allShardFailures();
  else if (parts === undefined) missing = [];
  else
    missing = [
      ...coverageFailures(plan, parts, (file) =>
        lineCountOf(readFileSync(join(REPO_ROOT, file), 'utf8')),
      ),
      ...missingReports(REPORT_ROOT, parts),
    ];
  const verdict = {
    ...judged,
    failures: [...missing, ...judged.failures],
  };
  publish(verdict, mode, REPORT_ROOT);
  return verdict.failures.length > 0 ? 1 : 0;
}

if (
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
  try {
    process.exitCode = main(process.argv.slice(2));
  } catch (error) {
    console.error(
      `stryker-summary: ${error instanceof Error ? error.message : String(error)}`,
    );
    process.exitCode = 2;
  }
}
