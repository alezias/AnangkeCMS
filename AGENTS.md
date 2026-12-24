# AGENTS.md

Guidance for coding agents and human reviewers. It is read by any agent that follows the `AGENTS.md` convention; `CLAUDE.md` imports it for Claude Code. The full set of rules is in [docs/development.md](docs/development.md).

## Rules

- **Keep changes focused.** The smallest complete change that follows the existing patterns. No unrelated refactoring, no new dependency without a clear benefit.
- **No task ids in comments.** Do not write task numbers, workplan names or internal design names in code comments; say the reason in words.
- **Strict TypeScript.** Explicit types. No `any`, except in tests when needed. Infer or import types instead of writing them again.
- **Edit, do not rewrite.** Change the lines that need it; do not rewrite whole files. In an `.astro` or UI component, change only the script frontmatter or only the template when only one needs to change.
- **Run targeted checks.** Run the unit and end-to-end tests of the code you changed (`npx vitest run <file>`), not the whole suite. When a test fails, read the failing assertion, not the whole stack trace.
- **LF line endings** in every file, never CRLF. `.gitattributes` and `.editorconfig` enforce it; if a diff shows a whole file changed, check for CRLF first (`git diff --ignore-cr-at-eol --stat`).

Before implementing code, read [docs/development/implementation.md](docs/development/implementation.md). Before writing or changing tests, read [docs/development/testing.md](docs/development/testing.md). For the folder and the page of each kind of change, see [where to start](docs/development.md#where-to-start).

## What to review

Our own code, in rough priority order.

| Path | Why it is worth reviewing |
| --- | --- |
| `cms-server/src/` | Saves, git sync, publish, build check, the HTTP API and its request guard |
| `cms-editor/src/` | The browser editor: forms, drafts, the preview frame |
| `cms-contract/src/`, `preview-contract/src/`, `preview-protocol/src/` | The wire contracts. A change ripples to both sides |
| `preview-render-server/src/` | The preview renderer, the overlay and the bridge that runs inside the previewed page |
| `*/test/e2e/`, `cms-server/test/browser/` | End-to-end and browser tests. Look for flaky or weakened assertions |
| `scripts/check.ts`, `.githooks/` | The quality-check runner and the git hooks |

Config that sets the quality bar (review when it changes, since a loosened rule silently weakens every other review): `biome.json`, `knip.json`, `tooling/dependency-cruiser/dependency-cruiser.cjs`, `tooling/stryker/stryker.config.json`, `vitest.config.ts` (coverage floors), `tooling/security/osv-scanner.toml`, `tooling/mutation-waivers.json`, `package.json` files.

Docs worth a read when behavior changes: `docs/`. Check the doc and the code still agree.
