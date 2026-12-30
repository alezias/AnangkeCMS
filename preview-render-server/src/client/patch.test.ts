// @vitest-environment happy-dom
import { Idiomorph } from 'idiomorph';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Patcher } from './patch.ts';
import { createPatcher } from './patch.ts';

const win = { document, DOMParser: window.DOMParser } as unknown as Window &
  typeof globalThis;

const page = (head: string, body: string) =>
  `<!DOCTYPE html><html><head>${head}</head><body>${body}</body></html>`;
const region = (name: string, inner: string) =>
  `<div data-preview-region="${name}">${inner}</div>`;
const live = (name: string) =>
  document.querySelector(`[data-preview-region="${name}"]`)!;

let patcher: Patcher;
function load(head: string, body: string) {
  document.head.innerHTML = head;
  document.body.innerHTML = body;
  patcher = createPatcher(win);
}

describe('regions', () => {
  beforeEach(() => {
    load(
      '<title>Old</title>',
      `<header>nav</header>${region('a', '<h1 id="t">Title</h1><p id="keep">Same</p>')}${region('b', '<p>B</p>')}`,
    );
  });

  it('leaves a region alone when its HTML is the same', () => {
    const before = live('a').firstElementChild;
    const { changed } = patcher.patch(
      page(
        '<title>Old</title>',
        `<header>nav</header>${region('a', '<h1 id="t">Title</h1><p id="keep">Same</p>')}${region('b', '<p>B</p>')}`,
      ),
    );
    expect(changed).toEqual([]);
    expect(live('a').firstElementChild).toBe(before);
  });

  it('morphs a changed region: it keeps the wrapper and the nodes that did not change', () => {
    const wrapper = live('a');
    const keep = document.getElementById('keep');
    const title = document.getElementById('t');
    const { changed } = patcher.patch(
      page(
        '<title>Old</title>',
        `<header>nav</header>${region('a', '<h1 id="t">New title</h1><p id="keep">Same</p>')}${region('b', '<p>B</p>')}`,
      ),
    );
    expect(changed).toEqual(['region:a']);
    expect(live('a')).toBe(wrapper);
    expect(document.getElementById('keep')).toBe(keep);
    expect(document.getElementById('t')).toBe(title);
    expect(title!.textContent).toBe('New title');
    expect(live('b').innerHTML).toBe('<p>B</p>');
  });

  it('a region the live page lacks arrives with the body morph', () => {
    const { changed } = patcher.patch(
      page(
        '<title>Old</title>',
        `<header>nav</header>${region('zzz', '<p>x</p>')}`,
      ),
    );
    expect(changed).toEqual(['body']);
    expect(live('zzz').innerHTML).toBe('<p>x</p>');
  });
});

describe('head', () => {
  beforeEach(() => {
    load(
      '<title>Old</title><meta name="description" content="old"><meta property="og:title" content="Old"><meta name="other" content="stays">',
      region('a', '<p>x</p>'),
    );
  });

  it('updates the title and the changed meta tags, adds new ones, keeps the others', () => {
    const { changed } = patcher.patch(
      page(
        '<title>New</title><meta name="description" content="new"><meta property="og:title" content="Old"><meta name="added" content="yes">',
        region('a', '<p>x</p>'),
      ),
    );
    expect(changed).toEqual(['head']);
    expect(document.title).toBe('New');
    expect(
      document
        .querySelector('meta[name="description"]')!
        .getAttribute('content'),
    ).toBe('new');
    expect(
      document.querySelector('meta[name="added"]')!.getAttribute('content'),
    ).toBe('yes');
    expect(
      document.querySelector('meta[name="other"]')!.getAttribute('content'),
    ).toBe('stays');
    expect(document.querySelectorAll('meta[property="og:title"]')).toHaveLength(
      1,
    );
  });

  it('does nothing when the head is the same', () => {
    expect(
      patcher.patch(
        page(
          '<title>Old</title><meta name="description" content="old">',
          region('a', '<p>x</p>'),
        ),
      ).changed,
    ).toEqual([]);
  });

  it('keeps a light and a dark theme-color apart, and a render that repeats them changes nothing', () => {
    const head = (light: string) =>
      `<title>t</title><meta name="theme-color" media="(prefers-color-scheme: light)" content="${light}"><meta name="theme-color" media="(prefers-color-scheme: dark)" content="#000">`;
    const themed = (light: string) =>
      page(head(light), region('a', '<p>x</p>'));
    load(head('#fff'), region('a', '<p>x</p>'));

    expect(patcher.patch(themed('#eee')).changed).toEqual(['head']);
    expect(
      Array.from(
        document.querySelectorAll('meta[name="theme-color"]'),
        (meta) => meta.outerHTML,
      ),
    ).toEqual([
      '<meta name="theme-color" media="(prefers-color-scheme: light)" content="#eee">',
      '<meta name="theme-color" media="(prefers-color-scheme: dark)" content="#000">',
    ]);
    expect(patcher.patch(themed('#eee')).changed).toEqual([]);
  });
});

