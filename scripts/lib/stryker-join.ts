// The verdict of a file that is divided over parts. Each part mutates the whole file and lists every mutant in its report,
// the ones it left to other parts too. The reports are joined mutant by mutant against the list the plan made.
import type { Mutant } from './stryker-cuts.ts';
import { DIVISION_REASON } from './stryker-part-ignorer.ts';
import type { MutantCounts } from './stryker-score.ts';

/** A mutant as a report has it. */
export interface Reported extends Mutant {
  readonly status: string;
  readonly statusReason?: string;
}

/** What one part left of a divided file: the lines it was given and the mutants in its report. */
export interface PartResult {
  readonly part: number;
  readonly ranges: readonly { readonly from: number; readonly to: number }[];
  readonly mutants: readonly Reported[];
}

function isPosition(value: unknown): boolean {
  return (
    typeof value === 'object' &&
    value !== null &&
    'line' in value &&
    typeof value.line === 'number' &&
    'column' in value &&
    typeof value.column === 'number'
  );
}

/** True for a value with what names a mutant. */
export function isMutant(value: unknown): value is Mutant {
  return (
    typeof value === 'object' &&
    value !== null &&
    'mutatorName' in value &&
    typeof value.mutatorName === 'string' &&
    'location' in value &&
    typeof value.location === 'object' &&
    value.location !== null &&
    'start' in value.location &&
    isPosition(value.location.start) &&
    'end' in value.location &&
    isPosition(value.location.end)
  );
}

// Mutator, place and replacement. Two mutants alike in all of them are told apart by their order.
function keysOf(mutants: readonly Mutant[]): string[] {
  const seen = new Map<string, number>();
  return mutants.map(({ mutatorName, replacement, location }) => {
    const key = JSON.stringify([
      mutatorName,
      location.start.line,
      location.start.column,
      location.end.line,
      location.end.column,
      replacement ?? '',
    ]);
    const before = seen.get(key) ?? 0;
    seen.set(key, before + 1);
    return `${key}${before}`;
  });
}

// How much a status says about a mutant: a part that detects it wins over one that does not.
function rank(status: string): number {
  if (status === 'Killed' || status === 'Timeout') return 2;
  return status === 'Survived' || status === 'NoCoverage' ? 1 : 0;
}

function isResult({ status, statusReason }: Reported): boolean {
  return (
    status !== 'Pending' &&
    !(status === 'Ignored' && statusReason === DIVISION_REASON)
  );
}

/** The counts of a divided file, over exactly the mutants the plan counted, and what is wrong with the parts: a planned
 *  mutant with no result anywhere, or a part that did not leave out what lies outside its lines. A mutant that only a part
 *  made is not counted: Stryker keeps the removal of a statement when the other mutants in it are left out, and the whole
 *  file has no such mutant. */
export function joinMutants(
  file: string,
  planned: readonly Mutant[],
  parts: readonly PartResult[],
): { counts: MutantCounts; failures: string[] } {
  const failures: string[] = [];
  const best = new Map<string, number>();
  const plannedKeys = keysOf(planned);
  const inPlan = new Set(plannedKeys);
  for (const { part, ranges, mutants } of parts) {
    const keys = keysOf(mutants);
    let outside = 0;
    for (const [index, mutant] of mutants.entries()) {
      const key = keys[index] ?? '';
      if (!inPlan.has(key) || !isResult(mutant)) continue;
      const { start, end } = mutant.location;
      if (
        mutant.status !== 'Ignored' &&
        ranges.every(({ from, to }) => end.line < from || start.line > to)
      )
        outside += 1;
      best.set(key, Math.max(best.get(key) ?? 0, rank(mutant.status)));
    }
    if (outside > 0)
      failures.push(
        `part ${part} ran ${outside} mutant(s) of ${file} outside its lines: its share was not applied`,
      );
  }
  const counts: MutantCounts = { detected: 0, valid: 0 };
  const missing: Mutant[] = [];
  for (const [index, mutant] of planned.entries()) {
    const found = best.get(plannedKeys[index] ?? '');
    if (found === undefined) missing.push(mutant);
    else if (found > 0) {
      counts.valid += 1;
      if (found === 2) counts.detected += 1;
    }
  }
  const [first] = missing;
  if (first !== undefined)
    failures.push(
      `${file}: ${missing.length} of its ${planned.length} mutants have no result in any part, such as ${first.mutatorName} on line ${first.location.start.line}`,
    );
  return { counts, failures };
}
