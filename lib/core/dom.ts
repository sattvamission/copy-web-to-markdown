// DOM helpers shared by the renderer and the tab/dropdown machinery.
// Ported from Rev-032v2 prototype (Sections 12-13, 15, 20-21, 24 + image/math/pseudo helpers).

import { absUrl, cleanBlock, cleanInline, sleep } from './utils';
import type { ResolvedConfig, SrcResolution } from '../types';

// --- Computed style cache (Section 6) ---

let computedStyleCache = new WeakMap<Element, CSSStyleDeclaration>();

export const getCachedComputedStyle = (el: Element): CSSStyleDeclaration => {
  let c = computedStyleCache.get(el);
  if (!c) {
    c = window.getComputedStyle(el);
    computedStyleCache.set(el, c);
  }
  return c;
};

export const resetComputedStyleCache = (): void => {
  computedStyleCache = new WeakMap<Element, CSSStyleDeclaration>();
};

// --- Visibility (Section 12) ---

export const isVisible = (el: Node | null | undefined): boolean => {
  if (!el || el.nodeType !== Node.ELEMENT_NODE) return true;
  const element = el as HTMLElement;
  const s = getCachedComputedStyle(element);
  if (s.display === 'none' || s.visibility === 'hidden' || Number(s.opacity) === 0) return false;
  return !element.hidden;
};

// Content visibility — does NOT skip opacity:0 (scroll-triggered animations).
// Elements with opacity:0 often contain critical page sections that animate in
// on scroll (Framer Motion, GSAP, AOS, Intersection Observer).
export const isContentVisible = (el: Node | null | undefined): boolean => {
  if (!el || el.nodeType !== Node.ELEMENT_NODE) return true;
  // An element inside a closed menu or collapsed Web Component is not visible
  // just because its own CSS says display:block. Walk across shadow hosts too.
  for (let current: Element | null = el as Element; current; current = composedParent(current)) {
    const style = getCachedComputedStyle(current);
    if (style.display === 'none' || style.visibility === 'hidden' || (current as HTMLElement).hidden) return false;
  }
  return true;
};

export const isClickablyVisible = (el: Node | null | undefined): boolean => {
  if (!el || el.nodeType !== Node.ELEMENT_NODE) return false;
  const element = el as HTMLElement;
  const s = getCachedComputedStyle(element);
  if (s.display === 'none' || s.visibility === 'hidden' || Number(s.opacity) === 0) return false;
  if (element.hidden) return false;
  const r = element.getBoundingClientRect();
  return (
    r.width > 0 && r.height > 0 &&
    r.right >= 0 && r.left <= window.innerWidth &&
    r.bottom >= 0 && r.top <= window.innerHeight
  );
};

// Page-wide visibility check for tab discovery: unlike isClickablyVisible,
// does NOT require the element to be inside the current viewport.
export const isDiscoverablyVisible = (el: Node | null | undefined): boolean => {
  if (!el || el.nodeType !== Node.ELEMENT_NODE) return false;
  const element = el as HTMLElement;
  const s = getCachedComputedStyle(element);
  if (s.display === 'none' || s.visibility === 'hidden' || Number(s.opacity) === 0) return false;
  if (element.hidden) return false;
  const r = element.getBoundingClientRect();
  return r.width > 0 && r.height > 0;
};

// The content export deliberately keeps opacity:0 and off-canvas DOM nodes:
// these may be animation targets, or meaningful controls in a settings page.
// Button markers must not imply such elements are visibly usable, though.
// Conservatively describe *observable* visibility problems; never click,
// scroll or mutate the page to decide. Ordinary below-the-fold controls are
// not marked offscreen because they become visible with normal scrolling.
export const getButtonVisibilityNote = (el: Element): string => {
  if (!el.isConnected) return '';
  const rect = el.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return 'invisible:zero-size';

  let ancestor: Element | null = el;
  while (ancestor) {
    const style = getCachedComputedStyle(ancestor);
    if (style.display === 'none' || style.visibility === 'hidden' || (ancestor as HTMLElement).hidden) {
      return 'invisible:hidden';
    }
    if (Number(style.opacity) === 0) return 'invisible:opacity-0';
    ancestor = composedParent(ancestor);
  }

  const style = getCachedComputedStyle(el);
  if (
    (style.position === 'absolute' || style.position === 'fixed') &&
    (rect.right < -window.innerWidth || rect.bottom < -window.innerHeight)
  ) return 'invisible:offscreen';

  // A single center-point hit test is too fragile (icons, split buttons,
  // floating labels). Mark occlusion only when *all* five inner sample points
  // are intercepted. Restrict this to elements fully inside the viewport;
  // off-viewport content is not evidence of overlap.
  if (
    rect.left >= 0 && rect.top >= 0 &&
    rect.right <= window.innerWidth && rect.bottom <= window.innerHeight &&
    rect.width > 1 && rect.height > 1
  ) {
    const points = [[0.5, 0.5], [0.2, 0.2], [0.8, 0.2], [0.2, 0.8], [0.8, 0.8]];
    const covered = points.every(([x, y]) => {
      const px = rect.left + rect.width * x!;
      const py = rect.top + rect.height * y!;
      let hit: Element | null = document.elementFromPoint(px, py);
      // elementFromPoint() in the document retargets Shadow DOM hits to a
      // host. Walk into each open root before declaring a button obscured.
      for (let i = 0; hit?.shadowRoot && i < 24; i++) {
        const inside = hit.shadowRoot.elementFromPoint(px, py);
        if (!inside || inside === hit) break;
        hit = inside;
      }
      for (let n: Element | null = hit; n; n = composedParent(n)) {
        if (n === el) return false;
      }
      return hit !== null;
    });
    if (covered) return 'obscured:overlapped';
  }
  return '';
};