describe('outside the regions', () => {
  beforeEach(() => {
    load(
      '<title>t</title>',
      `<header><a href="/">Home</a></header>${region('a', '<p>x</p>')}<footer>foot</footer><script type="module" src="/_astro/page.js"></script><link rel="stylesheet" href="/_astro/x.css">`,
    );
  });

  it('morphs the whole body when something outside the regions changed, and keeps scripts and links', () => {
    const header = document.querySelector('header')!;
    const { changed } = patcher.patch(
      page(
        '<title>t</title>',
        `<header><a href="/">Start</a></header>${region('a', '<p>x</p>')}<footer>foot</footer>`,
      ),
    );
    expect(changed).toEqual(['body']);
    expect(document.querySelector('header')).toBe(header);
    expect(header.textContent).toBe('Start');
    expect(
      document.querySelector('script[src="/_astro/page.js"]'),
    ).not.toBeNull();
    expect(document.querySelector('link[href="/_astro/x.css"]')).not.toBeNull();
  });

  it('keeps markup a script rewrote when a later render has the same markup outside the regions', () => {
    const render = (text: string) =>
      page(
        '<title>t</title>',
        `<header><a href="/">Home</a></header>${region('a', `<p>${text}</p>`)}<footer>foot</footer>`,
      );
    patcher.patch(render('x'));
    const footer = document.querySelector('footer')!;
    footer.className = 'script-added';
    expect(patcher.patch(render('y')).changed).toEqual(['region:a']);
    expect(footer.className).toBe('script-added');
  });

  it('still morphs the body when a later render changes outside the regions', () => {
    const render = (head: string) =>
      page(
        '<title>t</title>',
        `<header>${head}</header>${region('a', '<p>x</p>')}<footer>foot</footer>`,
      );
    patcher.patch(render('one'));
    expect(patcher.patch(render('two')).changed).toEqual(['body']);
    expect(document.querySelector('header')!.textContent).toBe('two');
  });

  it('does not count the random class of a carousel as a change outside the regions', () => {
    const render = (id: string, text: string) =>
      page(
        '<title>t</title>',
        `<div class="swiper astro-swiper-${id}">slides</div>${region('a', `<p>${text}</p>`)}`,
      );
    load(
      '<title>t</title>',
      '<div class="swiper astro-swiper-aaaaaaa01">slides</div>',
    );
    patcher.patch(render('bbbbbbb02', 'x'));
    expect(patcher.patch(render('ccccccc03', 'y')).changed).toEqual([
      'region:a',
    ]);
  });

  it('compares with the live page again after a patch that threw', () => {
    const render = (head: string) =>
      page(
        '<title>t</title>',
        `<header>${head}</header>${region('a', '<p>x</p>')}<footer>foot</footer>`,
      );
    patcher.patch(render('one'));
    document.body.getAnimations = () => {
      throw new Error('broken');
    };
    expect(() => patcher.patch(render('two'))).toThrow('broken');
    Reflect.deleteProperty(document.body, 'getAnimations');
    expect(patcher.patch(render('one')).changed).toEqual(['body']);
    expect(document.querySelector('header')!.textContent).toBe('one');
  });

  it('morphs the body when only a URL that holds the text of a carousel class changed', () => {
    const render = (name: string) =>
      page(
        '<title>t</title>',
        `<a href="/images/${name}.png">link</a>${region('a', '<p>x</p>')}`,
      );
    patcher.patch(render('astro-swiper-123456789'));
    expect(patcher.patch(render('astro-swiper-987654321')).changed).toEqual([
      'body',
    ]);
    expect(document.querySelector('a')!.getAttribute('href')).toBe(
      '/images/astro-swiper-987654321.png',
    );
  });

  it('morphs the body when only a URL of an element that holds a generated class changed', () => {
    const render = (name: string) =>
      page(
        '<title>t</title>',
        `<a class="swiper astro-swiper-${name}" href="/images/astro-swiper-${name}.png">link</a>${region('a', '<p>x</p>')}`,
      );
    patcher.patch(render('123456789'));
    expect(patcher.patch(render('987654321')).changed).toEqual(['body']);
    expect(document.querySelector('a')!.getAttribute('href')).toBe(
      '/images/astro-swiper-987654321.png',
    );
  });

  it('morphs the body when only text that holds a generated class changed', () => {
    const render = (name: string) =>
      page(
        '<title>t</title>',
        `<p>class="${name}"</p><pre>&lt;div class="${name}"&gt;</pre>${region('a', '<p>x</p>')}`,
      );
    patcher.patch(render('astro-swiper-123456789'));
    expect(patcher.patch(render('astro-swiper-987654321')).changed).toEqual([
      'body',
    ]);
    expect(document.querySelector('p')!.textContent).toBe(
      'class="astro-swiper-987654321"',
    );
  });

  it('cuts every generated class of a carousel element', () => {
    const render = (a: string, b: string) =>
      page(
        '<title>t</title>',
        `<astro-swiper class="swiper astro-swiper-${a} astro-swiper-${b}" data-uniqueclass="astro-swiper-${a}">s</astro-swiper>${region('a', '<p>x</p>')}`,
      );
    patcher.patch(render('aaaaaaaa1', 'bbbbbbbb2'));
    const built = document.querySelector('astro-swiper');
    patcher.patch(render('cccccccc3', 'dddddddd4'));
    expect(document.querySelector('astro-swiper')).toBe(built);
  });

  it('only a generated carousel class is ignored: a class the site chose counts as a change', () => {
    const render = (id: string) =>
      page(
        '<title>t</title>',
        `<div class="swiper ${id}">slides</div>${region('a', '<p>x</p>')}`,
      );
    patcher.patch(render('astro-swiper-aaaaaaaa1'));
    expect(patcher.patch(render('astro-swiper-bbbbbbbb2')).changed).toEqual([]);
    expect(patcher.patch(render('hero-slider')).changed).toEqual(['body']);
  });

  it('does not cut a site class whose name runs on past the generated form with a hyphen', () => {
    const render = (name: string) =>
      page(
        '<title>t</title>',
        `<div class="swiper ${name}">slides</div>${region('a', '<p>x</p>')}`,
      );
    patcher.patch(render('astro-swiper-red-card'));
    expect(patcher.patch(render('astro-swiper-blue-card')).changed).toEqual([
      'body',
    ]);
  });

  it('cuts a generated carousel class of four characters as it cuts one of nine', () => {
    const render = (id: string, text: string) =>
      page(
        '<title>t</title>',
        `<div class="swiper astro-swiper-${id}">slides</div>${region('a', `<p>${text}</p>`)}`,
      );
    load(
      '<title>t</title>',
      '<div class="swiper astro-swiper-abcd">slides</div>',
    );
    patcher.patch(render('abcd', 'x'));
    expect(patcher.patch(render('wxyz', 'y')).changed).toEqual(['region:a']);
    expect(patcher.patch(render('123456789', 'z')).changed).toEqual([
      'region:a',
    ]);
  });

  it('does not cut a carousel class of ten characters: the body changes', () => {
    const render = (id: string) =>
      page(
        '<title>t</title>',
        `<div class="swiper astro-swiper-${id}">slides</div>${region('a', '<p>x</p>')}`,
      );
    patcher.patch(render('abcdefghi'));
    expect(patcher.patch(render('abcdefghij')).changed).toEqual(['body']);
  });

  it('compares with the live page again after a reset', () => {
    const render = (text: string) =>
      page(
        '<title>t</title>',
        `<header><a href="/">Home</a></header>${region('a', '<p>x</p>')}<footer>${text}</footer>`,
      );
    patcher.patch(render('foot'));
    patcher.reset();
    document.querySelector('footer')!.textContent = 'rewritten';
    expect(patcher.patch(render('foot')).changed).toEqual(['body']);
    expect(document.querySelector('footer')!.textContent).toBe('foot');
  });

  it('does not morph the body when only a region changed', () => {
    const { changed } = patcher.patch(
      page(
        '<title>t</title>',
        `<header><a href="/">Home</a></header>${region('a', '<p>changed</p>')}<footer>foot</footer>`,
      ),
    );
    expect(changed).toEqual(['region:a']);
  });
});

