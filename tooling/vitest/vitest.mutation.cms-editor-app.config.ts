// Scoped Vitest config for Stryker runs of group cms-editor-app (cms-editor/src). The tests run in
// happy-dom, set per file by their `@vitest-environment` comment. Use: see stryker.cms-editor-app.config.mjs.
// src/main.test.tsx is left out: main.tsx is not mutated, and that test re-imports the entry graph per test.
// src/model/added-elements.test.ts is left out: it builds the sample site's schemas, and the sandbox has no sample site.
import { defineConfig } from 'vitest/config';

if (process.cwd().includes('.stryker-tmp')) {
  process.env.GIT_CEILING_DIRECTORIES = process.cwd();
}

export default defineConfig({
  test: {
    projects: [
      {
        test: {
          name: 'cms-editor-app',
          root: 'cms-editor',
          include: ['src/**/*.test.{ts,tsx}'],
          exclude: [
            '**/node_modules/**',
            'src/main.test.tsx',
            'src/model/added-elements.test.ts',
          ],
        },
      },
    ],
  },
});
