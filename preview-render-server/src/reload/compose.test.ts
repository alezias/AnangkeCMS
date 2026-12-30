import { describe, expect, it } from 'vitest';
import { composeReloadPage, startPage } from './compose.ts';

const BUILT = [
  '<!DOCTYPE html><html lang="en"><head><title>Saved title</title>',
  '<link rel="stylesheet" href="/_astro/a.css"><script type="module" src="/_astro/page.js"></script>',
  '</head><body class="home"><h1>Saved</h1>',
  '<script type="module" src="/_astro/Swiper.js"></script>',
  '<script>inline()</script>',
  '<script type="module" src="/_astro/ClientRouter.js"></script>',
  '</body></html>',
].join('');

const RENDERED = [
  '<!DOCTYPE html><html><head><title>Draft title</title><meta name="x" content="y"></head>',
  '<body><h1>Draft</h1><div class="swiper"></div></body></html>',
].join('');

describe('composeReloadPage', () => {
  it('keeps the built head, puts the rendered body in the built body, then the built body scripts', () => {
    expect(composeReloadPage(BUILT, RENDERED)).toBe(
      [
        '<!DOCTYPE html><html lang="en"><head><title>Draft title</title>',
        '<link rel="stylesheet" href="/_astro/a.css"><script type="module" src="/_astro/page.js"></script>',
        '</head><body class="home"><h1>Draft</h1><div class="swiper"></div>',
        '<script type="module" src="/_astro/Swiper.js"></script><script>inline()</script><script type="module" src="/_astro/ClientRouter.js"></script>',
        '</body></html>',
      ].join(''),
    );
  });

  it('keeps the built title when the render has none', () => {
    const rendered = '<html><body><p>Draft</p></body></html>';
    expect(composeReloadPage(BUILT, rendered)).toContain(
      '<title>Saved title</title>',
    );
  });

  it('takes the render title as text, so a dollar sign in it is not a pattern', () => {
    const rendered =
      '<html><head><title>$& and $1</title></head><body></body></html>';
    expect(composeReloadPage(BUILT, rendered)).toContain(
      '<title>$& and $1</title>',
    );
  });

  it('keeps a built inline script the render does not write, since only the built page runs it', () => {
    expect(composeReloadPage(BUILT, RENDERED)).toContain(
      '<script>inline()</script>',
    );
  });

  it('drops a built inline script the render writes too, so it runs once', () => {
    const rendered = RENDERED.replace(
      '</body>',
      '<script>inline()</script></body>',
    );
    expect(
      composeReloadPage(BUILT, rendered)?.match(/inline\(\)/g),
    ).toHaveLength(1);
  });

  it('drops a built data block, which the render writes itself', () => {
    const built =
      '<html><head></head><body><script type="application/json" id="d">{"v":"saved"}</script></body></html>';
    expect(composeReloadPage(built, '<body><p>x</p></body>')).not.toContain(
      'saved',
    );
  });

  it('keeps what follows the built body, such as the end of the document', () => {
    const built = '<html><body>a</body><!-- tail --></html>';
    expect(composeReloadPage(built, '<body>b</body>')).toBe(
      '<html><body>b</body><!-- tail --></html>',
    );
  });

  it('keeps the attributes of the built body tag, and the built head', () => {
    const built =
      '<html><head></head><body class="x" data-y="1">a</body></html>';
    expect(composeReloadPage(built, '<body>b</body>')).toBe(
      '<html><head></head><body class="x" data-y="1">b</body></html>',
    );
  });

  it('answers undefined when the built page has no body', () => {
    expect(composeReloadPage('<html><head></head></html>', RENDERED)).toBe(
      undefined,
    );
  });

  it('answers undefined when the render has no body', () => {
    expect(composeReloadPage(BUILT, '<p>only a fragment</p>')).toBe(undefined);
  });

  it('matches the body tag case-insensitively', () => {
    expect(
      composeReloadPage('<HTML><BODY>a</BODY></HTML>', '<body>b</body>'),
    ).toBe('<HTML><BODY>b</body></HTML>');
  });

  it('runs a script that both bodies have once: the render has it, so the built copy is left out', () => {
    const built =
      '<html><head></head><body><p>x</p><script src="/widget.js"></script><script type="module" src="/_astro/Swiper.js"></script></body></html>';
    const rendered =
      '<html><head></head><body><h1>Draft</h1><script src="/widget.js"></script></body></html>';
    expect(composeReloadPage(built, rendered)).toBe(
      '<html><head></head><body><h1>Draft</h1><script src="/widget.js"></script><script type="module" src="/_astro/Swiper.js"></script></body></html>',
    );
  });

  it.each([
    ['double-quoted', '<script src="/widget.js"></script>'],
    ['single-quoted', "<script src='/widget.js'></script>"],
    ['unquoted', '<script src=/widget.js></script>'],
    [
      'with other attributes',
      '<script defer src="/widget.js" data-x></script>',
    ],
  ])(
    'runs a script once when the built body writes its source %s and the render single-quotes it',
    (_form, built) => {
      const page = composeReloadPage(
        `<html><head></head><body>${built}</body></html>`,
        "<html><head></head><body><h1>Draft</h1><script src='/widget.js'></script></body></html>",
      );
      expect(page?.match(/widget\.js/g)).toHaveLength(1);
    },
  );

  it('runs an inline classic script once when the render writes it with other attributes', () => {
    const built =
      '<html><head></head><body><script type="text/javascript">window.count++</script></body></html>';
    const rendered =
      '<html><head></head><body><script>window.count++</script></body></html>';
    expect(
      composeReloadPage(built, rendered)?.match(/window\.count\+\+/g),
    ).toHaveLength(1);
  });

  it('runs an inline module script once whatever its attribute order and whitespace', () => {
    const built =
      '<html><head></head><body><script id="x" type="module">\n  run()\n</script></body></html>';
    const rendered =
      '<html><head></head><body><script type="module" id="y">run()</script></body></html>';
    expect(composeReloadPage(built, rendered)?.match(/run\(\)/g)).toHaveLength(
      1,
    );
  });

  it('keeps a built inline script whose kind differs from the render copy', () => {
    const built =
      '<html><head></head><body><script>run()</script></body></html>';
    const rendered =
      '<html><head></head><body><script type="module">run()</script></body></html>';
    expect(composeReloadPage(built, rendered)?.match(/run\(\)/g)).toHaveLength(
      2,
    );
  });

  it('does not read a script inside an HTML comment in the built body', () => {
    const built =
      '<html><head></head><body><!-- <script>window.count++</script> --></body></html>';
    expect(composeReloadPage(built, '<body></body>')).not.toContain(
      'window.count++',
    );
  });

  it('does not read a script inside a quoted attribute value in the built body', () => {
    const built =
      '<html><head></head><body><div title="<script>window.count++</script>"></div></body></html>';
    expect(composeReloadPage(built, '<body></body>')).not.toContain(
      'window.count++',
    );
  });

  it('does not take a commented copy in the render for a copy that runs', () => {
    const built = '<html><head></head><body><script>x()</script></body></html>';
    const rendered =
      '<html><head></head><body><!-- <script>x()</script> --></body></html>';
    expect(composeReloadPage(built, rendered)?.match(/x\(\)/g)).toHaveLength(2);
  });

  it('leaves out a script inside an inert template of the built body', () => {
    const built =
      '<html><head></head><body><template><script>window.count++</script></template></body></html>';
    expect(composeReloadPage(built, '<body></body>')).not.toContain(
      'window.count++',
    );
  });

  it('leaves out a script that is text in a raw-text element of the built body', () => {
    const built =
      '<html><head></head><body><textarea><script>window.count++</script></textarea><noscript><script>window.count++</script></noscript></body></html>';
    expect(composeReloadPage(built, '<body></body>')).not.toContain(
      'window.count++',
    );
  });

  it('keeps the saved define:vars script out when the draft has the same script with other values', () => {
    const built =
      '<html><head></head><body><script>(function(){const label = "saved";\nwindow.label = label;})();</script></body></html>';
    const rendered =
      '<html><head></head><body><script>(function(){const label = "draft";\nwindow.label = label;})();</script></body></html>';
    const page = composeReloadPage(built, rendered);
    expect(page).toContain('"draft"');
    expect(page).not.toContain('"saved"');
  });

  it.each([
    ['lower case', 'module'],
    ['capitals', 'MODULE'],
  ])(
    'keeps a built module script the render does not write, with its type in %s',
    (_case, type) => {
      const built = `<html><head></head><body><script type="${type}">run2()</script></body></html>`;
      expect(composeReloadPage(built, '<body></body>')).toContain(
        `<script type="${type}">run2()</script>`,
      );
    },
  );

  it('keeps a built script inside an element of the built body', () => {
    const built =
      '<html><head></head><body><div><script>inline()</script></div></body></html>';
    expect(composeReloadPage(built, '<body></body>')).toContain(
      '<script>inline()</script>',
    );
  });

  it('keeps a built script whose source the render does not have', () => {
    const built =
      '<html><head></head><body><script src="/a.js"></script></body></html>';
    expect(
      composeReloadPage(built, '<body><script src="/b.js"></script></body>'),
    ).toContain('/a.js');
  });

  it('keeps a built inline script whose code differs from the render copy', () => {
    const built = '<html><head></head><body><script>a()</script></body></html>';
    expect(
      composeReloadPage(built, '<body><script>b()</script></body>'),
    ).toContain('a()');
  });

  it('keeps the saved define:vars script when the draft code after the values differs', () => {
    const built =
      '<html><head></head><body><script>(function(){const label = "saved";\nwindow.label = label;})();</script></body></html>';
    const rendered =
      '<html><head></head><body><script>(function(){const label = "draft";\nother();})();</script></body></html>';
    expect(composeReloadPage(built, rendered)).toContain(
      'window.label = label',
    );
  });

  it('matches define:vars scripts whose code is the same after the values, whatever the spaces after it', () => {
    const built =
      '<html><head></head><body><script>(function(){const label = "saved";\nwindow.label = label;})();</script></body></html>';
    const rendered =
      '<html><head></head><body><script>(function(){const label = "draft";\nwindow.label = label;})();  </script></body></html>';
    const page = composeReloadPage(built, rendered);
    expect(page).toContain('"draft"');
    expect(page).not.toContain('"saved"');
  });

  it('answers undefined when the built page has a body that is not closed', () => {
    expect(composeReloadPage('<html><body>a', '<body>b</body>')).toBe(
      undefined,
    );
  });

  it('keeps an empty built inline script when the render has only an external script', () => {
    const built = '<html><head></head><body><script></script></body></html>';
    expect(
      composeReloadPage(built, '<body><script src="/x.js"></script></body>'),
    ).toContain('<script></script>');
  });

  it('keeps the built scripts that run, and leaves out a data block', () => {
    const built =
      '<html><head></head><body><script src="/a.js" defer></script><script>x</script><script type="application/json">{}</script></body></html>';
    expect(composeReloadPage(built, '<body></body>')).toBe(
      '<html><head></head><body><script src="/a.js" defer></script><script>x</script></body></html>',
    );
  });

  it('parses a render body with two consecutive low surrogates, which an older parse5 threw on', () => {
    const rendered = '<html><head></head><body>\uDC00\uDC00</body></html>';
    expect(
      composeReloadPage('<html><head></head><body></body></html>', rendered),
    ).toBe('<html><head></head><body>\uDC00\uDC00</body></html>');
  });
});