describe('hydrated components', () => {
  const island = (props: string, inner: string, attrs = 'ssr ') =>
    `<astro-island uid="u1" component-url="/_astro/P.js" renderer-url="/_astro/c.js" ${attrs}props="${props}">${inner}</astro-island>`;

  it('an existing island is opaque: its attributes update, its children stay', () => {
    // The live island has hydrated: `ssr` is gone and React rendered its own children.
    load(
      '',
      region(
        'a',
        island(
          '{&quot;n&quot;:[0,1]}',
          '<button id="hydrated">live</button>',
          '',
        ),
      ),
    );
    const button = document.getElementById('hydrated');
    const { changed } = patcher.patch(
      page(
        '',
        region('a', island('{&quot;n&quot;:[0,2]}', '<button>server</button>')),
      ),
    );
    expect(changed).toEqual(['region:a']);
    const element = document.querySelector('astro-island')!;
    expect(element.getAttribute('props')).toBe('{"n":[0,2]}');
    // The island removes it again once it has rendered the new props.
    expect(element.hasAttribute('ssr')).toBe(true);
    expect(document.getElementById('hydrated')).toBe(button);
    expect(element.textContent).toBe('live');
  });

  it('an element of another tag with the id of a live island does not sync the island', () => {
    load(
      '',
      region(
        'a',
        `<astro-island id="shared" uid="u1" component-url="/_astro/P.js" renderer-url="/_astro/c.js" props="{&quot;n&quot;:[0,1]}"><b>live</b></astro-island>`,
      ),
    );
    const element = document.querySelector('astro-island')!;
    patcher.patch(
      page('', region('a', '<section id="shared" title="other">x</section>')),
    );
    expect(element.getAttribute('props')).toBe('{"n":[0,1]}');
    expect(element.hasAttribute('title')).toBe(false);
    expect(element.textContent).toBe('live');
  });

  it('an island whose props did not change is left exactly as it is', () => {
    load(
      '',
      region(
        'a',
        island(
          '{&quot;n&quot;:[0,1]}',
          '<button id="hydrated">live</button>',
          '',
        ),
      ),
    );
    const element = document.querySelector('astro-island')!;
    const { changed } = patcher.patch(
      page(
        '',
        region('a', island('{&quot;n&quot;:[0,1]}', '<button>server</button>')),
      ),
    );
    expect(changed).toEqual(['region:a']);
    expect(element.hasAttribute('ssr')).toBe(false);
    expect(element.textContent).toBe('live');
  });

  it('puts ssr back before it sets the new props, so the renderer acts on the change', () => {
    load('', region('a', island('{&quot;n&quot;:[0,1]}', '<i>live</i>', '')));
    const element = document.querySelector('astro-island')!;
    const order: string[] = [];
    const set = element.setAttribute.bind(element);
    element.setAttribute = (name: string, value: string) => {
      order.push(name);
      set(name, value);
    };
    patcher.patch(
      page('', region('a', island('{&quot;n&quot;:[0,2]}', '<i>server</i>'))),
    );
    expect(order.filter((name) => name === 'ssr' || name === 'props')).toEqual([
      'ssr',
      'props',
    ]);
  });

  it('a new island is inserted', () => {
    load('', region('a', '<p>x</p>'));
    patcher.patch(
      page('', region('a', `<p>x</p>${island('{}', '<i>new</i>')}`)),
    );
    expect(document.querySelector('astro-island')).not.toBeNull();
  });
});

