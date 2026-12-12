// Scoped Vitest config for Stryker triage runs on cms-contract/src (the `cms-contract` group). Stryker reads it through
// tooling/stryker/stryker.cms-contract.config.mjs:  node scripts/stryker-run.mjs tooling/stryker/stryker.cms-contract.config.mjs --mutate "<files>"
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    projects: [
      {
        test: {
          name: 'cms-contract',
          root: 'cms-contract',
          include: ['src/**/*.test.ts'],
        },
      },
    ],
  },
});