export const ensureElementInViewport = async (el: Element | null | undefined): Promise<void> => {
  if (!el || el.nodeType !== Node.ELEMENT_NODE) return;
  try {
    el.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' });
  } catch {
    try {
      el.scrollIntoView({ block: 'center', inline: 'nearest' });
    } catch {
      // ignore
    }
  }
  await sleep(80);
  resetComputedStyleCache();
};

// Finds the nearest heading above an element (for tab group context).
export const getNearestHeadingText = (el: Element): string => {
  let node: Element | null = el;
  let depth = 0;
  while (node && node !== document.body && depth < 20) {
    let sib: Element | null = node.previousElementSibling;
    let sibDepth = 0;
    while (sib && sibDepth < 5) {
      if (sib.matches && sib.matches('h1,h2,h3,h4,h5,h6')) {
        return (sib.textContent || '').trim().substring(0, 60);
      }
      const innerH = sib.querySelector && sib.querySelector('h1,h2,h3,h4,h5,h6');
      if (innerH) return (innerH.textContent || '').trim().substring(0, 60);
      sib = sib.previousElementSibling;
      sibDepth++;
    }
    node = node.parentElement;
    depth++;
  }
  return '';
};

// --- Image source resolution (Section 13) ---

export const parseSrcset = (s: string | null | undefined): Array<{ url: string; weight: number }> => {
  if (!s || !s.includes(',') || !/\s\d+(\.\d+)?[wx]\b/.test(s)) return [];
  return s
    .split(',')
    .map((p) => p.trim().split(/\s+/))
    .map(([u, d]) => ({ url: u ?? '', weight: d ? parseFloat(d) : 0 }))
    .filter((c) => c.url);
};

export const resolveLazyImageSrc = (img: Element | null | undefined): SrcResolution => {
  if (!img || img.nodeType !== Node.ELEMENT_NODE) return { src: '', candidates: [] };
  const image = img as HTMLImageElement;
  const all = [
    image.currentSrc,
    img.getAttribute('src'),
    img.getAttribute('data-src'),
    img.getAttribute('data-original'),
    img.getAttribute('data-lazy-src'),
    img.getAttribute('data-lazy'),
    img.getAttribute('data-defer-src'),
    img.getAttribute('data-srcset'),
    img.getAttribute('srcset'),
  ].filter(Boolean) as string[];
  let candidates: string[] = [];
  for (const c of all) {
    const p = parseSrcset(c);
    if (p.length) {
      candidates = candidates.concat(p.map((x) => absUrl(x.url)));
      const sorted = [...p].sort((a, b) => b.weight - a.weight);
      if (sorted[0]) return { src: absUrl(sorted[0].url), candidates };
      continue;
    }
    if (/^data:image\/[^,]+,[^a-zA-Z0-9]*$/.test(c)) continue;
    if (/^data:image\/svg\+xml/.test(c) && c.length < 200) continue;
    return { src: absUrl(c), candidates };
  }
  return { src: '', candidates };
};

export const resolvePictureSrc = (pic: Element): SrcResolution => {
  let candidates: string[] = [];
  for (const s of pic.querySelectorAll('source')) {
    const ss = s.getAttribute('srcset') || s.getAttribute('data-srcset');
    const p = parseSrcset(ss);
    if (p.length) candidates = candidates.concat(p.map((x) => absUrl(x.url)));
  }
  const fi = pic.querySelector('img');
  if (fi) {
    const f = resolveLazyImageSrc(fi);
    candidates = candidates.concat(f.candidates);
    if (f.src) return { src: f.src, candidates };
  }
  if (candidates.length) return { src: candidates[0]!, candidates };
  return { src: '', candidates };
};

