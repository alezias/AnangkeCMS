# Development

How to work on AnangkeCMS. To use it, start with [getting started](getting-started.md). To contribute, read [CONTRIBUTING.md](../CONTRIBUTING.md) first.

## The rules in one page

- **Strict TypeScript, no build step.** Node runs `.ts` by stripping types (`erasableSyntaxOnly`: no `enum`, no `namespace`; imports use the `.ts` extension). Vite compiles what goes into a bundle; `tsc` only type-checks. No `any` outside tests.
- **LF line endings** in every file. `.gitattributes` and `.editorconfig` enforce it; if a diff shows a whole file changed, check for CRLF first.
- **One test file per source file** (`*.test.ts` next to it), run with Vitest. Glue with top-level side effects (`build.ts`, `start.ts`) is covered end to end and left out of the coverage floors.
- **Real Astro in tests.** Render real `.astro` fixtures through the container API; do not mock the renderer. Pass dependencies in (`win`, `fetch`) instead of module mocking.
- **Comments:** brief but thorough, on every function and route.
- **The preview node never writes to the site** and holds no credentials.
- **The sample site holds only what a connected site keeps in its own repository:** `anangke.json`, `data-cms` marks, a `cms:updated` listener, and the `cms/` folder its container image is built from. What only this workspace needs, such as its test hints, stays in `preview-render-server/sites/<site>.config.ts`. A mark never reaches a live build.
- **The sample site is a realistic stand-in, not the spec.** For every pattern in it, the CMS must never break or silently corrupt the site: each part previews and saves correctly, or is read-only or simplified with a documented limit. Full support goes to patterns common across Astro sites, not to one template's quirks.

The detailed rules: [implementation](development/implementation.md) (each one comes from a bug mutation testing found) and [testing](development/testing.md). The checks that guard a change: [quality tooling](development/quality-tooling.md) and the [CI pipeline](development/ci-pipeline.md). The design and its reasons: [how it works](how-it-works.md) and [decisions](decisions.md).

## Where to start