describe('inline scripts', () => {
  const script = (text: string) => `<script>${text}</script>`;
  const scripts = () =>
    Array.from(document.querySelectorAll('script'), (s) => s.textContent);

  it('runs, once, an inline script the live page does not have', () => {
    load('', region('a', '<p>x</p>') + script('window.known = 1'));
    const html = page(
      '',
      region('a', '<p>y</p>') +
        script('window.known = 1') +
        script('window.fresh = 1'),
    );
    expect(patcher.patch(html).changed).toContain('script');
    expect(scripts()).toEqual(['window.known = 1', 'window.fresh = 1']);
    // The same render again adds nothing.
    patcher.patch(html);
    expect(scripts()).toEqual(['window.known = 1', 'window.fresh = 1']);
  });

  it('copies the script attributes and appends it to the body', () => {
    load('', region('a', '<p>x</p>'));
    patcher.patch(
      page(
        '',
        `${region('a', '<p>x</p>')}<script type="module">export {}</script>`,
      ),
    );
    const fresh = document.querySelector('script')!;
    expect(fresh.getAttribute('type')).toBe('module');
    expect(fresh.parentElement).toBe(document.body);
  });

  it('never morphs a script in: scripts inside a changed region are not duplicated', () => {
    load('', region('a', '<p>x</p>'));
    patcher.patch(
      page('', region('a', `<p>y</p>${script('window.inRegion = 1')}`)),
    );
    expect(scripts()).toEqual(['window.inRegion = 1']);
    expect(document.querySelectorAll('script')).toHaveLength(1);
  });

  it('after reset (a navigation) a script runs again', () => {
    load('', region('a', '<p>x</p>'));
    const html = page('', region('a', '<p>x</p>') + script('window.once = 1'));
    patcher.patch(html);
    document.querySelector('script')!.remove();
    patcher.patch(html);
    expect(scripts()).toEqual([]); // remembered: it ran on this page
    patcher.reset();
    patcher.patch(html);
    expect(scripts()).toEqual(['window.once = 1']);
  });
});

describe('dynamic inline scripts', () => {
  const json = (value: string) =>
    `<script type="application/ld+json">{"name":"${value}"}</script>`;
  const vars = (value: string) =>
    `<script>(function(){const label = "${value}";\nwindow.label = label;})();</script>`;

  it('keeps an external JSON-LD script that the render does not contain', () => {
    const external =
      '<script type="application/ld+json" src="/data.json"></script>';
    load('', external);
    expect(patcher.patch(page('', '')).changed).toEqual([]);
    expect(document.querySelector('script')?.outerHTML).toBe(external);
  });

  it('does not treat an IIFE inside another script as define:vars', () => {
    const script =
      '<script>window.start = 1;(function(){const x = 1;\nwindow.x = x;})();</script>';
    load('', script);
    expect(patcher.patch(page('', '')).changed).toEqual([]);
    expect(document.querySelector('script')?.outerHTML).toBe(script);
  });

  it('matches define:vars scripts when the second variable changes', () => {
    const script = (value: string) =>
      `<script>(function(){const first = 1;\nconst second = "${value}";\nwindow.second = second;})();</script>`;
    load('', script('old'));
    expect(patcher.patch(page('', script('new'))).changed).toEqual(['script']);
    expect(
      Array.from(document.querySelectorAll('script'), (s) => s.outerHTML),
    ).toEqual([script('new')]);
  });

  it('matches distinct define:vars scripts by their code rather than their order', () => {
    const script = (name: string, value: string) =>
      `<script>(function(){const value = "${value}";\nwindow.${name} = value;})();</script>`;
    load('', script('a', 'old') + script('b', 'old'));
    patcher.patch(page('', script('b', 'new') + script('a', 'new')));
    expect(
      Array.from(document.querySelectorAll('script'), (s) => s.outerHTML),
    ).toEqual([script('a', 'new'), script('b', 'new')]);
  });

  it('does not count a dynamic script already removed with its parent', () => {
    load('', `<aside>${json('old')}</aside>`);
    expect(patcher.patch(page('', '<main>new</main>')).changed).toEqual([
      'body',
    ]);
    expect(document.querySelector('script')).toBeNull();
  });

  it('replaces JSON-LD in its original location through repeated edits and a revert', () => {
    load(json('old'), `<main>${json('body')}</main>`);
    for (const value of ['new', 'other', 'old']) {
      expect(
        patcher.patch(page(json(value), `<main>${json('body')}</main>`))
          .changed,
      ).toEqual(['script']);
      expect(
        Array.from(
          document.head.querySelectorAll('script'),
          (s) => s.textContent,
        ),
      ).toEqual([`{"name":"${value}"}`]);
      expect(
        Array.from(
          document.body.querySelectorAll('script'),
          (s) => s.textContent,
        ),
      ).toEqual(['{"name":"body"}']);
    }
    expect(
      patcher.patch(page(json('old'), `<main>${json('body')}</main>`)).changed,
    ).toEqual([]);
  });

  it('replaces define:vars scripts, including a return to an earlier value', () => {
    load('', vars('old'));
    for (const value of ['new', 'other', 'old']) {
      expect(patcher.patch(page('', vars(value))).changed).toEqual(['script']);
      expect(
        Array.from(document.querySelectorAll('script'), (s) => s.textContent),
      ).toEqual([
        `(function(){const label = "${value}";\nwindow.label = label;})();`,
      ]);
    }
    expect(patcher.patch(page('', vars('old'))).changed).toEqual([]);
  });

  it('matches multiple JSON-LD blocks by order and keeps unrelated scripts', () => {
    load('', `${json('one')}${json('two')}<script>window.other = 1</script>`);
    patcher.patch(
      page(
        '',
        `${json('first')}${json('second')}<script>window.other = 1</script>`,
      ),
    );
    expect(
      Array.from(document.querySelectorAll('script'), (s) => s.textContent),
    ).toEqual(['{"name":"first"}', '{"name":"second"}', 'window.other = 1']);
  });

  it('removes a dynamic script absent from the render, but keeps build scripts', () => {
    load(
      json('head'),
      `<main>${vars('old')}</main><script src="/build.js"></script><script>window.other = 1</script>`,
    );
    const result = patcher.patch(page('', '<main></main>'));
    expect(result.changed).toEqual(['script', 'script']);
    expect(document.head.querySelectorAll('script')).toHaveLength(0);
    expect(
      Array.from(document.body.querySelectorAll('script'), (s) => s.outerHTML),
    ).toEqual([
      '<script src="/build.js"></script>',
      '<script>window.other = 1</script>',
    ]);
  });

  it('removes the unmatched JSON-LD block when two become one', () => {
    load('', `${json('one')}${json('two')}<script src="/build.js"></script>`);
    expect(patcher.patch(page('', json('one'))).changed).toEqual(['script']);
    expect(
      Array.from(document.querySelectorAll('script'), (s) => s.outerHTML),
    ).toEqual([json('one'), '<script src="/build.js"></script>']);
  });

  it('adds a new JSON-LD block to the head, retaining attributes', () => {
    load('', '<main>page</main>');
    const html =
      '<script type="application/ld+json" id="structured">{"name":"new"}</script>';
    expect(patcher.patch(page(html, '<main>page</main>')).changed).toEqual([
      'script',
    ]);
    expect(document.head.querySelector('script')?.outerHTML).toBe(html);
  });
});