// When an image has no useful alt, recover a factual subject name from an
// explicitly named asset. Games, dashboards and product catalogs often render
// image-only data cells: "image" hides the hero/item/ability being displayed.
// This does not guess what an opaque URL, hash or generic icon represents.
export const getImageSemanticLabel = (img: Element, src: string): string => {
  const label = cleanInline(
    img.getAttribute('alt') || img.getAttribute('aria-label') || img.getAttribute('title') || '',
  );
  if (label && !/^(?:image|img|icon|picture|photo|thumbnail)$/i.test(label)) return label;
  try {
    const path = new URL(src, location.href).pathname;
    const match = path.match(/\/(?:heroes|items|abilities|map|icons)\/([a-z][a-z0-9_-]{1,75})\.(?:png|jpe?g|webp|svg|avif)$/i);
    if (match && !/[a-f0-9]{16,}/i.test(match[1]!)) {
      return match[1]!.replace(/[-_]+/g, ' ').replace(/\b[a-z]/g, x => x.toUpperCase());
    }
  } catch {
    // A data URI or malformed source is not evidence for an inferred name.
  }
  return label;
};

export const isDecorativeImageSrc = (
  src: string | null | undefined,
  config: Pick<ResolvedConfig, 'filterDecorativeImages' | 'decorativeImageFilenamePatterns'>,
): boolean => {
  if (!config.filterDecorativeImages || !src) return false;
  try {
    const path = new URL(src, location.href).pathname;
    return config.decorativeImageFilenamePatterns.some((p) => p.test(path));
  } catch {
    return false;
  }
};

export const isDecorativeAlt = (
  alt: string | null | undefined,
  config: Pick<ResolvedConfig, 'filterDecorativeAlt' | 'decorativeAltPattern' | 'decorativeAltMaxWords'>,
): boolean => {
  if (!config.filterDecorativeAlt || !alt) return false;
  if (!config.decorativeAltPattern.test(alt)) return false;
  const words = alt.trim().split(/\s+/);
  return words.length <= config.decorativeAltMaxWords;
};

export const shouldSkipImage = (
  src: string,
  alt: string,
  config: Pick<
    ResolvedConfig,
    | 'filterDecorativeImages'
    | 'decorativeImageFilenamePatterns'
    | 'filterDecorativeAlt'
    | 'decorativeAltPattern'
    | 'decorativeAltMaxWords'
    | 'includeImages'
  >,
): boolean => {
  // Every image branch of the renderer asks here, so includeImages: false drops them all.
  if (config.includeImages === false) return true;
  if (isDecorativeImageSrc(src, config)) return true;
  if (isDecorativeAlt(alt, config)) return true;
  return false;
};

// --- Shadow DOM walker (Section 15) ---

export const queryAllDeep = (
  root: Node | null | undefined,
  sel: string,
  traverseShadowDom: boolean,
): Element[] => {
  const r: Element[] = [];
  if (!root) return r;
  const v = (n: Node | ShadowRoot | null): void => {
    if (!n) return;
    if (n.nodeType === Node.ELEMENT_NODE && typeof (n as Element).matches === 'function') {
      try {
        if ((n as Element).matches(sel)) r.push(n as Element);
      } catch {
        // ignore invalid selector matches
      }
    }
    const shadow = (n as Element).shadowRoot;
    if (shadow && traverseShadowDom) v(shadow);
    const children = (n as Element).children || n.childNodes || [];
    for (const c of children) {
      if (c.nodeType === Node.ELEMENT_NODE || c.nodeType === Node.DOCUMENT_FRAGMENT_NODE) v(c);
    }
  };
  v(root);
  return r;
};

// --- DOM helpers (Section 20) ---

// An <article> replaces the container only when it dominates the container's
// text (>=0.5) or dwarfs every sibling <article> 3x. Ported from
// @page2ai/core 0.1.4 pickContentRoot: querySelector('article') returns the
// FIRST match in document order, and design systems spend the tag on cards and
// teasers, so on card-grid pages (Astro/Starlight indexes, blog homes) the old
// selector chain returned a ~155-char card. Here the root scopes SPA-readiness
// measurement, details expansion and tab discovery, so a card root made the
// SPA gate misread a fully-rendered static page as empty and wait out its full
// budget. Thresholds and their measurements: page2ai-core basic-renderer.ts.
const ARTICLE_DOMINANCE = 0.5;
const ARTICLE_DWARFS_SIBLINGS = 3;

const roughContentLength = (el: Element): number =>
  ((((el as HTMLElement).innerText ?? el.textContent) || '').replace(/\s+/g, ' ').trim()).length;

