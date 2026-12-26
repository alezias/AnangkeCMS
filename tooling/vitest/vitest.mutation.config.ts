// The Vitest config that Stryker runs (stryker.config.json, vitest.configFile).
// Stryker takes one config per run, so it lists every package's unit tests as
// projects. The list is shared with the unified coverage run (vitest.config.ts).
import {
  configDefaults,
  defineConfig,
  type TestProjectConfiguration,
  type TestProjectInlineConfiguration,
} from 'vitest/config';
import { availableParallelism } from 'node:os';
import { UNIT_PROJECTS } from '../../vitest.projects.ts';

const EDITOR_APP_PROJECT = 'cms-editor-app';
const MAIN_TEST = 'src/main.test.tsx';
const SAMPLE_SITE_TEST = 'src/model/added-elements.test.ts';

function isEditorAppProject(
  project: TestProjectConfiguration,
): project is TestProjectInlineConfiguration {
  return (
    typeof project === 'object' &&
    !(project instanceof Promise) &&
    project.test?.name === EDITOR_APP_PROJECT
  );
}

// cms-editor/src/main.test.tsx is left out of this run only: main.tsx is not mutated, and that test re-imports the entry
// graph per test, which would count every imported module's load-time code as covered by a test that asserts none of it.
// added-elements.test.ts builds the sample site's schemas, and Stryker's sandbox has no sample site (ignorePatterns).
// The project is found by name, and a missing project throws, so a rename cannot turn the exclusion off silently.
function leaveEditorTestsOut(
  projects: TestProjectConfiguration[],
): TestProjectConfiguration[] {
  if (!projects.some(isEditorAppProject)) {
    throw new Error(
      `No Vitest project named "${EDITOR_APP_PROJECT}" in vitest.projects.ts, so its tests cannot be left out of the Stryker run.`,
    );
  }
  return projects.map((project) => {
    if (!isEditorAppProject(project)) return project;
    return {
      ...project,
      test: {
        ...project.test,
        exclude: [
          ...(project.test?.exclude ?? configDefaults.exclude),
          MAIN_TEST,
          SAMPLE_SITE_TEST,
        ],
      },
    };
  });
}

const projects = leaveEditorTestsOut(UNIT_PROJECTS);

// Stryker copies the repo into .stryker-tmp/sandbox-*, inside the real checkout. A mutant that
// changes the cwd of a git call would then find the real repo and could run `checkout --force`
// in it (happened 2026-11-03). The ceiling stops git's search for a repo at the sandbox folder.
if (process.cwd().includes('.stryker-tmp')) {
  process.env.GIT_CEILING_DIRECTORIES = process.cwd();
}

export default defineConfig({
  test: {
    projects,
    // The same cap as the root unit run. The renderer project carries it too, and Vitest refuses projects that differ.
    maxWorkers: Math.max(1, Math.min(5, availableParallelism() - 1)),
  },
});
