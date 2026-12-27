# Testing recommendations

Rules for writing tests in this repo. They come from raising the Stryker mutation score from 77% to about 91%. The tools are described in [quality-tooling.md](quality-tooling.md).

A good test fails when the code changes. Line coverage only shows that the code ran. The mutation score shows whether the tests would notice a change.

## 1. Fixtures and setup

- Build fixtures inside the `it` or in `beforeEach`, never at `describe` level or module level. Stryker measures coverage per test, so code that runs outside a test is not linked to any test, and its mutants are reported as surviving or uncovered.
- Prefer small per-case helpers (`shapeOne(...)`, `makeSite(...)`) to one large shared fixture. A shared fixture hides gaps because every test passes for the same reason.
- Give each test its own temp folder and output folder.
- To test a changed-flag or "only this differs" branch, use a fixture where that one thing is the only difference.

## 2. Assert exact values

- Use `toBe` and `toEqual` with the full expected value: error `name` and `message`, response body, status, headers, log arguments.
- `toContain`, `toMatch(/x/)` and `toBeTruthy()` let many mutants pass. Use them only when the exact value really does not matter.
- `not.toThrow(/x/)` can pass for the wrong reason (another error was thrown). Assert what *does* happen.
- For character-scanning loops, assert the whole output string.
- To check how something was written (an attribute instead of a property), spy on the method, for example `setAttribute`.
- The end-to-end tests of the site report hold the count of the fields that each route of the sample site shows (and of AstroWind, when it is named). A change that moves a figure fails them. Look at the page before you write the new one: more fields with an element is not better by itself ([the fields of the sampled pages](../own-site.md#the-fields-of-the-sampled-pages)).

## 3. Make the behaviour observable

Many surviving mutants were in code whose effect the test could not see.

- **Guards with the same result on both paths.** Use a fake that returns a real value, then assert it was *not* called.
- **Path traversal guards.** Create real files where the traversal would land, so a broken guard would serve them.
- **"Must be skipped" logic.** Give the skipped thing content that would show up in the output if it were read.
- **Stale-answer counters.** Use three steps: start request A, invalidate it, start B, then let A answer. Check that A's answer is dropped.
- **Timing.** Fake `performance.now` with two `mockReturnValueOnce` calls, and use numbers whose rounding shows in the result.

## 4. Inputs: near misses and whole tables

- Regexes and matchers: add near-miss negatives (one character off, the wrong extension, a missing anchor). More positive cases do not kill regex mutants.
- Lookup tables and alias maps: use `it.each` over the whole table, not one sample row.
- Limits: test every value from 0 to the limit, and one past it.
- User keys: include `__proto__`, `constructor` and `toString` as inputs wherever a key comes from content or config. See [implementation.md](implementation.md) §1.
- Hand-kept lists: test them with real data (for example, every JS reserved word).

## 5. Dependencies, stubs and fakes

- When tests inject a dependency (`readSource`, `fetch`), add at least one test that uses the real default.
- Stub browser APIs that happy-dom lacks (`getAnimations`) on the prototype, and restore the original property descriptor afterwards.
- Mock `console` when a test checks logging, and restore it in `afterEach`.
- Plugin and integration hooks are plain functions. Call them directly, for example `hook.call({ resolve: vi.fn() }, ...)`, and pass `vi.fn()` helpers for hook tables such as `astro:config:setup`.
- If a file lists entrypoints by path, check that each path exists on disk.
- Vitest quirk: a `vi.fn` that rejects or throws can fail the test even when the code catches the error. Workaround: in the `vi.mock` factory, use a plain function that reads a mutable state object.

## 6. Every source file gets its own test file

A file can score well only through other files' tests and still have no direct test. `media.ts` and `keys.ts` were like this. When you add `foo.ts`, add `foo.test.ts` next to it.

## 7. Mutation testing (Stryker)

CI is the mutation gate. A coding agent or contributor does not need to run Stryker: CI scores the source files a change touches. A local run is optional and is described below. See [ci-pipeline.md](ci-pipeline.md).

- **Your part:** write the tests as sections 1 to 6 say, make sure the file's tests pass (`npx vitest run <file>`), push the branch **once the change is reviewable, not after every commit** (each push runs `fast`, `e2e` and `mutation-diff` again, 4 to 9 minutes; the push rules are in [ci-pipeline.md](ci-pipeline.md), "How often to push": 2 or 3 pushes per pull request, every known fix in one push, no polling of a run in progress). The `mutation-diff` job scores the source files you changed. For a branch with no pull request yet, a maintainer can run the `mutation-branch` workflow by hand ([ci-pipeline.md](ci-pipeline.md), section 1). It fails when the changed set is under 75, or a changed file is under 80 (a file's floor can be lowered only by `tooling/mutation-waivers.json`, with a reason and the change that classified the survivors).
- **Done when:** the survivors of your changed files are killed or classified (equivalent mutant, or noise), and the job is green. The survivors, with the original and the changed code, are in the job log. The score that counts is the CI one, not the green test run.
- **Never run `npx stryker run` directly.** A raw run puts its sandbox inside the repo, where a git call from a test or a mutant can reach the main checkout and change its branch, refs or config (it has happened three times).
- **An optional local preview of the CI score.** Nothing requires it. Someone who wants one can commit the change and run `node scripts/stryker-changed.ts --run` once, in the background. It scores the changed set the way `mutation-diff` does, so its survivors are the ones CI lists. It takes minutes to tens of minutes and refuses a dirty tree. A change with no new logic (CSS, markup, docs) has nothing for it to score. CI stays the gate. What the script does, from the repo root:
  - **The changed set** is the diff from the merge base of `origin/main` and `HEAD` (`--base <ref>` picks another base), so run `git fetch origin main` and commit first. A changed `foo.test.ts` counts as a change to `foo.ts`. Files that the base config's `mutate` list leaves out, and files with only types, are not mutated.
  - **Without `--run`** it only prints the plan (each group and its files) and starts no Stryker.
  - **With `--run`** it clears `reports/mutation-diff/`, then runs one group after another, each through `scripts/stryker-run.mjs` with `tooling/stryker/stryker.<group>.config.mjs`. A group that fails stops the run.
  - **The verdict** comes after the last group: a table per file, judged with the floors of `mutation-diff` and `tooling/mutation-waivers.json`. The table is printed and saved as `reports/mutation-diff/summary.json`; each group's reports are in `reports/mutation-diff/<group>/`.
  - **Exit code:** 0 when the set passes; not 0 when a floor is missed, a group fails or the plan cannot be made; 75 when the checkout changed twice during the run.
- **A local run on one file is for a tight loop:** a loop on one file that should take under 10 minutes, or one used while CI is down or out of minutes. Never a full run. Commit first (the script refuses a dirty tree), then, from the repo root:
  `node scripts/stryker-run.mjs <config> --mutate <files>`
  - `<config>` is the group's config: for `cms-server/src/`, `tooling/stryker/stryker.cms-preview.config.mjs` (`preview/`), `tooling/stryker/stryker.cms-save.config.mjs` (`save/`), `tooling/stryker/stryker.cms-documents.config.mjs` (`documents/`), `tooling/stryker/stryker.cms-git-ops.config.mjs` (`git/ops.ts`), `tooling/stryker/stryker.cms-git.config.mjs` (the rest of `git/`), `tooling/stryker/stryker.cms-codecs.config.mjs` (`codecs/` and `schema/`) or `tooling/stryker/stryker.cms-server.config.mjs` (the rest of `cms-server/src/`); `tooling/stryker/stryker.cms-editor.config.mjs` (`cms-editor/src/api/`); `tooling/stryker/stryker.serve.config.mjs` (`preview-render-server/src/serve/` and `preview-config.ts`), `tooling/stryker/stryker.preview.config.mjs` (`src/manifest/`), `tooling/stryker/stryker.renderer.config.mjs` (the rest of `preview-render-server/src/`), `tooling/stryker/stryker.protocol.config.mjs` or `tooling/stryker/stryker.contract.config.mjs`. `node scripts/stryker-changed.ts` prints the group of each changed file.
  - `--mutate` is required (comma-separated files or globs). The script adds `--force`, so every score is a fresh, full score for those files.
  - It runs a copy of `HEAD` under `%TEMP%\avc-stryker\` with no git repository above it, checks the main checkout's branch, `HEAD`, refs, local config and `node_modules` before and after, and copies nothing back if one of them changed. A change of refs alone (a branch made or deleted in the main checkout) prints a note and the results are kept. Any other change is named, and the run exits 75. Do not commit or switch branches while it runs.
  - If it refuses or reports a change, read its message. `node scripts/stryker-changed.ts --run` makes the plan again after a group exits 75 (the main checkout changed): the same plan runs that group once more, a changed plan runs from the start, and a second 75 stops the run. Do not retry by hand and do not fall back to `npx stryker run`.
  - A run takes tens of minutes for a file of 200 mutants. Run one at a time, in the background.
  - Results of this direct use of `stryker-run.mjs` are in `reports/stryker-runs/<stamp>/`. Score with the table's `% Mutation score` row for your file; ignore other rows.
- To check a survivor by hand, apply the mutant in the file, run that test file, then restore the file with `git checkout -- <file>`. Do this only with no Stryker run in progress.
- Mutants in module-level constants ("static" mutants) often survive under the Vitest runner, because modules are not reloaded for each mutant. Check them by hand and treat them as noise.
- A test that resets modules and re-imports an entry belongs outside the Stryker run, or must mock the modules it reloads (see [quality-tooling.md](quality-tooling.md)).
- Floors: coverage floors are per package (root `vitest.config.ts`): 80 lines, 90 functions, 80 branches and 80 statements for every package (see [quality-tooling.md](quality-tooling.md)). Mutation: 75 for the changed set and 80 per changed file (`mutation-diff`), 75 for the whole repo (`mutation-full`); above 90 is healthy.

## 8. Which checks for which change

Run the checks for what you changed, not the whole suite. `npm run check` runs every fast gate in one go; use it before a large change, not after every edit.

| Change | Run | Also |
| --- | --- | --- |
| Docs only | Nothing. Check the links and headings you changed. | |
| One package's source | `npx vitest run <test file>` for each changed file, then `npm run typecheck -w <package>` | `npm run lint` |
| A wire contract: `cms-contract/src/`, `preview-contract/src/`, `preview-protocol/src/` | `npx vitest related <changed files> --run`, then `npm run typecheck -w <package>` for the contract and for both ends that use it | `npm run test:e2e -w cms-server` and `npm run test:e2e -w preview-render-server` |
| The preview bridge: `preview-render-server/src/client/` | `npx vitest run <test file>`, for example `bridge-size.test.ts` for the size budget | `npm run test:browser -w preview-render-server -- <spec>` for the spec of the feature |
| The editor UI: `cms-editor/src/` | `npx vitest run <test file>`, then `npm run typecheck -w cms-editor` | `npm run test:browser -w cms-server -- <spec>` for the screen you changed |
| Dependencies or quality config: `package.json`, the lockfile, `biome.json`, `knip.json`, `tooling/` | `npm run check -- --fast` (every fast gate, one run) | `npm run audit` for a dependency change; it needs osv-scanner on PATH |

- **Browser tests** need a built preview bundle; section 11 explains the cache. Run only the spec of the feature you changed. Never run the whole browser suite locally (about 13 minutes; CI runs it on every push).
- **Typing lag** (`npm run measure:typing`): only for a change on the form's hot path (fields, the document form, list rows, form CSS, the save bar). Three runs on the final head; five only when any p95 is over 220 ms. The nightly measurement is the backstop.

## 9. Browser failure diagnostics

A failing cms-server browser spec can leave what its pages looked like. Set `BROWSER_FAILURE_DIR` to a folder (an absolute path, since the suite runs from `cms-server/`) and run `npm run test:browser -w cms-server`. It is unset by default, and then nothing is recorded. CI sets it to `e2e-output/browser-failures`, which the failed shard's artifact `e2e-output-shard-<n>` already uploads (the e2e and browser job runs as five shards).

- Per failed test, per browser context `cN` and open page `pN`, the folder gets `<test-name-slug>.cN.pN.png` (full page), `.html` (the DOM), `.url.txt`, `.console.txt` (console messages and page errors, up to the end of the test) and `<test-name-slug>.cN.trace.zip`. A passing test writes nothing; its trace is discarded.
- Open a trace with `npx playwright show-trace <file>.trace.zip` (actions, DOM snapshots, network and console on a timeline).
- The code is `test/helpers/failure-diagnostics.ts`, wired in by `withRig`. A spec that opens contexts through `browserOf().newContext()` needs no change; a context closed by the spec stays open until `withRig` has captured it.
- **The test font.** `withRig`'s module makes every Chromium a spec launches load a fixed, wide font (DejaVu Sans, `cms-server/test/fixtures/fonts/`) as the font of the editor page, so text widths, and so layout checks such as "one row", are the same on Windows and Linux. A layout that fits in it fits in Segoe UI and the usual Linux fonts. The preview frame keeps the site's fonts. For screenshots that show the real fonts, run with `BROWSER_TEST_FONT=off`. The code is `test/helpers/browser-test-font.ts`.
- A click inside the preview frame uses `clickInFrame` (`cms-server/test/browser/frame-click.ts`): Playwright aims without the frame's CSS scale, and a miss does not fail.

## 10. Flaky tests

A test that fails now and then: run its spec at most 10 times in a row on your machine, then describe what you saw in the pull request. For more runs, ask a maintainer to run `repeat-spec.yml` on CI, in parallel ([ci-pipeline.md](ci-pipeline.md), "Hunting a flake").

## 11. Cached builds

The browser and end-to-end suites need a built sample-site preview bundle, and the editor needs its bundle. Both are cached by a content hash (`scripts/lib/build-cache.ts`, keys in `scripts/lib/bundle-keys.ts`), so a run whose inputs did not change skips the build.

- **The key** is a hash of everything the build reads. For the preview bundle: `preview-render-server/src` and `sites`, the site config the build is given and that config's own folder (a fixture site keeps its pages next to it), `sample-site`, the source of `preview-protocol`, `preview-contract` and `cms-contract`, `package-lock.json`, the Node version, platform and CPU, `SAMPLE_SITE_FIXTURES` and `PREVIEW_DEV`. For the editor: `cms-editor/src`, its `tsconfig.json`, `package.json` and build script, the same three packages, the root `package.json` (the version it embeds) and `package-lock.json`. Any change gives a new key. Add a path to the key when a build starts to read a new folder.
- **Where:** `cms-server/.build/bundle-cache/`, `preview-render-server/.build/bundle-cache/` and `cms-editor/.build/bundle-cache/`, all git-ignored, one folder per key; the six newest are kept. A run copies the entry into its own folder (the entry itself is never served), so a test may change its copy. The pruner never removes the key of the current run, and never an entry that has a lock.
- **Safety:** an entry is built in place (a build writes its own output path into some files, so it must be built where it is kept), and a digest of its files is written last. An entry that lacks the digest or no longer matches it (a half-written or damaged one) is removed and built again, never served. A build that fails leaves no entry.
- **Two runs of one key at once** (two terminals): the build holds a `<key>.lock` folder, made with `mkdir` so only one process gets it. A run that finds the lock held does not wait: it builds into its own folder and leaves the cache alone. A lock older than 5 minutes belongs to a run that died and is taken over. Pruning never removes an entry that has a lock.
- **Which path a run reads:** the running server reads its own copy (`--out` or `PREVIEW_BUILD_DIR`), static files included, not the entry. The copy keeps the absolute paths the build baked into three server files (`entry.mjs`, the `server_*` and `_astro_assets_*` chunks: `client`, `outDir`, `srcDir`, `serverDir`), but the Node adapter and Astro's image code only use them to work out a folder relative to the running file, so they are not followed to the entry. Checked by changing a CSS file in a copy: the server returned the copy's text, and pages, `/_astro` assets and the sample-site images were served with the entry removed. A write into a copy (a test changing its server code or static files) therefore never reaches the entry, and the entry's digest stays true.
- **`NO_BUNDLE_CACHE=1`** skips the cache: every build runs and nothing is read or stored. Use it to check that a failure is not a stale build. `npm run build -w cms-editor` honours it too.
- **CI:** the cache folders can be restored with `actions/cache` keyed on the same inputs; the key is computed in code, so print it (`editorBundleKey`, `previewBundleKey`) rather than rebuilding it in YAML.

## Checklist for a new test file

- [ ] Fixtures are built per test, not at `describe` level.
- [ ] Assertions use exact values.
- [ ] Each guard has a test where breaking it would change the outcome.
- [ ] Regexes have near-miss negatives, and tables are covered with `it.each`.
- [ ] Prototype keys are tried wherever user keys are accepted.
- [ ] At least one test uses the real default of each injected dependency.
- [ ] The targeted tests passed locally before the push, and the branch took 2 or 3 pushes (more means a failure CI found that a local run would have found).
- [ ] `mutation-diff` finished on the last push and is green (or the `no-mutation` label is set for an allowed reason), and the survivors of the changed files were read.