export const getPrimaryContentRoot = (): Element => {
  let container =
    document.querySelector('main') ||
    document.querySelector('[role="main"]') ||
    document.body;
  // A valid <main> can be just a navigation tab strip while the real
  // article/dashboard follows it as a sibling (e.g. scoreboard websites).
  // In that case the SPA gate must measure the body, not wait on a 150-char
  // navigation strip that will never grow. Keep genuine empty SPA roots:
  // they must still wait for hydration instead of treating header text
  // elsewhere in the body as readiness.
  if (container !== document.body &&
      container.querySelector('[role="tablist"],nav,[role="navigation"]') &&
      !container.querySelector('table,article,h1,h2,h3,[role="table"]') &&
      roughContentLength(document.body) > Math.max(800, roughContentLength(container) * 3) &&
      document.body.querySelectorAll('table,article,h1,h2,[role="table"]').length >= 2) {
    container = document.body;
  }
  const articles = Array.from(container.querySelectorAll('article'))
    .map((a) => ({ el: a, n: roughContentLength(a) }))
    .sort((x, y) => y.n - x.n);
  if (articles.length) {
    const best = articles[0]!;
    // A long Overview can dominate the visible text while its sibling
    // specifications and downloads are hidden behind the outer tablist.
    if (best.el.closest('[role="tabpanel"]')) return container;
    const containerLen = roughContentLength(container);
    const runnerUp = articles[1]?.n ?? 0;
    const dominatesContainer = containerLen > 0 && best.n / containerLen >= ARTICLE_DOMINANCE;
    const dwarfsSiblings = runnerUp > 0 && best.n / runnerUp >= ARTICLE_DWARFS_SIBLINGS;
    if (dominatesContainer || dwarfsSiblings) return best.el;
  }
  return container;
};

export const isInsideDangerousNavigationArea = (el: Node | null | undefined): boolean => {
  if (!el || el.nodeType !== Node.ELEMENT_NODE) return true;
  return Boolean(
    (el as Element).closest(
      'header, nav, aside, summary, #drawer, [id*="drawer" i], [class*="drawer" i], [data-mobile-nav], [data-mobile-nav-tab], [aria-label*="navigation" i], [aria-label*="Primary navigation" i]',
    ),
  );
};

export const isSkippable = (
  el: Node | null | undefined,
  config: Pick<
    ResolvedConfig,
    'skipSelectors' | 'includeVisibleAriaHiddenText' | 'minAriaHiddenTextLength'
  >,
): boolean => {
  if (!el || el.nodeType !== Node.ELEMENT_NODE) return false;
  const element = el as Element;
  if (config.skipSelectors.some((s) => element.matches(s))) return true;
  if (element.getAttribute('aria-hidden') === 'true') {
    if (!config.includeVisibleAriaHiddenText) return true;
    const t = cleanInline(element.textContent || '');
    const tableDash = /^[-–—]$/.test(t) && element.closest('td,th');
    if (t.length < config.minAriaHiddenTextLength || (!tableDash && !/[\p{L}\p{N}]/u.test(t))) return true;
  }
  return false;
};

export const getVisibleText = (el: Node | null | undefined): string => {
  if (!el || el.nodeType !== Node.ELEMENT_NODE || !isVisible(el)) return '';
  const element = el as HTMLElement;
  return cleanBlock(element.innerText || element.textContent || '');
};

export const getOwnText = (el: Element): string =>
  [...el.childNodes]
    .filter((n) => n.nodeType === Node.TEXT_NODE)
    .map((n) => cleanInline(n.textContent))
    .filter(Boolean)
    .join(' ');

// A copy of a page node made in a document of its own, which has no browsing context, so the browser loads
// nothing for it. node.cloneNode(true) puts the copy in the page's own document, and Chrome then fetches a lazy
// image the page has not loaded yet and requests the page's video and audio again (T137, Chrome headless,
// no-store server: 3 requests for such a copy, 0 for this one, and the same innerText). The extension and the
// agent script make no network request, and that includes requests the browser makes for their copies.
let inertDoc: Document | null = null;
export const inertCopy = <T extends Node>(node: T): T => {
  inertDoc ??= document.implementation.createHTMLDocument('');
  return inertDoc.importNode(node, true);
};

export const getAriaName = (el: Element): string => {
  const ids = el.getAttribute('aria-labelledby');
  if (ids) {
    const root = el.getRootNode() as Document | ShadowRoot;
    const name = ids.split(/\s+/).map(id => {
      const label = root.getElementById?.(id);
      return label && !label.matches('input,textarea,script,style') ? cleanInline(label.textContent) : '';
    }).filter(Boolean).join(' ');
    if (name) return name;
  }
  return cleanInline(el.getAttribute('aria-label'));
};

