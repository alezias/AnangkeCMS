# CI pipeline

How the checks run on GitHub Actions, which ones block a merge, and how to read
and extend them. The tools themselves are described in
[quality-tooling.md](quality-tooling.md).
Hardening is in section 8; how the mutation job is split and when it is not
repeated is in section 9; the tests before a push and the one-run-at-a-time lock are in section 10.

## 1. Workflows and jobs

| Workflow | Trigger | Job | What it runs | Limit |
| --- | --- | --- | --- | --- |
| `ci.yml` | push to `main`, pull request, by hand | `fast` | `npm run check -- --fast`: tsc (5 packages, the sample site included), Biome, unit tests with coverage floors, Knip, dependency-cruiser, osv-scanner | 25 min |
| | | `e2e and browser (shard 1 of 5)` to `(shard 5 of 5)` | one fifth each of cms-server end-to-end, preview end-to-end and budgets, and the two browser suites (Chromium), by `vitest --shard=<n>/5` (section 1a) | 40 min each |
| | | `e2e and browser` | the aggregate of the five shards, and the required check: passes only when all five passed | 5 min |
| | | `mutation-plan` | splits the source files the branch changed into parts (a long file into shares of its mutants), and looks for a passed run on the same code (section 9) | 10 min |
| | | `mutation-part` x1 to x6 (none when there is nothing to run) | Stryker on the files of one part | 120 min each |
| | | `mutation-diff` | the verdict over all parts (section 3), shown as `mutation on changed files` | 10 min |
| `mutation-full.yml` | nightly 03:17 UTC, by hand | `gate` | nightly only: skips the run when nothing outside `docs/` changed since the last green run (section 4) | 10 min |
| | | `shard` x21 (needs `gate`) | Stryker on every file of one group each; `cms-server/src/` is seven groups: six by folder or file, plus the rest (section 3); `renderer` is two jobs, that rest of `cms-server` three and `cms-editor-app` four, their files divided by measured time | 180 min for the `cms-editor-app` jobs, 120 for the others |
| | | `merge` | judges the whole run, keeps the per-file baseline | 15 min |
| `mutation-branch.yml` | by hand only (`workflow_dispatch`, inputs `ref` and `base`) | `mutation` | Stryker on the files one pushed branch changed against `base` (default `main`), then the judgement of `mutation-diff`. No pull request needed | 240 min |
| `repeat-spec.yml` | by hand only (`workflow_dispatch`, inputs `spec`, `runs`, `jobs`) | `plan`, `repeat` (matrix of `jobs`) | one cms-server browser spec, `runs` times in total over up to 8 parallel jobs; the failed runs' screenshots, DOM, console logs and traces are uploaded (section 7) | 5 min, 120 min per job |
| `windows.yml` | weekly, Monday 05:23 UTC, by hand | `unit` | `npm run coverage` on `windows-latest` (not a gate) | 40 min |
| `macos.yml` | weekly, Wednesday 06:41 UTC, by hand | `unit` | `npm run coverage` and the start e2e test on `macos-latest`, mirroring `windows.yml` (not a gate) | 40 min |
| `astro-canary.yml` | weekly, Thursday 04:53 UTC, by hand | `canary` (matrix: `latest`, `7.4.4-beta.0`) | cms-server and preview e2e and the browser suite on each Astro version; each leg installs that version in every workspace that declares `astro` (not a gate) | 40 min per leg |
| | | `report` (only when a leg fails) | comments on the open `astro-canary` issue, or opens it; never one issue per run | 10 min |
| `nightly.yml` | nightly 02:37 UTC, by hand | `measure` | memory of one preview process and the listing-route tripwire, printed to artifacts (not a gate, `continue-on-error`) | 45 min |
| `image.yml` | push to `main` and pull request when what goes into the [container image](../docker.md) changes, nightly 03:07 UTC, by hand | `smoke` | builds the image for amd64 and runs `npm run image:smoke` (not a required check, publishes nothing) | 30 min |
| `security.yml` | push to `main`, weekly, by hand | `codeql`, `osv-sarif` | CodeQL for JavaScript and TypeScript; osv-scanner results as SARIF in the Security tab (reports). The weekly run also runs `npm run audit` as a gate | 30 min, 10 min |

