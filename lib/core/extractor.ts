// Extraction orchestrator: page preparation, tab/dropdown capture, main render,
// post-processing and quality reporting. The content comes only from the page
// in the tab: no request goes out (no llms.txt, no .md twin; T135, BL-49).
// Ported from Rev-032v2 prototype (Sections 14, 25, 37-39, 41).
// Unlike the prototype (DevTools script that downloaded a file), this returns
// an ExtractResult; the extension shell decides clipboard vs download.

import {
  absUrl,
  cleanBlock,
  cleanInline,
  escapeMd,
  isWordPressNoiseLink,
  sleep,
  slugify,
} from './utils';
import {
  getMeta,
  getPrimaryContentRoot,
  isInsideDangerousNavigationArea,
  isContentVisible,
  isMarkedSelected,
  composedParent,
  resetComputedStyleCache,
} from './dom';
import { deriveFlags, resolveConfig } from './profiles';
import { renderNode } from './html-to-md';
import { amazonDisclosureElements, amazonProductRoot, AMAZON_NOISE_SELECTORS, missingAmazonImageDescriptions } from './amazon';
import { normalizeMarkdownPreserveCode, postProcessMarkdown } from './md-postprocess';
import { waitForSpaContentReady } from './spa-readiness';
import { extractDropdownPanels, extractTabPanels } from './tab-handler';
import {
  buildStructuredDataSection,
  extractInternalStateBlock,
  extractJsonLd,
  extractOpenGraphAndTwitter,
} from './structured-data';
import {
  buildNoscriptFallback,
  buildQualityMetricsBlock,
  readComposedVisibleText,
  buildTechnicalCompletenessBlock,
  buildVisibleTextFallback,
} from './quality-gate';
import type {
  AppendixData,
  ExtractContext,
  ExtractOptions,
  ExtractResult,
  ExtractorState,
  ProgressCallback,
  QualityReport,
  ResolvedConfig,
} from '../types';

const EXTRACTOR_NAME = 'Copy Web to Markdown';
const EXTRACTOR_REVISION = 'Rev-032v2-TS';

export const createAppendix = (): AppendixData => ({
  forms: [],
  iframes: [],
  footerLinks: [],
  capturedTabs: [],
  images: 0,
  headings: 0,
  links: 0,
  codeBlocks: 0,
});

export const createExtractorState = (): ExtractorState => ({
  tabPanelsByButtonId: new Map(),
  dropdownPanelsByButtonId: new Map(),
  capturedTabPanelElements: new WeakSet(),
  dedupSuppressedTabPanelElements: new WeakSet(),
  capturedDropdownPanelElements: new WeakSet(),
  capturedTabPanelTextSignatures: new Set(),
  knownTabButtonIds: new Set(),
  initiallyActiveTabs: new WeakSet(),
  touchedDetailsElements: [],
  touchedCollapseElements: [],
  taggedExporterAttrElements: new Set(),
  originalScrollPosition: null,
  baselineBodyText: '',
  initialUrl: location.href,
  initialHistoryState: history.state,
  initialHistoryLength: history.length,
  tabCaptureAborted: false,
  tabPhaseStartMs: null,
  pendingTitleDedupe: '',
});

// --- Details expand / restore (Section 25) ---

export const expandDetailsElementsSafely = (ctx: ExtractContext): void => {
  // Static disclosure preparation also works in dashboard mode: no control is clicked.
  const roots: (Element | ShadowRoot)[] = [getPrimaryContentRoot()];
  for (const root of roots) {
    if (ctx.config.traverseShadowDom) {
      if ('shadowRoot' in root && root.shadowRoot) roots.push(root.shadowRoot);
      root.querySelectorAll('*').forEach(el => { if (el.shadowRoot) roots.push(el.shadowRoot); });
    }
    openNativeDetails(ctx, root);
    revealLinkedPanels(ctx, root);
  }
  for (const element of amazonDisclosureElements()) {
    revealElement(ctx, element);
    element.style.setProperty('height', 'auto', 'important');
    element.style.setProperty('max-height', 'none', 'important');
    element.style.setProperty('overflow', 'visible', 'important');
  }
};