describe('animations', () => {
  const finished: Element[] = [];
  const calls: unknown[] = [];
  const original = Object.getOwnPropertyDescriptor(
    Element.prototype,
    'getAnimations',
  );

  function stubAnimations() {
    finished.length = 0;
    calls.length = 0;
    Object.defineProperty(Element.prototype, 'getAnimations', {
      configurable: true,
      writable: true,
      value(this: Element, options?: unknown) {
        calls.push(options);
        return [{ finish: () => finished.push(this) }];
      },
    });
  }
  afterEach(() => {
    if (original)
      Object.defineProperty(Element.prototype, 'getAnimations', original);
    else
      delete (Element.prototype as { getAnimations?: unknown }).getAnimations;
  });

  it('finishes the animations of a morphed region, including its subtree', () => {
    stubAnimations();
    load('', region('a', '<p>x</p>'));
    patcher.patch(page('', region('a', '<p>y</p>')));
    expect(finished).toEqual([live('a')]);
    expect(calls).toEqual([{ subtree: true }]);
  });

  it('finishes the animations of a morphed body', () => {
    stubAnimations();
    load('', `<header>a</header>${region('a', '<p>x</p>')}`);
    patcher.patch(page('', `<header>b</header>${region('a', '<p>x</p>')}`));
    expect(finished).toEqual([document.body]);
  });

  it('does not touch animations when nothing was morphed', () => {
    stubAnimations();
    load('', region('a', '<p>x</p>'));
    patcher.patch(page('', region('a', '<p>x</p>')));
    expect(finished).toEqual([]);
  });

  it('leaves an animation that never ends running, and finishes the others', () => {
    const throwing = () => {
      throw new Error(
        'Cannot finish Animation with an infinite target effect end.',
      );
    };
    const timed = (endTime: number, finish: () => unknown) => ({
      effect: { getComputedTiming: () => ({ endTime }) },
      finish,
    });
    Object.defineProperty(Element.prototype, 'getAnimations', {
      configurable: true,
      writable: true,
      value(this: Element) {
        return [
          timed(Number.POSITIVE_INFINITY, throwing),
          timed(300, () => finished.push(this)),
        ];
      },
    });
    finished.length = 0;
    load('', region('a', '<p>x</p>'));
    expect(patcher.patch(page('', region('a', '<p>y</p>'))).changed).toEqual([
      'region:a',
    ]);
    expect(finished).toEqual([live('a')]);
  });

  it('copes with a browser that has no getAnimations', () => {
    delete (Element.prototype as { getAnimations?: unknown }).getAnimations;
    load('', region('a', '<p>x</p>'));
    expect(patcher.patch(page('', region('a', '<p>y</p>'))).changed).toEqual([
      'region:a',
    ]);
  });
});

describe('regions: duplicates and keepers', () => {
  it('when the live page repeats a region name, only the first one is morphed by the region step', () => {
    load('', region('a', '<p>one</p>') + region('a', '<p>two</p>'));
    const { changed } = patcher.patch(page('', region('a', '<p>new</p>')));
    expect(changed[0]).toBe('region:a');
    expect(changed.filter((entry) => entry === 'region:a')).toHaveLength(1);
    expect(document.querySelector('[data-preview-region="a"]')!.innerHTML).toBe(
      '<p>new</p>',
    );
  });

  it('the region step morphs the first live element of a repeated region name, not the last', () => {
    load('', region('a', '<p>one</p>') + region('a', '<p>two</p>'));
    const first = live('a');
    const morph = vi.spyOn(Idiomorph, 'morph');
    try {
      patcher.patch(page('', region('a', '<p>new</p>')));
      expect(morph.mock.calls[0]?.[0]).toBe(first);
    } finally {
      morph.mockRestore();
    }
  });

  it('keeps live styles, scripts and links that the render lacks, but removes other nodes', () => {
    load(
      '',
      `${region('a', '<p>x</p>')}<style id="s">p{}</style><link id="l" rel="stylesheet" href="/x.css"><script id="sc" src="/p.js"></script><aside id="gone">bye</aside>`,
    );
    patcher.patch(page('', `${region('a', '<p>x</p>')}`));
    expect(document.getElementById('s')).not.toBeNull();
    expect(document.getElementById('l')).not.toBeNull();
    expect(document.getElementById('sc')).not.toBeNull();
    expect(document.getElementById('gone')).toBeNull();
  });

  it('a style or link that only the render has does not count as a change outside the regions', () => {
    load('', region('a', '<p>x</p>'));
    const html = page(
      '',
      `${region('a', '<p>x</p>')}<style>p{}</style><link rel="stylesheet" href="/new.css">`,
    );
    expect(patcher.patch(html).changed).toEqual([]);
  });

  it('a text-only change outside the regions morphs the body', () => {
    load('', `text${region('a', '<p>x</p>')}`);
    expect(
      patcher.patch(page('', `other${region('a', '<p>x</p>')}`)).changed,
    ).toEqual(['body']);
    expect(document.body.textContent).toBe('otherx');
  });
});

