// End-to-end: a Markdown draft body renders with the site's own `markdown` config. The sample site's astro.config adds
// remark-toc and remark-collapse and sets the Shiki theme one-dark-pro, so the table of contents, its <details> wrapper
// and the theme's class only appear when the draft went through that config. The preview loads the config on the first
// Markdown render, not when the node starts, and the output must stay the one the build-time import gave.
import { describe, expect, it } from 'vitest';
import { render } from './client.ts';

// The overlay of blog-4 with a body that each plugin changes.
const blog4 = {
  data: {
    title: 'How to make toys from old Olarpaper',
    date: '2025-07-04T05:00:00Z',
    author: 'lena-fischer',
    tags: ['design', 'writing'],
    draft: false,
  },
  body: [
    '## Table of contents',
    '',
    '## First part',
    '',
    'Some text.',
    '',
    '## Second part',
    '',
    '```js',
    'const answer = 42;',
    '```',
    '',
  ].join('\n'),
};

describe('a Markdown draft body with the site markdown config', () => {
  it('runs the remark plugins and the Shiki theme of the site astro.config', async () => {
    const result = await render('/blog/blog-4', { 'blog/blog-4': blog4 });
    expect(result.status).toBe(200);
    const html: string = result.json.html;
    const start = html.indexOf('<details>');
    const end = html.indexOf('</pre>', start) + '</pre>'.length;
    expect(html.slice(start, end)).toBe(EXPECTED);
    expect(result.json.limits).toEqual([]);
  });
});

// The output the build-time import of the config gave, before the config was loaded on first use.
const EXPECTED = [
  '<details><summary>Open Table of contents</summary><p></p>',
  '<ul>',
  '<li><a href="#first-part">First part</a></li>',
  '<li><a href="#second-part">Second part</a></li>',
  '</ul>',
  '<p></p></details><p></p>',
  '<h2 id="first-part">First part</h2>',
  '<p>Some text.</p>',
  '<h2 id="second-part">Second part</h2>',
  '<pre class="astro-code one-dark-pro" style="background-color:#282c34;color:#abb2bf; overflow-x: auto; white-space: pre-wrap; word-wrap: break-word;" tabindex="0" data-language="js"><code><span class="line"><span style="color:#C678DD">const</span><span style="color:#E5C07B"> answer</span><span style="color:#56B6C2"> =</span><span style="color:#D19A66"> 42</span><span style="color:#ABB2BF">;</span></span></code></pre>',
].join('\n');