const revealElement = (ctx: ExtractContext, panel: HTMLElement): void => {
  if (ctx.state.touchedCollapseElements.some(record => record.el === panel)) return;
  const attributes = Object.fromEntries(['class', 'style', 'hidden', 'aria-hidden'].map(name => [name, panel.getAttribute(name)]));
  ctx.state.touchedCollapseElements.push({ el: panel, attributes });
  if (panel.classList.contains('collapse') || panel.classList.contains('collapse2')) panel.classList.add('show', 'in');
  panel.removeAttribute('hidden');
  if (panel.getAttribute('aria-hidden') === 'true') panel.setAttribute('aria-hidden', 'false');
  panel.style.setProperty('display', 'block', 'important');
  panel.style.setProperty('visibility', 'visible', 'important');
  panel.style.setProperty('content-visibility', 'visible', 'important');
};

const revealLinkedPanels = (ctx: ExtractContext, root: Element | ShadowRoot): void => {
  const excluded = 'dialog, .modal, [aria-modal="true"], [popover], [role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"], [role="tooltip"]';
  const selectors = '[aria-expanded][aria-controls], [aria-expanded][href^="#"], [data-bs-toggle="collapse"], [data-toggle="collapse"], [data-toggle="collapse2"]';
  const seen = new Set(ctx.state.touchedCollapseElements.map(record => record.el));
  root.querySelectorAll(selectors).forEach(trigger => {
    if (isInsideDangerousNavigationArea(trigger) || trigger.getAttribute('role') === 'tab') return;
    if (trigger.closest(excluded)) return;
    for (let parent: Element | null = trigger; parent; parent = composedParent(parent)) {
      if (parent.matches(excluded) || isInsideDangerousNavigationArea(parent)) return;
      if (!isContentVisible(parent) || parent.getAttribute('aria-hidden') === 'true') return;
    }
    if (trigger.hasAttribute('aria-haspopup') && trigger.getAttribute('aria-haspopup') !== 'false') return;
    const target = trigger.getAttribute('data-bs-target') || trigger.getAttribute('data-target') || trigger.getAttribute('href');
    const ids = trigger.getAttribute('aria-controls')?.trim().split(/\s+/) || (target?.startsWith('#') ? [target.slice(1)] : []);
    const tree = root.getRootNode() as Document | ShadowRoot;
    for (const id of ids) {
      const panel = tree.getElementById(id);
      if (!panel || !root.contains(panel) || seen.has(panel)) continue;
      if (panel.closest(excluded) || isInsideDangerousNavigationArea(panel)) continue;
      seen.add(panel);
      revealElement(ctx, panel);
    }
  });
};

const openNativeDetails = (ctx: ExtractContext, root: Element | ShadowRoot): void => {
  root.querySelectorAll<HTMLDetailsElement>('details').forEach((det) => {
    if (isInsideDangerousNavigationArea(det)) return;
    ctx.state.touchedDetailsElements.push({
      el: det,
      hadOpen: det.hasAttribute('open'),
      originalName: det.getAttribute('name'),
      hadName: det.hasAttribute('name'),
    });
    if (det.hasAttribute('name')) det.removeAttribute('name');
    det.open = true;
    det.dataset.aiExporterDetailsOpened = 'true';
    ctx.state.taggedExporterAttrElements.add(det);
  });
};

export const restoreDetailsElementsSafely = (ctx: ExtractContext): void => {
  if (!ctx.config.restoreDetailsAfterExport) return;
  ctx.state.touchedCollapseElements.forEach(({ el, attributes }) => {
    Object.entries(attributes).forEach(([name, value]) => {
      if (value === null) el.removeAttribute(name);
      else el.setAttribute(name, value);
    });
  });
  ctx.state.touchedDetailsElements.forEach((r) => {
    const d = r.el;
    if (!d || !d.isConnected) return;
    if (r.hadName) d.setAttribute('name', r.originalName || '');
    else d.removeAttribute('name');
    if (r.hadOpen) d.setAttribute('open', '');
    else d.removeAttribute('open');
    delete d.dataset.aiExporterDetailsOpened;
  });
};

// --- Lazy-load activation (Section 14) ---

const chatTurnSelector = '[data-turn-key], article[data-testid^="conversation-turn-"]';
const grokTurnSelector = '[data-plane-row]:not([aria-hidden="true"])';

