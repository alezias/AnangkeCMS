// The cms.config.ts schema. Strict everywhere: an unknown
// key is an error, so a typo such as `brnach` fails at start instead of being ignored.
import { labelProblem, permalinkProblem } from 'preview-contract';
import { z } from 'zod';
import { folderSegmentsOf } from '../media/public-images.ts';

// A site name is a folder name under `.cms/`, so it must be a single safe segment.
export const SITE_NAME = /^[a-z0-9][a-z0-9-]*$/;
export const SITE_RULE =
  'must be lower-case letters, digits and hyphens, starting with a letter or digit';

// Both separators count, so a Windows path is refused the same way on any OS:
// absolute (`/x`, `\x`, `C:x`) or with a `..` segment.
function isInsideFolder(path: string): boolean {
  if (
    path.startsWith('/') ||
    path.startsWith('\\') ||
    /^[A-Za-z]:/.test(path)
  ) {
    return false;
  }
  return path !== '' && !path.split(/[\\/]/).includes('..');
}

function insideFolder(message: string) {
  return z.string().refine(isInsideFolder, { error: message });
}

// The hosts an origin may name: the same rule the preview node applies to its editor origins (preview-render-server
// serve/settings.ts). A wildcard such as `*.example.com` is not a host, and the editor writes the origin into its CSP.
const PLAIN_ORIGIN = /^https?:\/\/(\[[0-9a-f:.]+\]|[a-z0-9.-]+)(:\d+)?$/i;

// An origin is scheme, host and port only: http or https, no path, query, hash or
// credentials, and a plain host. The result is the normalised origin (`https://x.test/` becomes `https://x.test`).
export function originOf(value: string): string | undefined {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return undefined;
  }
  const isWeb = url.protocol === 'http:' || url.protocol === 'https:';
  const isBare =
    url.pathname === '/' &&
    url.search === '' &&
    url.hash === '' &&
    url.username === '' &&
    url.password === '';
  return isWeb && isBare && PLAIN_ORIGIN.test(url.origin)
    ? url.origin
    : undefined;
}

/** True when `value` is already a plain origin: what `originOf` returns for it, and nothing it would change. */
export function isPlainOrigin(value: string): boolean {
  return originOf(value) === value;
}

export const ORIGIN_MESSAGE =
  'must be an http or https origin: scheme, host and port only';

const origin = z.string().transform((value, ctx) => {
  const normalised = originOf(value);
  if (normalised === undefined) {
    ctx.addIssue({ code: 'custom', message: ORIGIN_MESSAGE });
    return z.NEVER;
  }
  return normalised;
});

// Formats a collection can create (JSON, YAML, Markdown, MDX). Hand-kept:
// it is the create-able part of the format union in preview-contract/src/manifest.ts,
// without the read-only `toml` and `other`.
const newEntryFormat = z.enum(['json', 'md', 'mdx', 'yaml']);

/** A template or label the settings file of a site accepts too, refused for the same reason. */
function textWithout(problem: (value: string) => string | undefined) {
  return z.string().superRefine((value, ctx) => {
    const message = problem(value);
    if (message !== undefined) ctx.addIssue({ code: 'custom', message });
  });
}

// A permalink template is the path of a document's page on the preview origin, with `{id}` where the document id goes. A
// label is what a collection is called in the editor.
const permalink = textWithout(permalinkProblem);
const label = textWithout(labelProblem);

const CollectionEntry = z.strictObject({
  newEntryFormat: newEntryFormat.optional(),
  permalink: permalink.optional(),
  label: label.optional(),
});

// Collection names come from the user. `z.record` writes each key with `obj[key] = value`,
// which drops a `__proto__` name, so the entries are checked one by one and the map is
// built with `Object.fromEntries`.
const collections = z
  .custom<Record<string, unknown>>(
    (value) =>
      typeof value === 'object' && value !== null && !Array.isArray(value),
    { error: 'collections must be an object' },
  )
  .transform((input, ctx) => {
    const entries: Array<[string, z.output<typeof CollectionEntry>]> = [];
    for (const [name, value] of Object.entries(input)) {
      const result = CollectionEntry.safeParse(value);
      if (result.success) {
        entries.push([name, result.data]);
      } else {
        for (const issue of result.error.issues) {
          ctx.addIssue({
            code: 'custom',
            path: [name, ...issue.path],
            message: issue.message,
          });
        }
      }
    }
    return Object.fromEntries(entries);
  });

const CmsConfigSchema = z
  .strictObject({
    site: z.string().regex(SITE_NAME, { error: `site ${SITE_RULE}` }),
    remote: z.string().min(1),
    branch: z.string().min(1).default('main'),
    siteDir: insideFolder(
      'siteDir must be a relative path inside the repo',
    ).default('.'),
    previewSiteConfig: insideFolder(
      'previewSiteConfig must be a relative path inside the workspace',
    ),
    origins: z.strictObject({ cms: origin, preview: origin }),
    publish: z
      .strictObject({
        buildCheck: z.enum(['always', 'auto', 'never']).default('auto'),
      })
      .prefault({}),
    media: z
      .strictObject({
        folder: insideFolder(
          'media.folder must be a relative path inside the site',
        ).default('src/assets/uploads'),
        publicFolder: z
          .string()
          .refine((value) => folderSegmentsOf(value) !== undefined, {
            error: 'media.publicFolder must be a relative path inside public/',
          })
          .transform((value) => (folderSegmentsOf(value) ?? []).join('/'))
          .default('images'),
      })
      .prefault({}),
    // At most 299: the poll loop (sync/poll.ts) syncs only while a session, five minutes long, is open.
    syncIntervalSeconds: z
      .number()
      .int()
      .positive()
      .max(
        299,
        'syncIntervalSeconds must be 299 or less: the sync runs only while a session is open, and a session lasts five minutes',
      )
      .default(60),
    collections: collections.default({}),
    git: z
      .strictObject({
        author: z.string().min(1).default('AnangkeCMS <cms@localhost>'),
      })
      .prefault({}),
  })
  .superRefine((config, ctx) => {
    if (config.origins.cms === config.origins.preview) {
      ctx.addIssue({
        code: 'custom',
        path: ['origins', 'preview'],
        message: 'origins.cms and origins.preview must differ',
      });
    }
  });

/** Every key of cms.config.ts. A site's settings file refuses all of them but `collections`. */
export const CONFIG_KEYS = Object.keys(CmsConfigSchema.shape);

export type CmsConfig = z.output<typeof CmsConfigSchema>;

/** Parses a raw config value. Throws a `ZodError` that lists every problem. */
export function parseConfig(raw: unknown): CmsConfig {
  return CmsConfigSchema.parse(raw);
}

/** True when origins.cms and origins.preview name the same host, whatever their ports. Cookies ignore the port
 *  so such a pair shares its cookies. Start-up logs a warning for it; it is not an error. */
export function originsShareHost(origins: CmsConfig['origins']): boolean {
  return new URL(origins.cms).hostname === new URL(origins.preview).hostname;
}