describe('inline scripts: edge cases', () => {
  it('does not run an external script the live page lacks, and does not add it', () => {
    load('', region('a', '<p>x</p>'));
    const { changed } = patcher.patch(
      page('', `${region('a', '<p>x</p>')}<script src="/new.js"></script>`),
    );
    expect(changed).toEqual([]);
    expect(document.querySelector('script')).toBeNull();
  });

  it('runs an identical new script only once per render', () => {
    load('', region('a', '<p>x</p>'));
    const twice =
      '<script>window.dup = 1</script><script>window.dup = 1</script>';
    const { changed } = patcher.patch(
      page('', region('a', '<p>x</p>') + twice),
    );
    expect(changed).toEqual(['script']);
    expect(document.querySelectorAll('script')).toHaveLength(1);
  });

  it('recognises a script the page already has even when an src script sits beside it', () => {
    load(
      '',
      `${region('a', '<p>x</p>')}<script src="/a.js"></script><script>window.have = 1</script>`,
    );
    const { changed } = patcher.patch(
      page('', `${region('a', '<p>x</p>')}<script>window.have = 1</script>`),
    );
    expect(changed).toEqual([]);
  });
});

describe('island attributes', () => {
  const island = (attrs: string, inner = '<i>live</i>') =>
    `<astro-island uid="u1" ${attrs}>${inner}</astro-island>`;
  const el = () => document.querySelector('astro-island')!;
  const patchIsland = (attrs: string) =>
    patcher.patch(page('', region('a', island(attrs, '<i>server</i>'))));

  it('updates a changed plain attribute, adds a new one and removes one the render lacks', () => {
    load('', region('a', island('component-url="/a.js" old="1"')));
    patchIsland('component-url="/b.js" fresh="2"');
    expect(el().getAttribute('component-url')).toBe('/b.js');
    expect(el().getAttribute('fresh')).toBe('2');
    expect(el().hasAttribute('old')).toBe(false);
    expect(el().getAttribute('uid')).toBe('u1');
    expect(el().textContent).toBe('live');
  });

  it('only writes the attributes that differ', () => {
    load('', region('a', island('component-url="/a.js"')));
    const written: string[] = [];
    const set = el().setAttribute.bind(el());
    el().setAttribute = (name: string, value: string) => {
      written.push(name);
      set(name, value);
    };
    patchIsland('component-url="/a.js" fresh="1"');
    expect(written).toEqual(['fresh']);
  });

  it('leaves ssr alone when the live island has it and the render does not, and does not copy ssr over', () => {
    load('', region('a', island('ssr props="{}"')));
    patchIsland('props="{}"');
    expect(el().hasAttribute('ssr')).toBe(true);
    load('', region('a', island('props="{}"')));
    patchIsland('ssr props="{}"');
    expect(el().hasAttribute('ssr')).toBe(false);
  });

  it('removes props, after putting ssr back, when the render has none', () => {
    load('', region('a', island('props="{}"')));
    patchIsland('component-url="/a.js"');
    expect(el().hasAttribute('props')).toBe(false);
    expect(el().getAttribute('ssr')).toBe('');
  });

  it('does nothing about props when neither side has them', () => {
    load('', region('a', island('component-url="/a.js"')));
    patchIsland('component-url="/a.js"');
    expect(el().hasAttribute('ssr')).toBe(false);
    expect(el().hasAttribute('props')).toBe(false);
  });

  it('only treats astro-island as opaque: other elements are morphed', () => {
    load('', region('a', '<section class="x"><b>old</b></section>'));
    patcher.patch(
      page('', region('a', '<section class="y"><b>new</b></section>')),
    );
    expect(document.querySelector('section')!.className).toBe('y');
    expect(document.querySelector('b')!.textContent).toBe('new');
  });
});

