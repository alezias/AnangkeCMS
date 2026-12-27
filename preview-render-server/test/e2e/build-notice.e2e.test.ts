// End-to-end: the sample site has no middleware, so its build logs no middleware notice. The suite builds it with the Astro
// the workspace installs: 7.4.x in the required run, and the newest release in the weekly Astro canary. A change in Astro
// that made every site warn would fail here.
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, inject, it } from 'vitest';
import { MIDDLEWARE_WARNING } from '../../src/middleware-probe.ts';
import { BUILD_LOG } from '../support/preview-server.ts';

describe('the build log of the sample site', () => {
  it('has no middleware notice, as the sample site has no middleware', () => {
    const log = fs.readFileSync(
      path.join(inject('buildDir'), BUILD_LOG),
      'utf8',
    );
    expect(log).not.toContain(MIDDLEWARE_WARNING);
  });
});
