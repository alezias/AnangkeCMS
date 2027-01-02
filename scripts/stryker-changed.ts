// Plans and runs Stryker on the source files a branch changed. Usage, from the repo root:
//   node scripts/stryker-changed.ts [--base <ref>]               the plan only: groups and files, no Stryker
//   node scripts/stryker-changed.ts --run [--base <ref>]         runs each group, then judges the changed set (blocking)
//   node scripts/stryker-changed.ts --all --run                  every source file, run and judged as a full run
//   node scripts/stryker-changed.ts --all --group <name> --run   one group of the nightly run (no judgement)
//   node scripts/stryker-changed.ts --all --group <name> --shard <n> --run   one shard of a group the nightly splits
//   node scripts/stryker-changed.ts --split                      the plan as parallel parts (plan.json, parts.json), for CI
//   node scripts/stryker-changed.ts --part <n> --run             one part of that split (no judgement)
// --base defaults to origin/main. The changed set is the diff from the merge base to HEAD, so commit first:
// stryker-run.mjs refuses a dirty tree. Each group runs through stryker-run.mjs, never `npx stryker run`.
import { spawnSync } from 'node:child_process';
import {
  appendFileSync,
  mkdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  type Block,
  lineCountOf,
  type Mutant,
  mutantsOf,
  shareLines,
} from './lib/stryker-cuts.ts';
import {
  fileOfEntry,
  type KeyEntry,
  keyFiles,
  longFiles,
  rangeOfEntry,
  reuseKey,
  SHARDS,
  splitPlan,
  splitShards,
} from './lib/stryker-parts.ts';
import {
  dropTypeOnly,
  GROUP_NAMES,
  type Plan,
  planChanges,
  planFiles,
} from './lib/stryker-plan.ts';
import {
  DIVIDED_FILE,
  dividedFiles,
  judgeRun,
  PARTS_FILE,
  partFolder,
  publish,
  REPO_ROOT,
  REPORT_ROOT,
  readParts,
  readWaivers,
  shardFolder,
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
  split: boolean;
  part: number | undefined;
  shard: number | undefined;
}

export function parseOptions(args: readonly string[]): Options {
  const options: Options = {
    base: 'origin/main',
    run: false,
    all: false,
    group: undefined,
    split: false,
    part: undefined,
    shard: undefined,
  };
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (arg === '--run') options.run = true;
    else if (arg === '--all') options.all = true;
    else if (arg === '--split') options.split = true;
    else if (
      arg === '--base' ||
      arg === '--group' ||
      arg === '--part' ||
      arg === '--shard'
    ) {
      const value = args[i + 1];
      if (value === undefined) throw new Error(`${arg} needs a value`);
      if (arg === '--base') options.base = value;
      else if (arg === '--group') options.group = value;
      else if (!/^[1-9]\d*$/.test(value))
        throw new Error(`${arg} must be a number from 1`);
      else if (arg === '--part') options.part = Number(value);
      else options.shard = Number(value);
      i += 1;
    } else throw new Error(`unknown option: ${arg ?? ''}`);
  }
  if (options.split && (options.run || options.all || options.part))
    throw new Error('--split goes with --base only');
  if (options.part !== undefined && (!options.run || options.all))
    throw new Error('--part needs --run, and no --all');
  if (options.group !== undefined) {
    if (!options.all)
      throw new Error(
        '--group needs --all (a shard covers every file of its group)',
      );
    if (!GROUP_NAMES.includes(options.group)) {
      throw new Error(`--group must be one of ${GROUP_NAMES.join(', ')}`);
    }
  }
  if (options.shard !== undefined) {
    const shards = SHARDS.get(options.group ?? '');
    if (shards === undefined)
      throw new Error(
        `--shard needs --group, one of ${[...SHARDS.keys()].join(', ')}`,
      );
    if (options.shard > shards)
      throw new Error(`--shard must be from 1 to ${shards}`);
  }
  return options;
}