Find the folder of your change, then read the page that explains it. The checks for each kind of change are in [testing](development/testing.md#8-which-checks-for-which-change).

| If you change | Folder | Read |
| --- | --- | --- |
| Saves, publish, git sync, the build check | `cms-server/src/save/`, `cms-server/src/sync/`, `cms-server/src/git/` | [CMS server](cms-server.md) |
| The HTTP API and its request guard | `cms-server/src/http/` | [CMS server](cms-server.md) |
| The CMS config, or a site's config | `cms-server/src/config/` | [configuration](configuration.md) |
| The browser editor: forms, drafts, the preview frame | `cms-editor/src/` | [CMS editor](cms-editor.md) |
| The preview renderer and the overlay | `preview-render-server/src/render/`, `preview-render-server/src/overlay/` | [preview render server](preview-render-server.md) |
| The bridge that runs in the previewed page | `preview-render-server/src/client/` | [preview render server](preview-render-server.md) |
| A wire contract (both ends use it) | `cms-contract/src/`, `preview-contract/src/`, `preview-protocol/src/` | [CMS server](cms-server.md), [preview render server](preview-render-server.md) |
| The preview's site config | `preview-render-server/sites/` | [configuration](configuration.md) |
| Tests | `*.test.ts` beside its source (unit); `cms-server/test/`, `preview-render-server/test/` (end to end and browser) | [testing](development/testing.md) |
| The checks, the scripts, the git hooks | `scripts/`, `tooling/`, `.githooks/` | [quality tooling](development/quality-tooling.md) |
| The CI workflows | `.github/workflows/` | [CI pipeline](development/ci-pipeline.md) |

## Set up

```sh
npm ci            # once: installs every workspace package
npm run fixture:deps  # once: the three e2e fixtures with their own Astro have their own lock files, not a workspace
npm run doctor    # checks Node, git, the *.localhost names, the ports and the config
```

Node 26 (`.node-version`) and git 2.29 or newer. To run the CMS on the sample site: `npm run demo`.

## Run things

```sh
cd preview-render-server
npm run build:sample   # preview build of sample-site (--dev adds /__dev/memory; ~10 s warm)
npm run start:sample   # http://localhost:4401, no gate (PREVIEW_INSECURE=1): local only
npm run typecheck
npm test               # unit tests
(cd .. && npm run coverage)   # root script: unit tests + coverage report, with floors
npm run test:e2e       # builds into .build/e2e-*, real server, HTTP checks and budgets
npm run test:browser   # Chromium browser tests (the iframe, the bridge, hydration)
```

The sample site's test-only pages (`sample-site/src/fixture-pages`, served under `/fixtures`) and its `fixtures` collections are built only with `SAMPLE_SITE_FIXTURES=1`. The test harnesses set it; `npm run demo`, `build:sample` and production builds do not, so they have no fixture page.

To run the CMS itself (the editor, saves, publish, the preview as a child process), copy `cms.config.example.ts` to `cms.config.ts` and run `npm start` from the repo root; the walk-through is in [run the CMS on your own site](own-site.md), and the config and git access are in the [configuration reference](configuration.md). The editor opens at the `origins.cms` of that config, for example `http://cms.localhost:4400/`. `npm run dev:remote -w cms-server` makes a local bare remote for a first try.

From the repo root, `npm run check` runs the fast quality gates (`-- --e2e` adds the end-to-end and browser suites, `-- --all` adds mutation testing; timings in [quality tooling](development/quality-tooling.md)). `npm run graph` draws the module graph; `npm run measure:memory` and `npm run measure:listing -- --posts=N` repeat the measurements.

When you change code, run the tests for that code, not the whole suite: `npx vitest run <file>`.

## Environment notes

- **Astro 7 detects AI agents** and backgrounds `astro` commands. From an agent, unset the markers: `env -u AI_AGENT -u CLAUDECODE -u CLAUDE_CODE_ENTRYPOINT -u CLAUDE_CODE_CHILD_SESSION -u CLAUDE_AGENT_SDK_VERSION <cmd>`. The end-to-end setup already does this for its child processes; a person in a terminal does not need it.
- **Memory can be tight.** Measure private memory, not working set, because Windows trims the latter. Avoid parallel installs and builds.
- **npm 11 blocks install scripts** unless approved (`npm install-scripts approve <pkg>`).
- **`localhost` may resolve to IPv6** for servers started without `HOST=127.0.0.1`. Use matching hosts when polling.
- **Developed on Windows 11.** Linux is covered by CI on every change; macOS has a weekly smoke run.

## Gotchas already hit

- **The build folder must be inside the workspace.** Prerendering and the built server resolve packages from `node_modules`; a build in the OS temp folder fails.
- **A relative `outDir` resolves against the site root,** not the render server. `site-config.ts` makes every path absolute.
- **The virtual module exists only during a build.** Unit tests alias it to a fillable double (`test/fixtures/virtual-preview-islands.ts`).
- **Swapped-in HTML does not re-run component `<script>`s,** and the container writes dev-only script references that the route strips.
- **Under happy-dom, `URL` is the DOM's,** which `node:fs` rejects. Use paths.
- **`experimental_AstroContainer` can change in any Astro release.**
- **`resolveId` never sees `astro:content`** (Astro resolves it first). The overlay works with a `transform` hook, `enforce: 'post'`, that rewrites the import in modules under the site's `src/`.
- **Some templates declare peers only up to an older Astro.** npm needs `--legacy-peer-deps` for them; they work in practice.

## Worktrees

A worktree is optional. It lets you work on one change while the main checkout stays on `main`. `npm run worktree -- new` makes a branch `task/<id>-<slug>` from `main` and a worktree next to the repo, in `..\avc-wt\<id>`, with its own packages. The id must look like `1.2a`.

```sh
npm run worktree -- new 1.2a my-change          # branch from main, worktree, then npm ci in it
npm run worktree -- link <dir>                  # unlink any link into the main checkout, then npm ci in the worktree
npm run worktree -- remove <dir> [--force]      # unlink outside links, delete the folder, then git worktree prune; keeps the branch
```

- **Each worktree installs its own packages.** `new` and `link` run `npm ci --prefer-offline` in the worktree and make no link into the main checkout, so no deletion in a worktree can reach main's packages. The cost, measured on this repo: about 78 s and 514 MB (32,673 files) per worktree, with a warm npm cache. A dependency change needs nothing special: the worktree's own `package.json` and lockfile are what `npm ci` reads.
- **`link` also cleans an older worktree.** A worktree made by an earlier version of `link` has `node_modules` made of junctions into main, and may have other junctions into main. `link` unlinks every link that points outside the worktree first, as a link and without following it, scans again, and installs only when none is left. If one cannot be unlinked the message names it and nothing is installed; remove it by hand and run `link` again.
- **Run `node scripts/doctor.ts` first,** from the main checkout or from a worktree. It checks the main checkout's packages (the Astro binary and the `astro`, `@astrojs/react`, `@biomejs/biome` and `vitest` folders); when they are damaged it says to run `npm ci` in the main checkout, not in the worktree.
- **Remove a worktree with `remove`, never another way.** Do not use `git worktree remove`, `rm -rf` or the file explorer: in a worktree made by an older `link`, on Windows they delete through the `node_modules` junctions (and any link in `.build`) into main's packages and empty them. `remove` first finds every link in the folder, at any depth, that points outside it, unlinks each one without following it, and prints how many it unlinked. It scans again and deletes nothing if a link is left, or if one cannot be unlinked; the message names the link, so remove it by hand and run `remove` again. It refuses the main checkout and any folder that is not a worktree of this repo. Its `git worktree prune` also drops the records of other worktrees whose folder is missing. If `remove` stops on a locked file, close what holds it and run `remove --force` again. `remove` refuses a locked worktree even with `--force`; run `git worktree unlock <dir>` first. It also refuses a worktree with a submodule, or a merge or rebase in progress, unless `--force`.

## Pull requests and CI

Work on a branch, push it and open a pull request. CI runs `fast gates`, `e2e and browser` and `mutation on changed files`, plus CodeQL and a dependency audit; `fast gates` and `e2e and browser` block the merge. Each push runs every check again, so run the targeted tests locally first and push when the change is reviewable. What each job checks, how to read a failure and the mutation rules are in the [CI pipeline](development/ci-pipeline.md). Stryker runs in CI; a local run is the exception and goes through `scripts/stryker-run.mjs`, never `npx stryker run`.
