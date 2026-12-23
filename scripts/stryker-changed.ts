// Plans and runs Stryker on the source files a branch changed. Usage, from the repo root:
//   node scripts/stryker-changed.ts [--base <ref>]               the plan only: groups and files, no Stryker
//   node scripts/stryker-changed.ts --run [--base <ref>]         runs each group, then judges the changed set (blocking)
//   node scripts/stryker-changed.ts --all --run                  every source file, run and judged as a full run
//   node scripts/stryker-changed.ts --all --group <name> --run   one shard of the nightly run (no judgement)
// --base defaults to origin/main. The changed set is the diff from the merge base to HEAD, so commit first:
// stryker-run.mjs refuses a dirty tree. Each group runs through stryker-run.mjs, never `npx stryker run`.
import { spawnSync } from 'node:child_process';
import {
  appendFileSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  GROUP_NAMES,
  type Plan,
  planChanges,
  planFiles,
} from './lib/stryker-plan.ts';
import {
  judgeRun,
  publish,
  REPO_ROOT,
  REPORT_ROOT,
  readWaivers,
  WAIVERS_FILE,
  writePlan,
} from './lib/stryker-reports.ts';
import { type GroupTiming, renderTimings } from './lib/stryker-timing.ts';

const STRYKER_RUN = fileURLToPath(
  new URL('./stryker-run.mjs', import.meta.url),
);

interface Options {
  base: string;
  run: boolean;
  all: boolean;
  group: string | undefined;
}

export function parseOptions(args: readonly string[]): Options {
  const options: Options = {
    base: 'origin/main',
    run: false,
    all: false,
    group: undefined,
  };
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (arg === '--run') options.run = true;
    else if (arg === '--all') options.all = true;
    else if (arg === '--base' || arg === '--group') {
      const value = args[i + 1];
      if (value === undefined) throw new Error(`${arg} needs a value`);
      if (arg === '--base') options.base = value;
      else options.group = value;
      i += 1;
    } else throw new Error(`unknown option: ${arg ?? ''}`);
  }
  if (options.group !== undefined) {
    if (!options.all)
      throw new Error(
        '--group needs --all (a shard covers every file of its group)',
      );
    if (!GROUP_NAMES.includes(options.group)) {
      throw new Error(`--group must be one of ${GROUP_NAMES.join(', ')}`);
    }
  }
  return options;
}

function gitLines(args: string[]): string[] {
  const result = spawnSync('git', args, {
    cwd: REPO_ROOT,
    encoding: 'utf8',
    windowsHide: true,
  });
  if (result.status !== 0)
    throw new Error(`git ${args.join(' ')} failed: ${result.stderr.trim()}`);
  return result.stdout
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '');
}

function mutateList(): string[] {
  const config: unknown = JSON.parse(
    readFileSync(
      join(REPO_ROOT, 'tooling', 'stryker', 'stryker.config.json'),
      'utf8',
    ),
  );
  if (
    typeof config !== 'object' ||
    config === null ||
    !('mutate' in config) ||
    !Array.isArray(config.mutate)
  ) {
    throw new Error('tooling/stryker/stryker.config.json has no mutate list');
  }
  return config.mutate.map(String);
}

// A plan with the base and merge base it was made from: what the plan file records.
type Planned = Plan & { base: string; mergeBase: string | undefined };

// The plan for the options, read from git: the groups to run and the merge base they were made from. Prints nothing.
function computePlan(options: Options): Planned {
  let mergeBase: string | undefined;
  let changed: string[];
  if (options.all) {
    changed = gitLines(['ls-files', '--', '*.ts', '*.tsx']);
  } else {
    const found = spawnSync(
      'git',
      ['rev-parse', '--verify', '--quiet', options.base],
      { cwd: REPO_ROOT },
    );
    if (found.status !== 0)
      throw new Error(
        `${options.base} not found; run git fetch origin main first`,
      );
    mergeBase = gitLines(['merge-base', options.base, 'HEAD'])[0];
    if (mergeBase === undefined)
      throw new Error(`no merge base of ${options.base} and HEAD`);
    changed = gitLines([
      'diff',
      '--name-only',
      '--diff-filter=ACMR',
      mergeBase,
      'HEAD',
    ]);
  }
  const full = planFiles(changed, mutateList());
  const selected: Plan =
    options.group === undefined
      ? full
      : {
          groups: full.groups[options.group]
            ? { [options.group]: full.groups[options.group] }
            : {},
          dropped: full.dropped,
        };
  return { ...selected, base: options.base, mergeBase };
}

// One line per group: its name, its file count and its files.
function printGroups(planned: Plan): void {
  for (const [group, files] of Object.entries(planned.groups)) {
    console.log(`  ${group} (${files.length}): ${files.join(', ')}`);
  }
}

// Plans and prints the plan: one line per group, and the dropped files.
function plan(options: Options): Planned {
  const planned = computePlan(options);
  const scope = options.all
    ? 'every source file'
    : `changed files since ${options.base}`;
  console.log(
    `stryker-changed: ${scope}, ${Object.values(planned.groups).flat().length} to mutate`,
  );
  printGroups(planned);
  if (planned.dropped.length > 0)
    console.log(`  not mutated: ${planned.dropped.length} file(s)`);
  return planned;
}

function clean(options: Options): void {
  // A shard clears only its own group; a full or diff run clears every report.
  rmSync(
    options.group === undefined
      ? REPORT_ROOT
      : join(REPORT_ROOT, options.group),
    {
      recursive: true,
      force: true,
    },
  );
}

