// Makes the text of a problem report safe to show. Every secret
// value is replaced by `***` wherever it occurs, longest first, so a value that contains a shorter one is caught whole. Every
// absolute path is made relative: the site folder (the folder of cms.config.ts) and the data folder of hosted mode show as
// `.`, and the user's home folder as `~`. Both separators are tried, since git prints forward slashes on Windows.

export interface ScrubOptions {
  /** The values that must not show. An empty one is skipped: it occurs in every text. */
  readonly secrets: readonly string[];
  readonly siteFolder: string;
  /** DATA_DIR in hosted mode. */
  readonly dataDir?: string | undefined;
  readonly homeFolder: string;
}

/** Makes the scrubber of `options`: text in, the same text with its secrets and absolute paths replaced out. */
export function scrubberOf({
  secrets,
  siteFolder,
  dataDir = '',
  homeFolder,
}: ScrubOptions): (text: string) => string {
  const values = secrets
    .filter((value) => value !== '')
    .sort((a, b) => b.length - a.length);
  // A short data folder such as `/data` is also the end of longer paths (`src/data`), so it must begin a path.
  const folders: ReadonlyArray<readonly [string, string, string]> = [
    [siteFolder, '.', ''],
    [dataDir, '.', '(?<![\\w.-])'],
    [homeFolder, '~', ''],
  ];
  return (text) => {
    let shown = text;
    for (const value of values) shown = shown.replaceAll(value, '***');
    for (const [folder, name, before] of folders) {
      if (folder === '') continue;
      for (const form of new Set([folder, folder.replaceAll('\\', '/')]))
        shown = shown.replace(folderPattern(form, before), name);
    }
    return shown;
  };
}

// A folder matches only where its name ends: not before a name character, so `site` is not found in `site2`, nor a home named `dev` in `developer`.
function folderPattern(folder: string, before: string): RegExp {
  const escaped = folder.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`${before}${escaped}(?![\\w.-])`, 'g');
}