describe('head: meta keys', () => {
  const head = (extra: string) => `<title>t</title>${extra}`;

  it('matches http-equiv, property and charset metas', () => {
    load(
      head(
        '<meta charset="utf-8"><meta http-equiv="refresh" content="1"><meta property="og:url" content="a">',
      ),
      region('a', '<p>x</p>'),
    );
    const { changed } = patcher.patch(
      page(
        head(
          '<meta charset="latin1"><meta http-equiv="refresh" content="2"><meta property="og:url" content="b">',
        ),
        region('a', '<p>x</p>'),
      ),
    );
    expect(changed).toEqual(['head']);
    expect(document.querySelectorAll('meta')).toHaveLength(3);
    expect(
      document.querySelector('meta[http-equiv]')!.getAttribute('content'),
    ).toBe('2');
    expect(
      document.querySelector('meta[property]')!.getAttribute('content'),
    ).toBe('b');
    expect(
      document.querySelector('meta[charset]')!.getAttribute('charset'),
    ).toBe('latin1');
  });

  it('does not mix up the attribute kinds that share a value', () => {
    load(head('<meta name="x" content="a">'), region('a', '<p>x</p>'));
    patcher.patch(
      page(head('<meta property="x" content="b">'), region('a', '<p>x</p>')),
    );
    expect(document.querySelectorAll('meta')).toHaveLength(2);
    expect(
      document.querySelector('meta[name="x"]')!.getAttribute('content'),
    ).toBe('a');
  });

  it('ignores metas that have no identifying attribute, on both sides', () => {
    load(head('<meta content="live-anon">'), region('a', '<p>x</p>'));
    const { changed } = patcher.patch(
      page(head('<meta content="new-anon">'), region('a', '<p>x</p>')),
    );
    expect(changed).toEqual([]);
    expect(document.querySelectorAll('meta')).toHaveLength(1);
    expect(document.querySelector('meta')!.getAttribute('content')).toBe(
      'live-anon',
    );
  });

  it('reports a head change when only a new meta is added', () => {
    load(head(''), region('a', '<p>x</p>'));
    const { changed } = patcher.patch(
      page(head('<meta name="n" content="1">'), region('a', '<p>x</p>')),
    );
    expect(changed).toEqual(['head']);
    expect(document.querySelector('meta[name="n"]')).not.toBeNull();
  });

  it('reports a head change when only an attribute of a meta changed', () => {
    load(head('<meta name="n" content="1">'), region('a', '<p>x</p>'));
    expect(
      patcher.patch(
        page(head('<meta name="n" content="2">'), region('a', '<p>x</p>')),
      ).changed,
    ).toEqual(['head']);
  });

  it('reports a head change when only the title changed', () => {
    load(head(''), region('a', '<p>x</p>'));
    expect(
      patcher.patch(page('<title>other</title>', region('a', '<p>x</p>')))
        .changed,
    ).toEqual(['head']);
    expect(document.title).toBe('other');
  });

  it('when the live head repeats a meta key, only the first is updated', () => {
    load(
      head('<meta name="n" content="1"><meta name="n" content="1">'),
      region('a', '<p>x</p>'),
    );
    patcher.patch(
      page(head('<meta name="n" content="2">'), region('a', '<p>x</p>')),
    );
    const metas = document.querySelectorAll('meta[name="n"]');
    expect([
      metas[0]!.getAttribute('content'),
      metas[1]!.getAttribute('content'),
    ]).toEqual(['2', '1']);
  });
});

describe('carousels', () => {
  const carousel = (id: string, slide: string) =>
    `<astro-swiper data-uniqueclass="astro-swiper-${id}" class="swiper astro-swiper-${id}"><div class="swiper-wrapper"><div class="swiper-slide">${slide}</div></div></astro-swiper>`;
  const render = (id: string, slide: string, text = 'x') =>
    page(
      '<title>t</title>',
      `${carousel(id, slide)}${region('a', `<p>${text}</p>`)}`,
    );
  const liveCarousel = () => document.querySelector('astro-swiper')!;

  beforeEach(() => {
    load('<title>t</title>', carousel('aaaaaaaa1', 'one'));
  });

  it('replaces a carousel it did not build with a fresh one from the render', () => {
    const before = liveCarousel();
    patcher.patch(render('bbbbbbbb2', 'one'));
    expect(liveCarousel()).not.toBe(before);
    expect(liveCarousel().querySelector('.swiper-slide')!.textContent).toBe(
      'one',
    );
  });

  it('keeps the carousel a script has set up when its render did not change', () => {
    patcher.patch(render('bbbbbbbb2', 'one'));
    const built = liveCarousel();
    built.classList.add('swiper-initialized');
    patcher.patch(render('cccccccc3', 'one', 'y'));
    expect(liveCarousel()).toBe(built);
    expect(built.classList.contains('swiper-initialized')).toBe(true);
  });

  it('keeps a carousel of the variant without a custom element: the token is on a div and on a child with no class', () => {
    const variant = (id: string) =>
      page(
        '<title>t</title>',
        `<div class="swiper astro-swiper-${id}"><astro-swiper data-uniqueclass="astro-swiper-${id}"></astro-swiper><div class="swiper-wrapper">s</div></div>${region('a', '<p>x</p>')}`,
      );
    patcher.patch(variant('bbbbbbbb2'));
    const built = document.querySelector('astro-swiper');
    expect(patcher.patch(variant('cccccccc3')).changed).toEqual([]);
    expect(document.querySelector('astro-swiper')).toBe(built);
  });

  it('cuts the generated class of an svg element without throwing and keeps its markup', () => {
    const icon = (id: string) =>
      page(
        '<title>t</title>',
        `<svg class="icon astro-swiper-${id}" viewBox="0 0 1 1"><circle r="1"></circle></svg>${region('a', '<p>x</p>')}`,
      );
    patcher.patch(icon('bbbbbbbb2'));
    const svg = document.querySelector('svg');
    expect(patcher.patch(icon('cccccccc3')).changed).toEqual([]);
    expect(document.querySelector('svg')).toBe(svg);
    expect(svg!.querySelector('circle')).not.toBeNull();
  });

  it('keeps the carousel when the body is morphed for a change elsewhere and its render is the same', () => {
    const withHeader = (id: string, header: string) =>
      page(
        '<title>t</title>',
        `<header>${header}</header>${carousel(id, 'one')}${region('a', '<p>x</p>')}`,
      );
    patcher.patch(withHeader('bbbbbbbb2', 'one'));
    const built = liveCarousel();
    expect(patcher.patch(withHeader('cccccccc3', 'two')).changed).toEqual([
      'body',
    ]);
    expect(document.querySelector('header')!.textContent).toBe('two');
    expect(liveCarousel()).toBe(built);
  });

  it('keeps the markup a script added to a carousel when the body is morphed and its render is the same', () => {
    const withHeader = (id: string, header: string) =>
      page(
        '<title>t</title>',
        `<header>${header}</header>${carousel(id, 'one')}${region('a', '<p>x</p>')}`,
      );
    patcher.patch(withHeader('bbbbbbbb2', 'one'));
    const wrapper = liveCarousel().querySelector('.swiper-wrapper')!;
    wrapper.append(document.createElement('span'));
    wrapper.lastElementChild!.className = 'built';
    expect(patcher.patch(withHeader('cccccccc3', 'two')).changed).toEqual([
      'body',
    ]);
    expect(liveCarousel().querySelector('.swiper-wrapper')).toBe(wrapper);
    expect(liveCarousel().querySelector('.built')).not.toBeNull();
  });

  it('replaces the carousel when its slides changed', () => {
    patcher.patch(render('bbbbbbbb2', 'one'));
    const built = liveCarousel();
    patcher.patch(render('cccccccc3', 'two'));
    expect(liveCarousel()).not.toBe(built);
    expect(liveCarousel().querySelector('.swiper-slide')!.textContent).toBe(
      'two',
    );
  });
});