const buttonCaption = (btn: Element): string => {
  const c = inertCopy(btn) as unknown as HTMLElement;
  c.querySelectorAll('svg, path, script, style, noscript, template').forEach((n) => n.remove());
  return c.innerText || c.textContent || '';
};

// Keep the heuristics used to decide whether to click a tab separate from its display label.
export const getButtonText = (btn: Element): string =>
  cleanInline(buttonCaption(btn) || btn.getAttribute('aria-label') || btn.getAttribute('title') ||
    (btn as HTMLButtonElement).value || '');

export const getButtonFallbackLabel = (btn: Element): string => {
  const input = btn.tagName === 'INPUT' ? btn as HTMLInputElement : null;
  const t = input
    ? cleanInline(input.type === 'image' ? input.alt : input.value)
    : cleanInline(buttonCaption(btn));
  // Keep the text a user can find on screen. For an icon like ×, use its accessible name.
  if (/\p{L}/u.test(t)) return t;
  const name = getAriaName(btn);
  // The "1" in "out of 10" does not describe the selected score.
  if (name && /\p{N}/u.test(t) && name !== t) return `${name}: ${t}`;
  if (name || t) return name || t;
  const ti = cleanInline(btn.getAttribute('title') || btn.querySelector('svg title')?.textContent ||
    btn.querySelector('img[alt]')?.getAttribute('alt') || '');
  if (ti) return ti;
  const id = cleanInline(btn.id || '');
  if (id) return `button#${id}`;
  const hp = btn.getAttribute('aria-haspopup');
  if (hp) return `icon-only ${hp} button`;
  return 'button';
};

export const findEnclosingHref = (el: Element | null | undefined): string => {
  if (!el) return '';
  const a = el.closest('a[href]');
  return a ? absUrl(a.getAttribute('href') || '') : '';
};

export const isDropdownButton = (btn: Node | null | undefined): boolean => {
  if (!btn || btn.nodeType !== Node.ELEMENT_NODE) return false;
  const element = btn as Element;
  const h = element.getAttribute('aria-haspopup');
  const r = element.getAttribute('role') || '';
  return h === 'menu' || h === 'listbox' || h === 'dialog' || r === 'combobox';
};

// The aggressive profile clicks dropdown triggers to read their panels. A
// `aria-haspopup="dialog"` trigger opens a dialog (Share, Report, a Delete
// confirmation), not a menu, so it is rendered as a dropdown marker but never
// clicked (BL-24, D10).
export const isClickableDropdownTrigger = (btn: Node | null | undefined): boolean =>
  isDropdownButton(btn) && (btn as Element).getAttribute('aria-haspopup') !== 'dialog';

export const isNavigationLikeButton = (btn: Node | null | undefined): boolean => {
  if (!btn || btn.nodeType !== Node.ELEMENT_NODE) return true;
  const element = btn as Element;
  if (
    element.hasAttribute('data-href') ||
    element.hasAttribute('href') ||
    element.closest('a[href]') ||
    element.getAttribute('aria-haspopup') ||
    isDropdownButton(element) ||
    isInsideDangerousNavigationArea(element)
  ) {
    return true;
  }
  const hl = [
    element.getAttribute('data-url'),
    element.getAttribute('data-to'),
    element.getAttribute('data-path'),
  ]
    .filter(Boolean)
    .join(' ');
  return /^\/|https?:\/\//i.test(hl);
};

// --- Tab-click safety vocabulary (BL-19 round 2) ---

// Lowercased class tokens. classList also works on SVG elements, where
// className is an SVGAnimatedString and a regex over it matches nothing.
export const classTokens = (el: Element): string[] =>
  [...(el.classList || [])].map((t) => t.toLowerCase());

// A token that marks the selected member of a set (`active`, `is-selected`,
// `tab--active`, `ui-tabs-active`, `Mui-selected`). Whole tokens only: the old
// substring test also matched `inactive`, `interactive` and `btn-primary`.
export const isSelectionToken = (t: string): boolean =>
  /^(?:is-|has-)?(?:active|selected|current)$/.test(t) ||
  (/[-_](?:active|selected|current)$/.test(t) && !/^(?:non|not|un|in)[-_]/.test(t)) ||
  /^(?:active|selected|current)[-_]/.test(t);

export const isMarkedSelected = (el: Element): boolean =>
  el.getAttribute('aria-selected') === 'true' ||
  el.getAttribute('data-state') === 'active' ||
  el.getAttribute('data-active') === 'true' ||
  (el.hasAttribute('data-selected') && el.getAttribute('data-selected') !== 'false') ||
  classTokens(el).some(isSelectionToken);

