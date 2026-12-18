// Test double for the `virtual:preview-static` module that the integration generates during a real build (aliased in
// vitest.config.ts). The virtual:preview-site double re-exports these, as the generated module does.
import os from 'node:os';
import path from 'node:path';

export const manifestDir = path.join(
  os.tmpdir(),
  `preview-manifest-test-${process.pid}`,
);
export const urlRules = { base: '/', trailingSlash: 'ignore' as const };
export const markdownBodies = false;
