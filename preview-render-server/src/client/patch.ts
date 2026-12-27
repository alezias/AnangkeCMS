// The bridge's patch step: applies the
// HTML of a render to the live page without reloading it. Regions that
// changed are morphed, the head's title and meta tags are updated, and if
// anything outside the regions changed the whole body is morphed. A morph
// (idiomorph) keeps the nodes that did not change, so a block that is
// unchanged keeps its state.
import { Idiomorph } from 'idiomorph';

const REGION_ATTR = 'data-preview-region';
const ISLAND = 'ASTRO-ISLAND';
// Elements the render does not contain but the live page needs: the build's
// bundled scripts, styles and stylesheets.
const KEEP = new Set(['SCRIPT', 'STYLE', 'LINK']);
// Astro's island removes `ssr` after hydrating. Island attributes are synced
// except these two, which syncIslandAttributes handles itself.
const ISLAND_SPECIAL_ATTRIBUTES = new Set(['ssr', 'props']);

interface PatchSummary {
  /** What changed: `region:<name>`, `head`, `body`, `script`. */
  changed: string[];
}

export interface Patcher {
  patch(html: string): PatchSummary;
  /** Forget the scripts this patcher ran (a new page replaced the document). */
  reset(): void;
}

export function createPatcher(win: Window & typeof globalThis): Patcher {
  const doc = win.document;
  // Inline scripts the bridge itself ran, by content, so each runs once.
  const ran = new Set<string>();
  // The markup outside the regions (see `bodyOutsideRegions`) of the render patched last. Once a page has taken a
  // render, a later render is compared with this one, not with the live page: scripts rewrite the live page (a
  // carousel adds wrappers and classes), so it never equals a fresh render, and morphing it back would undo the
  // script's work and make it start again on every keystroke.
  let lastOutside: string | undefined;
  // For each live carousel the patcher built, the markup of the render it came from. A carousel is a custom element
  // that sets itself up once, when it is connected, and rewrites its own children. A morph would put the server's
  // markup back without setting it up again, so a carousel is never morphed: it stays when its render is the same,
  // and is replaced by a fresh element (which sets itself up) when it is not, or when it was not built here.
  const carouselMarkup = new WeakMap<Element, string>();
  const staleCarousels = new Map<Element, Element>();

  const liveScripts = () =>
    new Set(
      Array.from(
        doc.querySelectorAll('script:not([src])'),
        (script) => script.textContent ?? '',
      ),
    );

  // Astro emits define:vars as an IIFE with one JSON-valued const per line.
  // Its remaining source identifies the script while its values change.
  const dynamicKey = (script: HTMLScriptElement): string | undefined => {
    if (script.hasAttribute('src')) return undefined;
    if (script.type.toLowerCase() === 'application/ld+json') return 'json-ld';
    const text = script.textContent ?? '';
    const match = /^\(function\(\)\{(?:const [\w$]+ = [^\n]*;\n)+/.exec(text);
    return match ? `vars:${text.slice(match[0].length)}` : undefined;
  };

  /** Morph options: an existing island is opaque, only its attributes
   *  are synced; the build's scripts and styles are never removed. */
  const callbacks = {
    beforeNodeMorphed: (oldNode: Node, newNode: Node) => {
      if (
        (oldNode as Element).tagName === ISLAND &&
        (newNode as Element).tagName === ISLAND
      ) {
        syncIslandAttributes(oldNode as Element, newNode as Element);
        return false;
      }
      // Idiomorph may pair nodes by id whatever their tag names, so this reads the old node's tag.
      if ((oldNode as Element).tagName === 'ASTRO-SWIPER') {
        const probe = (newNode as Element).cloneNode(true) as Element;
        cutGeneratedClass(probe);
        const markup = probe.outerHTML;
        if (carouselMarkup.get(oldNode as Element) !== markup) {
          carouselMarkup.set(newNode as Element, markup);
          staleCarousels.set(oldNode as Element, newNode as Element);
        }
        return false;
      }
      return true;
    },
    beforeNodeRemoved: (node: Node) => !KEEP.has((node as Element).tagName),
  };
  const morph = (target: Element, content: string) =>
    Idiomorph.morph(target, content, { morphStyle: 'innerHTML', callbacks });

  /** Page in its final state, without the animations a swap would replay. An
   *  animation that never ends (an infinite CSS loop) has no final state, and
   *  `finish()` throws on it, so it is left running. */
  const finishAnimations = (element: Element) => {
    for (const animation of element.getAnimations?.({ subtree: true }) ?? []) {
      if (animation.effect?.getComputedTiming().endTime === Infinity) continue;
      animation.finish();
    }
  };

  return {
    reset: () => {
      ran.clear();
      lastOutside = undefined;
    },

    patch(html) {
      // The baseline is dropped as soon as the render's key is read, before anything changes the page, so a patch
      // that throws leaves none: the next render is compared with the live page. Only the key reads come before it.
      staleCarousels.clear();
      const next = new win.DOMParser().parseFromString(html, 'text/html');
      const outside = bodyOutsideRegions(next.body);
      const outsideChanged =
        outside !== (lastOutside ?? bodyOutsideRegions(doc.body));
      lastOutside = undefined;
      const changed: string[] = [];

      // Scripts: the render holds the island bootstrap scripts, once per page
      // before the first hydrated block. Those the live page lacks run once.
      const known = new Set([...liveScripts(), ...ran]);
      const fresh: HTMLScriptElement[] = [];
      const dynamic = new Map<string, HTMLScriptElement[]>();
      for (const script of Array.from(doc.querySelectorAll('script'))) {
        const key = dynamicKey(script);
        if (key === undefined) continue;
        const scopedKey = `${doc.head.contains(script) ? 'head' : 'body'}:${key}`;
        const scripts = dynamic.get(scopedKey) ?? [];
        scripts.push(script);
        dynamic.set(scopedKey, scripts);
      }
      const replacements: Array<
        [HTMLScriptElement | undefined, HTMLScriptElement, boolean]
      > = [];
      for (const script of Array.from(next.querySelectorAll('script'))) {
        const text = script.textContent ?? '';
        const key = dynamicKey(script);
        if (key !== undefined) {
          const inHead = next.head.contains(script);
          const target = dynamic
            .get(`${inHead ? 'head' : 'body'}:${key}`)
            ?.shift();
          if (!target || target.outerHTML !== script.outerHTML)
            replacements.push([target, script, inHead]);
        } else if (!script.hasAttribute('src') && !known.has(text)) {
          known.add(text);
          fresh.push(script);
        }
        script.remove(); // never morphed in: the browser would not run it
      }

      // Regions that changed.
      const live = new Map<string, Element>();
      for (const element of Array.from(
        doc.querySelectorAll(`[${REGION_ATTR}]`),
      )) {
        // biome-ignore lint/style/noNonNullAssertion: the selector matched on this attribute
        const name = element.getAttribute(REGION_ATTR)!;
        if (!live.has(name)) live.set(name, element);
      }
      for (const region of Array.from(
        next.querySelectorAll(`[${REGION_ATTR}]`),
      )) {
        // biome-ignore lint/style/noNonNullAssertion: the selector matched on this attribute
        const name = region.getAttribute(REGION_ATTR)!;
        const target = live.get(name);
        if (!target || target.innerHTML === region.innerHTML) continue;
        void morph(target, region.innerHTML);
        finishAnimations(target);
        changed.push(`region:${name}`);
      }

      if (patchHead(doc, next)) changed.push('head');

      // Anything outside the regions: morph the whole body.
      if (outsideChanged) {
        void morph(doc.body, next.body.innerHTML);
        finishAnimations(doc.body);
        changed.push('body');
      }

      // A carousel a morph left alone and that is out of date is replaced by the render's element. That element comes
      // from parsed markup and sets itself up when it is connected, with its attributes and children in place; a clone
      // would be built before they are copied.
      for (const [live, copy] of staleCarousels) live.replaceWith(copy);
      lastOutside = outside;

      // Every script left in the queues is absent from the new render.
      for (const scripts of dynamic.values()) {
        for (const script of scripts) {
          if (!script.isConnected) continue;
          script.remove();
          changed.push('script');
        }
      }

      for (const [target, script, inHead] of replacements) {
        const copy = doc.createElement('script');
        for (const { name, value } of Array.from(script.attributes))
          copy.setAttribute(name, value);
        copy.textContent = script.textContent;
        if (target?.isConnected) target.replaceWith(copy);
        else (inHead ? doc.head : doc.body).append(copy);
        changed.push('script');
      }

      for (const script of fresh) {
        const copy = doc.createElement('script');
        for (const { name, value } of Array.from(script.attributes))
          copy.setAttribute(name, value);
        copy.textContent = script.textContent;
        doc.body.append(copy);
        ran.add(script.textContent ?? '');
        changed.push('script');
      }
      // A site's own scripts listen for this to run again on the new markup. It comes after the render's scripts are in
      // place, and a patch that changed nothing does not send it.
      if (changed.length > 0) doc.dispatchEvent(new Event('cms:updated'));
      return { changed };
    },
  };
}

/** Updates an island that is already on the page. Its children belong to
 *  the framework and stay. A changed `props` must re-render the component: the
 *  island does that by itself when `props` changes, but the React renderer
 *  only acts on an island that still has `ssr` (Astro removes it after
 *  hydrating), so `ssr` goes back first and `props` second. React then
 *  renders the new props into its existing root, keeping the component's state. */
function syncIslandAttributes(live: Element, next: Element): void {
  for (const { name, value } of Array.from(next.attributes)) {
    if (
      !ISLAND_SPECIAL_ATTRIBUTES.has(name) &&
      live.getAttribute(name) !== value
    )
      live.setAttribute(name, value);
  }
  for (const { name } of Array.from(live.attributes)) {
    if (!ISLAND_SPECIAL_ATTRIBUTES.has(name) && !next.hasAttribute(name))
      live.removeAttribute(name);
  }
  const props = next.getAttribute('props');
  if (props !== live.getAttribute('props')) {
    live.setAttribute('ssr', '');
    if (props === null) live.removeAttribute('props');
    else live.setAttribute('props', props);
  }
}

/** The `astro-swiper` component names its carousel with a new class on every render: `astro-swiper-` and one to nine
 *  characters of `[0-9a-z]`, the random part being `toString(36)` cut at nine. It sits on the carousel element, with a
 *  copy in `data-uniqueclass`, and on the wrapper `div` of its variant without a custom element, where the carousel
 *  child has only `data-uniqueclass`. Two renders of the same page would never be equal with it, so the name is cut
 *  from the `class` and `data-uniqueclass` attributes of each such element (the component writes it nowhere else).
 *  The attribute API is used because an svg element has a read-only `className`. Other attributes, text, links inside
 *  the element and other elements are not touched. A site's own class of that form, not followed by a hyphen (a
 *  `uniqueClass` such as `astro-swiper-home`), is cut too, so a change of that name alone is not seen: the cut only
 *  serves the comparison, and any other change of the page still counts. */
function cutGeneratedClass(element: Element): void {
  for (const name of ['class', 'data-uniqueclass']) {
    const value = element.getAttribute(name);
    if (value)
      element.setAttribute(
        name,
        value.replace(/astro-swiper-[\da-z]{1,9}(?![\w-])/g, ''),
      );
  }
}

/** The body's markup with regions emptied and the build's scripts, styles and
 *  links left out, to tell whether anything outside the regions changed. */
function bodyOutsideRegions(body: HTMLElement): string {
  const copy = body.cloneNode(true) as HTMLElement;
  for (const region of Array.from(copy.querySelectorAll(`[${REGION_ATTR}]`)))
    region.innerHTML = '';
  for (const element of Array.from(
    copy.querySelectorAll('script, style, link'),
  ))
    element.remove();
  for (const element of copy.querySelectorAll('[class],[data-uniqueclass]'))
    cutGeneratedClass(element);
  return copy.innerHTML;
}

/** The attribute that identifies a `<meta>` tag, with its `media`: a light and a dark `theme-color` are two tags. */
function metaKey(meta: Element): string | undefined {
  for (const attribute of ['name', 'property', 'http-equiv']) {
    const value = meta.getAttribute(attribute);
    if (value !== null)
      return `${attribute}=${value} media=${meta.getAttribute('media') ?? ''}`;
  }
  return meta.hasAttribute('charset') ? 'charset' : undefined;
}

/** Title and meta tags. Tags the render lacks stay (other scripts add some). */
function patchHead(doc: Document, next: Document): boolean {
  let changed = false;
  if (next.title !== doc.title) {
    doc.title = next.title;
    changed = true;
  }
  const live = new Map<string, Element>();
  for (const meta of Array.from(doc.head.querySelectorAll('meta'))) {
    const key = metaKey(meta);
    if (key && !live.has(key)) live.set(key, meta);
  }
  for (const meta of Array.from(next.head.querySelectorAll('meta'))) {
    const key = metaKey(meta);
    if (!key) continue;
    const target = live.get(key);
    if (!target) {
      doc.head.append(doc.importNode(meta, true));
      changed = true;
    } else if (target.outerHTML !== meta.outerHTML) {
      for (const { name, value } of Array.from(meta.attributes))
        target.setAttribute(name, value);
      changed = true;
    }
  }
  return changed;
}
