/**
 * The 404 page of an address the site has no page for. A browser tab shows "Not Found". Inside the editor's frame its
 * script also tells the editor, which could not otherwise tell this page from one that is still loading.
 */
export function missingPageHtml(editorOrigins: readonly string[]): string {
  // `<` is escaped so that no value can end the script element.
  const origins = JSON.stringify(editorOrigins).replaceAll('<', '\\u003c');
  return `<!doctype html>
<meta charset="utf-8">
<title>Not Found</title>
<body>Not Found<script>
if (window.parent !== window) {
  const query = window.location.search.slice(1).split('&')
    .filter((part) => part !== '' && !/^(preview_token|__frame)(=|$)/.test(part)).join('&');
  const path = window.location.pathname + (query === '' ? '' : '?' + query);
  for (const origin of ${origins}) window.parent.postMessage({ type: 'preview:missing', path }, origin);
}
</script></body>
`;
}
