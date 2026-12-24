// @ts-nocheck
import { describe, expect, it, vi } from 'vitest';
import { missingPageHtml } from './missing-page.ts';

const ORIGINS = ['http://cms.localhost:4400', 'http://127.0.0.1:4400'];

/** Runs the page's script against a window at `pathname` and `search`, framed unless `top`. */
function run(pathname: string, search: string, top = false) {
  const postMessage = vi.fn();
  const window = { location: { pathname, search }, parent: { postMessage } };
  if (top) window.parent = window;
  const document = { body: { append: vi.fn() } };
  postMessage.shown = document.body.append;
  const [, afterOpen] = missingPageHtml(ORIGINS).split('<script>');
  const [script] = afterOpen.split('</script>');
  new Function('window', 'document', script)(window, document);
  return postMessage;
}

describe('missingPageHtml', () => {
  it('tells each editor origin the path, without the preview parameters', () => {
    const post = run('/nope', '?preview_token=abc&a=1&__frame=0f');
    const message = { type: 'preview:missing', path: '/nope?a=1' };
    expect(post.mock.calls).toStrictEqual(
      ORIGINS.map((origin) => [message, origin]),
    );
  });

  it('sends a path without a query as it is', () => {
    expect(run('/nope', '').mock.calls[0][0].path).toBe('/nope');
  });

  it('shows its text outside a frame, and none inside one', () => {
    expect(run('/nope', '', true).shown).toHaveBeenCalledWith('Not Found');
    expect(run('/nope', '').shown).not.toHaveBeenCalled();
    const [, body] = missingPageHtml(ORIGINS).split('<body>');
    expect(body.startsWith('<script>')).toBe(true);
  });

  it('sends nothing outside a frame', () => {
    const postMessage = run('/nope', '', true);
    expect(postMessage).not.toHaveBeenCalled();
  });

  it('keeps an origin from ending the script element', () => {
    expect(missingPageHtml(['</script>'])).toContain('\\u003c/script>');
    const lowered = missingPageHtml(['</SCRIPT >']).toLowerCase();
    expect(lowered.split('</script')).toHaveLength(2);
  });
});
