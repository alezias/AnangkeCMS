// What the editor needs from the rendered document's `<head>` (the bridge
// patches the title and the changed `<meta>` tags), and the cleanup of the
// Container's output.
import { type DefaultTreeAdapterMap, parse } from 'parse5';

export interface PageHead {
  title?: string;
  /** Attributes of each `<meta>` tag, in document order. */
  meta: Array<Record<string, string>>;
}

const HEAD = /<head\b[^>]*>([\s\S]*?)<\/head>/i;
const TITLE = /<title\b[^>]*>([\s\S]*?)<\/title>/i;
const META = /<meta\b([^>]*)>/gi;
const ATTRIBUTE =
  /([^\s"'<>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;

export function extractHead(html: string): PageHead {
  const head = HEAD.exec(html)?.[1] ?? '';
  const title = TITLE.exec(head)?.[1];
  const meta = [...head.matchAll(META)].map(([, attributes]) =>
    Object.fromEntries(
      // biome-ignore lint/style/noNonNullAssertion: capture group of a pattern in which it always participates
      [...attributes!.matchAll(ATTRIBUTE)].map(([, name, a, b, c]) => [
        name,
        decodeEntities(a ?? b ?? c ?? ''),
      ]),
    ),
  );
  return {
    ...(title === undefined ? {} : { title: decodeEntities(title.trim()) }),
    meta,
  };
}

function decodeEntities(text: string): string {
  return text
    .replaceAll('&quot;', '"')
    .replaceAll('&#39;', "'")
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&amp;', '&');
}

// The container doesn't know the build's bundled scripts, so it writes
// dev-server references to component scripts (src="<abs path>.astro?astro&
// type=script..."). They'd 404 and leak local paths; the page has already
// loaded the real bundled scripts.
const SOURCE_SCRIPT_TAG =
  /<script\b[^>]*\bsrc="[^"]*\?astro&(?:amp;)?type=script[^"]*"[^>]*><\/script>/g;

/** Removes the dev-only `<script src="...astro?astro&type=script...">` tags. */
export function stripSourceScripts(html: string): string {
  return html.replace(SOURCE_SCRIPT_TAG, '');
}

/** Removes each `noscript` with what it holds. A page that runs scripts holds that as text and never acts on it, but
 *  the bridge and the probe parse a render with DOMParser, which has scripting off and makes elements of it: a style
 *  would apply, an image or a frame would load, a script would run, a meta refresh would leave the page, and in the head
 *  an image would end the head early. The page as first loaded keeps its own. parse5 parses with scripting on, so a
 *  `<noscript>` named in a script, a comment or an attribute is not one. */
export function stripNoscripts(html: string): string {
  if (!/<noscript/i.test(html)) return html;
  const found: Array<[start: number, end: number]> = [];
  const visit = (node: DefaultTreeAdapterMap['node']): void => {
    if (node.nodeName === 'noscript' && 'tagName' in node) {
      // biome-ignore lint/style/noNonNullAssertion: the parse keeps locations, and the parser adds no noscript of its own
      const { startOffset, endOffset, endTag } = node.sourceCodeLocation!;
      // One that is never closed takes the rest of the page as its text.
      found.push([startOffset, endTag ? endOffset : html.length]);
      return;
    }
    if ('content' in node) visit(node.content);
    if ('childNodes' in node) node.childNodes.forEach(visit);
  };
  visit(parse(html, { sourceCodeLocationInfo: true }));
  // From the last one back, so that the offsets still ahead stay right. The tree is not always in the source's order:
  // the parser moves an element it finds loose in a table to before the table.
  return found
    .sort(([a], [b]) => b - a)
    .reduce(
      (rest, [start, end]) => rest.slice(0, start) + rest.slice(end),
      html,
    );
}
