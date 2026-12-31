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
      'p/a#noindex': 'page',
      'p/other#title': 'none',
    },
    // The page's own document at the whole main part says nothing of a field, nor of what was clicked.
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
    name: 'an own document in a wrapper beside an empty column',
    own: 'p/a',
    html: `<main><article id="x"><h1>{p/a#title}</h1><p>{p/a#lead}</p></article><aside></aside></main>`,
    expect: { 'p/a#': 'own x', 'p/a#noindex': 'page' },
    clicks: { x: '' },
  },
  {
    // Only the whole document gives no box: its one section still shows where the section is.
    name: 'a page with one section',
    own: 'p/a',
    html: `<main><section id="s"><h2>{p/a#sections.0.title}</h2><p>{p/a#sections.0.text}</p></section></main>`,
    expect: {
      'p/a#sections.0.anchor': 'near s',
      'p/a#sections.0': 'own s',
      'p/a#noindex': 'page',
    },
    clicks: { s: 'p/a#sections.0' },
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
      'p/a#seats': 'page',
      'p/a#date': 'page',
      'p/a#level': 'page',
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
    expect: {
      'p/a#blocks.1.title': 'page',
      'p/a#blocks.1.show': 'page',
      'p/a#blocks.1.links.0': 'page',
      'p/a#blocks.1': 'near m',
      'p/a#blocks.0.show': 'near s1',
    },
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
    name: 'cards that name the same author',
    html: `<main><ul><li id="c1"><h3>{b/x#title}</h3><div id="by1"><b>{r/ana#name}</b><i>{r/ana#role}</i></div></li><li id="c2"><h3>{b/y#title}</h3><div id="by2"><b>{r/ana#name}</b><i>{r/ana#role}</i></div></li></ul></main><footer><p>{r/bea#name}</p></footer>`,
    refs: { 'b/x#author': 'r/ana', 'b/y#author': 'r/ana' },
    // Each card's author is the one in that card.
    expect: { 'b/x#author': 'own by1', 'b/y#author': 'own by2' },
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
      'q/x#code': 'page',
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
    expect: { 'p/a#toast': 'page' },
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
    html: `<main><ul><li id="a"><h2>{e/x#title}</h2><p id="pa"><i id="la">{s/card#label}</i> 4</p><p id="new"> <i>{s/card#badge}</i> </p></li><li id="b"><h2>{e/y#title}</h2><p><i>{s/card#label}</i> 9</p></li></ul></main>`,
    expect: { 's/card#label': 'own la', 'e/x#seats': 'near a' },
    clicks: { la: 's/card#label', pa: 'e/x#', new: 's/card#badge' },
  },
  {
    name: 'a label of a shared document on the page of a document in the menu',
    own: 'd/x',
    html: `<nav><a id="n">{d/x#title}</a><a>{d/y#title}</a></nav><main><article><h1>{d/x#title}</h1><p>{d/x#lead}</p><div id="w"><b>{s/tools#copy}</b></div></article></main>`,
    expect: { 's/tools#copy': 'own b', 'd/x#order': 'page' },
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
      'c/x#order': 'page',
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
    outside: ['q/x#text at <p id=""> is not in q/x#'],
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
      'b/a#data.draft': 'page',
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
    // What was at an element is not there, so a click there is for nothing that is sure.
    clicks: { a: '' },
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
    expect: { 'p/a#noindex': 'page' },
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
    outside: ['s/x#title at <p id=""> is not in s/x#'],
  },
  {
    name: 'a reference to a document that the page does not show',
    own: 'p/a',
    refs: { 'p/a#author': 'u/ana' },
    html: `<main><div id="d"><h1>{p/a#title}</h1><p>{p/a#lead}</p></div></main>`,
    expect: { 'p/a#author': 'page', 'u/ana#name': 'none' },
  },
  {
    name: 'a form whose words are the values of its controls',
    own: 'f/x',
    html: `<main><form id="f"><h2>{f/x#title}</h2><input id="n" type="text" value="{f/x#hint}"><label><input id="c" type="checkbox" value="{f/x#topic.code}"> {f/x#topic.name}</label><input type="hidden" value="{f/x#list}"><button id="b" value="{f/x#next}">Go</button><input id="s" type="submit" value="{f/x#send}"></form><p>Words</p></main>`,
    expect: {
      'f/x#hint': 'own n',
      'f/x#send': 'own s',
      'f/x#topic.code': 'near label',
      'f/x#list': 'near f',
      'f/x#next': 'near f',
    },
    clicks: { s: 'f/x#send', n: 'f/x#hint' },
  },
  {
    name: 'a picture with a source for wide screens',
    own: 'p/a',
    html: `<main><div id="d"><h1>{p/a#title}</h1><picture id="p"><source srcset="{p/a#cover:image}"><img id="i" width="20" height="20" src="{p/a#cover:image}"></picture><picture><source srcset="{p/a#wide:image}"><img id="j" width="20" height="20" src="/boat.png"></picture></div><p>Words</p></main>`,
    expect: { 'p/a#cover': 'own i', 'p/a#wide': 'own j' },
    clicks: { i: 'p/a#cover', j: 'p/a#wide' },
  },
  {
    // The two ids say nothing of where the names are, and the first name is lost with the text around it.
    name: 'cards with an id, that the markers put in another order',
    html: `<main><ul><li id="a" data-id="{c/x#code}">{c/x#title}</li><li id="b" data-id="{c/y#code}">{c/y#title}</li></ul></main>`,
    marked: `<main><ul><li id="a" data-id="{c/y#code}">{c/y#title}</li><li id="b" data-id="{c/x#code}">{c/x#title}</li></ul></main>`,
    expect: {
      'c/x#title': 'own a',
      'c/x#code': 'near a',
      'c/y#code': 'near b',
    },
    clicks: { a: '' },
  },
  {
    name: 'a mark on a field that names a document the page does not show',
    own: 'b/x',
    refs: { 'b/x#author': 'u/ana' },
    html: `<main><article><h1>{b/x#title}</h1><p>{b/x#lead}</p><i id="m" data-cms="b/x#author">4</i></article></main>`,
    expect: { 'b/x#author': 'own m', 'u/ana#name': 'none' },
    clicks: { m: 'b/x#author' },
  },
  {
    name: 'a mark on a field that names a document shown elsewhere',
    own: 'b/x',
    refs: { 'b/x#author': 'u/ana' },
    html: `<main><article><h1>{b/x#title}</h1><p>{b/x#lead}</p><i id="m" data-cms="b/x#author">4</i></article><aside><div id="u"><b>{u/ana#name}</b><i>{u/ana#role}</i></div></aside></main>`,
    expect: {
      'b/x#author': 'own m',
      'u/ana#name': 'own b',
      'b/x#': 'own article',
    },
    clicks: { m: 'b/x#author' },
  },
  {
    name: 'a mark on a field outside the part it is in',
    own: 'q/x',
    html: `<main><p id="m" data-cms="q/x#days.0.title">First</p><ul><li id="a"><b id="t">{q/x#days.0.title}</b><i>{q/x#days.0.text}</i></li><li><b>{q/x#days.1.title}</b></li></ul></main>`,
    expect: { 'q/x#days.0.title': 'own m', 'q/x#days.0.icon': 'near a' },
    clicks: { m: 'q/x#days.0.title', t: 'q/x#days.0.title' },
    outside: ['q/x#days.0.title at <p id="m"> is not in q/x#days.0'],
  },
  {
    name: 'a mark on a list that shows one item',
    own: 'q/x',
    html: `<main><h1>{q/x#title}</h1><div id="m" data-cms="q/x#days"><p id="a">{q/x#days.0.title}</p>and more</div></main>`,
    expect: { 'q/x#days': 'own m', 'q/x#days.4.title': 'page' },
    clicks: { m: 'q/x#days' },
  },
  {
    // The markers put another card at the marked place, but the mark says which card it is.
    name: 'a mark on a card where another one was',
    html: `<main><ul><li id="a" data-cms="c/x"><h2>{c/x#title}</h2><p>Soon</p></li><li id="b"><h2>{c/y#title}</h2></li><li><h2>New</h2></li></ul></main>`,
    marked: `<main><ul><li id="a" data-cms="c/x"><h2>{c/z#title}</h2><p>{c/z#lead}</p></li><li id="b"><h2>{c/y#title}</h2></li><li><h2>{c/x#title}</h2></li></ul></main>`,
    expect: { 'c/x#order': 'near a', 'c/y#order': 'near b' },
  },
  {
    // Its own document has only a number and a choice, which have no marker.
    name: 'a page that shows no text of its own document',
    own: 'p/a',
    html: `<main><p>12</p><p>{s/x#title}</p></main>`,
    expect: { 'p/a#columns': 'page', 'p/a#': 'page', 'p/b#columns': 'none' },
  },
  {
    // The unit of the first card is in it, and its amount is only in the table.
    name: 'a group of a card with a field shown elsewhere',
    html: `<main><ul><li id="a"><h2>{e/x#title}</h2><p id="s"><i>{e/x#size.unit}</i></p></li><li id="b"><h2>{e/y#title}</h2><p>{e/y#size.unit}</p></li></ul><p id="o">{e/x#size.name}</p></main>`,
    expect: {
      'e/x#size': 'own i',
      'e/x#size.name': 'own o',
      'e/x#order': 'near a',
    },
    outside: ['e/x#size.name at <p id="o"> is not in e/x#size'],
  },
  {
    name: 'a text after a picture with the same words as its label',
    html: `<main><img alt="{p/a#name}" src="/boat.png"><p id="t">{p/a#name}</p></main>`,
    expect: { 'p/a#name': 'own t' },
  },
  {
    name: 'a text in the header and in the main part',
    own: 'p/a',
    html: `<header><b id="h">{p/a#title}</b><i id="s">{s/x#name}</i></header><main><header><h1 id="t">{p/a#title}</h1></header><p>{p/a#title}</p><p>{s/x#name}</p></main>`,
    expect: {
      'p/a#title': 'own t',
      's/x#name': 'own s',
      'p/a#noindex': 'page',
    },
  },
  {
    name: 'cards in a menu and in a list, where the list shows more of them',
    html: `<nav><a>{c/x#title}</a><a>{c/y#title}</a></nav><main><ul><li id="a"><h2>{c/x#title}</h2><p>{c/x#lead}</p></li><li id="b"><h2>{c/y#title}</h2><p>{c/y#lead}</p></li></ul></main>`,
    expect: { 'c/x#': 'own a', 'c/x#order': 'near a', 'c/y#order': 'near b' },
  },
  {
    name: 'cards in two menus that show the same',
    html: `<nav><a id="a">{c/x#title}</a><a>{c/y#title}</a></nav><main><p>{c/x#title}</p><p>{c/y#title}</p></main>`,
    expect: { 'c/x#': 'own a', 'c/x#order': 'near a' },
  },
  {
    name: 'a document beside none of its kind, shown twice',
    html: `<main><p id="e">{c/x#title}</p><div id="f"><h2>{c/x#title}</h2><p>{c/x#lead}</p></div><ul><li><b>{c/y#title}</b><i>{c/y#lead}</i></li><li><b>{c/z#title}</b><i>{c/z#lead}</i></li></ul></main>`,
    expect: { 'c/x#': 'own f', 'c/x#order': 'near f' },
  },
  {
    // Settings share a collection and nothing else, so none of them is a card.
    name: 'settings of one collection side by side',
    html: `<header><b data-code="{s/site#code}">{s/site#name}</b><i data-code="{s/menu#code}">{s/menu#label}</i></header>`,
    expect: { 's/site#order': 'page', 's/menu#order': 'page' },
  },
  {
    name: 'settings that share one field of three',
    html: `<header><p><b>{s/site#name}</b><i>{s/site#motto}</i><u>{s/site#place}</u></p><p><b>{s/menu#name}</b><i>{s/menu#open}</i><u>{s/menu#close}</u></p></header>`,
    expect: { 's/site#order': 'page', 's/menu#order': 'page' },
  },
  {
    // The first steps of the two stand at different indexes, and are the same field.
    name: 'cards that share one field of two, in a list',
    html: `<main><div id="a"><b>{c/x#steps.0.name}</b><i>{c/x#lead}</i></div><div id="b"><b>{c/y#steps.1.name}</b><i>{c/y#note}</i></div></main>`,
    expect: { 'c/x#order': 'near a', 'c/y#order': 'near b' },
  },
  {
    name: 'an item of which the page only carries an id',
    html: `<main><h1>{q/x#title}</h1><ul id="u"><li id="a">{q/x#days.0.title}</li><li id="b">{q/x#days.1.title}</li><li id="c" data-id="{q/x#days.2.id}">more</li></ul></main>`,
    expect: { 'q/x#days.2': 'near u', 'q/x#days.2.icon': 'page' },
  },
  {
    name: 'a list of which one item is only in the head',
    head: ['q/x#days.1.title'],
    html: `<main><h1>{q/x#title}</h1><ul><li id="a">{q/x#days.0.title}</li></ul></main>`,
    expect: { 'q/x#days.1.title': 'page', 'q/x#days.2.title': 'page' },
  },
  {
    name: 'a part that only names a document, shown once',
    own: 'p/a',
    refs: { 'p/a#blocks.0.author': 'u/ana' },
    html: `<main><h1>{p/a#title}</h1><p>{p/a#lead}</p><p id="n">{u/ana#name}</p></main>`,
    expect: { 'p/a#blocks.0.author': 'own n', 'p/a#blocks.0': 'own n' },
  },
  {
    name: 'a part that only names a document, shown twice',
    own: 'p/a',
    refs: { 'p/a#blocks.0.author': 'u/ana' },
    html: `<main><h1>{p/a#title}</h1><p>{p/a#lead}</p><p>{u/ana#name}</p><p>{u/ana#name}</p></main>`,
    expect: { 'p/a#blocks.0.author': 'page', 'p/a#blocks.0': 'page' },
  },
  {
    name: 'a part that names two documents, one of them shown twice',
    own: 'p/a',
    refs: { 'p/a#pair.left': 'u/ana', 'p/a#pair.right': 'v/bo' },
    html: `<main><h1>{p/a#title}</h1><p>{p/a#lead}</p><p>{u/ana#name}</p><p>{u/ana#name}</p><p>{v/bo#name}</p></main>`,
    expect: { 'p/a#pair': 'page' },
  },
  {
    // Nothing of the first document is on the page, so the page does not show whom it names for it.
    name: 'a document read for its references only',
    refs: { 'p/z#pair.left': 'u/ana', 'p/z#pair.right': 'v/bo' },
    html: `<main><p>{u/ana#name}</p><p>{v/bo#name}</p></main>`,
    expect: { 'p/z#pair': 'page', 'p/z#pair.left': 'page' },
  },
  {
    name: 'two documents that name each other and show nothing',
    refs: { 'u/ana#friend': 'u/bo', 'u/bo#friend': 'u/ana' },
    html: `<main><p>Words</p></main>`,
    expect: { 'u/ana#friend': 'page', 'u/bo#friend': 'page' },
  },
  {
    name: 'an own document of which the page shows one text',
    own: 'p/a',
    html: `<main><h1>{p/a#title}</h1><p>Words</p></main>`,
    expect: { 'p/a#noindex': 'page' },
  },
  {
    name: 'an own document that shows only a list of texts',
    own: 'p/a',
    html: `<main><ul id="u"><li>{p/a#tags.0}</li><li>{p/a#tags.1}</li></ul><p>Words</p></main>`,
    expect: { 'p/a#': 'own u', 'p/a#noindex': 'near u' },
  },
  {
    name: 'an own document beside an empty line',
    own: 'p/a',
    html: `<main><div id="d"><h1>{p/a#title}</h1><p>{p/a#lead}</p></div><p> </p></main>`,
    expect: { 'p/a#': 'own d' },
    clicks: { d: '' },
  },
  {
    // Also the site's own mark says nothing of what was clicked, when it is on the whole page.
    name: 'a mark for the own document around the main part',
    own: 'p/a',
    html: `<div id="w" data-cms="p/a"><h1>{p/a#title}</h1><main><p id="l">{p/a#lead}</p></main></div>`,
    expect: { 'p/a#noindex': 'page' },
    clicks: { w: '', l: 'p/a#lead' },
  },
  {
    name: 'what the site marks as its own work, in a section and around a text',
    own: 'p/a',
    html: `<main><section id="s"><h2>{p/a#blocks.0.title}</h2><div id="x" data-cms="none"><b id="n">4</b><i id="t">{p/a#blocks.0.text}</i></div></section><section><h2>{p/a#blocks.1.title}</h2><p>{p/a#blocks.1.text}</p></section></main>`,
    expect: { 'p/a#blocks.0': 'own s' },
    clicks: { s: 'p/a#blocks.0', n: '', x: '', t: 'p/a#blocks.0.text' },
  },
  {
    name: 'a mark for a field and one for a part, each on an element with a text of another field',
    own: 'p/a',
    html: `<main><p id="n" data-cms="p/a#seats">{p/a#unit}</p><section id="s" data-cms="p/a#hero">{p/a#hero.title}<i>{p/a#hero.text}</i></section></main>`,
    expect: { 'p/a#seats': 'own n', 'p/a#hero': 'own s' },
    clicks: { n: 'p/a#seats', s: 'p/a#hero.title' },
  },
  {
    name: 'marks for a document and for a part, each on an element with a text of another one',
    own: 'p/a',
    html: `<header><a id="n" data-cms="c/x">{data:menu#main.0.name}</a><a id="o">{data:menu#main.1.name}</a></header><main><h1>{p/a#title}</h1><p id="s" data-cms="p/a#hero">{p/a#lead}</p></main>`,
    expect: { 'c/x#': 'own n', 'p/a#hero': 'own s' },
    clicks: { n: 'c/x#', o: 'data:menu#main.1.name', s: 'p/a#hero' },
  },
  {
    name: 'a mark for the own document in a menu, on an element with the text of another',
    own: 'p/a',
    html: `<header><a id="n" data-cms="p/a">{data:menu#main.0.name}</a><a>{data:menu#main.1.name}</a></header><main><h1>{p/a#title}</h1><p>{p/a#lead}</p></main>`,
    expect: { 'p/a#title': 'own h1' },
    clicks: { n: 'p/a#' },
    outside: [
      'p/a#title at <h1 id=""> is not in p/a#',
      'p/a#lead at <p id=""> is not in p/a#',
    ],
  },
  {
    // The cards are known only by texts that other markers stood at: each is a guess.
    name: 'cards of other documents, found by their texts alone, in the section of a block',
    own: 'p/a',
    html: `<main><h1>{p/a#title}</h1><section id="s"><h2>{p/a#blocks.0.title}</h2><p>{p/a#blocks.0.text}</p><ul><li id="l"><span id="w">Next</span><b id="t">{d/y#title}</b><i>{d/y#lead}</i></li><li id="m"><span>Next</span><b>{d/z#title}</b><i>{d/z#lead}</i></li></ul></section></main><footer><p>Old</p><p>News</p><p>Of</p><p>Us</p></footer>`,
    marked: `<main><h1>{p/a#title}</h1><section id="s"><h2>{p/a#blocks.0.title}</h2><p>{p/a#blocks.0.text}</p><ul><li id="l"><span>Next</span><b>{d/z#title}</b><i>{d/z#lead}</i></li><li id="m"><span>Next</span><b>{d/x#title}</b><i>{d/x#lead}</i></li></ul></section></main><footer><p>{d/y#title}</p><p>{d/y#lead}</p><p>Of</p><p>Us</p></footer>`,
    expect: { 'd/y#title': 'own t', 'd/y#order': 'near l' },
    clicks: { t: '', w: '', l: '', s: 'p/a#blocks.0' },
  },
  {
    name: 'an element that carries a value of one row and shows another',
    own: 'p/a',
    html: `<main><h1>{p/a#title}</h1><div id="x" data-id="{p/a#rows.0.code}"><b>{p/a#rows.1.title}</b></div><b>{p/a#rows.0.title}</b></main>`,
    expect: { 'p/a#rows.1': 'own b' },
    clicks: { x: 'p/a#rows.1.title' },
  },
  {
    name: 'an icon in an element that shows a text and has it as a label',
    own: 'p/a',
    html: `<main><h1>{p/a#title}</h1><p id="p" title="{p/a#lead}">{p/a#lead}<b id="b">x</b></p></main>`,
    expect: { 'p/a#lead': 'own p' },
    clicks: { b: 'p/a#lead' },
  },
  {
    name: 'a text with space around it, alone in an element of a card',
    html: `<main><ul><li><h3>{c/x#title}</h3><div id="d"> <span> {s/t#label} </span> </div><div id="e"><span>{s/t#note}</span> Words</div></li><li><h3>{c/y#title}</h3></li></ul></main>`,
    expect: { 's/t#label': 'own span' },
    clicks: { d: 's/t#label', e: 'c/x#' },
  },
  {
    // The markers put another card at the marked place. The mark says which card it is.
    name: 'a marked card with its text in it, where the marker of another stood',
    html: `<main><ul><li id="a" data-cms="c/x">{c/x#title}<i>{c/x#lead}</i><u>{c/x#note}</u></li><li id="b">{c/y#title}<i>{c/y#lead}</i></li></ul></main>`,
    marked: `<main><ul><li id="a" data-cms="c/x">{c/z#title}<i>{c/z#lead}</i><u>{c/x#note}</u></li><li id="b">{c/y#title}<i>{c/y#lead}</i></li></ul></main>`,
    expect: { 'c/x#order': 'near a' },
    clicks: { a: 'c/x#' },
  },
  {
    name: 'cards after a line that names them, with one named again in a heading',
    html: `<p id="line">{c/x#title}, {c/y#title}</p><ul><li id="a"><h3>{c/x#title}</h3><p>{c/x#lead}</p></li><li id="b"><h3>{c/y#title}</h3><p>{c/y#lead}</p></li></ul><h2 id="h"><b>{c/x#title}</b> now</h2>`,
    expect: { 'c/x': 'own a', 'c/y': 'own b' },
    clicks: { a: 'c/x#', h: 'c/x#title' },
  },
  {
    // The marker of a card that the page no longer shows stood at the title of the first.
    name: 'a card whose title stands where the marker of one that is gone stood',
    html: `<main><ul><li id="a"><h2>{c/x#title}</h2><p>Soon</p></li><li id="b"><h2>{c/z#title}</h2><p>{c/z#lead}</p></li></ul></main><footer><p>Old</p></footer>`,
    marked: `<main><ul><li id="a"><h2>{c/y#title}</h2><p>Soon</p></li><li id="b"><h2>{c/z#title}</h2><p>{c/z#lead}</p></li></ul></main><footer><p>{c/x#title}</p></footer>`,
    expect: { 'c/x#lead': 'near a' },
  },
  {
    name: 'a row that lost the text of a cell of a list in it',
    own: 'p/a',
    html: `<main><ul><li id="a"><h2>{p/a#rows.0.title}</h2><p>Soon</p></li><li id="b"><h2>{p/a#rows.1.title}</h2><p>Later</p></li></ul></main>`,
    marked: `<main><ul><li id="a"><h2>{p/a#rows.0.title}</h2><p>{p/a#rows.0.cells.5}</p></li><li id="b"><h2>{p/a#rows.1.title}</h2><p>Later</p></li></ul></main>`,
    expect: { 'p/a#rows.0.text': 'near a', 'p/a#rows.1.text': 'near b' },
  },
  {
    name: 'rows that changed places, each with a text that is gone',
    own: 'p/a',
    html: `<main><ul><li id="a"><h2>{p/a#rows.1.title}</h2><p>Soon</p></li><li id="b"><h2>{p/a#rows.0.title}</h2><p>Later</p></li></ul></main>`,
    marked: `<main><ul><li id="a"><h2>{p/a#rows.0.title}</h2><p>{p/a#rows.0.text}</p></li><li id="b"><h2>{p/a#rows.1.title}</h2><p>{p/a#rows.1.text}</p></li></ul></main>`,
    expect: { 'p/a#rows.1.text': 'near a', 'p/a#rows.0.text': 'near b' },
    // With the title of one row lost, the other row looks like the only one, and nothing bounds it.
    typing: {
      'p/a#rows.1.title': ['p/a#rows.0.text: near b -> near h2'],
      'p/a#rows.0.title': ['p/a#rows.1.text: near a -> near h2'],
    },
  },
  {
    name: 'a text of a data file that is gone from a part of it',
    html: `<main><p>Words</p></main><footer id="f"><p>{data:site#foot.name}</p><p>{data:site#foot.mail}</p><p>Old</p></footer>`,
    marked: `<main><p>Words</p></main><footer id="f"><p>{data:site#foot.name}</p><p>{data:site#foot.mail}</p><p>{data:site#foot.phone}</p></footer>`,
    expect: { 'data:site#foot.phone': 'near f' },
  },
  {
    name: 'a part that shows only labels',
    own: 'p/a',
    html: `<main><h1>{p/a#title}</h1><div id="d"><button aria-label="{p/a#bar.open}">+</button><button aria-label="{p/a#bar.close}">-</button></div></main>`,
    expect: { 'p/a#bar.name': 'near d' },
    // The labels do not count for the place of the document, which has a text.
    outside: ['p/a#bar at <div id="d"> is not in p/a#'],
  },
  {
    // A card shows whom it names or nobody: the footer is not where this one shows it.
    name: 'cards of which one names an author that only the footer shows',
    refs: { 'b/x#author': 'r/ana' },
    html: `<main><ul><li id="a"><h2>{b/x#title}</h2><p>{b/x#lead}</p></li><li><h2>{b/y#title}</h2><p>{b/y#lead}</p></li></ul></main><footer><b>{r/ana#name}</b></footer>`,
    expect: { 'b/x#author': 'near a' },
  },
  {
    name: 'one document alone, and the page’s own beside its cards, that name an author shown elsewhere',
    own: 'b/x',
    refs: { 'b/x#author': 'r/ana', 'd/x#author': 'r/bob' },
    html: `<main><h1>{b/x#title}</h1><p>{b/x#lead}</p><ul><li><h2>{b/y#title}</h2><p>{b/y#lead}</p></li><li><h2>{b/z#title}</h2><p>{b/z#lead}</p></li></ul></main><aside><div><h3>{d/x#title}</h3><p>{d/x#lead}</p></div></aside><footer><b id="ana">{r/ana#name}</b><b id="bob">{r/bob#name}</b></footer>`,
    expect: { 'b/x#author': 'own ana', 'd/x#author': 'own bob' },
    outside: ['b/x#author at <b id="ana"> is not in b/x#'],
  },
  {
    name: 'a page about a document that shows only what the document names',
    own: 'p/a',
    refs: { 'p/a#pick': 'c/x' },
    html: `<main><p>Words</p><div id="d"><h2>{c/x#title}</h2><p>{c/x#lead}</p></div></main>`,
    expect: { 'p/a#pick': 'own d' },
  },
  {
    name: 'a list that is drawn twice, with a text that the second has and the header too',
    own: 'p/a',
    html: `<main><h1>{p/a#title}</h1><p><b>{p/a#rows.0.note}</b> now</p><ul id="one"><li><h2>{p/a#rows.0.title}</h2><p>{p/a#rows.0.text}</p></li><li><h2>{p/a#rows.1.title}</h2><p>{p/a#rows.1.text}</p></li></ul><ul id="two"><li><h2>{p/a#rows.0.title}</h2><p>{p/a#rows.0.text}</p><i id="n">{p/a#rows.0.note}</i></li><li><h2>{p/a#rows.1.title}</h2><p>{p/a#rows.1.text}</p><i>{p/a#rows.1.note}</i></li></ul></main>`,
    expect: { 'p/a#rows': 'own two', 'p/a#rows.0.note': 'own n' },
  },
  {
    name: 'marks of one field in the menu and in the main part',
    own: 'p/a',
    html: `<nav><b id="nav-a" data-cms="p/a#price">1</b><b id="nav-b" data-cms="p/b#price">2</b></nav><main><h1>{p/a#title}</h1><p>{p/b#title}</p><b id="a" data-cms="p/a#price">1</b><b data-cms="p/b#price">2</b></main>`,
    expect: { 'p/a#price': 'own a', 'p/b#price': 'own nav-b' },
  },
  {
    name: 'a part with no text of its own that names a document shown once',
    own: 'p/a',
    refs: { 'p/a#hero.pick': 'c/x', 'p/a#hero.next': 'c/z' },
    html: `<main><h1>{p/a#title}</h1><p>{p/a#lead}</p><div id="d"><h2>{c/x#title}</h2><p>{c/x#lead}</p></div><p>{c/z#title}</p><b>{c/z#title}</b></main>`,
    expect: { 'p/a#hero.pick': 'own d' },
  },
  {
    name: 'a part that shows one text of the document it names, which has another elsewhere',
    own: 'p/a',
    refs: { 'p/a#hero.pick': 'c/x' },
    html: `<main><section id="s"><h1>{p/a#hero.title}</h1><p>{p/a#hero.lead}</p><b id="t">{c/x#title}</b></section><p>{p/a#title}</p></main><footer><p>{c/x#lead}</p></footer>`,
    expect: { 'p/a#hero.pick': 'own t' },
  },
  {
    name: 'a part right in the body that names a document shown in the footer',
    own: 'p/a',
    refs: { 'p/a#hero.pick': 'c/x' },
    html: `<section id="s"><h1>{p/a#hero.title}</h1><p>{p/a#hero.lead}</p></section><footer><b>{c/x#title}</b></footer>`,
    expect: { 'p/a#hero.pick': 'near s' },
  },
  {
    // The place with the most of its fields counts, also when each of them stands in two places.
    name: 'a document shown twice with two texts and once with another, and one beside',
    html: `<main><div id="a"><h2>{c/x#title}</h2><p>{c/x#lead}</p></div><hr><section><p>{c/x#price}</p><b>{s/t#one}</b></section><section><div><h2>{c/x#title}</h2><p>{c/x#lead}</p></div><b>{s/t#two}</b></section><ul><li><h2>{c/y#title}</h2><p>{c/y#lead}</p></li></ul></main>`,
    expect: { 'c/x': 'own a' },
  },
  {
    name: 'a document that stands beside no other, with its title again in a sentence',
    html: `<main><p>{c/x#title}, {c/y#title}</p><div id="a"><h2>{c/x#title}</h2><p>{c/x#lead}</p></div><p id="e"><b>{c/x#title}</b> now</p></main>`,
    expect: { 'c/x': 'own a' },
    clicks: { a: 'c/x#', e: 'c/x#title' },
  },
  {
    name: 'the page’s own document in the header alone',
    own: 'p/a',
    html: `<header id="h"><b>{p/a#title}</b><i>{p/a#lead}</i></header><main></main>`,
    expect: { 'p/a#order': 'near h' },
  },
  {
    name: 'a title for search engines beside a text of the same group on the page',
    own: 'p/a',
    head: ['p/a#seo.title'],
    html: `<main><h1>{p/a#title}</h1><div id="d"><p>{p/a#seo.lead}</p><p>{p/a#seo.note}</p></div></main>`,
    expect: { 'p/a#seo.title': 'page', 'p/a#seo.words': 'near d' },
  },
  {
    name: 'a row where the text of another stood, which is now only in the header',
    own: 'p/a',
    html: `<header><b>{p/a#rows.1.title}</b></header><main><ul><li id="a"><h2>{p/a#rows.0.title}</h2><p>Soon</p></li><li id="b"><h2>{p/a#rows.2.title}</h2><p>Later</p></li></ul></main>`,
    marked: `<header><b>{p/a#rows.1.title}</b></header><main><ul><li id="a"><h2>{p/a#rows.0.title}</h2><p>{p/a#rows.1.text}</p></li><li id="b"><h2>{p/a#rows.2.title}</h2><p>Later</p></li></ul></main>`,
    expect: { 'p/a#rows.0.text': 'page', 'p/a#rows.2.text': 'near b' },
    unlike: ['p/a#rows'],
  },
  {
    // The other document of the collection shows other fields, so the two are no cards.
    name: 'a document beside a settings file of its collection, that names an author shown elsewhere',
    refs: { 'd/x#author': 'r/bob' },
    html: `<main><div><h3>{d/x#title}</h3></div><p>{d/y#title}</p><p>{d/y#one}</p><p>{d/y#two}</p><p>{d/y#three}</p></main><footer><b id="bob">{r/bob#name}</b></footer>`,
    expect: { 'd/x#author': 'own bob' },
  },
  {
    name: 'a part that names a document on the page and one that is not',
    own: 'p/a',
    refs: { 'p/a#hero.pick': 'c/x', 'p/a#hero.next': 'c/w' },
    html: `<main><h1>{p/a#title}</h1><p>{p/a#lead}</p><div id="d"><h2>{c/x#title}</h2><p>{c/x#lead}</p></div></main>`,
    expect: { 'p/a#hero.words': 'near d' },
  },
  {
    name: 'a part with a text that names a document beside it and one elsewhere',
    own: 'p/a',
    refs: { 'p/a#hero.pick': 'c/x', 'p/a#hero.next': 'd/w' },
    html: `<main><section id="s"><h1>{p/a#hero.title}</h1><b>{c/x#title}</b></section><p>{p/a#title}</p><p>{d/w#title}</p></main>`,
    expect: { 'p/a#hero.words': 'near s' },
  },
  {
    name: 'a hidden title that its picture repeats',
    own: 'p/a',
    html: `<main><div id="d"><img src="/boat.png" alt="{p/a#title}"><h1 id="t" style="display:none">{p/a#title}</h1><p>{p/a#lead}</p></div><p>Words</p></main>`,
    expect: { 'p/a#title': 'later t' },
  },
  {
    name: 'a button whose words are hidden and that a label names',
    own: 'p/a',
    html: `<main><button id="b" aria-label="{p/a#send}"><i>+</i><span style="display:none">{p/a#send}</span></button><p>Words</p></main>`,
    expect: { 'p/a#send': 'own b' },
  },
  {
    name: 'a picture that repeats a title seen elsewhere',
    own: 'p/a',
    html: `<main><div><img src="/boat.png" alt="{p/a#title}"><h1 id="t">{p/a#title}</h1><p>{p/a#lead}</p></div><p>Words</p></main>`,
    expect: { 'p/a#title': 'own t' },
  },
  {
    name: 'a hidden item whose words a label shows elsewhere',
    html: `<main><ul><li style="display:none"><b id="t">{q/x#days.0.title}</b></li><li>{q/x#days.1.title}</li></ul><button aria-label="{q/x#days.0.title}">?</button></main>`,
    expect: { 'q/x#days.0.title': 'later t' },
  },
  {
    name: 'a hidden item whose words a text shows elsewhere',
    html: `<main><ul><li id="a" style="display:none"><b>{q/x#days.0.title}</b></li><li>{q/x#days.1.title}</li></ul><p id="e">{q/x#days.0.title}</p></main>`,
    expect: { 'q/x#days.0.title': 'own e', 'q/x#days.0': 'later a' },
  },
  {
    name: 'a part with a text and a label, and a part in a part',
    html: `<main><div id="d"><h2>{p/a#hero.title}</h2><p>{p/a#hero.text}</p><img alt="{p/a#hero.alt}" src="/boat.png"></div><div id="o"><b>{p/a#outer.inner.name}</b><i>{p/a#outer.inner.note}</i></div></main>`,
    expect: { 'p/a#hero.size': 'near d', 'p/a#outer.size': 'near o' },
    clicks: { d: 'p/a#hero', o: 'p/a#outer.inner' },
  },
  {
    name: 'an element around a picture, and labels around words',
    html: `<main><div id="w"><img src="{p/a#cover:image}" width="20" height="20"></div><a title="{p/a#tip}"><b id="c">Go</b></a><p>{p/a#tip}</p><figure title="{p/a#note}"><img id="i" src="/boat.png"></figure></main>`,
    expect: { 'p/a#tip': 'own p' },
    clicks: { w: '', c: '', i: '' },
  },
  {
    name: 'a card with its author, who has a kind of cards too',
    refs: { 'b/x#author': 'u/ana', 'b/y#author': 'u/bo' },
    html: `<main><ul><li id="a"><h2>{b/x#title}</h2><div id="u"><b>{u/ana#name}</b> <i>writer</i></div></li><li id="b"><h2>{b/y#title}</h2><div id="v"><b>{u/bo#name}</b> <i>writer</i></div></li></ul></main>`,
    expect: {
      'u/ana#age': 'near u',
      'u/bo#age': 'near v',
      'b/x#order': 'near a',
      'b/x#author': 'own u',
    },
    clicks: { u: 'u/ana#', a: 'b/x#' },
  },
  {
    // The second document is on the page, but away from the list, so the first card may still show some of it.
    name: 'cards of which one is found only elsewhere',
    html: `<main><ul><li id="a"><h2>{c/x#title}</h2><p>Soon</p></li><li id="b"><h2>{c/w#title}</h2><p>Later</p></li><li><h2>New</h2></li></ul></main><aside><div><p>{c/y#title}</p></div><p>Words</p></aside>`,
    marked: `<main><ul><li id="a"><h2>{c/y#title}</h2><p>{c/y#lead}</p></li><li id="b"><h2>{c/w#title}</h2><p>Later</p></li><li><h2>{c/x#title}</h2></li></ul></main><aside><div><p>Other</p></div><p>Words</p></aside>`,
    expect: { 'c/x#order': 'page', 'c/w#order': 'near b' },
  },
];