async function captureChatTurns(ctx: ExtractContext, pane: HTMLElement, grok: boolean): Promise<string[]> {
  const start = pane.scrollTop;
  const startedAtEnd = start > 0 && start + pane.clientHeight >= pane.scrollHeight - 1;
  const conversation = location.pathname;
  const messages = new Map<string, string[]>();
  const baseline: string[] = [];
  const expandLabel = /^(?:show (?:more|full (?:message|text))|read more|expand (?:message|text)|показать (?:ещ[её]|полностью|(?:сообщение|текст) (?:целиком|полностью))|читать (?:далее|полностью)|развернуть(?: сообщение| текст)?)$/iu;
  try {
    // Grok mounts only a window of the conversation, often starting at the last reply.
    if (grok) {
      ctx.progress('chat', 'Reading the conversation from the beginning…');
      pane.scrollTo({ top: 0, behavior: 'instant' });
      await sleep(ctx.config.lazyScrollWaitMs + ctx.config.lazyScrollExtraIdleMs);
    }
    let checkedBottom = false;
    let stalled = 0;
    for (;;) {
      if (!pane.isConnected || !pane.clientHeight) throw new Error('Chat viewport disappeared');
      if (location.pathname !== conversation) throw new Error('The conversation changed while copying');
      const bounds = pane.getBoundingClientRect();
      const turns = [...pane.querySelectorAll<HTMLElement>(grok ? grokTurnSelector : chatTurnSelector)];
      if (grok) turns.sort((a, b) => a.getBoundingClientRect().top - b.getBoundingClientRect().top);
      const previousCount = messages.size;
      for (const turn of turns) {
        const rect = turn.getBoundingClientRect();
        const key = grok ? turn.dataset.planeRow : turn.dataset.turnKey || turn.dataset.testid;
        if (!key || messages.has(key) || rect.bottom <= bounds.top || rect.top >= bounds.bottom) continue;
        if (grok && !turn.querySelector('[data-testid="user-message"],[data-testid="assistant-message"],[data-message-bubble]')) continue;
        for (const button of grok ? [] : turn.querySelectorAll<HTMLElement>('button,[role="button"]')) {
          if ([button.innerText, button.getAttribute('aria-label'), button.title].some(label => expandLabel.test(label?.trim() || ''))) {
            button.click();
            await sleep(ctx.config.lazyScrollWaitMs);
          }
        }
        resetComputedStyleCache();
        const lines = renderNode(ctx, turn, 0);
        if (lines.some(line => line.trim())) {
          messages.set(key, lines);
          baseline.push(turn.innerText);
        }
      }
      if (grok && messages.size !== previousCount) ctx.progress('chat', `Reading the conversation… ${messages.size} messages`);
      const bottom = pane.scrollHeight - pane.clientHeight;
      if (pane.scrollTop >= bottom - 1) {
        if (checkedBottom && (!grok || messages.size === previousCount)) break;
        checkedBottom = true;
        await sleep(grok ? Math.max(600, ctx.config.lazyScrollExtraIdleMs) : ctx.config.lazyScrollExtraIdleMs);
      } else {
        checkedBottom = false;
        const before = pane.scrollTop;
        pane.scrollTo({top: Math.min(bottom, before + Math.max(1, Math.floor(pane.clientHeight * 0.75))), behavior: 'instant'});
        await sleep(ctx.config.lazyScrollWaitMs);
        stalled = pane.scrollTop <= before && messages.size === previousCount ? stalled + 1 : 0;
        if (stalled >= 5) throw new Error('The conversation stopped scrolling before the end');
      }
    }
    if (!messages.size) throw new Error('No chat messages could be captured');
    ctx.state.baselineBodyText = baseline.join('\n');
    return Array.from(messages.values()).flatMap(lines => [...lines, '']);
  } finally {
    if (pane.isConnected && location.pathname === conversation) {
      pane.scrollTo({top: grok && startedAtEnd ? pane.scrollHeight : start, behavior: 'instant'});
    }
  }
}