describe('startPage', () => {
  const HEAD =
    '<html lang="en"><head><title>Coast</title><style>h1{}</style><script type="module" src="/docs/_astro/page.l3_pbdM-.js"></script></head>';

  it('keeps the head of the built page, with a body that holds nothing', () => {
    expect(
      startPage(
        `${HEAD}<body class="coast"><h1>Coast</h1><script src="/_astro/card.js"></script><script>run()</script></body></html>`,
      ),
    ).toBe(`${HEAD}<body></body></html>`);
  });

  it('keeps the page script of the body, and no other script of it', () => {
    const script =
      '<script type="module" src="/_astro/page.CWbMsIwu.js"></script>';
    expect(
      startPage(
        `<html><head></head><body><script src="/a.js"></script><h1>Coast</h1><div>${script}</div></body></html>`,
      ),
    ).toBe(`<html><head></head><body>${script}</body></html>`);
  });

  it.each([
    ['another file name', '<script src="/_astro/home-page.a1.js"></script>'],
    ['a name that goes on', '<script src="/_astro/page.a1.js.map"></script>'],
    ['no hash', '<script src="/_astro/page.js"></script>'],
    ['an inline script', '<script>"/_astro/page.a1.js"</script>'],
    ['a comment', '<!--<script src="/_astro/page.a1.js"></script>-->'],
  ])('is undefined for a page without the page script: %s', (_case, script) => {
    expect(
      startPage(`<html><head>${script}</head><body>${script}</body></html>`),
    ).toBeUndefined();
  });

  it.each([
    ['no body', HEAD],
    ['a body that is not closed', `${HEAD}<body>`],
  ])('is undefined for a page with %s', (_case, built) => {
    expect(startPage(built)).toBeUndefined();
  });
});
