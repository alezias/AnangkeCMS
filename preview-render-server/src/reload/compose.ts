// The page a reload shows: the head of the built page, the body of the render, and the body scripts of the built page.
// The head and the scripts come from the build, so the page runs its scripts as on a normal load. The title comes
// from the render, so a draft title shows in the tab. Any other head change of a draft is not shown until a save.

const BODY_OPEN = /<body\b[^>]*>/i;
const BODY = /<body\b[^>]*>([\s\S]*)<\/body>/i;
const TITLE = /<title\b[^>]*>[\s\S]*?<\/title>/i;
/** A script element: its whole text, and the attributes of its opening tag. */
const SCRIPT = /<script\b([^>]*)>[\s\S]*?<\/script>/gi;
/** An attribute of an opening tag, in any quoting: double, single, or none. */
const SRC = /\ssrc\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/i;
const TYPE = /\stype\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/i;
/** The types a script runs with. A data block (JSON, a template) does not run; the render writes its own. */
const RUNNING_TYPES = new Set([
  '',
  'module',
  'text/javascript',
  'application/javascript',
]);

interface Script {
  /** The whole element, as the body has it. */
  readonly text: string;
  /** Its source, when it has one. */
  readonly src: string | undefined;
  /** Its type, when it has one. */
  readonly type: string | undefined;
}

function valueIn(match: RegExpExecArray | null): string | undefined {
  return match === null ? undefined : (match[1] ?? match[2] ?? match[3]);
}

/** The script elements of a body, in order. */
function scriptsIn(body: string): Script[] {
  return [...body.matchAll(SCRIPT)].map(([text, attributes = '']) => ({
    text,
    src: valueIn(SRC.exec(attributes)),
    type: valueIn(TYPE.exec(attributes)),
  }));
}

/** The document a reload serves, or undefined when either document has no body (so there is nothing to compose). A built
 *  script is left out when the render has it: the same source, or for an inline script the same text. A built inline
 *  script the render does not write stays, since only the built page runs it (a processed component script). */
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
  const renderedInline = new Set(
    renderedScripts
      .filter(({ src }) => src === undefined)
      .map(({ text }) => text),
  );
  const scripts = scriptsIn(builtBody[1] ?? '')
    .filter(({ text, src, type }) =>
      src === undefined
        ? RUNNING_TYPES.has((type ?? '').toLowerCase()) &&
          !renderedInline.has(text)
        : !renderedSources.has(src),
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