export const activateLazyLoad = async (ctx: ExtractContext): Promise<void> => {
  const { config } = ctx;
  if (config.lazyLoadMode === 'none') return;
  try {
    if (config.lazyLoadMode === 'safe') {
      for (let i = 1; i <= Math.max(1, config.lazySafeViewports); i++) {
        try {
          window.scrollTo({ top: window.innerHeight * i, left: 0, behavior: 'instant' });
        } catch {
          window.scrollTo(0, window.innerHeight * i);
        }
        await sleep(config.lazyScrollWaitMs);
      }
    } else if (config.lazyLoadMode === 'full') {
      const th = Math.max(
        document.body.scrollHeight,
        document.documentElement.scrollHeight,
        document.documentElement.clientHeight,
      );
      const steps = Math.max(2, config.lazyScrollSteps);
      for (let i = 1; i <= steps; i++) {
        const target = Math.round((th * i) / steps);
        try {
          window.scrollTo({ top: target, left: 0, behavior: 'instant' });
        } catch {
          window.scrollTo(0, target);
        }
        await sleep(config.lazyScrollWaitMs);
      }
      try {
        window.scrollTo({
          top: Math.max(document.body.scrollHeight, document.documentElement.scrollHeight),
          left: 0,
          behavior: 'instant',
        });
      } catch {
        window.scrollTo(0, document.body.scrollHeight);
      }
    }
    await sleep(config.lazyScrollExtraIdleMs);
  } catch (e) {
    ctx.progress('lazy-load', `lazy-load scroll failed: ${String(e)}`, 'warn');
  }
};

export const restoreScrollPosition = (ctx: ExtractContext): void => {
  const { config, state } = ctx;
  if (!config.restoreScrollAfterExport || !state.originalScrollPosition) return;
  try {
    window.scrollTo({
      top: state.originalScrollPosition.y,
      left: state.originalScrollPosition.x,
      behavior: 'instant',
    });
  } catch {
    try {
      window.scrollTo(state.originalScrollPosition.x, state.originalScrollPosition.y);
    } catch {
      // scroll restore failed — leave the page as is
    }
  }
};

// --- Cleanup (Section 37) ---

export const cleanupExporterAttributes = (ctx: ExtractContext): void => {
  ctx.state.taggedExporterAttrElements.forEach((el) => {
    if (!el || !el.isConnected) return;
    delete el.dataset.aiExporterButtonId;
    delete el.dataset.aiExporterDropdownId;
    delete el.dataset.aiExporterDetailsOpened;
  });
  ctx.state.taggedExporterAttrElements.clear();
  document
    .querySelectorAll<HTMLElement>(
      '[data-ai-exporter-button-id],[data-ai-exporter-dropdown-id],[data-ai-exporter-details-opened]',
    )
    .forEach((el) => {
      delete el.dataset.aiExporterButtonId;
      delete el.dataset.aiExporterDropdownId;
      delete el.dataset.aiExporterDetailsOpened;
    });
};

// --- Frontmatter (Section 38) ---

// JSON string quoting is valid for YAML double-quoted scalars.
const yq = (s: string): string => JSON.stringify(String(s));

// Depth-limited scan of the JSON-LD graph for a scalar/name/url on a matching
// key. Handles Person objects (author.name), arrays (creator[0].name), and
// nested @graph structures. Stops at the first non-empty match.
const findJsonLdField = (jl: unknown[], keys: readonly string[]): string => {
  const asName = (v: unknown): string => {
    if (typeof v === 'string') return v.trim();
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      const rec = v as Record<string, unknown>;
      const name = rec.name || rec['@id'] || rec.url;
      if (typeof name === 'string') return name.trim();
    }
    if (Array.isArray(v) && v.length) return asName(v[0]);
    return '';
  };
  for (const item of jl) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    for (const k of keys) {
      const val = asName(obj[k]);
      if (val) return val;
    }
  }
  return '';
};

const collectArticleTags = (): string[] => {
  const tags: string[] = [];
  document.querySelectorAll('meta[property="article:tag"]').forEach((m) => {
    const c = cleanInline(m.getAttribute('content') || '');
    if (c && !tags.includes(c)) tags.push(c);
  });
  return tags;
};