describe('the cms:updated event', () => {
  // What a listener saw each time the event came: the title, the header and the inline scripts of the body, at that time.
  let heard: Array<{
    title: string | null;
    header: string | null;
    scripts: string[];
  }>;
  const listener = () =>
    heard.push({
      title: document.getElementById('t')?.textContent ?? null,
      header: document.querySelector('header')?.textContent ?? null,
      scripts: Array.from(
        document.body.querySelectorAll('script:not([src])'),
        (script) => script.textContent ?? '',
      ),
    });
  const titled = (title: string, header = 'nav', extra = '') =>
    page(
      '<title>Old</title>',
      `<header>${header}</header>${region('a', `<h1 id="t">${title}</h1>`)}${region('b', '<p>B</p>')}<footer>foot</footer>${extra}`,
    );

  beforeEach(() => {
    heard = [];
    document.addEventListener('cms:updated', listener);
    load(
      '<title>Old</title>',
      `<header>nav</header>${region('a', '<h1 id="t">Title</h1>')}${region('b', '<p>B</p>')}<footer>foot</footer>`,
    );
  });
  afterEach(() => {
    document.removeEventListener('cms:updated', listener);
  });

  it('is sent once for a changed region, and the region already has its new markup', () => {
    expect(patcher.patch(titled('New')).changed).toEqual(['region:a']);
    expect(heard).toEqual([{ title: 'New', header: 'nav', scripts: [] }]);
  });

  it('is sent once for a change outside the regions, after the body is morphed', () => {
    expect(patcher.patch(titled('Title', 'Start')).changed).toEqual(['body']);
    expect(heard).toEqual([{ title: 'Title', header: 'Start', scripts: [] }]);
  });

  it('is sent once for a changed title', () => {
    const next = titled('Title').replace(
      '<title>Old</title>',
      '<title>New</title>',
    );
    expect(patcher.patch(next).changed).toEqual(['head']);
    expect(heard).toHaveLength(1);
  });

  it("is sent after the render's new inline scripts are in place", () => {
    expect(
      patcher.patch(titled('New', 'nav', '<script>window.fresh = 1;</script>'))
        .changed,
    ).toEqual(['region:a', 'script']);
    expect(heard).toEqual([
      { title: 'New', header: 'nav', scripts: ['window.fresh = 1;'] },
    ]);
  });

  it('is not sent for a render that changed nothing, including the first render after load', () => {
    expect(patcher.patch(titled('Title')).changed).toEqual([]);
    expect(heard).toEqual([]);
  });

  it('is not sent again for a repeat of the render that was patched', () => {
    patcher.patch(titled('New'));
    expect(patcher.patch(titled('New')).changed).toEqual([]);
    expect(heard).toHaveLength(1);
  });

  it('is not sent after a reset, when the next render is compared with the live page and matches it', () => {
    patcher.patch(titled('New'));
    patcher.reset();
    expect(patcher.patch(titled('New')).changed).toEqual([]);
    expect(heard).toHaveLength(1);
  });

  it('does not send astro:page-load', () => {
    const pageLoad = vi.fn();
    document.addEventListener('astro:page-load', pageLoad);
    patcher.patch(titled('New'));
    document.removeEventListener('astro:page-load', pageLoad);
    expect(pageLoad).not.toHaveBeenCalled();
    expect(heard).toHaveLength(1);
  });

  // happy-dom rethrows an error from a listener out of dispatchEvent, where a browser reports it and returns. The patch
  // is done before the event, so the page has its new markup either way; the browser suite checks the browser's side.
  it('a listener that throws runs after the page is patched', () => {
    const seen: Array<string | null> = [];
    const thrower = () => {
      seen.push(document.getElementById('t')!.textContent);
      throw new Error('site script failed');
    };
    document.addEventListener('cms:updated', thrower);
    try {
      expect(() => patcher.patch(titled('New'))).toThrow('site script failed');
      expect(seen).toEqual(['New']);
      expect(document.getElementById('t')!.textContent).toBe('New');
    } finally {
      document.removeEventListener('cms:updated', thrower);
    }
  });
});

describe('a noscript of the live page', () => {
  const kept = '<noscript>Turn scripts on</noscript>';
  // A render has no noscript: the server cuts them.
  const render = (outside: string, inside: string) =>
    page('<title>t</title>', `${outside}${region('a', inside)}`);

  beforeEach(() => {
    load(
      '<title>t</title>',
      `${kept}<p>out</p>${region('a', `${kept}<p>in</p>`)}`,
    );
  });

  it('is not a change outside the regions', () => {
    const before = document.querySelector('noscript');
    expect(patcher.patch(render('<p>out</p>', '<p>new</p>')).changed).toEqual([
      'region:a',
    ]);
    expect(document.querySelector('noscript')).toBe(before);
  });

  it('stays through a morph of the body and of a region', () => {
    const before = Array.from(document.querySelectorAll('noscript'));
    patcher.patch(render('<p>out 2</p>', '<p>in 2</p>'));
    expect(Array.from(document.querySelectorAll('noscript'))).toEqual(before);
    expect(before.map((element) => element.isConnected)).toEqual([true, true]);
    expect(live('a').querySelector('p')!.textContent).toBe('in 2');
  });
});