// Parent in the composed tree: across a shadow root to its host.
export const composedParent = (el: Element): Element | null => {
  if (el.parentElement) return el.parentElement;
  const r = el.getRootNode();
  // nodeType, not instanceof: a node from another frame has another realm's ShadowRoot.
  return r.nodeType === Node.DOCUMENT_FRAGMENT_NODE && 'host' in r ? (r as ShadowRoot).host : null;
};

const NON_TAB_ROLES = new Set([
  'radio', 'checkbox', 'switch', 'menuitem', 'menuitemradio', 'menuitemcheckbox',
  'option', 'slider', 'spinbutton', 'treeitem', 'gridcell', 'link',
]);
const TOGGLE_DATA_STATES = new Set(['on', 'off', 'checked', 'unchecked', 'indeterminate']);

// A control that belongs to another widget type: a toggle button, a radio or
// checkbox (Radix ToggleGroup items are role=radio or aria-pressed with
// data-state on/off), a menu item, a pagination or stepper item, a carousel
// slide picker. ARIA tabs say "selected" with aria-selected, never with these.
// One such button makes its whole sibling group a non-tab widget.
export const isNonTabWidgetControl = (el: Element): boolean => {
  if (NON_TAB_ROLES.has((el.getAttribute('role') || '').toLowerCase())) return true;
  if (el.hasAttribute('aria-pressed')) return true;
  if (TOGGLE_DATA_STATES.has((el.getAttribute('data-state') || '').toLowerCase())) return true;
  const cur = (el.getAttribute('aria-current') || '').toLowerCase();
  if (cur === 'page' || cur === 'step') return true;
  return ['data-bs-slide-to', 'data-slide-to', 'data-bs-slide', 'data-slide'].some((a) => el.hasAttribute(a));
};

// A click on these opens or invokes something instead of switching a panel:
// disclosure, accordion, collapse and popover triggers (aria-expanded or
// data-state open/closed on anything but a tab), HTML invoker buttons
// (command/commandfor: show-modal, close, toggle-popover; popovertarget), and
// a button with a form OWNER — an ancestor <form> or the one form="id" names
// anywhere in the document; the IDL `form` sees both (D8).
export const isActionInvoker = (el: Element): boolean => {
  const isTab = (el.getAttribute('role') || '').toLowerCase() === 'tab';
  if (!isTab && el.hasAttribute('aria-expanded')) return true;
  const ds = (el.getAttribute('data-state') || '').toLowerCase();
  if (!isTab && (ds === 'open' || ds === 'closed' || ds === 'expanded' || ds === 'collapsed')) return true;
  if (['command', 'commandfor', 'popovertarget', 'popovertargetaction'].some((a) => el.hasAttribute(a))) {
    return true;
  }
  return el.tagName === 'BUTTON' && (el as HTMLButtonElement).form != null;
};

const CAROUSEL_TOKEN =
  /^(?:carousel|carousel-indicators|slider|slideshow|slides|swiper|slick|splide|glide|embla|flickity|owl-carousel|owl-dots)(?:$|[-_])/;
const DIALOG_FOOTER_TOKEN = /(?:modal|dialog)[-_]{0,2}(?:footer|actions)(?:$|[-_])/;

// Containers no tab strip lives in: a carousel (APG and Splide give slide
// pickers role=tablist/tab, and a slide change looks like a revealed panel),
// a dialog footer or an alert dialog (Cancel/Save in any language).
export const isInsideNonTabWidget = (el: Element): boolean => {
  let n: Element | null = el;
  for (let i = 0; i < 12 && n; i++) {
    if (/carousel|slide/i.test(n.getAttribute('aria-roledescription') || '')) return true;
    if ((n.getAttribute('role') || '').toLowerCase() === 'alertdialog') return true;
    const toks = classTokens(n);
    if (toks.some((t) => CAROUSEL_TOKEN.test(t) || DIALOG_FOOTER_TOKEN.test(t))) return true;
    if (n.tagName === 'FOOTER' && n.closest('dialog, [role="dialog"], [aria-modal="true"]')) return true;
    n = composedParent(n);
  }
  return false;
};

