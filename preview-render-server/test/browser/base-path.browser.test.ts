// A site served under an Astro base (`/docs`): the editor's preview loads its pages under the base, a draft renders
// there, a click reaches the editor and a link is followed. The site is the fixture trailing-slash-base-site, which sets
// the base in its astro.config.mjs; global-setup starts it next to the suite's own site, which has the base `/`.
import type { ClickMessage } from 'preview-protocol';
import { describe, expect, inject, it, vi } from 'vitest';
import { openPreview, waitUntil } from './harness.ts';

const H1 = "document.querySelector('h1')?.textContent";

describe('a site served under a base', () => {
  it('loads its page under the base and renders a draft there', async () => {
    const preview = await openPreview(
      '/docs/posts/one/',
      inject('baseSiteUrl'),
    );
    try {
      expect(await preview.eval<string>('location.pathname')).toBe(
        '/docs/posts/one/',
      );
      expect(await preview.eval<string>(H1)).toBe('One');
      const answer = await preview.draft({
        'posts/one': { data: { title: 'One, edited' }, body: 'Edited.\n' },
      });
      expect(answer.type).toBe('preview:rendered');
      await waitUntil(
        async () => (await preview.eval<string>(H1)) === 'One, edited',
      );
    } finally {
      preview.close();
    }
  });

  it('sends a click on the heading under the base to the editor', async () => {
    const preview = await openPreview(
      '/docs/posts/one/',
      inject('baseSiteUrl'),
    );
    try {
      preview.editClicks(true);
      const before = preview.messages.length;
      await preview.eval(
        "document.querySelector('h1').dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))",
      );
      const click = await vi.waitFor(
        () => {
          const found = preview.messages
            .slice(before)
            .find(
              (message): message is ClickMessage =>
                message.type === 'preview:click',
            );
          if (found === undefined) throw new Error('no click yet');
          return found;
        },
        { timeout: 15_000, interval: 50 },
      );
      expect(click.tag).toBe('H1');
      expect(click.text).toBe('One');
    } finally {
      preview.close();
    }
  });

  it('follows a link under the base in Browse', async () => {
    const preview = await openPreview('/docs/', inject('baseSiteUrl'));
    try {
      await preview.eval(
        'document.querySelector(\'a[href="/docs/posts/one/"]\').click()',
      );
      // The new page's own heading is read with its address: a read between the two would see the old document.
      await waitUntil(
        async () =>
          (await preview.eval<string>('location.pathname')) ===
            '/docs/posts/one/' && (await preview.eval<string>(H1)) === 'One',
      );
    } finally {
      preview.close();
    }
  });
});