export const buildFrontmatter = (
  ctx: ExtractContext,
  extras: Record<string, string | number> = {},
): string[] => {
  const { config, state } = ctx;
  const title = cleanInline(document.title);
  const description = getMeta('meta[name="description"]');
  const canonical = absUrl(
    document.querySelector('link[rel="canonical"]')?.getAttribute('href') || '',
  );
  const fm = [
    '---',
    `title: ${yq(title)}`,
    `source: ${yq(absUrl(location.href))}`,
    `captured_at: ${yq(new Date().toISOString())}`,
    `language: ${yq(document.documentElement.lang || 'unknown')}`,
    `description: ${yq(description)}`,
    `canonical: ${yq(canonical)}`,
  ];

  // Enriched metadata: OG / Twitter / article:* / <meta name=author|keywords>
  // / JSON-LD. All keys are emitted when found (per user decision — no verbose
  // flag). Deduped against existing YAML keys and against each other to keep
  // the block compact for typical pages.
  const { og, twitter, article } = extractOpenGraphAndTwitter();
  const jl = extractJsonLd();
  const emittedValues: Record<string, string> = {
    title: cleanInline(title),
    description: cleanInline(description),
  };
  const push = (key: string, rawVal: string): void => {
    if (!rawVal) return;
    const val = cleanInline(rawVal);
    if (!val) return;
    if (emittedValues[key] === val) return;
    fm.push(`${key}: ${yq(val)}`);
    emittedValues[key] = val;
  };

  // OpenGraph — skip og_title/og_description when equal to the plain title/description.
  const ogTitle = og['og:title'] || '';
  if (cleanInline(ogTitle) && cleanInline(ogTitle) !== emittedValues.title) {
    push('og_title', ogTitle);
  }
  const ogDesc = og['og:description'] || '';
  if (cleanInline(ogDesc) && cleanInline(ogDesc) !== emittedValues.description) {
    push('og_description', ogDesc);
  }
  push('og_image', og['og:image'] || '');
  push('og_type', og['og:type'] || '');
  push('og_site_name', og['og:site_name'] || '');
  push('og_locale', og['og:locale'] || '');

  // Twitter — dedup vs OG and vs plain fields.
  const twCard = twitter['twitter:card'] || '';
  push('twitter_card', twCard);
  const twTitle = twitter['twitter:title'] || '';
  if (
    cleanInline(twTitle) &&
    cleanInline(twTitle) !== emittedValues.title &&
    cleanInline(twTitle) !== emittedValues.og_title
  ) {
    push('twitter_title', twTitle);
  }
  const twDesc = twitter['twitter:description'] || '';
  if (
    cleanInline(twDesc) &&
    cleanInline(twDesc) !== emittedValues.description &&
    cleanInline(twDesc) !== emittedValues.og_description
  ) {
    push('twitter_description', twDesc);
  }
  const twImage = twitter['twitter:image'] || '';
  if (cleanInline(twImage) && cleanInline(twImage) !== emittedValues.og_image) {
    push('twitter_image', twImage);
  }

  // Article dates & author — fall back through article:* → <meta> → JSON-LD.
  push(
    'published',
    article['article:published_time'] || findJsonLdField(jl, ['datePublished', 'dateCreated']),
  );
  push(
    'modified',
    article['article:modified_time'] || findJsonLdField(jl, ['dateModified']),
  );
  const metaAuthor = getMeta('meta[name="author"]');
  push(
    'author',
    article['article:author'] ||
      metaAuthor ||
      findJsonLdField(jl, ['author', 'creator', 'publisher']),
  );
  push('section', article['article:section'] || '');
  push('keywords', getMeta('meta[name="keywords"]'));

  // article:tag repeats — collect into a YAML flow-sequence, e.g. tags: ["a","b"].
  const tags = collectArticleTags();
  if (tags.length) {
    fm.push(`tags: [${tags.map((t) => yq(t)).join(', ')}]`);
  }

  if (config.outputMode === 'debug') {
    fm.push(
      `extractor: ${yq(EXTRACTOR_NAME)}`,
      `revision: ${yq(EXTRACTOR_REVISION)}`,
      `profile: ${yq(config.activeProfile)}`,
      `interaction_mode: ${yq(config.interactionMode)}`,
      `lazy_load_mode: ${yq(config.lazyLoadMode)}`,
      `tab_panel_strategy: ${yq(config.tabPanelStrategy)}`,
      `visual_markers_mode: ${yq(config.visualMarkersMode)}`,
      `tab_panels_captured: ${yq(String(state.tabPanelsByButtonId.size))}`,
      `dropdown_panels_captured: ${yq(String(state.dropdownPanelsByButtonId.size))}`,
    );
  }
  Object.entries(extras).forEach(([k, v]) => fm.push(`${k}: ${yq(String(v))}`));
  fm.push('---', '');
  return fm;
};