// The exit code of stryker-run.mjs when the main checkout changed while it ran (a pull, a checkout, an install).
const CHECKOUT_CHANGED_EXIT = 75;

// Runs one group through stryker-run.mjs. Returns its exit status, or null when a signal stopped it.
function runStrykerGroup(
  group: string,
  files: readonly string[],
  out: string,
): number | null {
  const result = spawnSync(
    process.execPath,
    [
      STRYKER_RUN,
      `tooling/stryker/stryker.${group}.config.mjs`,
      '--mutate',
      files.join(','),
    ],
    {
      cwd: REPO_ROOT,
      stdio: 'inherit',
      windowsHide: true,
      env: { ...process.env, AVC_STRYKER_OUT: out },
    },
  );
  return result.status;
}

export interface RunContext {
  // The report folder: <root>/<group>/ for each group, and <root>/plan.json beside them.
  root: string;
  // Clears the reports that a pass of the groups writes.
  clear: () => void;
  // Makes the plan again, after the main checkout changed.
  replan: () => Planned;
}

interface Job {
  group: string;
  files: string[];
  // When the group first started. Kept across a retry, so the group's time covers both attempts.
  started?: number;
}

// Runs the groups of the plan one after another. Each group's time goes to `timings` and to <group>/timing.json.
// When a group exits 75 (the main checkout changed), the plan is made again:
// - the same plan runs that group once more;
// - a changed plan clears the reports and runs the new plan from the start, so every report covers one plan.
//   A group that already ran runs again, a group the new plan no longer has is not run, and a new group runs;
// - a second 75 stops the run and says what changed. Any other failure stops the run, with no retry.
export function runGroups(
  first: Planned,
  context: RunContext,
  run: (
    group: string,
    files: readonly string[],
    out: string,
  ) => number | null = runStrykerGroup,
): { code: number; plan: Planned; timings: GroupTiming[] } {
  let current = first;
  let retried = false;
  let timings: GroupTiming[] = [];
  let queue: Job[] = [];
  const begin = (planned: Planned): void => {
    current = planned;
    context.clear();
    writePlan(context.root, planned);
    timings = [];
    queue = Object.entries(planned.groups).map(([group, files]) => ({
      group,
      files,
    }));
  };
  begin(first);
  for (let job = queue.shift(); job !== undefined; job = queue.shift()) {
    const started = job.started ?? Date.now();
    job.started = started;
    console.log(
      `\nstryker-changed: group ${job.group}, ${job.files.length} file(s)`,
    );
    const out = join(context.root, job.group);
    const status = run(job.group, job.files, out);
    if (status === CHECKOUT_CHANGED_EXIT) {
      const replanned = context.replan();
      const changes = planChanges(current, replanned);
      if (retried) {
        const detail =
          changes.length === 0
            ? 'the plan is the same'
            : `the plan changed: ${changes.join('; ')}`;
        console.error(
          `stryker-changed: the main checkout changed a second time, during group ${job.group}; the run stops (${detail})`,
        );
        return { code: CHECKOUT_CHANGED_EXIT, plan: current, timings };
      }
      retried = true;
      console.log(
        `stryker-changed: the main checkout changed during group ${job.group}; the plan is made again`,
      );
      if (changes.length === 0) {
        console.log(
          `stryker-changed: the plan is the same, so group ${job.group} runs once more`,
        );
        writePlan(context.root, replanned);
        current = replanned;
        queue.unshift(job);
      } else {
        console.log('stryker-changed: plan before the change:');
        printGroups(current);
        console.log('stryker-changed: plan after the change:');
        printGroups(replanned);
        console.log(`stryker-changed: changes: ${changes.join('; ')}`);
        console.log(
          'stryker-changed: the new plan runs from the start, and the earlier reports are cleared',
        );
        begin(replanned);
      }
      continue;
    }
    const timing = {
      group: job.group,
      files: job.files.length,
      seconds: (Date.now() - started) / 1000,
    };
    timings.push(timing);
    mkdirSync(out, { recursive: true });
    writeFileSync(join(out, 'timing.json'), `${JSON.stringify(timing)}\n`);
    if (status !== 0) {
      console.error(
        `stryker-changed: group ${job.group} failed (exit ${status ?? 'signal'})`,
      );
      return { code: status ?? 1, plan: current, timings };
    }
  }
  return { code: 0, plan: current, timings };
}

// Prints the time per group and adds it to the CI job summary.
function publishTimings(timings: readonly GroupTiming[]): void {
  const markdown = renderTimings(timings);
  if (markdown === '') return;
  console.log(`\n${markdown}`);
  const step = process.env.GITHUB_STEP_SUMMARY;
  if (step !== undefined && step !== '') appendFileSync(step, markdown);
}

function main(args: readonly string[]): number {
  const options = parseOptions(args);
  const first = plan(options);
  if (!options.run) return 0;
  const run = runGroups(first, {
    root: REPORT_ROOT,
    clear: () => clean(options),
    replan: () => computePlan(options),
  });
  publishTimings(run.timings);
  if (run.code !== 0) return run.code;
  // A shard leaves the judgement to the merge job of mutation-full.yml.
  if (options.group !== undefined) return 0;
  const mode = options.all ? 'full' : 'diff';
  const verdict = judgeRun({
    mode,
    root: REPORT_ROOT,
    plan: options.all ? undefined : run.plan,
    waivers: readWaivers(WAIVERS_FILE),
  });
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
      `stryker-changed: ${error instanceof Error ? error.message : String(error)}`,
    );
    process.exitCode = 2;
  }
}
