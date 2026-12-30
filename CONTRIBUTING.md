# Contributing to AnangkeCMS

Thanks for looking. The project is an early release with one maintainer, so this page is short and says plainly what helps.

## Report a bug

1. In the editor, press **?** at the right end of the status bar, then **Report a problem**. It downloads `anangkecms-diagnostics.json`. If the editor does not start, skip this step: the form says what to write instead.
2. [Open an issue](https://github.com/alezias/AnangkeCMS/issues/new/choose) and choose **Problem report**. Say what you did, what you expected and what happened.

Issues are public. Read the diagnostics file before you attach it and remove anything you do not want to share. For a security problem, do not open an issue: see [SECURITY.md](SECURITY.md).

## Suggest a feature

Open an issue and choose **Feature request**. Describe the problem you want solved before the solution. The release has known gaps (see "Known limits" in the [README](README.md)); check them first.

## Send a pull request

Open an issue first for anything beyond a typo or a small fix, so we can agree on it before you write code. Then:

1. Fork the repository and create a branch from `main`.
2. Set up: Node 26 and git, then `npm ci` at the repository root. [docs/development.md](docs/development.md) has the commands, the rules and the gotchas.
3. Make the change, small and focused. Follow the rules in [`docs/development/implementation.md`](docs/development/implementation.md) (strict TypeScript, no build step, LF line endings) and add tests as described in [`docs/development/testing.md`](docs/development/testing.md).
4. Run the tests for the code you changed, for example `npx vitest run <file>`, and the type check of its package, for example `npx tsc -p cms-editor`. Then lint: `npm run lint`.
5. Open a pull request against `main` and fill in the template.

CI runs lint, type checks, unit and end-to-end tests, a browser suite, mutation testing on the files you changed, CodeQL and a dependency audit. `fast gates` and `e2e and browser` must pass before a merge. [`docs/development/ci-pipeline.md`](docs/development/ci-pipeline.md) says what each job checks and how to read a failure.

`npm run check` runs the fast local gates; `npm run check -- --e2e` adds the end-to-end and browser suites, and `npm run check -- --all` adds everything, mutation testing included. The full set takes a while: use it before a large change, not after every edit.

## Code of conduct

Everyone taking part follows the [code of conduct](CODE_OF_CONDUCT.md).

## License

By contributing you agree that your contribution is licensed under the [Apache License 2.0](LICENSE).
