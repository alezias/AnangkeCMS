// The start-up check of the site's packages. A clone's build resolves astro
// from the clone's site folder, upward through the node_modules folders. The workspace has the packages, so a clone
// inside the workspace builds. A clone outside it finds none, and the build would fail later and less clearly. So
// the check fails at start-up, and its message names the folder and the rule. The run calls it.
import { createRequire } from 'node:module';
import path from 'node:path';

/** The code of the error for a site folder that does not resolve astro. */
const DEPENDENCIES_MISSING = 'dependencies-missing';

// The rule the user is told to follow. The message repeats it, so the fix is in the error itself.
const RULE =
  'Rule: keep the config inside the workspace, so the site resolves its packages from the workspace node_modules.';

// In hosted mode the clone is under DATA_DIR, wherever the config is. A link to the packages from elsewhere is
// no way around it: Astro fails a build whose packages share no parent folder with the site. The site's packages
// are beside the config: the site's image installs them there.
function hostedRule(folder: string): string {
  return `Rule: in hosted mode the clone is under DATA_DIR, and it must find the site's packages in a node_modules folder above it. They belong in ${path.join(folder, 'node_modules')}: set DATA_DIR to a folder inside ${folder}, such as ${path.join(folder, 'data')}.`;
}

/** Thrown when astro does not resolve from a site folder. `code` is `dependencies-missing`. */
export class DependenciesMissingError extends Error {
  readonly code = DEPENDENCIES_MISSING;

  /** The error names the folder that does not resolve astro, and the rule that applies. `hostedFolder`, given in hosted mode only, is the folder the site's packages belong in. */
  constructor(siteFolder: string, hostedFolder?: string) {
    const rule =
      hostedFolder === undefined
        ? RULE
        : hostedRule(path.resolve(hostedFolder));
    super(
      `${DEPENDENCIES_MISSING}: astro cannot be resolved from ${siteFolder}. ${rule}`,
    );
    this.name = 'DependenciesMissingError';
  }
}

/**
 * Resolves astro from `siteFolder`, the way the build does (from the `package.json` of the folder, upward), and
 * returns the path of astro's entry. Throws `DependenciesMissingError` when it does not resolve; `hostedFolder`
 * picks the rule its message states.
 */
export function checkAstroResolves(
  siteFolder: string,
  hostedFolder?: string,
): string {
  const folder = path.resolve(siteFolder);
  try {
    return createRequire(path.join(folder, 'package.json')).resolve('astro');
  } catch {
    throw new DependenciesMissingError(folder, hostedFolder);
  }
}
