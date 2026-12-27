// One small page per shape of content on a page, with the answer of the page map written beside it. `{document#a.0.b}` in
// a text or an attribute is where the page shows that field; a kind can follow the path (`:link`, `:image`, `:markdown`).
// An answer is the step of the map and the id of the element, or the step alone.
export interface Shape {
  name: string;
  html: string;
  /** The body of the marker render, when the markers put the page in another order. */
  marked?: string;
  /** By element id, the text that a script writes there after the render. */
  scripted?: Record<string, string>;
  /** The page's own document. */
  own?: string;
  /** Field to the document it names. */
  refs?: Record<string, string>;
  /** Fields that only the page's head shows. */
  head?: string[];
  /** Field to its answer. Fields that the page does not show are among them. */
  expect: Record<string, string>;
  /** Element id to the field or part that a click there is for; empty for nothing. */
  clicks?: Record<string, string>;
  /** Lists whose items stand in elements of different kinds. */
  unlike?: string[];
  /** By field, the answers of other fields that change while a text is typed in it. */
  typing?: Record<string, string[]>;
  /** Fields of an item that the page shows only outside its place, as the nesting check names them. */
  outside?: string[];
}

export const SHAPES: Shape[] = [
  {
    name: 'plain texts, and a setting that the page does not show',
    own: 'p/a',
    html: `<main><div id="b"><h1 id="t">{p/a#title}</h1><p id="x">{p/a#lead}</p></div></main>`,
    expect: {
      'p/a#title': 'own t',
      'p/a#lead': 'own x',
      'p/a#noindex': 'near b',
      'p/other#title': 'none',
    },
    // The page's own document at the whole main part says nothing of what was clicked.
    clicks: { t: 'p/a#title', b: '' },
  },
  {
    name: 'a page whose texts stand in the main part itself',
    own: 'p/a',
    html: `<main id="m"><h1 id="t">{p/a#title}</h1><p>{p/a#lead}</p></main>`,
    expect: { 'p/a#title': 'own t', 'p/a#noindex': 'page' },
    clicks: { m: '' },
  },
  {
    name: 'the own document beside another block',
    own: 'p/a',
    html: `<main><div id="b"><h1>{p/a#title}</h1><p>{p/a#lead}</p></div><p id="n">Fixed text</p></main>`,
    expect: { 'p/a#noindex': 'near b' },
    clicks: { b: 'p/a#', n: '' },
  },
  {
    name: 'a number, a date and a choice, which have no marker',
    own: 'p/a',
    html: `<main><div id="b"><h1>{p/a#title}</h1><p>{p/a#lead}</p><p id="n">1,250.00</p><time datetime="2026-03-04">4 March</time></div></main>`,
    expect: {
      'p/a#seats': 'near b',
      'p/a#date': 'near b',
      'p/a#level': 'near b',
    },
    clicks: { n: '' },
  },
  {
    name: 'a choice that only sets a class, in a section',
    html: `<main><section id="s1" class="wide"><h2 id="a">{p/a#blocks.0.title}</h2><p>{p/a#blocks.0.text}</p></section><section id="s2"><h2>{p/a#blocks.1.title}</h2></section></main>`,
    expect: {
      'p/a#blocks.0.width': 'near s1',
      'p/a#blocks.1.width': 'near s2',
      'p/a#blocks.0': 'own s1',
      'p/a#blocks.1': 'own s2',
    },
    clicks: { s1: 'p/a#blocks.0', a: 'p/a#blocks.0.title' },
  },
  {
    name: 'a switch that hides a block',
    html: `<main><div id="m"><section id="s1"><h2>{p/a#blocks.0.title}</h2></section><section id="s2"><h2>{p/a#blocks.2.title}</h2></section></div></main>`,
    expect: { 'p/a#blocks.1.title': 'near m', 'p/a#blocks.1.show': 'near m' },
  },
  {
    name: 'an image and its alt',
    html: `<main><div id="b"><h1 id="t">{p/a#title}</h1><img id="i" width="40" height="40" src="{p/a#image.src:image}" alt="{p/a#image.alt}"></div></main>`,
    expect: {
      'p/a#image.src': 'own i',
      'p/a#image.alt': 'own i',
      'p/a#image': 'own i',
    },
    clicks: { i: 'p/a#image.src' },
  },
  {
    name: 'a link: its text and its address',
    html: `<main><div id="b"><p>{p/a#title}</p><a id="l" href="{p/a#cta.href:link}">{p/a#cta.label}</a></div></main>`,
    expect: {
      'p/a#cta.href': 'own l',
      'p/a#cta.label': 'own l',
      'p/a#cta': 'own l',
    },
    clicks: { l: 'p/a#cta.label' },
  },
  {
    name: 'a picture in a link that has a label',
    html: `<main><p>{p/a#title}</p><a id="l" aria-label="{p/a#link.label}" href="/x"><img id="i" width="40" height="40" src="/x.png"><b id="t">Fixed</b></a></main>`,
    expect: { 'p/a#link.label': 'own l' },
    // Around the clicked element a label names a picture, and no text.
    clicks: { i: 'p/a#link.label', t: '' },
  },
  {
    name: 'one reference: a card in a hero',
    html: `<main id="m"><section id="s"><h1>{p/a#title}</h1><article id="c"><h3 id="n">{q/x#name}</h3><p>{q/x#text}</p></article></section></main>`,
    refs: { 'p/a#pick': 'q/x' },
    expect: { 'p/a#pick': 'own c', 'q/x#': 'own c' },
  },
  {
    name: 'a list of references: a section with its cards',
    html: `<main><section id="s1"><h2 id="h1">{p/a#blocks.0.title}</h2><ul id="u"><li id="c1"><h3>{q/x#name}</h3><p>{q/x#text}</p></li><li id="c2"><h3>{q/y#name}</h3></li></ul></section><section id="s2"><h2>{p/a#blocks.1.title}</h2><p>{p/a#blocks.1.text}</p></section></main>`,
    refs: { 'p/a#blocks.0.items.0': 'q/x', 'p/a#blocks.0.items.1': 'q/y' },
    expect: {
      'p/a#blocks.0': 'own s1',
      'p/a#blocks.0.items.0': 'own c1',
      'p/a#blocks.0.items.1': 'own c2',
      'p/a#blocks.1': 'own s2',
    },
    clicks: { s1: 'p/a#blocks.0', c1: 'q/x#' },
  },
  {
    name: 'a section whose cards the site chooses, with no reference',
    html: `<main><section id="s1"><h2>{p/a#blocks.0.title}</h2><ul><li id="c1"><h3>{q/x#name}</h3></li><li id="c2"><h3>{q/y#name}</h3></li></ul></section><section id="s2"><h2>{p/a#blocks.1.title}</h2><p>{p/a#blocks.1.text}</p></section></main>`,
    expect: {
      'p/a#blocks.0': 'own s1',
      'p/a#blocks.0.limit': 'near s1',
      'q/x#': 'own c1',
    },
  },
  {
    name: 'cards with a label from a shared document',
    html: `<main><ul><li id="c1"><h3>{q/x#name}</h3><p>{q/x#text}</p><button id="k">{data:ui#join}</button></li><li id="c2"><h3>{q/y#name}</h3><button>{data:ui#join}</button></li></ul></main>`,
    expect: {
      'q/x#': 'own c1',
      'q/x#code': 'near c1',
      'q/y#': 'own c2',
      'data:ui#join': 'own k',
      'data:ui#leave': 'page',
    },
    clicks: { c1: 'q/x#', k: 'data:ui#join' },
  },
  {
    name: 'a shared text as a label in the header and as a text in cards',
    html: `<header><a id="logo" aria-label="{data:site#name}" href="/"><img width="40" height="40" src="/logo.png"></a></header><main><ul><li id="c1"><h3>{q/x#name}</h3><p id="p1">{data:site#name}</p></li><li id="c2"><h3>{q/y#name}</h3><p>{data:site#name}</p></li></ul></main>`,
    expect: { 'data:site#name': 'own logo' },
    clicks: { p1: 'data:site#name' },
  },
  {
    name: 'an author in the cards that name them, and beside them',
    html: `<main><ul><li id="c1"><h3>{b/x#title}</h3><i id="by">{r/ana#name}</i></li><li id="c2"><h3>{b/y#title}</h3></li></ul></main><footer><p>{r/ana#name}</p></footer>`,
    refs: { 'b/x#author': 'r/ana' },
    // A card shows what its document names: the text there is the author's own.
    expect: { 'r/ana#name': 'own by', 'b/x#author': 'own by' },
  },
  {
    name: 'a list with one item',
    html: `<main><section id="s"><h2>{p/a#title}</h2><ul id="u"><li id="c"><b id="n">{p/a#items.0.name}</b> <i>{p/a#items.0.text}</i></li></ul></section></main>`,
    expect: {
      'p/a#items.0': 'own c',
      'p/a#items.0.color': 'near c',
      // The list stands where its one item is, and for no other.
      'p/a#items.1': 'page',
    },
  },
  {
    name: 'lists inside lists',
    html: `<footer id="f"><div id="d1"><p>{data:f#cols.0.title}</p><ul id="u1"><li id="l1"><a>{data:f#cols.0.links.0.label}</a></li><li id="l2"><a>{data:f#cols.0.links.1.label}</a></li></ul></div><div id="d2"><p>{data:f#cols.1.title}</p><ul><li id="l3"><a>{data:f#cols.1.links.0.label}</a></li><li id="l4"><a>{data:f#cols.1.links.1.label}</a></li></ul></div></footer>`,
    expect: {
      'data:f#cols.0': 'own d1',
      'data:f#cols.0.links.0': 'own l1',
      'data:f#cols.0.links.1': 'own l2',
      'data:f#cols.0.links.1.icon': 'near l2',
      'data:f#cols.0.links': 'own u1',
      'data:f#cols': 'own f',
    },
    clicks: { u1: 'data:f#cols.0.links', d1: 'data:f#cols.0' },
  },
  {
    name: 'a fixed set of named parts',
    html: `<main><div id="g"><div id="p1"><h3>{p/a#parts.fast.title}</h3><p>{p/a#parts.fast.text}</p></div><div id="p2"><h3>{p/a#parts.safe.title}</h3><p>{p/a#parts.safe.text}</p></div></div></main>`,
    expect: {
      'p/a#parts.fast': 'own p1',
      'p/a#parts.fast.icon': 'near p1',
      'p/a#parts.safe': 'own p2',
    },
  },
  {
    name: 'an echo of the chosen item',
    own: 'q/x',
    html: `<main><div id="d"><h1 id="t">{q/x#name}</h1><p id="fee"><b>14</b> <i>{q/x#sessions.0.fee.unit}</i></p><fieldset><legend>Session: <b id="e">{q/x#sessions.0.title}</b></legend><div><button id="v1">{q/x#sessions.0.title}</button><button id="v2">{q/x#sessions.1.title}</button><button id="v3">{q/x#sessions.2.title}</button></div></fieldset></div></main>`,
    expect: {
      'q/x#sessions.0': 'own v1',
      'q/x#sessions.1': 'own v2',
      'q/x#sessions.0.title': 'own v1',
      'q/x#sessions.0.code': 'near v1',
      'q/x#sessions.1.code': 'near v2',
      'q/x#sessions.1.fee.amount': 'near v2',
    },
    clicks: { e: 'q/x#sessions.0.title', v2: 'q/x#sessions.1.title' },
    outside: ['q/x#sessions.0.fee at <i id=""> is not in q/x#sessions.0'],
  },
  {
    name: 'a document serialized in an attribute',
    own: 'q/x',
    html: `<main><div id="w" data-event="{q/x#name} {q/x#code} {q/x#sessions.0.code} {q/x#sessions.1.code}"><h1 id="t">{q/x#name}</h1><p>{q/x#text}</p><div><button id="v1">{q/x#sessions.0.title}</button><button id="v2">{q/x#sessions.1.title}</button></div></div></main>`,
    expect: {
      'q/x#code': 'near w',
      'q/x#sessions.0.code': 'near v1',
      'q/x#name': 'own t',
    },
  },
  {
    name: 'an id in a data attribute',
    html: `<main><div><button id="v1" data-id="{q/x#sessions.0.id}">{q/x#sessions.0.title}</button><button id="v2" data-id="{q/x#sessions.1.id}">{q/x#sessions.1.title}</button></div><a id="other" data-slug="{q/z#slug}">see</a></main>`,
    expect: { 'q/x#sessions.1.id': 'near v2', 'q/z#slug': 'page' },
    // The link shows nothing of that document, and a click on it can be for nothing else.
    clicks: { other: 'q/z#' },
  },
  {
    name: 'a select of items',
    html: `<main><select id="s" size="2"><option id="o1" value="{q/x#sessions.0.id}">{q/x#sessions.0.title}</option><option id="o2" value="{q/x#sessions.1.id}">{q/x#sessions.1.title}</option></select></main>`,
    expect: {
      'q/x#sessions.0.title': 'own o1',
      'q/x#sessions.1.id': 'near o2',
    },
  },
  {
    name: 'an accordion of details',
    html: `<main><div id="a"><details id="d1"><summary id="s1">{p/a#faq.0.q}</summary><p id="t1">{p/a#faq.0.a}</p></details><details id="d2"><summary>{p/a#faq.1.q}</summary><p>{p/a#faq.1.a}</p></details></div></main>`,
    expect: {
      'p/a#faq.0': 'own d1',
      'p/a#faq.0.q': 'own s1',
      'p/a#faq.0.a': 'later t1',
    },
  },
  {
    name: 'tabs, of which one is open',
    html: `<main><div id="tabs"><button id="b1">{p/a#tabs.0.label}</button><button id="b2">{p/a#tabs.1.label}</button></div><div id="p1">{p/a#tabs.0.text}</div><div id="p2" style="display:none">{p/a#tabs.1.text}</div></main>`,
    expect: { 'p/a#tabs.1.text': 'later p2', 'p/a#tabs.1.icon': 'near b2' },
  },
  {
    name: 'a menu drawn twice for two screen sizes, the first hidden',
    html: `<header id="h"><nav id="n1" style="display:none"><a>{data:m#links.0.label}</a><a id="x2">{data:m#links.1.label}</a></nav><nav id="n2"><a id="a1">{data:m#links.0.label}</a><a id="a2">{data:m#links.1.label}</a></nav></header>`,
    expect: {
      'data:m#links.0.label': 'own a1',
      'data:m#links.1': 'own a2',
      'data:m#links.1.icon': 'near a2',
    },
  },
  {
    name: 'a value only in the head',
    own: 'p/a',
    html: `<main><div id="b"><h1>{p/a#title}</h1><p>{p/a#lead}</p></div></main>`,
    head: ['p/a#meta.description'],
    // Before any part that could stand for it.
    expect: { 'p/a#meta.description': 'page' },
  },
  {
    name: 'a text that a script draws',
    own: 'p/a',
    html: `<main><div id="b"><h1>{p/a#title}</h1><p>{p/a#lead}</p><script type="application/json">{p/a#toast}</script><div></div></div></main>`,
    expect: { 'p/a#toast': 'near b' },
  },
  {
    name: 'the same document in two sections',
    html: `<main><section id="s1"><h2>{p/a#blocks.0.title}</h2><div><article id="x1"><h3>{q/x#name}</h3><p>{q/x#text}</p></article><article><h3>{q/y#name}</h3><p>{q/y#text}</p></article></div></section><section id="s2"><h2>{p/a#blocks.1.title}</h2><div><article id="x2"><h3>{q/x#name}</h3><p>{q/x#text}</p></article><article><h3>{q/z#name}</h3><p>{q/z#text}</p></article></div></section></main>`,
    refs: {
      'p/a#blocks.0.items.0': 'q/x',
      'p/a#blocks.0.items.1': 'q/y',
      'p/a#blocks.1.items.0': 'q/x',
      'p/a#blocks.1.items.1': 'q/z',
    },
    expect: {
      'p/a#blocks.0.items.0': 'own x1',
      'p/a#blocks.1.items.0': 'own x2',
      'p/a#blocks.0': 'own s1',
      'p/a#blocks.1': 'own s2',
    },
  },
  {
    name: 'table rows',
    html: `<main><table><thead><tr id="h"><th>{p/a#head.0}</th><th>{p/a#head.1}</th></tr></thead><tbody id="tb"><tr id="r1"><td>{p/a#rows.0.name}</td><td>{p/a#rows.0.value}</td></tr><tr id="r2"><td>{p/a#rows.1.name}</td><td>{p/a#rows.1.value}</td></tr></tbody></table></main>`,
    expect: {
      'p/a#rows.0': 'own r1',
      'p/a#rows.1': 'own r2',
      'p/a#rows': 'own tb',
    },
  },
  {
    // A limit: an item made of several elements side by side stands at the first of them.
    name: 'a term and its definition',
    html: `<main><dl id="dl"><dt id="t1">{p/a#rows.0.name}</dt><dd>{p/a#rows.0.value}</dd><dt id="t2">{p/a#rows.1.name}</dt><dd id="d2">{p/a#rows.1.value}</dd></dl></main>`,
    expect: {
      'p/a#rows.1': 'own t2',
      'p/a#rows.1.flag': 'near t2',
      'p/a#rows.1.value': 'own d2',
    },
  },
  {
    name: 'a label of a shared document beside a number in a card',
    html: `<main><ul><li id="a"><h2>{e/x#title}</h2><p id="pa"><i id="la">{s/card#label}</i> 4</p><p id="new"><i>{s/card#badge}</i></p></li><li id="b"><h2>{e/y#title}</h2><p><i>{s/card#label}</i> 9</p></li></ul></main>`,
    expect: { 's/card#label': 'own la', 'e/x#seats': 'near a' },
    clicks: { la: 's/card#label', pa: 'e/x#', new: 's/card#badge' },
  },
  {
    name: 'a label of a shared document on the page of a document in the menu',
    own: 'd/x',
    html: `<nav><a id="n">{d/x#title}</a><a>{d/y#title}</a></nav><main><article><h1>{d/x#title}</h1><p>{d/x#lead}</p><div id="w"><b>{s/tools#copy}</b></div></article></main>`,
    expect: { 's/tools#copy': 'own b', 'd/x#order': 'near article' },
    clicks: { w: 's/tools#copy' },
  },
  {
    // The page shows one tag of the first card only in its menu of tags, so the list of that card is what the card shows.
    name: 'a card whose list has an item elsewhere',
    html: `<main><div><article id="a"><h2 id="t">{b/x#title}</h2><p><i id="g">{b/x#tags.0}</i> <i>{b/x#tags.1}</i></p></article><article id="b"><h2>{b/y#title}</h2></article></div><aside><a id="s">{b/x#tags.2}</a></aside></main>`,
    expect: {
      'b/x#tags.0': 'own g',
      'b/x#tags.2': 'own s',
      'b/x#tags': 'own p',
      'b/x#image': 'near a',
    },
    clicks: { a: 'b/x#', s: 'b/x#tags.2' },
    outside: ['b/x#tags.2 at <a id="s"> is not in b/x#tags'],
  },
  {
    // The same limit: a block that draws one section per entry stands at the first of them.
    name: 'a block drawn as several sections side by side',
    html: `<main id="m"><section id="s0"><h2>{p/a#blocks.0.title}</h2></section><section id="s1"><h2>{p/a#blocks.1.items.0.title}</h2><p>{p/a#blocks.1.items.0.text}</p></section><section id="s2"><h2>{p/a#blocks.1.items.1.title}</h2><p>{p/a#blocks.1.items.1.text}</p></section></main>`,
    expect: {
      'p/a#blocks.1': 'own s1',
      'p/a#blocks.1.items': 'own s1',
      'p/a#blocks.1.items.1': 'own s2',
      'p/a#blocks.1.items.1.icon': 'near s2',
      'p/a#blocks.1.items.2': 'near s1',
    },
  },
  {
    // The same limit, in the columns of a table.
    name: 'one item per column of a table',
    html: `<main><table><tbody><tr><th id="h0">{p/a#plans.0.name}</th><th>{p/a#plans.1.name}</th></tr><tr><td id="c0">{p/a#plans.0.size}</td><td>{p/a#plans.1.size}</td></tr></tbody></table></main>`,
    expect: { 'p/a#plans.0.size': 'own c0', 'p/a#plans.0.flag': 'near h0' },
  },
  {
    // A limit: the list is one text, so each item stands at the whole line.
    name: 'a list printed as one line of text',
    html: `<main><h1>{p/a#title}</h1><p id="l">{p/a#days.0}, {p/a#days.1}</p></main>`,
    expect: { 'p/a#days.0': 'own l', 'p/a#days.1': 'own l' },
  },
  {
    // A limit: a value that only a data attribute holds is shown by a script or a style.
    name: 'a value only in a data attribute',
    own: 'p/a',
    html: `<main><button id="k" data-tip="{p/a#tip}">?</button><div id="b"><h1>{p/a#title}</h1><p>{p/a#lead}</p></div></main>`,
    expect: { 'p/a#tip': 'near b' },
  },
  {
    name: 'an island, whose element has no box',
    html: `<main><section id="s1"><astro-island id="i1" style="display:contents"><div id="w1"><h3>{p/a#blocks.0.title}</h3><p>{p/a#blocks.0.text}</p></div></astro-island></section><section id="s2"><h3>{p/a#blocks.1.title}</h3></section></main>`,
    expect: { 'p/a#blocks.0.speed': 'near s1' },
  },
  {
    name: 'two columns, each with a heading of the parent and one item',
    html: `<main><div><div id="c1"><h2>{p/a#left}</h2><ul id="u1"><li>{p/a#items.0.name} <i>{p/a#items.0.text}</i></li></ul></div><div id="c2"><h2>{p/a#right}</h2><ul id="u2"><li>{p/a#items.1.name} <i>{p/a#items.1.text}</i></li></ul></div></div></main>`,
    expect: {
      'p/a#items.0': 'own u1',
      'p/a#items.0.flag': 'near u1',
      'p/a#items.1': 'own u2',
    },
  },
  {
    name: 'an item whose wrapper also holds the heading of the list',
    html: `<main><div><div id="c1"><h2>{p/a#heading}</h2><article id="a1"><h3>{p/a#items.0.name}</h3><p>{p/a#items.0.text}</p></article></div><article id="a2"><h3>{p/a#items.1.name}</h3><p>{p/a#items.1.text}</p></article><article><h3>{p/a#items.2.name}</h3><p>{p/a#items.2.text}</p></article></div></main>`,
    expect: { 'p/a#items.0': 'own a1', 'p/a#items.1': 'own a2' },
  },
  {
    name: 'a hero of the same document in the wrapper of the first section',
    html: `<main><div id="w"><div id="hero"><h1>{p/a#hero.title}</h1><p>{p/a#hero.text}</p></div><section id="s1"><h2>{p/a#blocks.0.title}</h2></section></div><section id="s2"><h2>{p/a#blocks.1.title}</h2></section></main>`,
    expect: {
      'p/a#blocks.0': 'own s1',
      'p/a#blocks.1': 'own s2',
      'p/a#hero': 'own hero',
    },
  },
  {
    // A limit: only its own document and its siblings bound an item.
    name: 'a block of another document in the wrapper of the first section',
    html: `<main><div id="w"><section id="s1"><h2>{p/a#blocks.0.title}</h2><p>{p/a#blocks.0.text}</p></section><aside><p>{data:ad#text}</p><p>{data:ad#more}</p></aside></div><section id="s2"><h2>{p/a#blocks.1.title}</h2></section></main>`,
    expect: { 'p/a#blocks.0': 'own w', 'p/a#blocks.1': 'own s2' },
    unlike: ['p/a#blocks'],
  },
  {
    name: 'an item that its section does not show, shown elsewhere',
    html: `<header><nav><a id="menu">{q/z#name}</a></nav></header><main><section id="s1"><h2>{p/a#blocks.0.title}</h2><div id="g"><article id="x"><h3>{q/x#name}</h3></article><article><h3>{q/y#name}</h3></article></div></section><section><h2>{p/a#blocks.1.title}</h2></section></main>`,
    refs: {
      'p/a#blocks.0.items.0': 'q/x',
      'p/a#blocks.0.items.1': 'q/y',
      'p/a#blocks.0.items.2': 'q/z',
    },
    // The list stands for it, not the same document in the menu.
    expect: {
      'p/a#blocks.0.items.2': 'near g',
      'p/a#blocks.0.items.0': 'own x',
    },
  },
  {
    name: 'a reference in no list item: an author shown after the post',
    html: `<main><article id="post"><h1>{p/a#title}</h1><p>{p/a#lead}</p></article><aside id="who"><p>{r/ana#name}</p><p>{r/ana#bio}</p></aside></main>`,
    refs: { 'p/a#author': 'r/ana' },
    expect: { 'p/a#author': 'own who' },
  },
  {
    name: 'an event page beside related ones',
    own: 'q/x',
    html: `<main><nav><b id="cr">{q/x#name}</b></nav><section id="own"><h1 id="t">{q/x#name}</h1><p>{q/x#text}</p><button>{p/ui#join}</button></section><section><h2>{p/ui#related}</h2><div><article id="y"><h3>{q/y#name}</h3></article><article><h3>{q/z#name}</h3></article></div></section></main>`,
    expect: {
      'q/x#': 'own own',
      'q/x#code': 'near own',
      'q/x#name': 'own t',
      'q/y#': 'own y',
    },
    clicks: { cr: 'q/x#name', y: 'q/y#', own: 'q/x#' },
  },
  {
    name: 'a menu of every document of a collection, on the page of one',
    own: 'c/x',
    html: `<header><ul><li><a>{c/x#title}</a></li><li id="my"><a>{c/y#title}</a></li></ul></header><main><div id="b"><h1 id="t">{c/x#title}</h1><p>{c/x#text}</p></div></main>`,
    expect: {
      'c/x#title': 'own t',
      'c/x#order': 'near b',
      'c/y#order': 'near my',
    },
  },
  {
    name: 'the same menu, where the page shows only the title',
    own: 'c/x',
    html: `<header><ul><li><a>{c/x#title}</a></li><li><a>{c/y#title}</a></li></ul></header><main><div><h1 id="t">{c/x#title}</h1></div></main>`,
    expect: { 'c/x#title': 'own t' },
  },
  {
    name: 'a document in a hero and in a list',
    html: `<main><section id="hero"><h1>{p/a#hero.title}</h1><div id="hc"><h3>{q/x#name}</h3><p>{q/x#text}</p></div></section><section id="list"><h2>{p/a#list.title}</h2><ul><li id="x">{q/x#name}</li><li>{q/y#name}</li></ul></section></main>`,
    refs: {
      'p/a#hero.item': 'q/x',
      'p/a#list.items.0': 'q/x',
      'p/a#list.items.1': 'q/y',
    },
    expect: {
      'p/a#hero.item': 'own hc',
      'p/a#list.items.0': 'own x',
      'p/a#hero': 'own hero',
      'p/a#list': 'own list',
    },
  },
  {
    name: 'a document twice in one list',
    html: `<main><section><h2>{p/a#title}</h2><ul><li id="x1">{q/x#name}</li><li id="y">{q/y#name}</li><li id="x2">{q/x#name}</li></ul></section></main>`,
    refs: { 'p/a#items.0': 'q/x', 'p/a#items.1': 'q/y', 'p/a#items.2': 'q/x' },
    expect: {
      'p/a#items.0': 'own x1',
      'p/a#items.1': 'own y',
      // A limit: nothing on the page says which row is which.
      'p/a#items.2': 'own x1',
    },
  },
  {
    name: 'a section with no text of its own',
    html: `<main><section id="s1"><h2>{p/a#blocks.0.title}</h2></section><section id="s2"><article id="x"><h3>{q/x#name}</h3><p>{q/x#text}</p></article></section></main>`,
    refs: { 'p/a#blocks.1.item': 'q/x' },
    expect: { 'p/a#blocks.1.item': 'own x', 'p/a#blocks.1.width': 'near x' },
    unlike: ['p/a#blocks'],
  },
  {
    name: 'a shared document that names the items it holds',
    html: `<main><div><h1>{p/a#title}</h1><p>{p/a#lead}</p></div><aside><h2>{data:promo#title}</h2><div><article>{q/x#name}</article><article id="y">{q/y#name}</article></div></aside></main>`,
    refs: { 'data:promo#items.0': 'q/x', 'data:promo#items.1': 'q/y' },
    expect: { 'data:promo#items.1': 'own y' },
  },
  {
    name: 'a mark for a number and for an item',
    html: `<main><section><h1>{q/x#name}</h1><p id="n" data-cms="q/x#seats">14</p><div id="v" data-cms="q/x#sessions.1"><b>{q/x#sessions.0.title}</b><b>{q/x#sessions.1.title}</b></div></section></main>`,
    expect: { 'q/x#seats': 'own n', 'q/x#sessions.1': 'own v' },
    clicks: { n: 'q/x#seats', v: 'q/x#sessions.1' },
    unlike: ['q/x#sessions'],
  },
  {
    name: 'an element around one mark',
    html: `<main><h1>{q/x#name}</h1><p id="w"><b data-cms="q/x#seats">14</b></p></main>`,
    expect: { 'q/x#seats': 'own b' },
    clicks: { w: 'q/x#seats' },
  },
  {
    name: 'plain texts as list items',
    html: `<main><ul id="u"><li id="a">{p/a#tags.0}</li><li id="b">{p/a#tags.1}</li></ul></main>`,
    expect: {
      'p/a#tags.0': 'own a',
      'p/a#tags.1': 'own b',
      'p/a#tags': 'own u',
    },
    clicks: { a: 'p/a#tags.0', u: 'p/a#tags' },
  },
  {
    name: 'a frontmatter and a body',
    own: 'b/a',
    html: `<main><article id="x"><h1 id="t">{b/a#data.title}</h1><div><p id="p1">{b/a#body:markdown}</p><p>more</p></div></article></main>`,
    expect: {
      'b/a#data.title': 'own t',
      'b/a#body': 'own p1',
      'b/a#data.draft': 'near x',
      'b/a#': 'own x',
    },
    clicks: { p1: 'b/a#body' },
  },
  {
    name: 'an index of tags, each with one document',
    html: `<main><ul><li id="a">{b/m#data.tags.0}</li><li>{b/n#data.tags.0}</li></ul></main>`,
    expect: {
      'b/m#data.tags.0': 'own a',
      'b/m#data.title': 'page',
      'b/m#': 'page',
    },
    clicks: { a: 'b/m#data.tags.0' },
  },
  {
    name: 'items with only an image, and one that is not shown',
    own: 'p/a',
    html: `<main><h1>{p/a#title}</h1><ul id="u"><li id="a"><img id="i" width="40" height="40" src="{p/a#items.0.src:image}"></li><li id="b"><img width="40" height="40" src="{p/a#items.1.src:image}"></li></ul></main>`,
    expect: {
      'p/a#items.0': 'own a',
      'p/a#items.1': 'own b',
      'p/a#items.0.src': 'own i',
      'p/a#items.0.alt': 'near a',
      'p/a#items.2': 'near u',
    },
    clicks: { a: 'p/a#items.0', i: 'p/a#items.0.src' },
  },
  {
    name: 'a group of a menu where a script wrote over the other line',
    html: `<nav><ul id="g1"><li id="a">{c/x#title}</li><li id="b">{c/y#title}</li></ul><ul><li id="c">{c/z#title}</li><li>{c/w#title}</li></ul></nav>`,
    scripted: { b: 'Something else' },
    // The line of the second document may be there: the whole group would be a guess.
    expect: {
      'c/x#title': 'own a',
      'c/x#order': 'page',
      'c/z#order': 'near c',
    },
    clicks: { b: '' },
  },
  {
    name: 'a list that the markers put in another order',
    html: `<nav><ul><li id="a">{c/x#title}</li><li id="b">{c/y#title}</li><li id="c">{c/z#title}</li></ul></nav>`,
    marked: `<nav><ul><li id="a">{c/z#title}</li><li id="b">{c/x#title}</li><li id="c">{c/y#title}</li></ul></nav>`,
    // Each text is on the page once, so what stands at the old positions is known.
    expect: {
      'c/x#title': 'own a',
      'c/x#order': 'near a',
      'c/y#order': 'near b',
    },
  },
  {
    name: 'cards that the markers put in another order, each text found where it moved',
    html: `<main><ul><li id="a"><h2>{c/x#title}</h2><p>Soon</p></li><li id="b"><h2>{c/y#title}</h2><p id="y">{c/y#lead}</p></li></ul></main>`,
    marked: `<main><ul><li id="a"><h2>{c/y#title}</h2><p>{c/y#lead}</p></li><li id="b"><h2>{c/x#title}</h2><p>Soon</p></li></ul></main>`,
    expect: {
      'c/x#order': 'near a',
      'c/y#order': 'near b',
      'c/y#lead': 'own y',
    },
  },
  {
    // The second card stands beside the first, so the first is not of it, though one of its texts is nowhere.
    name: 'cards that the markers put in another order, one text not found',
    html: `<main><ul><li id="a"><h2>{c/x#title}</h2><p>Soon</p></li><li id="b"><h2>{c/y#title}</h2><p>Later</p></li></ul></main>`,
    marked: `<main><ul><li id="a"><h2>{c/y#title}</h2><p>{c/y#lead}</p></li><li id="b"><h2>{c/x#title}</h2><p>Soon</p></li></ul></main>`,
    expect: {
      'c/x#order': 'near a',
      'c/y#order': 'near b',
      'c/y#lead': 'near b',
    },
  },
  {
    // The third card is nowhere, and it may be what the first element shows.
    name: 'cards of which one is not found',
    html: `<main><ul><li id="a"><h2>{c/x#title}</h2><p id="o">Soon</p><p id="w"><b>{s/t#label}</b> 4</p></li><li id="b"><h2>{c/y#title}</h2><p>Later</p></li><li><h2>New</h2></li></ul></main>`,
    marked: `<main><ul><li id="a"><h2>{c/z#title}</h2><p>{c/z#lead}</p><p><b>{s/t#label}</b> 4</p></li><li id="b"><h2>{c/y#title}</h2><p>Later</p></li><li><h2>{c/x#title}</h2></li></ul></main>`,
    expect: {
      'c/x#order': 'page',
      'c/x#': 'page',
      'c/y#order': 'near b',
      'c/z#order': 'none',
    },
    // It is no card of the first document either, so the label in it is meant.
    clicks: { o: '', w: 's/t#label' },
  },
  {
    name: 'items of which one is not found',
    html: `<main><h1>{p/a#title}</h1><ul><li id="a"><h2>{p/a#items.0.title}</h2><p id="o">Soon</p></li><li id="b"><h2>{p/a#items.1.title}</h2><p>Later</p></li><li><h2>New</h2></li></ul></main>`,
    marked: `<main><h1>{p/a#title}</h1><ul><li id="a"><h2>{p/a#items.2.title}</h2><p>{p/a#items.2.text}</p></li><li id="b"><h2>{p/a#items.1.title}</h2><p>Later</p></li><li><h2>{p/a#items.0.title}</h2></li></ul></main>`,
    expect: {
      'p/a#items.0': 'page',
      'p/a#items.0.icon': 'page',
      'p/a#items.1': 'own b',
      'p/a#items.1.icon': 'near b',
    },
    clicks: { o: '' },
    // With the first item lost, the second looks like the only one, and nothing bounds it.
    typing: {
      'p/a#items.0.title': [
        'p/a#items.1: own b -> own h2',
        'p/a#items.1.icon: near b -> near h2',
      ],
    },
  },
  {
    name: 'a value of a data file that moved',
    html: `<nav><p id="o">Other</p><b id="b">{data:src/menu.json#name}</b></nav>`,
    marked: `<nav><p>{data:src/menu.json#name}</p><b>Other</b></nav>`,
    expect: { 'data:src/menu.json#name': 'own b' },
    clicks: { o: '' },
  },
  {
    name: 'a mark for a group at the whole main part',
    own: 'p/a',
    html: `<main id="m" data-cms="p/a#hero"><h1>{p/a#hero.title}</h1><p>{p/a#hero.text}</p></main>`,
    expect: { 'p/a#hero.size': 'near m', 'p/a#hero': 'own m' },
    clicks: { m: 'p/a#hero' },
  },
  {
    name: 'an own document around the main part',
    own: 'p/a',
    html: `<div id="w"><h1>{p/a#title}</h1><main><p>{p/a#lead}</p></main></div>`,
    expect: { 'p/a#': 'own w', 'p/a#noindex': 'page' },
    clicks: { w: '' },
  },
  {
    name: 'an own document beside the main part',
    own: 'p/a',
    html: `<header id="h"><b>{p/a#title}</b><i>{p/a#lead}</i></header><main><p>Words</p></main>`,
    expect: { 'p/a#': 'own h', 'p/a#noindex': 'near h' },
    clicks: { h: 'p/a#' },
  },
  {
    name: 'an own document that is all of a page with no main part',
    own: 'p/a',
    html: `<nav>Menu</nav><div id="d"><h1>{p/a#title}</h1><p>{p/a#lead}</p></div>`,
    expect: { 'p/a#noindex': 'near d' },
    clicks: { d: '' },
  },
  {
    name: 'an own document beside a picture',
    own: 'p/a',
    html: `<main><div id="d"><h1>{p/a#title}</h1><p>{p/a#lead}</p></div><img src="/boat.png"></main>`,
    expect: { 'p/a#noindex': 'near d' },
    clicks: { d: 'p/a#' },
  },
  {
    name: 'an own document beside a picture in a frame',
    own: 'p/a',
    html: `<main><div id="d"><h1>{p/a#title}</h1><p>{p/a#lead}</p></div><figure><img src="/boat.png"></figure><p></p></main>`,
    expect: { 'p/a#noindex': 'near d' },
    clicks: { d: 'p/a#' },
  },
  {
    name: 'an element around one text, and one around two',
    html: `<main><div id="one"><p>{s/x#title}</p></div><div id="two"><p>{s/y#title}</p><p>{s/x#lead}</p></div></main>`,
    expect: { 's/x#title': 'own p' },
    clicks: { one: 's/x#title', two: '' },
  },
  {
    name: 'a reference to a document that the page does not show',
    own: 'p/a',
    refs: { 'p/a#author': 'u/ana' },
    html: `<main><div id="d"><h1>{p/a#title}</h1><p>{p/a#lead}</p></div></main>`,
    expect: { 'p/a#author': 'near d', 'u/ana#name': 'none' },
  },
];
