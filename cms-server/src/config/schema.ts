// The cms.config.ts schema. Strict everywhere: an unknown
// key is an error, so a typo such as `brnach` fails at start instead of being ignored.
import { z } from 'zod';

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

const PERMALINK_PLACEHOLDER = '{id}';

/**
 * A permalink template: the path of a document's page on the site, with `{id}` where the document id goes. It is a path on
 * the preview origin, so it starts with one `/`, names no scheme and no host, and has no query, fragment or `..` segment.
 */
const permalink = z.string().superRefine((value, ctx) => {
  const refuse = (message: string): void => {
    ctx.addIssue({ code: 'custom', message });
  };
  if (!value.startsWith('/') || value.startsWith('//'))
    return refuse('permalink must start with a single "/"');
  if (value.includes('://') || value.includes('\\'))
    return refuse('permalink must be a path: no scheme, host or backslash');
  if ([...value].some((char) => char.charCodeAt(0) < 0x20 || char === '\x7f'))
    return refuse('permalink must not contain control characters');
  if (value.includes('//'))
    return refuse('permalink must not contain an empty path segment ("//")');
  if (value.includes('?') || value.includes('#'))
    return refuse('permalink must not contain "?" or "#"');
  if (value.split('/').includes('..'))
    return refuse('permalink must not contain ".."');
  if (value.split(PERMALINK_PLACEHOLDER).length !== 2)
    return refuse('permalink must contain exactly one {id}');
});

const LABEL_MAX_LENGTH = 80;

/** What a collection is called in the editor: some text, on one line, no longer than 80 characters. */
const label = z.string().superRefine((value, ctx) => {
  const refuse = (message: string): void => {
    ctx.addIssue({ code: 'custom', message });
  };
  if (value.trim() === '') return refuse('label must not be empty');
  if (value.length > LABEL_MAX_LENGTH)
    return refuse(`label must be at most ${LABEL_MAX_LENGTH} characters`);
  if ([...value].some((char) => char.charCodeAt(0) < 0x20 || char === '\x7f'))
    return refuse('label must be one line of text, with no control characters');
});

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
