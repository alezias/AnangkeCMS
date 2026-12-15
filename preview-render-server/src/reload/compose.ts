// The page a reload shows: the head of the built page, the body of the render, and the body scripts of the built page.
// The head and the scripts come from the build, so the page runs its scripts as on a normal load. The title comes
// from the render, so a draft title shows in the tab. Any other head change of a draft is not shown until a save.

const BODY_OPEN = /<body\b[^>]*>/i;
const BODY = /<body\b[^>]*>([\s\S]*)<\/body>/i;
const TITLE = /<title\b[^>]*>[\s\S]*?<\/title>/i;
/**
 * One token of a body, in order: a comment, a start tag, or a script element with its attributes and raw text. A comment
 * and a tag are matched whole, so markup inside them (a commented script, a quoted attribute value) is never read as a
 * script. Only the script elements are used.
 */
const TOKEN =
  /<!--[\s\S]*?-->|<script\b((?:[^>"']|"[^"]*"|'[^']*')*)>([\s\S]*?)<\/script\s*>|<[a-zA-Z](?:[^>"']|"[^"]*"|'[^']*')*>/gi;
/** An attribute of an opening tag, in any quoting: double, single, or none. */
const SRC = /\ssrc\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/i;
const TYPE = /\stype\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/i;
/** The types of a classic script. */
const CLASSIC_TYPES = new Set([
  '',
  'text/javascript',
  'application/javascript',
]);

interface Script {
  /** The whole element, as the body has it. */
  readonly text: string;
  /** Its source, when it has one. */
  readonly src: string | undefined;
  /** How it runs: classic or module. Undefined for a script that does not run (a data block). */
  readonly kind: 'classic' | 'module' | undefined;
  /** Its raw text. */
  readonly body: string;
}

function valueIn(match: RegExpExecArray | null): string | undefined {
  return match === null ? undefined : (match[1] ?? match[2] ?? match[3]);
}

function kindOf(type: string | undefined): 'classic' | 'module' | undefined {
  const lower = (type ?? '').toLowerCase();
  if (lower === 'module') return 'module';
  return CLASSIC_TYPES.has(lower) ? 'classic' : undefined;
}

/** The script elements of a body, in order. */
function scriptsIn(body: string): Script[] {
  const scripts: Script[] = [];
  for (const [text, attributes, raw = ''] of body.matchAll(TOKEN)) {
    // A comment or another tag: skipped whole.
    if (attributes === undefined) continue;
    scripts.push({
      text,
      src: valueIn(SRC.exec(attributes)),
      kind: kindOf(valueIn(TYPE.exec(attributes))),
      body: raw,
    });
  }
  return scripts;
}

/** What an inline script runs: its kind and its code, not its attributes, so `type="text/javascript"` and no type match. */
function codeOf({ kind, body }: Script): string {
  return `${kind}\n${body.trim()}`;
}

/** The document a reload serves, or undefined when either document has no body (so there is nothing to compose). A built
 *  script is left out when the render has it: the same source, or an inline script with the same kind and code. A built
 *  inline script the render does not write stays, since only the built page runs it (a processed component script). A
 *  data block is left out; the render writes its own. */
export function composeReloadPage(
  built: string,
  rendered: string,
): string | undefined {
  const open = BODY_OPEN.exec(built);
  const builtBody = BODY.exec(built);
  const renderedBody = BODY.exec(rendered);
  if (open === null || builtBody === null || renderedBody === null) {
    return undefined;
  }
  const title = TITLE.exec(rendered)?.[0];
  const head = built.slice(0, open.index);
  const renderedScripts = scriptsIn(renderedBody[1] ?? '');
  const renderedSources = new Set(
    renderedScripts.flatMap(({ src }) => (src === undefined ? [] : [src])),
  );
  const renderedCode = new Set(
    renderedScripts
      .filter((script) => script.src === undefined && script.kind !== undefined)
      .map(codeOf),
  );
  const scripts = scriptsIn(builtBody[1] ?? '')
    .filter((script) =>
      script.src === undefined
        ? script.kind !== undefined && !renderedCode.has(codeOf(script))
        : !renderedSources.has(script.src),
    )
    .map(({ text }) => text)
    .join('');
  // A replacer function, so a `$` in the title is text and not a pattern.
  const shownHead =
    title === undefined ? head : head.replace(TITLE, () => title);
  return [
    shownHead,
    open[0],
    renderedBody[1] ?? '',
    scripts,
    '</body>',
    built.slice(builtBody.index + builtBody[0].length),
  ].join('');
}
