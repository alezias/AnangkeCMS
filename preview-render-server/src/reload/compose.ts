// The page a reload shows: the head of the built page, the body of the render, and the body scripts of the built page.
// The head and the scripts come from the build, so the page runs its scripts as on a normal load. The title comes
// from the render, so a draft title shows in the tab. Any other head change of a draft is not shown until a save.

import { type DefaultTreeAdapterMap, parseFragment } from 'parse5';

const BODY_OPEN = /<body\b[^>]*>/i;
const BODY = /<body\b[^>]*>([\s\S]*)<\/body>/i;
const TITLE = /<title\b[^>]*>[\s\S]*?<\/title>/i;
type Element = DefaultTreeAdapterMap['element'];
type ChildNode = DefaultTreeAdapterMap['childNode'];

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

/** The types of a classic script. */
const CLASSIC_TYPES = new Set([
  '',
  'text/javascript',
  'application/javascript',
]);
/** Astro emits define:vars as an IIFE with one JSON-valued const per line, read the same way by the patcher. */
const DEFINE_VARS = /^\(function\(\)\{(?:const [\w$]+ = [^\n]*;\n)+/;

function kindOf(type: string | undefined): 'classic' | 'module' | undefined {
  const lower = (type ?? '').toLowerCase();
  if (lower === 'module') return 'module';
  return CLASSIC_TYPES.has(lower) ? 'classic' : undefined;
}

/**
 * The script elements of a body, in order. The body is parsed as HTML, so markup in a comment, in a quoted attribute
 * value, or in a template (inert) is not a script; neither is text in a raw-text element (textarea, noscript, title).
 */
function scriptsIn(body: string): Script[] {
  const scripts: Script[] = [];
  const walk = (nodes: ChildNode[]): void => {
    for (const node of nodes) {
      if (!('tagName' in node)) continue;
      if (node.tagName !== 'script') {
        walk(node.childNodes);
        continue;
      }
      const location = node.sourceCodeLocation;
      if (location === undefined || location === null) continue;
      scripts.push({
        text: body.slice(location.startOffset, location.endOffset),
        src: attributeOf(node, 'src'),
        kind: kindOf(attributeOf(node, 'type')),
        body: rawTextOf(node),
      });
    }
  };
  walk(parseFragment(body, { sourceCodeLocationInfo: true }).childNodes);
  return scripts;
}

function attributeOf(element: Element, name: string): string | undefined {
  return element.attrs.find((attribute) => attribute.name === name)?.value;
}

function rawTextOf(element: Element): string {
  return element.childNodes
    .map((child) => ('value' in child ? child.value : ''))
    .join('');
}

/**
 * What an inline script runs, to match the built copy with the render's: its kind and its code, not its attributes. The
 * define:vars values are left out, so a draft copy and a saved copy of one script match.
 */
function codeOf({ kind, body }: Script): string {
  const vars = DEFINE_VARS.exec(body);
  const code =
    vars === null ? body.trim() : `vars\n${body.slice(vars[0].length).trim()}`;
  return `${kind}\n${code}`;
}

/** The page script of a build, by the name Astro gives its file. It carries the bridge. */
const PAGE_SCRIPT = /\/page\.[\w-]+\.js$/;

/** The page that a page with no built file starts from: the head of a built page of its route, and a body that holds the
 *  bridge alone, or nothing when the head has it. Undefined when the built page has no bridge to find or no body. */
export function startPage(built: string): string | undefined {
  const open = BODY_OPEN.exec(built);
  const body = BODY.exec(built);
  if (open === null || body === null) return undefined;
  const head = built.slice(0, open.index);
  const bridgesIn = (markup: string) =>
    scriptsIn(markup).filter(
      ({ src }) => src !== undefined && PAGE_SCRIPT.test(src),
    );
  const inBody = bridgesIn(body[1] ?? '');
  if (inBody.length === 0 && bridgesIn(head).length === 0) return undefined;
  return `${head}<body>${inBody.map(({ text }) => text).join('')}</body></html>`;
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
