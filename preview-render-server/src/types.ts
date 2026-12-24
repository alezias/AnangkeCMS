// Site configuration: what the preview render server needs to know about one
// site (see sites/*.config.ts).

import type { Visibility } from 'cms-contract';
import type { RenderIsolationConfig } from 'preview-contract';

export type {
  RenderIsolation,
  RenderIsolationConfig,
  Spares,
} from 'preview-contract';

interface RegionConfig {
  /** The component that renders the region, relative to the site root. */
  component: string;
}

/** The widgets a form field can ask for. Closed: a hint names one of these. */
type UiWidget = 'text' | 'textarea' | 'markdown' | 'public-image';

/** A UI hint for one field of a collection. Every part is optional; the hint is copied as `ui` onto the field's schema node. */
export interface UiHint {
  label?: string;
  widget?: UiWidget;
  hidden?: boolean;
}

/** What a site says about a collection's Markdown body: the page `shown`s it, or never shows it (`hidden`). */
export type BodyHint = 'shown' | 'hidden';

export interface SiteConfig {
  /** Site folder, relative to the config file. */
  root: string;
  /** Render isolation of the preview node. Default `auto` with 2 spares. */
  renderIsolation?: RenderIsolationConfig;
  regions: Record<string, RegionConfig>;
  /** UI hints for the CMS forms, keyed `'<collection>.<path>'`. A path is dot-separated and `[]` marks array items
   *  (`landing.blocks[].title`); a path through a union applies to every branch that has the field. A hint whose
   *  path matches no field is logged as a warning (`ui hint "<key>" matches no field, so it is not applied`), and
   *  the build goes on. */
  uiHints?: Record<string, UiHint>;
  /** Whether the pages of a collection show the body of its Markdown and MDX documents, keyed by collection name. The editor
   *  shows a `hidden` body collapsed under a note (and not at all when it is empty), and offers an empty body of any other
   *  collection as an 'Add body text' button. A name that is no collection is logged as a warning, and the build goes on. */
  body?: Record<string, BodyHint>;
  /** The switch that takes a document off the site, keyed by collection name. Without an entry, a top-level boolean `draft`
   *  hides a document when true. `'always'`: the documents are always shown. `'none'`: the collection has no switch. An
   *  object names another field and the value of it that hides. A name that is no collection, or a field that is not a
   *  top-level boolean, is logged as a warning, and the build goes on. */
  visibility?: Record<string, Visibility>;
  /** Fields that build code reads: document key to field
   *  paths, `['*']` for the whole file. Adds to what the import scan finds and
   *  covers files read with `fs` or dynamic imports, which it can't see. */
  buildTimeFields?: Record<string, string[]>;
  /** Content collections the CMS must not edit, such as a test-only fixture
   *  collection: their documents get `editable: false` in documents.json. */
  readOnlyCollections?: string[];
  /** Content collections whose files are a fixed set, such as the pages of a site whose build needs each of them: an
   *  editor changes their documents, but cannot create or delete one, or change its path. A name that is no collection
   *  is logged as a warning, and the build goes on. A collection that is also read-only stays read-only. */
  fixedCollections?: string[];
  /** Paths of the pages that reload instead of patch: a page whose scripts build its DOM cannot be patched, so the
   *  frame loads it again after an edit (reload/). A path is the URL path, such as `/landing/home-v2`. */
  reload?: string[];
  /** Code languages Markdown drafts may highlight beyond those the built
   *  content already uses, for a site that expects authors to add one. */
  extraLanguages?: string[];
  port: number;
}

/** A SiteConfig with every path made absolute. */
export interface ResolvedSiteConfig extends SiteConfig {
  outDir: string;
  regionsDir: string;
  /** Where the build manifests go (documents.json, routes.json, schema.json). */
  manifestDir: string;
}