// Safety check uses isDiscoverablyVisible (off-viewport tabs are valid).
export const isProbablyUnsafeTabButton = (
  btn: Element,
  config: Pick<ResolvedConfig, 'unsafeTabButtonTextPatterns'>,
): boolean => {
  const t = getButtonText(btn).normalize('NFC');
  const tp = cleanInline(btn.getAttribute('type') || '').toLowerCase();
  if (tp === 'submit' || tp === 'reset') return true;
  if ((btn as HTMLButtonElement).disabled || btn.getAttribute('aria-disabled') === 'true') {
    return true;
  }
  if (btn.closest('form') || isNavigationLikeButton(btn) || !isDiscoverablyVisible(btn)) {
    return true;
  }
  if (isActionInvoker(btn) || isNonTabWidgetControl(btn) || isInsideNonTabWidget(btn)) return true;
  // Code-toolbar chrome (theme toggle, copy) and page-feedback widgets are
  // never content tabs. Text patterns cannot catch these: devsite localizes
  // the labels («Тёмная тема кода»), so the check is structural. Clicking a
  // theme toggle also MUTATES the reader's persisted site preference (#11).
  if (btn.closest('pre, devsite-code, [class*="devsite-code"]')) return true;
  // Feedback/rating widgets: devsite's thumbs live under <devsite-thumb-rating>
  // (measured live — no "feedback" in any ancestor class, which is how the
  // first version of this rule missed them). A button that carries real tab
  // semantics is exempt, so a genuine tab widget on a page ABOUT a feedback
  // product is still captured (panel review, T79).
  const semanticTab = btn.getAttribute('role') === 'tab' || btn.hasAttribute('aria-controls');
  if (
    !semanticTab &&
    btn.closest('devsite-feedback, devsite-thumb-rating, [class*="feedback"], [class*="thumb-rating"]')
  ) {
    return true;
  }
  return config.unsafeTabButtonTextPatterns.some((p) => p.test(t));
};

// A label wrapping a native <select> includes every <option> in textContent.
 // Read the accessible label *without* descendant form controls or option text.
const getLabelNameOnly = (label: HTMLLabelElement): string => {
  const snapshot = inertCopy(label) as HTMLElement;
  snapshot.querySelectorAll('input,select,textarea,button,option,optgroup,[role="combobox"],[role="listbox"]')
    .forEach(control => control.remove());
  return cleanInline(snapshot.textContent || '');
};

export const getDirectLabelText = (inp: Element): string => {
  const native = inp as HTMLInputElement;
  const labels = 'labels' in native && native.labels
    ? Array.from(native.labels)
    : [];
  // Custom controls do not expose .labels.
  const enclosing = inp.closest('label');
  if (enclosing && !labels.includes(enclosing)) labels.push(enclosing);
  if (inp.id && !labels.length) {
    const owner = inp.getRootNode() as Document | ShadowRoot;
    owner.querySelectorAll<HTMLLabelElement>('label[for]').forEach(label => {
      if (label.htmlFor === inp.id) labels.push(label);
    });
  }
  return [...new Set(labels.map(getLabelNameOnly).filter(Boolean))].join(' / ');
};

// --- Anchor helpers (Section 21) ---

export const findFirstImgInAnchor = (a: Element): HTMLImageElement | null => {
  const q: Element[] = [...a.children];
  while (q.length) {
    const n = q.shift();
    if (!n || n.nodeType !== Node.ELEMENT_NODE) continue;
    if (n.tagName === 'IMG') return n as HTMLImageElement;
    if (n.tagName === 'PICTURE') {
      const i = n.querySelector('img');
      if (i) return i;
    }
    if (['NOSCRIPT', 'SCRIPT', 'STYLE', 'A'].includes(n.tagName)) continue;
    if (n.children) q.push(...n.children);
  }
  return null;
};

export const isAnchorContentOnlyImage = (a: Element): boolean => {
  const walk = (n: Node): boolean => {
    if (n.nodeType === Node.TEXT_NODE) return cleanInline(n.textContent).length > 0;
    if (n.nodeType !== Node.ELEMENT_NODE) return false;
    if (['IMG', 'PICTURE', 'SOURCE', 'NOSCRIPT', 'SCRIPT', 'STYLE', 'SVG'].includes((n as Element).tagName)) {
      return false;
    }
    for (const c of n.childNodes) if (walk(c)) return true;
    return false;
  };
  for (const c of a.childNodes) if (walk(c)) return false;
  return true;
};

