/** A page that carries no bridge and tells the editor about itself. */
interface ReportingPage {
  /** Its title, and its text in a browser tab. */
  readonly title: string;
  /** What the editor is told, besides the path. */
  readonly message: {
    readonly type: 'preview:missing' | 'preview:failed';
    readonly message?: string;
  };
}

// `<` is escaped so that no value can end the script element.
const literal = (value: unknown): string =>
  JSON.stringify(value).replaceAll('<', '\\u003c');

/** A browser tab shows the title. Inside the editor's frame the page is left empty, since the editor says it in its own
 *  words, and its script tells the editor, which could not otherwise tell this page from one that is still loading. */
export function reportingPageHtml(
  { title, message }: ReportingPage,
  editorOrigins: readonly string[],
): string {
  return `<!doctype html>
<meta charset="utf-8">
<title>${title}</title>
<body><script>
if (window.parent === window) {
  document.body.append('${title}');
} else {
  const query = window.location.search.slice(1).split('&')
    .filter((part) => part !== '' && !/^(preview_token|__frame)(=|$)/.test(part)).join('&');
  const path = window.location.pathname + (query === '' ? '' : '?' + query);
  for (const origin of ${literal(editorOrigins)}) window.parent.postMessage({ ...${literal(message)}, path }, origin);
}
</script></body>
`;
}