- **The gates of `ci.yml` run side by side**: the `e2e` shards and
  the mutation jobs do not wait for `fast`, so a push is green after the slowest of them,
  not after `fast` plus the slowest. If `fast` fails, the other two still run (about 1 push in 20,
  roughly 4 free runner minutes); read the `fast` log first. They are not cancelled from a
  step of `fast`: that needs `actions: write`, does nothing on a fork pull request, and can turn
  the `fast` check into "cancelled" and hide the failure. Revisit if the repository becomes
  private (billed minutes) or `fast` fails on more than 1 push in 5.
- Every workflow has `permissions: contents: read`, uses no secret and runs on
  `pull_request`, never `pull_request_target`. The repo is public.
- A pull-request run cancels the one it supersedes. Runs on `main` are not
  cancelled.
- A tool that is missing on CI **fails** the step: with `CI` set, `check.ts`
  turns "skipped" into "failed". The four symlink tests also fail instead of
  skipping, so nothing that is skipped locally is skipped in CI.
- Node comes from `.node-version`. Actions are pinned to full commit SHAs (section 8).

### 1a. The `e2e and browser` check is five shards and an aggregate

The end-to-end and browser suites took about 13 minutes in one job. They now run as five parallel jobs named `e2e and browser (shard 1 of 5)` to `(shard 5 of 5)`.

- **What a shard runs.** The same steps as the single job did (install, Chromium, editor build, sample-site build, the four suites), and each of the four Vitest runs gets `--shard=<n>/5`. Vitest gives every spec file to exactly one shard, so the shards run distinct files and together run all of them. `fileParallelism` stays `false` inside a shard. Each shard job summary ends with its own "Test Files" and "Tests" lines per suite; add the five up to compare with an unsharded run.
- **The Playwright cache.** Each shard restores `~/.cache/ms-playwright`, keyed by runner OS and the Playwright version in `package-lock.json`. On a hit it runs only `playwright install-deps chromium` (the OS libraries); on a miss it runs the full `playwright install --with-deps chromium`, and the cache is saved when the job passes. A Playwright upgrade changes the key, so the first run after it downloads the browsers.
- **The font cache.** Astro downloads the sample site's Google fonts at build time, into the `fonts` folder of its cache: `sample-site/node_modules/.astro-demo/fonts` for the demo build and `.astro-fixtures/fonts` for the build with `SAMPLE_SITE_FIXTURES=1`. Each folder has its own `actions/cache` step and key (`astro-fonts-demo-…`, `astro-fonts-fixtures-…`), built from `sample-site/src/config/theme.json`, `sample-site/astro.config.mjs` and `package-lock.json`. A key is saved once, by the first passing job that filled its folder; later jobs only restore it, and a job that filled neither saves nothing. The fixtures folder comes from the end-to-end global setup. The demo folder comes from the builds that run without the flag: the `sample-site-builds` spec, the preview specs whose builds omit `fixtures: true`, and the Windows memory job. The `sample-site-images` spec runs no Astro build and fills neither. The e2e shards, Repeat a browser spec, the macos job and the Windows memory job have both steps. A miss downloads as before. Not cached: astro-canary (it installs another Astro after `npm ci`, and a hit would skip the download it tests), nightly (it builds a copy in a new folder each run), image (its smoke test runs a container, which does not read a folder on the runner), and preview-warm-cost (it times the build, and its AstroWind site is not the sample site).
- **The aggregate.** The job `e2e` (shown as `e2e and browser`) needs the shards and runs with `if: always()`. It fails when the shards' combined result is anything but success: a failed, cancelled or skipped shard fails it. It has the name the ruleset requires, so branch protection did not change. The shard names contain "shard", so they cannot be confused with the aggregate.
- **A failed shard** uploads the artifact `e2e-output-shard-<n>` (14 days): the Vitest logs and, for the cms-server browser suite, the failure diagnostics of testing.md section 9.
- **Changing the shard count** means changing `matrix.shard`, the `/5` in `SHARD` and in the job name. A suite needs at least as many spec files as shards, or an empty shard fails with "no test files found". The smallest suite has 8 spec files (cms-server end-to-end), so up to 8 shards are possible.
- **Cost and gain.** Each shard repeats the install and the builds, so total runner minutes go up while the wait goes down. Measured 2026-12-20 with three shards: the single job took 13 minutes; the slowest shard took 6 to 6.7 minutes in two runs (the fastest shard 4 to 4.5). The shards' Test Files and Tests added up to the single job's counts, plus one spec added to `main` in between. Measured 2026-12-23 with five shards and an empty Playwright cache: the shards took 3.8, 4.2, 5.2, 5.6 and 7.8 minutes. The slowest one spent 3.5 minutes on the Chromium install, which took 21 to 33 seconds in the other four. The five shards' counts added up to the three-shard run's 94 files and 374 tests, plus one test added to `main` in between.