// --- Appendix (Section 39) ---

export const buildAppendix = (ctx: ExtractContext): string[] => {
  const { config, appendix } = ctx;
  if (!config.emitAppendix) return [];
  const esc = (t: string | null | undefined): string =>
    escapeMd(t, config.stripNoisyAttributesInLinkText);
  const lines: string[] = [];
  let any = false;
  if (appendix.forms.length) {
    any = true;
    lines.push('### Forms (technical layer)', '');
    appendix.forms.forEach((f, i) => {
      lines.push(`- Form ${i + 1}${f.formName ? ` (${f.formName})` : ''}: \`${f.method}\` → ${f.action}`);
      if (f.visibleFields.length) {
        lines.push('   - Visible fields:');
        f.visibleFields.forEach((fld) => {
          const d = [
            `${fld.tag}/${fld.type}`,
            fld.name ? `name="${fld.name}"` : '',
            fld.label ? `label="${esc(fld.label)}"` : '',
            fld.placeholder ? `placeholder="${esc(fld.placeholder)}"` : '',
            fld.required ? 'required' : '',
            fld.autocomplete ? `autocomplete="${fld.autocomplete}"` : '',
          ]
            .filter(Boolean)
            .join(' / ');
          lines.push(`      - ${d}`);
        });
      }
      if (f.hiddenFields.length) {
        lines.push('   - Hidden fields (sanitized):');
        f.hiddenFields.forEach((fld) => {
          const vd = fld.sanitizedValue ? ` = ${fld.sanitizedValue}` : '';
          lines.push(`      - ${fld.name || '(unnamed)'}${vd}`);
        });
      }
    });
    lines.push('');
  }
  if (appendix.iframes.length) {
    any = true;
    lines.push('### Embedded iframes', '');
    appendix.iframes.forEach((f) =>
      lines.push(`- ${f.title ? `**${esc(f.title)}** — ` : ''}${f.src}`),
    );
    lines.push('');
  }
  if (appendix.capturedTabs.length) {
    any = true;
    lines.push('### Captured tab panels', '');
    appendix.capturedTabs.forEach((t) => lines.push(`- ${esc(t.label)} (source: ${t.source})`));
    lines.push('');
  }
  if (appendix.footerLinks.length) {
    any = true;
    lines.push('### Footer sitemap', '');
    const seen = new Set<string>();
    appendix.footerLinks.forEach((l) => {
      if (seen.has(l.href)) return;
      seen.add(l.href);
      if (isWordPressNoiseLink(l.href, config)) return;
      lines.push(`- [${esc(l.text)}](${l.href})`);
    });
    lines.push('');
  }
  if (!any) return [];
  return ['', '<!-- AI: APPENDIX START -->', '## Appendix', '', ...lines, '<!-- AI: APPENDIX END -->', ''];
};

export const buildFilename = (config: ResolvedConfig): string =>
  `${slugify(document.title)}.${config.fileExtension}`;

// --- Main pipeline (Section 41) ---