function gitLines(args: string[]): string[] {
  const result = spawnSync('git', args, {
    cwd: REPO_ROOT,
    encoding: 'utf8',
    // ls-files lists every tracked file, so its output grows with the repository; Node's default limit is 1 MB.
    maxBuffer: 64 * 1024 * 1024,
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

// The bytes of a source file, which the split balances by.
function sizeOf(file: string): number {
  return statSync(join(REPO_ROOT, file)).size;
}

// The one shard of the plan's only group. Every shard job makes the same split of the same commit.
function shardOf(planned: Plan, group: string, shard: number): Plan {
  const parts = splitShards(planned, group, sizeOf);
  return {
    groups: parts[shard - 1]?.groups ?? {},
    dropped: planned.dropped,
  };
}

// The plan for the options, read from git: the groups to run and the merge base they were made from. Prints nothing.
export function computePlan(options: Options): Planned {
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
  const full = dropTypeOnly(planFiles(changed, mutateList()), (file) =>
    readFileSync(join(REPO_ROOT, file), 'utf8'),
  );
  const selected: Plan =
    options.group === undefined
      ? full
      : {
          groups: full.groups[options.group]
            ? { [options.group]: full.groups[options.group] }
            : {},
          dropped: full.dropped,
        };
  const sharded =
    options.group === undefined || options.shard === undefined
      ? selected
      : shardOf(selected, options.group, options.shard);
  return { ...sharded, base: options.base, mergeBase };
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

// Where a run writes: a shard has a folder of its own, every other run the report root.
function rootOf({ group, shard }: Options): string {
  return group === undefined || shard === undefined
    ? REPORT_ROOT
    : shardFolder(REPORT_ROOT, group, shard);
}

function clean(options: Options): void {
  // A shard or a group clears only its own folder; a full or diff run clears every report.
  rmSync(
    options.group === undefined || options.shard !== undefined
      ? rootOf(options)
      : join(REPORT_ROOT, options.group),
    {
      recursive: true,
      force: true,
    },
  );
}

// The exit code of stryker-run.mjs when the main checkout changed while it ran (a pull, a checkout, an install).
const CHECKOUT_CHANGED_EXIT = 75;

/** The arguments of stryker-run.mjs for the entries of a group: the files to mutate, and the lines of the divided ones.
 *  A divided file is mutated whole; the lines tell the part which of its mutants are its own. */
export function strykerArguments(entries: readonly string[]): string[] {
  const lines = new Map<string, [number, number][]>();
  for (const entry of entries) {
    const range = rangeOfEntry(entry);
    if (range === undefined) continue;
    const file = fileOfEntry(entry);
    lines.set(file, [...(lines.get(file) ?? []), [range.from, range.to]]);
  }
  const files = [...new Set(entries.map(fileOfEntry))];
  return [
    '--mutate',
    files.join(','),
    ...(lines.size === 0
      ? []
      : ['--part-lines', JSON.stringify(Object.fromEntries(lines))]),
  ];
}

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
      ...strykerArguments(files),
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
    const fileCount = new Set(job.files.map(fileOfEntry)).size;
    console.log(`\nstryker-changed: group ${job.group}, ${fileCount} file(s)`);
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
      files: fileCount,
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

// What a score depends on besides the change itself: the Stryker and Vitest configs with the waivers, the test projects, the
// packages, the Node version and the scripts that run Stryker.
export const TOOL_PATHS = [
  'tooling',
  'vitest.config.ts',
  'vitest.projects.ts',
  'package.json',
  'package-lock.json',
  '.node-version',
  '.github/workflows/ci.yml',
  'preview-render-server/vitest.config.ts',
  ...[
    'cms-contract',
    'cms-editor',
    'cms-server',
    'preview-contract',
    'preview-protocol',
    'preview-render-server',
  ].flatMap((name) => [`${name}/package.json`, `${name}/tsconfig.json`]),
  'scripts/stryker-changed.ts',
  'scripts/stryker-run.mjs',
  'scripts/lib',
];

// The git object of each path at HEAD.
function objectsOf(paths: readonly string[]): KeyEntry[] {
  return paths.map((path) => {
    const found = spawnSync(
      'git',
      ['rev-parse', '--verify', '--quiet', `HEAD:${path}`],
      { cwd: REPO_ROOT, encoding: 'utf8', windowsHide: true },
    );
    return {
      path,
      object: found.status === 0 ? found.stdout.trim() : 'deleted',
    };
  });
}

// The mutants of each long file of the plan, and the shares of lines it is divided into. Only these are instrumented.
async function shareLongFiles(planned: Plan): Promise<{
  blocks: Map<string, Block[]>;
  mutants: Map<string, Mutant[]>;
}> {
  const blocks = new Map<string, Block[]>();
  const mutants = new Map<string, Mutant[]>();
  for (const { file, shares } of longFiles(planned, sizeOf)) {
    const content = readFileSync(join(REPO_ROOT, file), 'utf8');
    const made = await mutantsOf(join(REPO_ROOT, file), content);
    // Without the reason: a mutant Stryker ignores by itself is listed like any other.
    mutants.set(
      file,
      made.map(({ mutatorName, replacement, location }) => ({
        mutatorName,
        replacement,
        location,
      })),
    );
    blocks.set(file, shareLines(made, lineCountOf(content), shares));
  }
  return { blocks, mutants };
}

// Writes the plan and its parts, and gives CI the part numbers and the key of a finished run that may be reused.
async function split(options: Options): Promise<number> {
  const planned = plan(options);
  if (planned.mergeBase === undefined) throw new Error('no merge base');
  clean(options);
  writePlan(REPORT_ROOT, planned);
  const { blocks, mutants } = await shareLongFiles(planned);
  const parts = splitPlan(planned, sizeOf, undefined, undefined, blocks);
  const divided = [...dividedFiles(parts)].map(
    (file) => [file, mutants.get(file)] as const,
  );
  writeFileSync(
    DIVIDED_FILE,
    `${JSON.stringify(Object.fromEntries(divided))}\n`,
  );
  writeFileSync(PARTS_FILE, `${JSON.stringify(parts, null, 2)}\n`);
  for (const { id, groups } of parts) {
    console.log(`part ${id} of ${parts.length}`);
    printGroups({ groups, dropped: [] });
  }
  const changed = gitLines([
    '-c',
    'core.quotePath=false',
    'diff',
    '--name-only',
    '--no-renames',
    planned.mergeBase,
    'HEAD',
  ]);
  const mutated = Object.values(planned.groups).flat();
  const key = reuseKey(
    objectsOf(keyFiles(changed, mutated)),
    objectsOf(TOOL_PATHS),
    parts,
  );
  const output = process.env.GITHUB_OUTPUT;
  if (output !== undefined && output !== '')
    appendFileSync(
      output,
      `parts=${JSON.stringify(parts.map((part) => part.id))}\nkey=${key}\n`,
    );
  return 0;
}

// Runs one part of a split. The verdict is left to stryker-summary.ts, which reads every part.
function runPart(options: Options, id: number): number {
  const part = readParts(PARTS_FILE)?.find((item) => item.id === id);
  if (part === undefined)
    throw new Error(`no part ${id}: run stryker-changed.ts --split first`);
  const root = partFolder(REPORT_ROOT, id);
  const planned: Planned = {
    groups: part.groups,
    dropped: [],
    base: options.base,
    mergeBase: undefined,
  };
  const run = runGroups(planned, {
    root,
    clear: () => rmSync(root, { recursive: true, force: true }),
    replan: () => planned,
  });
  publishTimings(run.timings);
  return run.code;
}

async function main(args: readonly string[]): Promise<number> {
  const options = parseOptions(args);
  if (options.split) return split(options);
  if (options.part !== undefined) return runPart(options, options.part);
  const first = plan(options);
  if (!options.run) return 0;
  const run = runGroups(first, {
    root: rootOf(options),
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
    process.exitCode = await main(process.argv.slice(2));
  } catch (error) {
    console.error(
      `stryker-changed: ${error instanceof Error ? error.message : String(error)}`,
    );
    process.exitCode = 2;
  }
}