## 2. What blocks a merge

| Check | Blocks? |
| --- | --- |
| `fast` | yes |
| `mutation-diff` | no for the merge button; read it before you ask for review (rules below and section 3) |
| `e2e and browser` (the aggregate; the shard jobs are not listed in the ruleset) | yes (since 2026-11-07; the job no longer has `continue-on-error`) |
| `mutation-full` | no. It runs after the merge, and a release is tagged only when it is green (section 4) |
| `mutation-branch` | no. It runs by hand on a pushed branch, for a check before its pull request exists |

The repository ruleset "main protection" requires a pull request
for `main`, merge commits only, no force push and no deletion, and the two
required checks above (`fast`, `e2e`). Repository admins can bypass it, so an admin's direct push still lands; the `pre-push` hook in `.githooks/` refuses a push to `main` and sends it through a pull request (it also runs the tests of the pushed files, section 10). A pull request always runs the required checks.

### Mutation check rules

`mutation-diff` runs on every pull request push but does not block the merge button: it takes
1 to about 20 minutes (section 9), `fast` about 3 and `e2e` 4 to 10. The merge button is not the gate; these rules are.

1. **Before review.** A pull request is ready for review when `mutation-diff` has finished on the last push and its survivors were read (killed with tests or classified). A red or unread run blocks the review, not the button. Wait for it only after the last push ("How often to push").
2. **Merged before it finished, or red.** If a maintainer merges anyway, the survivors are fixed in a follow-up pull request **before other work starts in the same area**, and are never carried to a release.
3. **`no-mutation` label.** Set it when the PR is opened (or before a push; adding it later
   affects the next push, not the run in progress). Allowed for a maintainer's hotfix and for a
   change with no source file (the job already ends in under a minute). Not allowed for source in
   `cms-server` or `cms-git`. Say in the PR body why it is set. The release check still covers the code.
4. **The release check** (section 4) is the backstop: `mutation-full` green, no file under 80.

The local pre-commit hook (`.githooks/pre-commit`, about 6 seconds, or about 15 with both typechecks) is the fast tier
in front of CI: a gitleaks scan of the staged changes, the typechecks that the staged paths can affect, `lint`,
`format:check` and `depcruise`; `fast` runs all of them again. CI is the gate; the hook only saves a red run. Enable it per
clone with `git config core.hooksPath .githooks`, and keep that setting: the
Stryker tripwire (`.githooks/reference-transaction`) needs it too.

## 3. Mutation testing on a branch

By hand, for a pushed branch with no pull request yet: run the `mutation-branch`
workflow (section 1) with `ref` (the branch) and `base` (a branch name on origin,
default `main`). It runs the steps below, with the changed set taken from
`origin/<base>`.

It also works for a branch that already has a pull request: it is a rerun of
`mutation-diff` on demand, for example `gh workflow run mutation-branch.yml -f ref=<branch>`.
The result does not appear on the pull request page. Read it with
`gh run list --workflow mutation-branch.yml` or in the Actions tab. It takes no
pull request number and has no `group` or `--all` option; for a whole group or
the whole repo use `mutation-full` (section 4), which runs on `main`.