export const collectAnchorText = (el: Element): string => {
  const parts: string[] = [];
  for (const c of el.childNodes) {
    if (c.nodeType === Node.TEXT_NODE) {
      const t = cleanInline(c.textContent);
      if (t) parts.push(t);
    } else if (c.nodeType === Node.ELEMENT_NODE) {
      const child = c as Element;
      const tag = child.tagName;
      if (['NOSCRIPT', 'SCRIPT', 'STYLE'].includes(tag)) continue;
      if (tag === 'IMG') {
        const alt = cleanInline(child.getAttribute('alt') || '');
        if (alt) parts.push(alt);
        continue;
      }
      if (tag === 'PICTURE') {
        const i = child.querySelector('img');
        if (i) {
          const alt = cleanInline(i.getAttribute('alt') || '');
          if (alt) parts.push(alt);
        }
        continue;
      }
      if (tag === 'SVG') {
        const al = cleanInline(child.getAttribute('aria-label') || '');
        if (al) parts.push(al);
        continue;
      }
      if (tag === 'SLOT' && typeof (child as HTMLSlotElement).assignedNodes === 'function') {
        const assigned = (child as HTMLSlotElement).assignedNodes({ flatten: true });
        if (assigned.length) {
          for (const assignedNode of assigned) {
            if (assignedNode.nodeType === Node.TEXT_NODE) {
              const t = cleanInline(assignedNode.textContent);
              if (t) parts.push(t);
            } else if (assignedNode.nodeType === Node.ELEMENT_NODE) {
              const assignedEl = assignedNode as Element;
              const t = collectAnchorText(assignedEl);
              if (t) parts.push(t);
            }
          }
          continue;
        }
      }
      const sub = collectAnchorText(child);
      if (sub) parts.push(sub);
    }
  }
  return cleanInline(parts.join(' '));
};

// --- Pseudo-elements / math / meta (Sections 23, 35) ---

export const getPseudoContent = (el: Element, pseudo: '::before' | '::after'): string => {
  if (!el || el.nodeType !== Node.ELEMENT_NODE) return '';
  try {
    const s = window.getComputedStyle(el, pseudo);
    let c = s.getPropertyValue('content') || '';
    if (!c || c === 'none' || c === 'normal') return '';
    c = c.trim();
    if ((c.startsWith('"') && c.endsWith('"')) || (c.startsWith("'") && c.endsWith("'"))) {
      c = c.slice(1, -1);
    }
    if (/counter\(|counters\(/i.test(c)) return '';
    return cleanInline(c);
  } catch {
    return '';
  }
};

export const isRedundantListPseudoMarker = (
  pt: string | null | undefined,
  lt: 'ul' | 'ol' | null,
): boolean => {
  const t = cleanInline(pt || '');
  if (!t) return true;
  if (lt === 'ul') return /^[•·∙●○◦▪▫■□\-–—*]+$/.test(t);
  if (lt === 'ol') return /^(\d+[\.)]?|[a-zA-Z][\.)]?|[ivxlcdm]+[\.)]?)$/i.test(t);
  return false;
};

export const isMathContainer = (el: Node | null | undefined): boolean => {
  if (!el || el.nodeType !== Node.ELEMENT_NODE) return false;
  const element = el as Element;
  if (element.tagName === 'MATH' || element.tagName === 'MJX-CONTAINER') return true;
  const cls = element.className;
  return typeof cls === 'string' && /\b(katex|katex-display|MathJax|mjx-)/.test(cls);
};

export const getMathTex = (el: Element): string | null => {
  const ann = el.querySelector('annotation[encoding*="tex" i], annotation[encoding*="latex" i]');
  if (ann) {
    const t = (ann.textContent || '').trim();
    if (t) return t;
  }
  const al = (el.getAttribute('aria-label') || '').trim();
  if (al) return al;
  const da = (
    el.getAttribute('data-mathml') ||
    el.getAttribute('data-tex') ||
    el.getAttribute('data-original') ||
    ''
  ).trim();
  return da || null;
};

export const getMeta = (sel: string, attr = 'content'): string => {
  const el = document.querySelector(sel);
  return el ? cleanInline(el.getAttribute(attr)) : '';
};

// --- Click / settle (Section 24) ---

export const waitForDomToSettle = (
  root: Element | null,
  tMs: number,
  sMs: number,
): Promise<void> =>
  new Promise((resolve) => {
    let finished = false;
    let st: ReturnType<typeof setTimeout> | null = null;
    const target = root && root.nodeType === Node.ELEMENT_NODE ? root : document.body;
    const finish = () => {
      if (finished) return;
      finished = true;
      if (st) clearTimeout(st);
      clearTimeout(mt);
      ob.disconnect();
      resolve();
    };
    const ob = new MutationObserver(() => {
      if (st) clearTimeout(st);
      st = setTimeout(finish, sMs);
    });
    const mt = setTimeout(finish, tMs);
    ob.observe(target, { subtree: true, childList: true, attributes: true, characterData: true });
  });

// Scrolls into viewport before clicking, so off-screen tabs work.
export const clickAndWait = async (
  btn: HTMLElement,
  root: Element | null,
  tMs: number,
  sMs: number,
): Promise<void> => {
  await ensureElementInViewport(btn);
  const w = waitForDomToSettle(root || document.body, tMs, sMs);
  btn.click();
  await w;
  await sleep(80);
};