export const runExtractor = async (
  options: ExtractOptions = {},
  onProgress?: ProgressCallback,
): Promise<ExtractResult> => {
  const progress: ProgressCallback = onProgress || (() => undefined);
  const config = resolveConfig(options, progress);
  if (amazonProductRoot()) {
    config.skipSelectors = [...config.skipSelectors, ...AMAZON_NOISE_SELECTORS];
    config.emitAppendix = false;
  }
  const flags = deriveFlags(config);
  const state = createExtractorState();
  const appendix = createAppendix();
  const ctx: ExtractContext = { config, flags, state, appendix, progress };

  try {
    progress('start', `profile="${config.activeProfile}"`);

    // Before anything reads the DOM. The baseline body text below is what the
    // quality gate later compares the render against, so measuring it while a
    // client-rendered page is still an empty shell poisons every downstream
    // ratio, not just the output.
    const spaReadiness = await waitForSpaContentReady(ctx);

    // Opening details above the viewport can already move scrollY via scroll anchoring.
    state.originalScrollPosition = { x: window.scrollX, y: window.scrollY };
    expandDetailsElementsSafely(ctx);
    await sleep(80);
    // body.innerText ignores text inside the open Shadow DOM of custom
    // elements. Compare like-for-like visible content on component-heavy apps.
    const baselineUsesShadow = !!document.body.querySelector('*')?.shadowRoot ||
      [...document.body.querySelectorAll('*')].some(el => !!el.shadowRoot);
    state.baselineBodyText = baselineUsesShadow
      ? readComposedVisibleText(document.body)
      : cleanBlock(document.body.innerText || document.body.textContent || '');

    const grok = location.hostname === 'grok.com';
    const chatPane = grok
      ? document.querySelector<HTMLElement>('[data-testid="chat-transcript-scroller"]')
      : location.hostname === 'chatgpt.com' ? document.querySelector<HTMLElement>('.thread-scroll-container') : null;
    const chatLines = chatPane?.querySelector(grok ? grokTurnSelector : chatTurnSelector)
      ? await captureChatTurns(ctx, chatPane, grok) : null;
    // Replace only the virtualized transcript. Keep the surrounding controls once.
    if (grok && chatPane && chatLines) state.chatTranscript = { pane: chatPane, lines: chatLines };
    if (!chatLines) await activateLazyLoad(ctx);
    resetComputedStyleCache();
    // Snapshot selected navigation tabs before any safe tab clicks. A widget's
    // restored DOM can differ from the user's original selection.
    document.querySelectorAll('button,[role="tab"],a[data-bs-toggle="tab"],a[data-toggle="tab"],.nav-tabs a,[aria-current="page"]')
      .forEach(el => {
        const inTabStrip = !!el.closest('.nav-tabs,[role="tablist"]');
        const activeParent = inTabStrip && !!el.closest('li.active,li.selected');
        if (isMarkedSelected(el) || activeParent || el.getAttribute('aria-current') === 'page') {
          state.initiallyActiveTabs.add(el);
        }
      });
    if (!chatLines) await extractTabPanels(ctx);
    if (!chatLines) await extractDropdownPanels(ctx);
    resetComputedStyleCache();

    const sdLines = buildStructuredDataSection(config);
    const isLines = extractInternalStateBlock(config);
    // Only surfaced when the gate actually ran. On a server-rendered page these
    // keys would be noise in every single file; on a client-rendered one they are
    // the difference between "this page is short" and "we gave up early".
    const fm = !config.includeFrontmatter ? [] : buildFrontmatter(
      ctx,
      spaReadiness.engaged
        ? {
            client_render_wait: spaReadiness.outcome,
            client_render_wait_ms: spaReadiness.waitedMs,
            client_render_chars: `${spaReadiness.initialChars} -> ${spaReadiness.finalChars}`,
            ...(spaReadiness.lastLoadingIndicator
              ? { client_render_blocked_by: spaReadiness.lastLoadingIndicator }
              : {}),
          }
        : {},
    );
    // #8 (port of core#9): the composed document below opens with a synthetic
    // title heading, and on most well-formed pages the first heading the walk
    // meets is the page's own <h1> with the same text. Seeded here, after tab
    // capture, so panel rendering can never consume the window.
    const pageTitle = cleanInline(amazonProductRoot()?.querySelector('#productTitle')?.textContent || document.title);
    state.pendingTitleDedupe = pageTitle;
    const bodyLines = chatLines && !grok ? chatLines : renderNode(ctx, amazonProductRoot() || document.body, 0);
    bodyLines.push(...missingAmazonImageDescriptions(bodyLines.join('\n')));
    const mrt = bodyLines.join('\n');

    const capturedTabChars = [...state.tabPanelsByButtonId.values()].reduce((total, panel) =>
      total + (panel.lines?.join('\n').length ?? panel.text?.length ?? 0), 0);
    const qm = buildQualityMetricsBlock(config, appendix, mrt, state.baselineBodyText, baselineUsesShadow, capturedTabChars);
    const tqm = buildTechnicalCompletenessBlock(config);
    const vtf = buildVisibleTextFallback(config, mrt, state.baselineBodyText);
    const nsf = buildNoscriptFallback(config, mrt, state.baselineBodyText);
    const apx = buildAppendix(ctx);

    const composed = [...fm, `# ${pageTitle || 'Untitled page'}`, ''];
    if (config.structuredDataPosition === 'before-content' && sdLines.length) {
      composed.push(...sdLines);
    }
    if (isLines.length) composed.push(...isLines);
    composed.push('<!-- AI: PAGE CONTENT START -->', '', ...bodyLines, '', '<!-- AI: PAGE CONTENT END -->', '');
    if (vtf.length) composed.push(...vtf);
    if (nsf.length) composed.push(...nsf);
    if (apx.length) composed.push(...apx);
    if (config.structuredDataPosition === 'after-content' && sdLines.length) {
      composed.push(...sdLines);
    }
    if (qm.lines.length) composed.push(...qm.lines);
    if (tqm.lines.length) composed.push(...tqm.lines);

    const md = postProcessMarkdown(composed.join('\n'), config, progress);

    const quality: QualityReport = {
      mainRenderChars: mrt.length,
      baselineChars: state.baselineBodyText.length,
      ratio: qm.ratio,
      ratioStatus: qm.ratioStatus,
      headings: appendix.headings,
      links: appendix.links,
      images: appendix.images,
      forms: appendix.forms.length,
      iframes: appendix.iframes.length,
      codeBlocks: appendix.codeBlocks,
      capturedTabs: appendix.capturedTabs.length,
      footerLinks: appendix.footerLinks.length,
      domPreCount: tqm.domPreCount,
      codeGroupTablists: tqm.codeGroupTablists,
    };

    progress(
      'done',
      `tabs: ${state.tabPanelsByButtonId.size}, dropdowns: ${state.dropdownPanelsByButtonId.size}, ` +
        `main=${mrt.length}, baseline=${state.baselineBodyText.length}, ratio=${qm.ratio.toFixed(3)}`,
    );

    return {
      status: 'ok',
      markdown: md,
      filename: buildFilename(config),
      profile: config.activeProfile,
      quality,
      spaReadiness,
      tabsCaptured: state.tabPanelsByButtonId.size,
      dropdownsCaptured: state.dropdownPanelsByButtonId.size,
    };
  } catch (error) {
    const err = error as Error;
    progress('error', `extractor crashed: ${String(err?.message || err)}`, 'error');
    let fallbackMd = '';
    if (config.enableFailSafeDownload) {
      fallbackMd = normalizeMarkdownPreserveCode(
        [
          // include_frontmatter: false holds here too (an agent asked for none).
          ...(config.includeFrontmatter ? [
            '---',
            `title: ${yq(cleanInline(document.title))}`,
            `source: ${yq(location.href)}`,
            `captured_at: "${new Date().toISOString()}"`,
            `status: "fallback_export_after_crash"`,
            `error_name: ${yq(cleanInline(err?.name || 'UnknownError'))}`,
            `error_message: ${yq(cleanInline(err?.message || String(error)))}`,
            '---',
            '',
          ] : []),
          `# ${cleanInline(document.title) || 'Untitled page'}`,
          '',
          '<!-- AI: FALLBACK EXPORT START -->',
          '',
          cleanBlock(document.body.innerText || document.body.textContent || ''),
          '',
          '<!-- AI: FALLBACK EXPORT END -->',
          '',
        ].join('\n'),
      );
    }
    return {
      status: 'fallback-after-crash',
      markdown: fallbackMd,
      filename: `${slugify(document.title)}-fallback.${config.fileExtension}`,
      profile: config.activeProfile,
      tabsCaptured: state.tabPanelsByButtonId.size,
      dropdownsCaptured: state.dropdownPanelsByButtonId.size,
      error: { name: err?.name || 'UnknownError', message: err?.message || String(error) },
    };
  } finally {
    try {
      restoreDetailsElementsSafely(ctx);
    } catch {
      // ignore restore failure
    }
    try {
      cleanupExporterAttributes(ctx);
    } catch {
      // ignore cleanup failure
    }
    try {
      restoreScrollPosition(ctx);
    } catch {
      // ignore scroll restore failure
    }
  }
};