`node scripts/stryker-changed.ts --run` (`mutation-branch`, and
`npm run check -- --mutation` locally). A pull request takes the same steps, with step 3 spread over
parallel jobs (section 9):

1. **Changed set.** The `src` files changed from the merge base with
   `origin/main` to `HEAD`. A changed `foo.test.ts` counts as a change to
   `foo.ts`. Files outside the `mutate` list of `tooling/stryker/stryker.config.json` (tests,
   `.d.ts`, glue such as `build.ts`) are dropped.
2. **Groups.** Each file belongs to one group, which has its own Stryker config
   and Vitest config, so only the tests that cover it run
   (`scripts/lib/stryker-plan.ts`):

   | Group | Files | Config |
   | --- | --- | --- |
   | `serve` | `preview-render-server/src/serve/`, `preview-config.ts` | `tooling/stryker/stryker.serve.config.mjs` |
   | `preview` | `preview-render-server/src/manifest/` | `tooling/stryker/stryker.preview.config.mjs` |
   | `renderer` | the rest of `preview-render-server/src/` | `tooling/stryker/stryker.renderer.config.mjs` |
   | `protocol` | `preview-protocol/src/` | `tooling/stryker/stryker.protocol.config.mjs` |
   | `contract` | `preview-contract/src/` | `tooling/stryker/stryker.contract.config.mjs` |
   | `cms-preview` | `cms-server/src/preview/` | `tooling/stryker/stryker.cms-preview.config.mjs` |
   | `cms-save` | `cms-server/src/save/` | `tooling/stryker/stryker.cms-save.config.mjs` |
   | `cms-documents` | `cms-server/src/documents/` | `tooling/stryker/stryker.cms-documents.config.mjs` |
   | `cms-git-ops` | `cms-server/src/git/ops.ts` alone (about half of the git mutants) | `tooling/stryker/stryker.cms-git-ops.config.mjs` |
   | `cms-git` | the rest of `cms-server/src/git/` | `tooling/stryker/stryker.cms-git.config.mjs` |
   | `cms-codecs` | `cms-server/src/codecs/`, `cms-server/src/schema/` | `tooling/stryker/stryker.cms-codecs.config.mjs` |
   | `cms-server` | the rest of `cms-server/src/` (`http/`, `config/`, `bundle/`, the top-level files, and any new folder) | `tooling/stryker/stryker.cms-server.config.mjs` |
   | `cms-editor` | `cms-editor/src/api/` (the browser editor's logic) | `tooling/stryker/stryker.cms-editor.config.mjs` |

   The `cms-server/src/` code is split into seven groups: six by folder or file, plus the rest. It was split by
   folder because the single `cms-server` group had grown to 60 minutes and
   set the length of the whole nightly run, and `git/ops.ts` was split off by file because it holds
   about half of the git mutants. The seven `cms-server/src/` groups share the Vitest config `tooling/vitest/vitest.mutation.cms-server.config.ts`; `cms-editor` has its own, `tooling/vitest/vitest.mutation.cms-editor.config.ts`, which runs the editor's happy-dom tests. A file counts for
   the first group whose prefix matches, so a new folder under `cms-server/src/` falls into
   `cms-server` until a rule moves it. The time of each group is in the job summary (section 5).

3. **Run.** Each group goes through `scripts/stryker-run.mjs` (a copy of `HEAD`
   with no git repository above it; see quality-tooling.md). Stryker itself
   never fails on a score; the judgement does.
4. **Judgement** (`scripts/stryker-summary.ts`). The score of a file is
   killed + timeout over killed + timeout + survived + no coverage. The job
   fails when:
   - the changed set scores **under 75** overall; or
   - a changed file scores **under 80**, unless `tooling/mutation-waivers.json` lowers
     that file's floor; or
   - a group has no report, or its report mutated nothing (the run broke); in a run split into parts,
     each group of each part needs its own report.

   A changed file with no valid mutant is listed as "no mutants" and does not
   fail. With no changed `src` file the job passes with an empty table. On
   `main` the changed set is always empty. There is no per-package Stryker gate:
one pooled threshold.

**Waivers.** `tooling/mutation-waivers.json` is an array of
`{ "file", "floor", "reason", "task" }`. `floor` is under 80 (it lowers one
file's floor, never the overall 75). `reason` and `task` must name the
change that classified the survivors, for example equivalent mutants.
Add an entry only when a real run needs one, and review it like code.

## 4. Mutation testing in three levels

1. **Every change, locally:** write the tests the way [testing.md](testing.md)
   says. No Stryker run is needed to finish a change.
2. **Every pull request, in CI:** `mutation-diff` (advisory, section 2 rules), or by hand for a branch with no pull request yet: `mutation-branch`. The pull request is ready when the
   survivors of its changed files are killed or classified, and the job is green.
3. **Every release, in CI:** `mutation-full` is green (overall 75 or more), the
   files under 80 are listed in its summary, and then the release is tagged. Do not wait for the nightly: when the last pull request of
   the release is merged, start the run by hand,
   `gh workflow run mutation-full.yml`, and read it with `gh run list --workflow mutation-full.yml`.
   A run by hand always runs; the nightly may be skipped (below). The run takes
   about as long as the slowest group, which is the time to plan for.

**The nightly run skips quiet nights.** The `gate` job of `mutation-full.yml` compares
`main` with the commit of the last green `mutation-full` run. When nothing outside
`docs/` differs, the shards and the merge job are skipped and the run's summary
says so. A skipped night counts as a green run in the run list; the trend step of
the merge job looks through the last 30 runs and keeps the 10 newest that have a baseline.

### How often to push a pull request branch

Each push to a pull request branch starts `fast`, `e2e` and `mutation-diff` again, about
4 to 9 minutes of waiting and of runner time each (measured 2026-11-11: 6 to 9 pushes
per pull request was usual). The rules:

1. **Check before you push.** Run the targeted tests of the files you changed
   (`npx vitest run <file>`), and let the pre-commit and pre-push hooks run (section 10). Do not use CI to find out
   whether a test passes.
2. **Commit as often as you like; push when the change is reviewable.** The first push
   opens the pull request. After that, push only to fix a red check, to answer a
   review comment, or when the change itself changed.
   Push, and open the pull request, as soon as the targeted specs pass: CI then runs the
   whole browser suite while you take screenshots and measurements in parallel.
3. **Batch the fixes.** If two checks are red, or the review has several comments, fix
   them all and push once. Read the whole failure first (`gh run view <id> --log-failed`),
   not one assertion at a time.
4. **Do not poll while a run is going.** Work on something else, and read
   `gh pr checks <number>` when the run is expected to be done. Wait for the result
   only after the last push. A newer push cancels the run before it
   (`cancel-in-progress`), so a quick second push wastes the first run, not more.
5. **Target: 2 or 3 pushes per pull request.** A pull request with more than 4 is a sign that
   tests were not run locally.

**When a local Stryker run is allowed:** a tight loop on one file that you
expect to take under 10 minutes, or while CI is down or out of minutes. Never
a full run, and never `npx stryker run`: always
`node scripts/stryker-run.mjs <config> --mutate <files>` from the repo root,
on a clean tree.

## 5. Reading the results

- **The job summary** (the run's page on GitHub) has one table: a row per
  changed file with its score, killed / valid, floor and status
  (`pass`, `FAIL`, `under 80`, `no mutants`, `(waived)`), the overall score and
  the list of failures.
- **Artifacts:** `coverage` (from `fast`, 14 days); `mutation-diff` (14 days):
  `plan.json`, `parts.json`, `summary.json` and, per part and group, the JSON report and `run.json`;
  `mutation-plan` and `mutation-part-<n>` (14 days): what the jobs of one run hand to each other;
  `mutation-<group>` and `mutation-baseline` (90 days) from `mutation-full`.
  `mutation-branch` (14 days): the same files as `mutation-diff`, from a run by hand.
  `mutation-baseline` holds the per-file scores of the last full run.
- **Time per group:** each `mutation-part` job and each `mutation-full` shard end their job
  summary with a table of the Stryker time per group, slowest first, and write the same
  numbers to `timing.json` beside each group's report (in the artifacts). Use it to
  rebalance the groups: a group over 20 minutes in the nightly run is split by folder, or by file when one file dominates it
  (the group rules in `scripts/lib/stryker-plan.ts`; adding a group is section 6).
- **Survivors** are in the log of the `mutation-part` job, in the Stryker clear-text output of the
  group: the original and changed code and the tests that ran. A reused result (section 9) links to
  the run that has them.
- **Locally,** after `node scripts/stryker-changed.ts --run`, the same files
  are in `reports/mutation-diff/`. Without `--run` the script only prints the
  plan. `--base <ref>` changes the comparison point (default `origin/main`;
  run `git fetch origin main` first). `--all --group <name> --run` is one
  shard of the nightly run.

## 6. Adding a gate

1. Put the logic in a script under `scripts/`, with unit tests in the
   `scripts` Vitest project (pure rules in `scripts/lib/`).
2. Add a step to the `fast` set in `scripts/check.ts` if it is quick, or a step
   or job in `ci.yml` if it is not. Make it fail on CI when its tool is
   missing.
3. Add a row to the overview table of quality-tooling.md, with its config and
   where it runs.
4. If the job should block merges, add it to the ruleset and to the
   table in section 2.

A new Stryker group needs a rule in `scripts/lib/stryker-plan.ts` (before the
rule whose prefix contains its folder), a `tooling/stryker/stryker.<group>.config.mjs`, a Vitest
config (a new `vitest.mutation.<group>.config.ts`, or the one of the package, as the
`cms-server/src/` groups share `tooling/vitest/vitest.mutation.cms-server.config.ts`) and a line in the
`matrix` of `mutation-full.yml`. `stryker-plan.test.ts` fails when a group has no
config file.

## 7. Troubleshooting

- **Fails on Linux, passes on Windows:** path separators, case-sensitive paths,
  file modes (the mode-600 test), `.bin` shims. Fix the code or the test; do not
  add a skip. A real limit is written down with its cause.
- **A budget test failed once:** re-run the job once. A second failure is real.
- **"skipped" turned into a failure:** a tool is missing on the runner. Install
  it in the workflow (osv-scanner is installed at a pinned version, checksum
  checked).
- **`mutation-branch` says `origin/<base>` not found:** `base` must be a branch
  name on origin (default `main`). Check the spelling, and that the branch is pushed.
- **`mutation-diff` says "no report for group" or "mutated nothing":** the
  Stryker run broke. Read the group's log lines before the table.
- **A group's score looks too low after a dry run failure:** the Stryker sandbox
  does not contain `sample-site`; tests that need it use fixtures under
  `cms-server/test/fixtures`.
- **One `e2e and browser` shard is red:** the aggregate is red too. Open the red shard, not the aggregate; its log and the artifact `e2e-output-shard-<n>` have the failure. Re-run the failed shard, and the aggregate, with "Re-run failed jobs".
- **`e2e` fails the build of `sample-site`:** `npm run build` refuses a
  non-empty `.build/sample-site` with no `bundle.json`. See quality-tooling.md.

### Hunting a flake

Do not run a flake serially on your machine: run it on CI, in parallel, with `repeat-spec.yml`.

`gh workflow run repeat-spec.yml --ref <branch> -f spec=<name or path> -f runs=<total> -f jobs=<parallel jobs>`

`spec` is a file under `cms-server/test/browser/`: a bare name (`list-rows`), a file name or a path. It may contain only letters, digits, `.`, `-`, `_` and `/`, and must resolve to an existing `.browser.test.ts` file. `runs` is 1 to 100 (default 20) and `jobs` 1 to 8 (default 4); the runs are split over the jobs. Each job builds what the `e2e` job builds, runs the spec its share of times, keeps going after a failure, and ends its job summary with `repeat: <passed>/<total> passed`. A job with a failed run is red and uploads the artifact `repeat-spec-failures-<job>` (14 days): per failed run `run-<n>.log` and the diagnostics of testing.md section 9 under `browser-failures/run-<n>/`. Only one dispatch per branch runs at a time. A dispatch-only workflow can be started for a branch only once the file is on `main`.

## 8. Hardening and extras

- **Repository.** Done in the repo: every action pinned to a full commit SHA
  with its version in a comment; `actionlint` and a `gitleaks dir .` secret scan
  (config `tooling/security/gitleaks.toml`, version and sha256 pinned in the workflow) as steps of `fast`; CodeQL and the
  osv-scanner SARIF in `security.yml`; Dependabot for npm and github-actions
  (`.github/dependabot.yml`, weekly, minor and patch grouped). The ruleset
  `main protection` is active, with admin bypass (section 2), and a red pull request
  was seen to be `BLOCKED`. Set in GitHub settings: fork pull-request approval, Dependabot alerts, private vulnerability reporting.
- **Trends.** `mutation-full` ends with a trend table of the last 10
  successful whole-repo runs, read from their `mutation-baseline` artifacts (not a
  gate; `scripts/trend.ts`). The nightly measurements are text, not JSON: the
  numbers are read by hand until a few nights show which ones matter.
- **Stryker cache.** No cache. Every Stryker run keeps
  `--force`, so each score is fresh. A cached baseline can go stale: a stale one once
  made a run take 9 minutes and reuse only 281 of 2684 mutants (quality-tooling.md,
  2026-10-31). The cache is reconsidered only when the trend shows the incremental
  and forced scores within 0.5 points on two runs, and this section is updated then.
- **Windows.** Weekly unit run on `windows-latest`. Not a required check; the run
  page is the signal.
- **Dependency updates.** A Dependabot pull request changes no source file, so
  `mutation-diff` tests nothing for it. A Vitest or Stryker bump shows up only in the
  nightly `mutation-full` run.

## 9. How `mutation-diff` is split, and when it is not repeated

One job used to run the groups one after another. On the pull requests of 2026-12-23 it took 14 to
49 minutes and was usually the last check to finish. It is now three steps in `ci.yml`:

1. **`mutation-plan`** runs `node scripts/stryker-changed.ts --split`: the plan of section 3, divided into 1 to 6
   parts of about 7 minutes (`scripts/lib/stryker-parts.ts`). A large group is spread over several parts, and small groups
   share one. A file counts its measured time (`FILE_SECONDS`) where there is one, else its size times a rate per group
   (`RATES`); the estimate decides only the balance, never a score. A file over 7 minutes is divided over several parts
   (below). The job installs the packages for that, as it asks Stryker's instrumenter where the mutants are.
   A `.ts` file that holds only types is not planned: it has no mutant, and a part with nothing else would fail for running
   no test.
2. **`mutation-part`** (one job per part) runs `node scripts/stryker-changed.ts --part <n> --run`.
3. **`mutation-diff`**, still shown as `mutation on changed files`, collects the reports and judges the whole changed set
   with `node scripts/stryker-summary.ts`. It is red when a part failed or has no report.

- **A divided file.** It gets a share per 7 minutes of its time, at most 6, each a run of lines with about as many mutants.
  A part lists it as `path:from-to`. The part still mutates the **whole file**, with an ignore plugin
  (`scripts/lib/stryker-part-ignorer.ts`) that leaves out every node wholly outside its lines; a left out mutant is listed
  as ignored and runs nothing. A node that crosses a cut, such as the body of a large function, is kept by each part it
  touches, so its mutant runs more than once and none is lost. `--mutate path:from-to` is not used for this: Stryker makes
  a mutant only when its whole node is inside the range, and says nothing about the ones a cut goes through.
- **The verdict of a divided file** joins the reports mutant by mutant (mutator, place, replacement) against the list the
  plan counted (`divided.json`), and judges the file as one against its floor. A mutant that any part detects is detected.
  It is red when a planned mutant has no result in any part (left out by the division everywhere, or in no report), when a
  part ran mutants outside its lines (the plugin was not applied), and when the ranges do not cover every line once. A
  part whose lines are missing or unreadable fails.
- **What a part makes beyond the plan** is not counted. Stryker keeps the removal of a call statement when no other mutant
  inside it is active, so a part that leaves the others out can make one that the whole file does not have. None did on the
  five longest files when this was written.
- **The cost.** Each part with a share runs the file's tests once before its mutants.
- **At most 6 parts**, because GitHub runs 20 jobs at once for the account and a pull request already uses about 10. The
  jobs of several pull requests can wait for each other.
- **The times** (`FILE_SECONDS` and `RATES` in `stryker-parts.ts`) come from the time tables of section 5 and the progress
  lines of the runs. Update one when its parts are regularly twice as long as the others.

**A passed run is not repeated on the same code.** `mutation-plan` makes a key from the content of every file the pull request
changes, every source file the run mutates (a change of a test alone mutates an unchanged source) and the test next to each.
Documentation is left out: `docs/`, and the Markdown files at the root of the repository or of a package; other Markdown can be
content that a test reads. The key also covers what every run uses: `tooling/`, `ci.yml`, the packages, the Node version and the scripts. When an earlier run of the same pull request passed with that key, no part runs. The verdict
judges the stored reports again, and its summary links to the run they came from.

- **Reused:** `main` was merged in and touched none of those files; only documentation changed.
- **Run again:** any changed line in a file of the pull request, a merge that touched one of those files, a change of the tools,
  or an earlier result that was red or did not finish.
- **What it can miss:** a change on `main`, in a file outside the key, that makes one of its tests weaker.
  `fast` and `e2e` still run on the merged code, and the nightly `mutation-full` is the backstop.
- **To force a new run:** "Re-run all jobs", or `mutation-branch` (section 3).
- The reports are kept in the Actions cache of the pull request, which another pull request cannot read or write.

## 10. Before the push: affected tests, and one heavy run at a time

**The unit tests of the pushed files run in the `pre-push` hook** (`.githooks/pre-push`, `scripts/pre-push.ts`). A test that
fails there costs seconds; the same failure on CI costs a run of 4 to 9 minutes and a second push.

- **Which files.** The files that differ from what the remote branch has, of those the branch changed from its merge base with
  `origin/main`, now or in an earlier push. Merging `main` in adds none of its files. A deleted file counts: a test that still imports it fails. Documentation, images, end-to-end and browser tests are left out; a push
  with nothing else runs no test.
- **Which tests.** In every package but `cms-server`: each test that imports a changed file, also through other files
  (`vitest related`). In `cms-server`: only the changed test files, and the test next to each changed source file, because its
  tests make real git repositories and the related ones take 5 to 9 minutes.
- **A failing test refuses the push.** The run stops at the first failure.
- **Time limits.** The tests get 2 minutes, after a wait of at most 4 minutes for another heavy run. When a limit passes with no failure, the
  push goes on and says so, and CI checks the rest.
- **Measured (2026-12-24):** 9 s for a change in `scripts/`, 22 s for `preview-protocol/src/index.ts` (1640 tests), 37 s for
  `document-form.tsx`. The longest `cms-server` test files, such as `save/undo.test.ts` (about 5 minutes), do not finish within the limit.

**One heavy run at a time on a machine** (`scripts/lib/machine-lock.ts`). Two test runs side by side slow each other several
times over and can run out of memory. The hook, and each test, build and mutation step of `npm run check`, first take a lock that all worktrees
share: a file in the temp folder with the process id of its holder. On Linux and macOS the lock is per user.

- `npm run check` waits as long as it takes, and prints what it waits for. It frees the lock between steps, so a
  push gets its turn.
- A lock whose process is gone, or that is older than 2 hours, is taken over. Nothing needs to be cleaned up by hand.
- CI takes no lock.

**What this does not catch:** a push with `--no-verify`, a failure that only an end-to-end or browser test shows, a
`cms-server` test further away than the one next to the file, and a test tool started directly (`npx vitest`), which takes no
lock. The required checks still cover the first three. The hook needs `core.hooksPath` (section 2) and the packages of the worktree (`npm ci`).
