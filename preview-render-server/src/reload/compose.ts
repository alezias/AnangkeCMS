// The page a reload shows: the head of the built page, the body of the render, and the body scripts of the built page.
// The head and the scripts come from the build, so the page runs its scripts as on a normal load. The title comes
// from the render, so a draft title shows in the tab. Any other head change of a draft is not shown until a save.

const BODY_OPEN = /<body\b[^>]*>/i;
const BODY = /<body\b[^>]*>([\s\S]*)<\/body>/i;
const TITLE = /<title\b[^>]*>[\s\S]*?<\/title>/i;
const SCRIPT_WITH_SOURCE = /<script\b[^>]*\bsrc="([^"]*)"[^>]*><\/script>/gi;

/** The document a reload serves, or undefined when either document has no body (so there is nothing to compose). A built
 *  script with a source the render already has is left out: the render's copy runs, once. */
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
  const renderedSources = new Set(
    [...(renderedBody[1] ?? '').matchAll(SCRIPT_WITH_SOURCE)].map(
      ([, src]) => src,
    ),
  );
  const scripts = [...(builtBody[1] ?? '').matchAll(SCRIPT_WITH_SOURCE)]
    .filter(([, src]) => !renderedSources.has(src))
    .map(([script]) => script)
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
