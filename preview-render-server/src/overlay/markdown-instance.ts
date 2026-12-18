// The site's one Markdown renderer, shared by the content shim (drafts) and
// the warm-up route, so warming up pays for the renders that follow.
// virtual:preview-site stays a static import: the warm call loads it ahead of the first render. The site's markdown config
// is a dynamic import, loaded on the first Markdown render or warm-up: it holds the site's whole astro.config, which
// with a large site is about 1,400 modules. The module cache keeps it for the life of the process.
import { manifestDir } from 'virtual:preview-site';
import { readLanguages } from '../manifest/languages.ts';
import { createMarkdownRenderer, loggedConfigLoad } from './markdown.ts';

// Read once, on first use: the build writes the list before the server starts.
let languages: ReturnType<typeof readLanguages> | null = null;

// A failed load is tried again on the next render. In a Node process a module whose evaluation threw stays failed, so
// the retry only helps when the import failed before the config ran (a file that could not be read).
export const markdown = createMarkdownRenderer(
  loggedConfigLoad(() =>
    import('virtual:preview-markdown').then((module) => module.markdownConfig),
  ),
  () => (languages ??= readLanguages(manifestDir) ?? undefined),
);
