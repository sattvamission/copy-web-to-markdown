// DOM → Markdown renderer: inline/block rendering, forms, tables, code blocks,
// buttons and visual markers.
// Ported from Rev-032v2 prototype (Sections 23, 27-32).

import { BLOCK_TAGS, INDENT, INLINE_FORMATTING_TAGS } from '../constants';
import { amazonLinkLabel, amazonProductRoot, amazonReview } from './amazon';
import {
  absUrl,
  chooseCodeFence,
  classifyLink,
  cleanBlock,
  cleanInline,
  cleanMailtoTelLabel,
  escapeMd,
  isStepNumberLike,
  isWordPressNoiseLink,
  sanitizeFormFieldValue,
  stripOuterBlankLines,
} from './utils';
import {
  collectAnchorText,
  findEnclosingHref,
  findFirstImgInAnchor,
  getAriaName,
  getButtonFallbackLabel,
  getButtonVisibilityNote,
  getImageSemanticLabel,
  getPrimaryContentRoot,
  composedParent,
  queryAllDeep,
  getCachedComputedStyle,
  getDirectLabelText,
  getMathTex,
  getOwnText,
  getPseudoContent,
  isAnchorContentOnlyImage,
  isContentVisible,
  isInsideNonTabWidget,
  isDropdownButton,
  isMathContainer,
  isRedundantListPseudoMarker,
  isSkippable,
  resolveLazyImageSrc,
  resolvePictureSrc,
  shouldSkipImage,
} from './dom';
import type { ExtractContext, FormFieldRecord, RenderOptions } from '../types';
import { getAdjacentCheckboxCaption, isNativeSelectMirror, renderControlState } from './form-controls';

type ResolvedRenderOptions = Required<RenderOptions>;

const isActionInput = (el: HTMLElement): boolean =>
  el.tagName === 'INPUT' && ['button', 'submit', 'reset', 'image'].includes((el as HTMLInputElement).type);

// The prototype's escapeMd read CONFIG.stripNoisyAttributesInLinkText globally;
// every escape in the renderer must keep that behavior.
const esc = (ctx: ExtractContext, t: string | null | undefined): string =>
  escapeMd(t, ctx.config.stripNoisyAttributesInLinkText);

// A large data: image can add tens of kilobytes of markup without improving
// the semantic content. Retain alt text and the enclosing navigation URL.
const isLargeEmbeddedImage = (src: string): boolean =>
  /^data:image\//i.test(src) && src.length > 1024;

// --- Visual marker helpers (Section 23) ---

export const getElementImportanceNote = (ctx: ExtractContext, el: Element): string => {
  if (!ctx.flags.visualImportanceEnabled || !el || el.nodeType !== Node.ELEMENT_NODE) return '';
  if (/^H[1-6]$/.test(el.tagName)) return '';
  const s = getCachedComputedStyle(el);
  const fs = parseFloat(s.fontSize || '0');
  const fwRaw = s.fontWeight || '400';
  const fw = fwRaw === 'bold' ? 700 : fwRaw === 'normal' ? 400 : parseInt(fwRaw, 10) || 400;
  const n: string[] = [];
  if (fs >= ctx.config.minLargeFontPx) n.push(`large-font:${Math.round(fs)}px`);
  if (fw >= ctx.config.minBoldWeight) n.push(`bold:${fw}`);
  return n.length ? `<!-- AI_STYLE: ${n.join(', ')} -->` : '';
};

// Product cards commonly split a price into a number span and a currency
// sibling. Those numbers are prices, not numbered instructions or steps.
const isCurrencyAmountFragment = (el: Element, text: string): boolean => {
  if (!/^\d{1,8}$/.test(text)) return false;
  for (const ancestor of [el.parentElement, el.parentElement?.parentElement]) {
    if (!ancestor) continue;
    const nearby = cleanInline(ancestor.textContent || '');
    if (nearby.length > 160) continue;
    if (new RegExp(`(?:^|\\D)${text}\\s*(?:kr|SEK|EUR|USD)\\b`, 'i').test(nearby)) return true;
  }
  return false;
};

// Long aria-hidden text → plain text without marker.
export const getAriaHiddenVisualNote = (ctx: ExtractContext, el: Element): string => {
  if (!ctx.flags.ariaHiddenMarkersEnabled || !el || el.nodeType !== Node.ELEMENT_NODE) return '';
  if (el.getAttribute('aria-hidden') !== 'true') return '';
  const t = cleanInline(el.textContent || '');
  if (!t || !/[\p{L}\p{N}]/u.test(t) || isCurrencyAmountFragment(el, t)) return '';
  // Short markers (step numbers, badges, percentages) keep AI_VISUAL_ONLY.
  if (
    t.length <= ctx.config.longAriaHiddenThreshold &&
    (isStepNumberLike(t) || /^[\d.,]+%?$/.test(t) || /^\$[\d.,]+[KkMm]?$/.test(t))
  ) {
    return '<!-- AI_VISUAL_ONLY: element has aria-hidden="true" but is visually rendered -->';
  }
  return '';
};

export const getStepNumberNote = (ctx: ExtractContext, el: Element): string => {
  if (!ctx.flags.stepMarkersEnabled || !el || el.nodeType !== Node.ELEMENT_NODE) return '';
  const t = cleanInline(el.textContent || '');
  if (!isStepNumberLike(t) || isCurrencyAmountFragment(el, t)) return '';
  return `<!-- AI_STEP_MARKER: ${t} -->`;
};

export const isBadge = (ctx: ExtractContext, el: Element): boolean => {
  if (!ctx.flags.badgesEnabled || !el || el.nodeType !== Node.ELEMENT_NODE) return false;
  if (el.tagName !== 'SPAN' && el.tagName !== 'DIV') return false;
  const cls = el.className;
  if (typeof cls !== 'string' || !ctx.config.badgeClassPattern.test(cls)) return false;
  const t = cleanInline(el.textContent || '');
  return Boolean(t && t.length <= ctx.config.maxBadgeTextLength);
};

// --- Inline rendering (Section 27) ---

// Node boundaries can insert spaces in a counter such as <span>2</span>/14.
// Use the browser's spacing only if it represents the same numbers.
const counterSpacing = (el: HTMLElement, label: string): string => {
  if (!el.childElementCount || !/^\d+\s*\/\s*\d+$/.test(label)) return label;
  const shown = cleanInline(el.innerText);
  return shown.replace(/ /g, '') === label.replace(/ /g, '') ? shown : label;
};

const anchorLabel = (el: HTMLElement, href: string): string => {
  const label = href ? amazonLinkLabel(el, collectAnchorText(el)) : cleanInline(el.innerText);
  if (label) return counterSpacing(el, label);
  const image = el.querySelector('img[alt], svg[aria-label]');
  return getAriaName(el) || (image && isContentVisible(image) && image.getAttribute('aria-hidden') !== 'true'
    ? cleanInline(image.getAttribute('alt')) || getAriaName(image) : '');
};

// Keep accessible data in diagrams and star pickers without exporting SVG paths or scripts.
const renderSvg = (ctx: ExtractContext, svg: Element): string => {
  const choices = [...svg.querySelectorAll('[role="radio"][aria-checked], [role="checkbox"][aria-checked]')]
    .filter(item => !item.closest('[aria-hidden="true"]') && isContentVisible(item))
    .map(item => renderControlState(ctx, item)).filter(Boolean);
  if (choices.length) return choices.join(' ');
  return esc(ctx, getAriaName(svg) || (svg.getAttribute('role') === 'img' ? svg.querySelector('title')?.textContent : ''));
};

export const renderInlineChildren = (
  ctx: ExtractContext,
  el: Element,
  skipTags?: Set<string>,
): string => {
  const { config } = ctx;
  // A tiny wrapper consisting only of an unlabeled checkbox/radio and its
  // adjacent caption is one semantic field, not two independent text blocks.
  const inlineControl = el.children.length === 1 ? el.firstElementChild : null;
  if (inlineControl && getAdjacentCheckboxCaption(inlineControl)) {
    const rendered = renderControlState(ctx, inlineControl);
    if (rendered) return rendered;
  }
  const parts: string[] = [];
  const children = config.traverseShadowDom && el.shadowRoot ? el.shadowRoot.childNodes
    : config.traverseShadowDom && el.localName === 'slot' ? (el as HTMLSlotElement).assignedNodes({ flatten: true })
    : el.childNodes;
  for (const child of children) {
    if (child.nodeType === Node.TEXT_NODE) {
      const t = cleanInline(child.textContent);
      if (t) parts.push(t.slice(0, config.maxTextNodeLength));
      continue;
    }
    if (child.nodeType !== Node.ELEMENT_NODE) continue;
    const c = child as HTMLElement;
    if (skipTags && skipTags.has(c.tagName)) continue;
    if (isSkippable(c, config)) continue;
    if (!config.includeHiddenMeaningfulText && !isContentVisible(c)) continue;
    if (c.localName === 'svg') {
      const label = renderSvg(ctx, c);
      if (label) parts.push(label);
      continue;
    }
    const tag = c.tagName;
    if (isNativeSelectMirror(c)) continue;
    if (tag === 'LABEL') {
      const label = c as HTMLLabelElement;
      const target = label.control;
      if (target && isContentVisible(target) && !label.querySelector('a[href],button,img,svg') && renderControlState(ctx, target)) {
        if (label.contains(target)) parts.push(renderControlState(ctx, target)!);
        continue;
      }
    }
    const role = c.getAttribute('role') || '';
    const action = isActionInput(c);
    if (!action) {
      const control = renderControlState(ctx, c);
      if (control) { parts.push(control); continue; }
      if (['INPUT', 'SELECT', 'TEXTAREA'].includes(tag)) continue;
    }
    if (action || tag === 'BUTTON' || role === 'button' || (role === 'tab' && tag !== 'A')) {
      parts.push(...renderButton(ctx, c, 0, { expandTabs: false, expandDropdowns: false }));
      continue;
    }
    if (tag === 'BR') {
      parts.push('\n');
      continue;
    }
    if (tag === 'A') {
      const href = absUrl(c.getAttribute('href') || '');
      if (!href) {
        const label = esc(ctx, anchorLabel(c, href));
        if (label) parts.push(label);
        continue;
      }
      if (isWordPressNoiseLink(href, config)) continue;
      const realImg = findFirstImgInAnchor(c);
      const onlyImg = realImg && isAnchorContentOnlyImage(c);
      if (realImg && onlyImg) {
        const src = resolveLazyImageSrc(realImg).src;
        const alt = getImageSemanticLabel(realImg, src);
        if (shouldSkipImage(src, alt, config)) continue;
        if (config.typeLinkedImages) {
          const cls = classifyLink(href, alt, true);
          if (cls.type === 'social') {
            parts.push(`[Social: ${esc(ctx, cls.label)}](${href})`);
            continue;
          }
          if (cls.type === 'linked-image') {
            parts.push(`[Linked Image: ${esc(ctx, cls.label)}](${href})`);
            continue;
          }
        }
        if (src && !isLargeEmbeddedImage(src)) parts.push(`[![${esc(ctx, alt || 'image')}](${src})](${href})`);
        else parts.push(`[${esc(ctx, alt || 'image')}](${href})`);
        continue;
      }
      let text = anchorLabel(c, href);
      if (href.startsWith('mailto:') || href.startsWith('tel:')) {
        text = cleanMailtoTelLabel(href, text);
      }
      if (config.typeLinkedImages) {
        const cls = classifyLink(href, text, !!realImg);
        if (cls.type === 'social') {
          parts.push(`[Social: ${esc(ctx, cls.label)}](${href})`);
          continue;
        }
        if (cls.type === 'mailto' || cls.type === 'tel') {
          parts.push(`[${esc(ctx, cls.label)}](${href})`);
          continue;
        }
      }
      if (text && href) parts.push(`[${esc(ctx, text)}](${href})`);
      else if (href) parts.push(`[link](${href})`);
      continue;
    }
    if (tag === 'STRONG' || tag === 'B') {
      const t = renderInlineChildren(ctx, c);
      if (t) parts.push(`**${t}**`);
      continue;
    }
    if (tag === 'EM' || tag === 'I') {
      const t = renderInlineChildren(ctx, c);
      if (t) parts.push(`*${t}*`);
      continue;
    }
    if (tag === 'CODE') {
      const t = cleanInline(c.textContent);
      if (t) parts.push(`\`${t}\``);
      continue;
    }
    if (tag === 'IMG') {
      const { src, candidates } = resolveLazyImageSrc(c);
      const alt = getImageSemanticLabel(c, src);
      if (shouldSkipImage(src, alt, config)) continue;
      if (alt || src) {
        parts.push(isLargeEmbeddedImage(src)
          ? `[Embedded image: ${esc(ctx, alt || 'image')}]`
          : `![${esc(ctx, alt || 'image')}](${src})`);
        ctx.appendix.images++;
        if (config.emitImageSrcsetCandidatesComment && candidates.length > 1) {
          parts.push(`<!-- AI_IMAGE_CANDIDATES: ${candidates.join(' | ')} -->`);
        }
      }
      continue;
    }
    if (tag === 'PICTURE') {
      const { src, candidates } = resolvePictureSrc(c);
      const ii = c.querySelector('img');
      const alt = ii ? getImageSemanticLabel(ii, src) : '';
      if (shouldSkipImage(src, alt, config)) continue;
      if (src) {
        parts.push(isLargeEmbeddedImage(src)
          ? `[Embedded image: ${esc(ctx, alt || 'image')}]`
          : `![${esc(ctx, alt || 'image')}](${src})`);
        ctx.appendix.images++;
        if (config.emitImageSrcsetCandidatesComment && candidates.length > 1) {
          parts.push(`<!-- AI_IMAGE_CANDIDATES: ${candidates.join(' | ')} -->`);
        }
      }
      continue;
    }
    if (isMathContainer(c)) {
      const tex = getMathTex(c);
      if (tex) parts.push(`$${cleanInline(tex)}$`);
      continue;
    }
    if (isBadge(ctx, c)) {
      const t = renderInlineChildren(ctx, c);
      if (t) parts.push(`[Badge: ${esc(ctx, t)}]`);
      continue;
    }
    if (INLINE_FORMATTING_TAGS.has(tag)) {
      const t = renderInlineChildren(ctx, c);
      if (t) parts.push(t);
      continue;
    }
    const t = renderInlineChildren(ctx, c);
    if (t) parts.push(BLOCK_TAGS.has(tag) ? `\n${t}\n` : t);
  }
  return parts.join(' ').split('\n').map(line => cleanInline(line)).join('\n').trim();
};

const LI_BLOCK_SKIP = new Set([
  'UL', 'OL', 'DL', 'TABLE', 'BLOCKQUOTE', 'DETAILS', 'FIGURE', 'PRE', 'HR',
]);

export const renderLiInlineText = (ctx: ExtractContext, li: Element): string =>
  renderInlineChildren(ctx, li, LI_BLOCK_SKIP);

// --- Form rendering (Section 28) ---

export const renderForm = (ctx: ExtractContext, form: HTMLFormElement, depth: number): string[] => {
  if (amazonProductRoot()) return [...form.childNodes].flatMap(child => renderNode(ctx, child, depth));
  const { config } = ctx;
  const indent = INDENT.repeat(depth);
  const action = absUrl(form.getAttribute('action') || location.href);
  const method = (form.getAttribute('method') || 'GET').toUpperCase();
  const formName = form.getAttribute('name') || form.getAttribute('id') || '';
  const allControls = [...form.querySelectorAll<HTMLElement>('input, textarea, select, button')];
  // Product sliders use a same-page GET <form> around each card, sometimes
  // with one unnamed button. It is a visual wrapper, not a real user-input
  // form: keep the entire card but omit redundant form/appendix metadata.
  if (method === 'GET' && action === location.href && allControls.every((c) =>
    c.tagName === 'BUTTON' && !c.getAttribute('name'))
  ) {
    return [...form.childNodes].flatMap(child => renderNode(ctx, child, depth));
  }
  const visibleFields: FormFieldRecord[] = [];
  const hiddenFields: FormFieldRecord[] = [];
  allControls.forEach((c) => {
    const tag = c.tagName.toLowerCase();
    const type = (c.getAttribute('type') || tag).toLowerCase();
    const ch = c.style && (c.style.display === 'none' || c.style.visibility === 'hidden');
    const isH = type === 'hidden' || ch;
    const fd: FormFieldRecord = {
      tag,
      type,
      label: getDirectLabelText(c),
      name: c.getAttribute('name') || '',
      placeholder: c.getAttribute('placeholder') || '',
      rawValue: c.getAttribute('value') || '',
      aria: c.getAttribute('aria-label') || '',
      text: collectAnchorText(c),
      required: c.hasAttribute('required'),
      autocomplete: c.getAttribute('autocomplete') || '',
      sanitizedValue: '',
    };
    fd.sanitizedValue = sanitizeFormFieldValue(fd.name, fd.rawValue, type, config);
    if (isH) hiddenFields.push(fd);
    else visibleFields.push(fd);
  });
  const lines = [
    '',
    `${indent}<!-- AI: FORM START${formName ? ` — ${formName}` : ''} -->`,
    `${indent}**Form** — \`${method}\` → ${action}`,
  ];
  // Forms can wrap an entire record, not just input controls.
  for (const child of form.childNodes) lines.push(...renderNode(ctx, child, depth));
  // Field metadata is already present in the technical appendix. Duplicating it
  // in the main content obscures the live values and inflates quality metrics.
  lines.push(`${indent}<!-- AI: FORM END -->`, '');
  ctx.appendix.forms.push({ action, method, formName, visibleFields, hiddenFields });
  return lines;
};

// --- Table rendering (Section 29) ---

// Only inspect empty cells. An icon's accessible name or a number painted by
// CSS may be the sole representation of the value. Never guess from raw data-*.
const emptyCellLabel = (ctx: ExtractContext, cell: HTMLElement): string => {
  for (const el of [cell, ...cell.querySelectorAll('span, i, [role="img"]')]) {
    if (!isContentVisible(el) || isSkippable(el, ctx.config) ||
        el.closest('[aria-hidden="true"], [data-ai-exporter-skip="true"]')) continue;
    const generated = [getPseudoContent(el, '::before'), getPseudoContent(el, '::after')]
      .filter(part => /^[\d.,%+−/\p{Sc}★☆\s-]+$/u.test(part)).join('');
    const value = generated || getAriaName(el) || cleanInline(el.getAttribute('title'));
    if (value) return esc(ctx, value);
  }
  return '';
};

export const renderTable = (ctx: ExtractContext, table: HTMLTableElement, depth: number): string[] => {
  const lines: string[] = [];
  const pfx = INDENT.repeat(depth);
  const cap = table.querySelector(':scope > caption');
  if (cap) {
    const ct = renderInlineChildren(ctx, cap);
    if (ct) lines.push('', `${pfx}**${escapeMd(ct)}**`);
  }
  const hs = table.querySelector(':scope > thead');
  const bss = [...table.querySelectorAll(':scope > tbody')];
  const fs = table.querySelector(':scope > tfoot');
  const hr = hs ? [...hs.querySelectorAll(':scope > tr')] : [];
  const br: Element[] = [];
  bss.forEach((tb) => br.push(...tb.querySelectorAll(':scope > tr')));
  const fr = fs ? [...fs.querySelectorAll(':scope > tr')] : [];
  let ar: Element[];
  if (hr.length || br.length || fr.length) ar = [...hr, ...br, ...fr];
  else {
    ar = [...table.querySelectorAll(':scope > tr')];
    if (!ar.length) ar = [...table.querySelectorAll('tr')];
  }
  const rd = ar
    .map((tr) =>
      [...tr.querySelectorAll<HTMLElement>(':scope > th, :scope > td')].flatMap((c) => {
        const content = counterSpacing(c, renderInlineChildren(ctx, c)) || emptyCellLabel(ctx, c);
        const text = content.replace(/[\\|]/g, '\\$&').replace(/\n/g, '<br>');
        const cs = Math.min(parseInt(c.getAttribute('colspan') || '1', 10) || 1, 20);
        const cells = [text];
        for (let i = 1; i < cs; i++) cells.push('');
        return cells;
      }),
    )
    .filter((r) => r.length);
  if (!rd.length) return lines;
  // Some dense scoreboards render a single visual metric as three physical
  // table cells: LH, /, DN (and GPM, /, XPM). Preserve the pairing when the
  // slash is an invariant separator in the header AND every data row.
  // Do not merge arbitrary adjacent data or tables without a real header.
  if (hr.length && rd.length > 1) {
    for (let col = rd[0]!.length - 2; col >= 1; col--) {
      if (rd[0]![col]?.trim() !== '/' ||
          !rd.every(row => row.length > col + 1 && row[col]?.trim() === '/' &&
            !!row[col - 1]?.trim() && !!row[col + 1]?.trim())) continue;
      for (const row of rd) {
        const combined = `${row[col - 1]}/${row[col + 1]}`;
        row.splice(col - 1, 3, combined);
      }
    }
  }
  const mc = Math.max(...rd.map((r) => r.length));
  const nr = rd.map((r) => {
    const cp = [...r];
    while (cp.length < mc) cp.push('');
    return cp;
  });
  lines.push('');
  const h = nr[0]!;
  lines.push(`${pfx}| ${h.join(' | ')} |`);
  lines.push(`${pfx}| ${h.map(() => '---').join(' | ')} |`);
  nr.slice(1).forEach((r) => lines.push(`${pfx}| ${r.join(' | ')} |`));
  lines.push('');
  return lines;
};

// --- Code block metadata extraction (v1.1) ---
// Searches parent/sibling elements for language labels and titles that live
// outside the <pre>/<code> element itself \u2014 covers Docusaurus, Starlight,
// Shiki, Expressive Code, GitHub Docs, and other modern doc frameworks.

const KNOWN_LANGS = new Set([
  'bash', 'sh', 'shell', 'zsh', 'fish',
  'python', 'py', 'python3',
  'javascript', 'js', 'mjs', 'cjs',
  'typescript', 'ts', 'tsx', 'jsx',
  'json', 'jsonc', 'json5',
  'yaml', 'yml', 'toml', 'ini', 'conf', 'cfg',
  'html', 'htm', 'xhtml', 'css', 'scss', 'sass', 'less',
  'xml', 'xsl', 'svg',
  'go', 'golang', 'rust', 'rs',
  'java', 'kotlin', 'kt', 'scala', 'groovy',
  'c', 'cpp', 'cxx', 'h', 'hpp',
  'csharp', 'cs', 'fsharp', 'fs',
  'swift', 'objc',
  'ruby', 'rb', 'php', 'perl', 'pl', 'lua', 'r', 'dart',
  'elixir', 'ex', 'clojure', 'clj', 'haskell', 'hs', 'erlang', 'erl',
  'julia', 'jl', 'zig', 'nim', 'ocaml', 'ml', 'gleam', 'odin', 'v',
  'sql', 'mysql', 'postgresql', 'postgres', 'sqlite', 'plsql', 'tsql',
  'graphql', 'gql', 'protobuf', 'proto',
  'dockerfile', 'docker', 'makefile', 'make', 'cmake',
  'terraform', 'tf', 'hcl', 'nix',
  'powershell', 'ps1', 'pwsh', 'batch', 'bat', 'cmd',
  'text', 'txt', 'plaintext',
  'markdown', 'md', 'mdx',
  'latex', 'tex', 'matlab', 'octave',
  'mermaid', 'diff', 'patch',
  'http', 'curl', 'nginx', 'apache',
  'log', 'env', 'dotenv',
  'prisma', 'solidity', 'sol', 'wasm', 'wat',
  'assembly', 'asm', 'nasm',
  'wgsl', 'glsl', 'hlsl',
]);

const CODE_TITLE_SELECTORS = [
  'figcaption',
  '[data-code-title]', '[data-file-name]', '[data-title]', '[data-filename]',
  '[class*="codeBlockTitle"]', '[class*="code-block-title"]',
  '.remark-code-title',
  '[class*="code-title"]', '[class*="file-name"]', '[class*="fileName"]',
  '[class*="filename"]',
].join(',');

const CODE_LANG_SELECTORS = [
  '[data-testid="code-language"]',
  '[class*="language-label"]', '[class*="lang-label"]',
  '[class*="code-language"]', '[class*="lang-badge"]',
  '[class*="codeLanguage"]',
  '.code-header [class*="language"]',
  '.code-block-header [class*="lang"]',
].join(',');

const normalizeLang = (raw: string, strict = false): string => {
  const t = cleanInline(raw).trim();
  if (!t || t.length > 30) return '';
  const low = t.toLowerCase();
  if (KNOWN_LANGS.has(low)) return low;
  if (strict) return '';
  if (/^[a-z][a-z0-9_+#.-]*$/i.test(t) && t.split(/\s+/).length === 1 && t.length <= 16) return low;
  return '';
};

interface CodeBlockMeta {
  lang: string;
  title: string;
}

const extractNearbyMeta = (pre: Element): CodeBlockMeta => {
  const codeEl = pre.querySelector('code') || pre;
  let lang = '';
  let title = '';

  const parent = pre.parentElement;
  const grandparent = parent?.parentElement;
  const chain: (Element | null | undefined)[] = [codeEl, pre, parent, grandparent];

  for (const e of chain) {
    if (!e) continue;
    if (!lang) {
      const dl = e.getAttribute('data-language') || e.getAttribute('data-lang');
      if (dl) lang = normalizeLang(dl);
    }
    if (!title) {
      const dt =
        e.getAttribute('data-title') ||
        e.getAttribute('data-file') ||
        e.getAttribute('data-filename') ||
        e.getAttribute('data-code-title');
      if (dt) title = cleanInline(dt).slice(0, 200);
    }
  }

  if (!lang) {
    for (const e of chain) {
      if (!e || typeof e.className !== 'string') continue;
      const m = e.className.match(/language-([a-z0-9_+#.-]+)/i);
      if (m) {
        lang = normalizeLang(m[1]!);
        if (lang) break;
      }
    }
  }

  if (!lang) {
    for (const e of chain) {
      if (!e || typeof e.className !== 'string') continue;
      if (/\bmermaid\b/i.test(e.className)) {
        lang = 'mermaid';
        break;
      }
    }
  }

  if (!lang && parent) {
    const searchRoots: Element[] = [parent];
    if (pre.previousElementSibling) searchRoots.push(pre.previousElementSibling);
    if (parent.previousElementSibling) searchRoots.push(parent.previousElementSibling);
    if (grandparent) searchRoots.push(grandparent);
    for (const root of searchRoots) {
      try {
        const el = root.matches(CODE_LANG_SELECTORS)
          ? root
          : root.querySelector(CODE_LANG_SELECTORS);
        if (el) {
          const n = normalizeLang(el.textContent || '');
          if (n) { lang = n; break; }
        }
      } catch { /* selector unsupported */ }
    }
  }

  if (!lang) {
    const candidates: (Element | null)[] = [
      pre.previousElementSibling,
      parent?.firstElementChild !== pre ? (parent?.firstElementChild ?? null) : null,
    ];
    for (const c of candidates) {
      if (!c || c === pre || c.querySelector('pre,code')) continue;
      const txt = cleanInline(c.textContent || '').trim();
      if (txt && txt.split(/\s+/).length === 1) {
        const n = normalizeLang(txt, true);
        if (n) { lang = n; break; }
      }
    }
  }

  if (!title && parent) {
    const searchRoots: (Element | null | undefined)[] = [parent, grandparent, pre];
    for (const root of searchRoots) {
      if (!root) continue;
      try {
        const tEl = root.querySelector(CODE_TITLE_SELECTORS) as HTMLElement | null;
        if (tEl) {
          const txt = cleanInline(tEl.textContent || '');
          if (txt && txt.length <= 200) {
            if (normalizeLang(txt, true) !== lang || !lang) {
              title = txt;
              break;
            }
          }
        }
      } catch { /* selector unsupported */ }
    }
    if (!title && parent.tagName === 'FIGURE') {
      const cap = parent.querySelector(':scope > figcaption');
      if (cap) {
        const txt = cleanInline(cap.textContent || '');
        if (txt && txt.length <= 200) title = txt;
      }
    }
  }

  if (!title) {
    const preTitle = pre.getAttribute('title');
    if (preTitle) {
      const txt = cleanInline(preTitle);
      if (txt && txt.length <= 200) {
        if (normalizeLang(txt, true) !== lang || !lang) title = txt;
      }
    }
  }

  if (!lang && title) {
    const m = title.match(/\.([a-z0-9]+)(?:\s|:|$)/i);
    if (m) {
      const inferred = normalizeLang(m[1]!, true);
      if (inferred) lang = inferred;
    }
  }

  return { lang, title };
};

// --- Code block rendering (Section 30) ---

export const renderCodeBlock = (ctx: ExtractContext, el: Element): string[] => {
  const codeEl = el.querySelector('code') || el;
  const extractShiki = (): string => {
    const ls = [...codeEl.querySelectorAll(':scope > .line, .line')].filter(
      (l) => !l.classList.contains('line-number') && !l.classList.contains('ln'),
    );
    if (!ls.length) return '';
    return ls
      .map((l) => String(l.textContent || '').replace(/\u00a0/g, ' ').replace(/\r/g, ''))
      .join('\n');
  };
  const extractFallback = (): string => {
    const cs = [
      extractShiki(),
      codeEl.textContent,
      el.textContent,
      (codeEl as HTMLElement).innerText,
      (el as HTMLElement).innerText,
    ]
      .map((v) => stripOuterBlankLines(v || ''))
      .filter((v) => v && v.trim());
    if (!cs.length) return '';
    const si = (t: string): number =>
      t.split('\n').reduce((s, l) => {
        const m = l.match(/^[ \t]+/);
        return s + (m ? m[0].length : 0);
      }, 0);
    return cs.sort((a, b) => si(b) - si(a))[0]!;
  };
  const normCode = (t: string): string => {
    const ls = String(t || '').replace(/\u00a0/g, ' ').replace(/\r/g, '').split('\n');
    while (ls.length && ls[0]!.trim() === '') ls.shift();
    while (ls.length && ls[ls.length - 1]!.trim() === '') ls.pop();
    return ls.join('\n');
  };
  const text = normCode(extractFallback());
  if (!text.trim()) return [];

  const meta = extractNearbyMeta(el);
  const fence = chooseCodeFence(text);
  const infoParts: string[] = [];
  if (meta.lang) infoParts.push(meta.lang);
  if (meta.title) infoParts.push(`title=${JSON.stringify(meta.title)}`);
  const info = infoParts.join(' ');

  const lines = ['', `${fence}${info}`];
  text.split('\n').forEach((l) => lines.push(l));
  lines.push(fence, '');
  ctx.appendix.codeBlocks++;
  return lines;
};

// --- Button rendering (Section 31) ---

export const renderButton = (
  ctx: ExtractContext,
  btn: HTMLElement,
  depth: number,
  opts: Pick<ResolvedRenderOptions, 'expandTabs' | 'expandDropdowns'>,
): string[] => {
  const lines: string[] = [];
  const pfx = INDENT.repeat(depth);
  const text = getButtonFallbackLabel(btn);
  const visibility = getButtonVisibilityNote(btn);
  const native = btn.tagName === 'INPUT' || btn.tagName === 'BUTTON' ? btn as HTMLInputElement | HTMLButtonElement : null;
  const type = native && (native.form || native.hasAttribute('type')) ? native.type : '';
  const typeNote = ['submit', 'reset', 'image'].includes(type) ? ` | type:${type}` : '';
  const disabled = btn.matches(':disabled,[aria-disabled="true"]') ? ' | disabled' : '';
  const stateNote = typeNote + disabled + (visibility ? ` | ${visibility}` : '');
  const bid = btn.dataset.aiExporterButtonId || '';
  const did = btn.dataset.aiExporterDropdownId || '';
  const tp = ctx.state.tabPanelsByButtonId.get(bid);
  const dp = ctx.state.dropdownPanelsByButtonId.get(did);
  // Tab with captured panel content.
  if (tp && opts.expandTabs) {
    const active = ctx.state.initiallyActiveTabs.has(btn) ? ' | active' : '';
    lines.push(`${pfx}[Tab Button: ${text}${active}${stateNote}]`, '', `${pfx}<!-- AI: TAB PANEL START: ${text} -->`, '');
    if (tp.lines && tp.lines.length) lines.push(...tp.lines);
    else if (tp.text) lines.push(tp.text);
    lines.push('', `${pfx}<!-- AI: TAB PANEL END: ${text} -->`, '');
    return lines;
  }
  // Dropdown button.
  const eh = findEnclosingHref(btn);
  const link = eh ? `(${eh})` : '';
  if (eh) ctx.appendix.links++;
  const popup = btn.getAttribute('aria-haspopup');
  if (isDropdownButton(btn) || popup === 'true') {
    const exp = btn.getAttribute('aria-expanded');
    const pop = !popup || popup === 'true' ? 'menu' : popup;
    lines.push(
      `${pfx}[Dropdown Button: ${text} | popup:${pop}${exp !== null ? ` | expanded:${exp}` : ''}${stateNote}]${link}`,
    );
    if (dp && opts.expandDropdowns) {
      lines.push('', `${pfx}<!-- AI: DROPDOWN PANEL START: ${text} -->`, '');
      if (dp.lines && dp.lines.length) lines.push(...dp.lines);
      lines.push('', `${pfx}<!-- AI: DROPDOWN PANEL END: ${text} -->`, '');
    }
    return lines;
  }
  // Known or explicitly declared tab without a captured panel.
  if (!isInsideNonTabWidget(btn) &&
      ((bid && ctx.state.knownTabButtonIds.has(bid)) ||
       btn.getAttribute('role') === 'tab' ||
       ['tab', 'pill'].includes(btn.getAttribute('data-bs-toggle') || btn.getAttribute('data-toggle') || ''))) {
    const active = ctx.state.initiallyActiveTabs.has(btn) ? ' | active' : '';
    lines.push(`${pfx}[Tab Button: ${text}${active}${stateNote}]${link}`);
    return lines;
  }
  if (btn.hasAttribute('aria-pressed')) {
    lines.push(`${pfx}[Toggle Button: ${text} | pressed:${btn.getAttribute('aria-pressed')}${stateNote}]${link}`);
  } else {
    const expanded = btn.getAttribute('aria-expanded');
    const label = eh ? `CTA Button: ${esc(ctx, text)}` : `Button: ${text}`;
    lines.push(`${pfx}[${label}${expanded === null ? '' : ` | expanded:${expanded}`}${stateNote}]${link}`);
  }
  return lines;
};

// --- Main render (Section 32) ---

export const renderNode = (
  ctx: ExtractContext,
  node: Node,
  depth = 0,
  options: RenderOptions = {},
): string[] => {
  const { config } = ctx;
  const opts: ResolvedRenderOptions = {
    expandTabs: true,
    expandDropdowns: true,
    includeRegionMarkers: true,
    skipCapturedTabPanels: config.skipCapturedTabPanelsInMainRender,
    skipCapturedDropdownPanels: config.skipCapturedDropdownPanelsInMainRender,
    listType: null,
    listIndex: null,
    ...options,
  };
  const lines: string[] = [];
  if (depth > 120) return lines;
  if (node.nodeType === Node.TEXT_NODE) {
    const t = cleanInline(node.textContent);
    if (t) lines.push(t.slice(0, config.maxTextNodeLength));
    return lines;
  }
  if (node.nodeType === Node.DOCUMENT_FRAGMENT_NODE) {
    for (const c of node.childNodes) lines.push(...renderNode(ctx, c, depth, opts));
    return lines;
  }
  if (node.nodeType !== Node.ELEMENT_NODE) return lines;
  const el = node as HTMLElement;
  if (ctx.state.chatTranscript?.pane === el) return ctx.state.chatTranscript.lines;
  const tag = el.tagName;
  if (isSkippable(el, config)) return lines;
  if (!config.includeHiddenMeaningfulText && !isContentVisible(el)) {
    // Adjacent disclosure rows are already in the DOM but hidden behind a
    // collapsed toggle. Read their existing text without clicking on
    // potentially consequential controls in authenticated applications.
    const previous = el.previousElementSibling;
    if (el.getAttribute('role') === 'row' && previous?.getAttribute('role') === 'row' &&
        queryAllDeep(previous, '[aria-expanded="false"]', config.traverseShadowDom).length) {
      const text = cleanBlock(el.textContent || '');
      if (text) {
        lines.push('<!-- AI: COLLAPSED ROW DETAILS (present in DOM; not opened) -->',
          `**Collapsed details (not visible):** ${text}`);
        for (const anchor of queryAllDeep(el, 'a[href]', config.traverseShadowDom)) {
          const href = absUrl(anchor.getAttribute('href') || '');
          const label = cleanInline(collectAnchorText(anchor) || anchor.getAttribute('aria-label') || '');
          if (href && label) lines.push(`- [${esc(ctx, label)}](${href})`);
        }
      }
    }
    return lines;
  }
  if (opts.skipCapturedTabPanels && ctx.state.capturedTabPanelElements.has(el)) {
    lines.push('', '<!-- AI: TAB PANEL ORIGINAL LOCATION SKIPPED -->', '');
    return lines;
  }
  if (opts.skipCapturedTabPanels && ctx.state.dedupSuppressedTabPanelElements.has(el)) {
    lines.push('', '<!-- AI: TAB PANEL DUPLICATE OF A PANEL EXPORTED ABOVE (skipped) -->', '');
    return lines;
  }
  if (opts.skipCapturedDropdownPanels && ctx.state.capturedDropdownPanelElements.has(el)) {
    lines.push('', '<!-- AI: DROPDOWN PANEL ORIGINAL LOCATION SKIPPED -->', '');
    return lines;
  }
  const pfx = INDENT.repeat(depth);
  if (el.localName === 'svg') {
    const label = renderSvg(ctx, el);
    return label ? [pfx + label] : lines;
  }
  // Semantic dates on Web Components (including dateboxes nested within
  // calendar cards) must survive Shadow DOM traversal and stay associated
  // with their action. Skip duplicates on descendant dateboxes.
  const date = el.getAttribute('date');
  if (tag.includes('-') && date && /^\d{4}-\d{2}-\d{2}$/.test(date)) {
    let duplicate = false;
    for (let ancestor = composedParent(el); ancestor; ancestor = composedParent(ancestor)) {
      if (ancestor.getAttribute('date') === date) { duplicate = true; break; }
    }
    if (!duplicate) lines.push(`${pfx}**Date:** ${date}`);
  }
  if (isNativeSelectMirror(el)) return lines;
  const adjacentControl = el.children.length === 1 ? el.firstElementChild : null;
  if (adjacentControl && getAdjacentCheckboxCaption(adjacentControl)) {
    const rendered = renderControlState(ctx, adjacentControl);
    if (rendered) return [`${pfx}${rendered}`];
  }
  // A plain label is already included in its control's "**name**: state".
  // Only suppress labels when the associated control is actually exported.
  if (tag === 'LABEL') {
    const label = el as HTMLLabelElement;
    const target = label.control;
    if (target && isContentVisible(target) && !label.querySelector('a[href],button,img,svg')) {
      const field = renderControlState(ctx, target);
      if (field) return label.contains(target) ? [`${pfx}${field}`] : lines;
    }
  }
  // Controls expose live properties (selectedOptions, checked, value), not textContent.
  // Render once, including on settings pages that have no enclosing <form>.
  if (isActionInput(el)) return renderButton(ctx, el, depth, opts);
  const control = renderControlState(ctx, el);
  if (control) return [`${pfx}${control}`];
  // Never print all option labels as though they were the chosen value.
  if (['INPUT', 'SELECT', 'TEXTAREA', 'OPTION', 'OPTGROUP'].includes(tag)) return lines;
  const importanceNote = getElementImportanceNote(ctx, el);
  const ariaHiddenNote = getAriaHiddenVisualNote(ctx, el);
  const stepNote = getStepNumberNote(ctx, el);

  if (el.getAttribute('aria-hidden') === 'true' && !el.querySelector('p,div,table,ul,ol')) {
    const vt = renderInlineChildren(ctx, el);
    if (vt && /[\p{L}\p{N}]/u.test(vt)) {
      lines.push('');
      if (ariaHiddenNote) lines.push(ariaHiddenNote);
      if (stepNote) lines.push(stepNote);
      if (importanceNote) lines.push(importanceNote);
      lines.push(vt);
      lines.push('');
      return lines;
    }
  }

  // Some apps use <main> exclusively for the tab bar and render the actual
  // article as a sibling. Do not put a misleading main-end marker before all
  // of the page's real content in that case.
  const misplacedMain = tag === 'MAIN' && getPrimaryContentRoot() === document.body;
  const role = el.getAttribute('role');
  const region = tag === 'NAV' || role === 'navigation' ? 'NAVIGATION'
    : tag === 'DIALOG' || role === 'dialog' || role === 'alertdialog' ? 'DIALOG'
    : role === 'toolbar' ? 'TOOLBAR' : '';
  if (opts.includeRegionMarkers) {
    if (tag === 'HEADER') lines.push('', '<!-- AI: HEADER START -->', '');
    if (tag === 'FOOTER') lines.push('', '<!-- AI: FOOTER START -->', '');
    if (tag === 'MAIN' && !misplacedMain) lines.push('', '<!-- AI: MAIN CONTENT START -->', '');
    if (region) {
      const name = getAriaName(el) || (region === 'NAVIGATION' ? getOwnText(el) || 'Navigation' : '');
      lines.push('', `<!-- AI: ${region} START${name ? ': ' + name : ''} -->`, '');
    }
  }

  if (tag === 'FOOTER') {
    el.querySelectorAll('a[href]').forEach((a) => {
      const href = absUrl(a.getAttribute('href') || '');
      if (!href || isWordPressNoiseLink(href, config)) return;
      const ri = findFirstImgInAnchor(a);
      let text: string;
      if (ri && isAnchorContentOnlyImage(a)) {
        text = cleanInline(ri.getAttribute('alt') || ri.getAttribute('aria-label') || '');
      } else {
        text = collectAnchorText(a);
      }
      if (href.startsWith('mailto:') || href.startsWith('tel:')) {
        text = cleanMailtoTelLabel(href, text);
      }
      if (text || href) ctx.appendix.footerLinks.push({ text: text || '(image link)', href });
    });
  }

  if (isMathContainer(el)) {
    const tex = getMathTex(el);
    if (tex) {
      const isD =
        el.classList &&
        (el.classList.contains('katex-display') || el.getAttribute('display') === 'block');
      lines.push('');
      if (isD) lines.push('$$', cleanInline(tex), '$$');
      else lines.push(`$${cleanInline(tex)}$`);
      lines.push('');
      if (config.traverseShadowDom && el.shadowRoot) {
        for (const c of el.shadowRoot.childNodes) lines.push(...renderNode(ctx, c, depth, opts));
      }
      return lines;
    }
  }
  if (tag === 'IFRAME') {
    if (config.extractIframeSources) {
      const src = absUrl(el.getAttribute('src') || el.getAttribute('data-src') || '');
      const title = cleanInline(el.getAttribute('title') || '');
      if (src) {
        lines.push(
          '',
          `${pfx}<!-- AI: IFRAME EMBED -->`,
          `${pfx}[Embedded iframe${title ? `: ${esc(ctx, title)}` : ''}](${src})`,
          '',
        );
        ctx.appendix.iframes.push({ src, title });
      }
    }
    return lines;
  }
  if (tag === 'PICTURE') {
    const { src, candidates } = resolvePictureSrc(el);
    const ii = el.querySelector('img');
    const alt = ii ? getImageSemanticLabel(ii, src) : '';
    if (shouldSkipImage(src, alt, config)) return lines;
    if (src) {
      lines.push(isLargeEmbeddedImage(src)
        ? `${pfx}[Embedded image: ${esc(ctx, alt || 'image')}]`
        : `${pfx}![${esc(ctx, alt || 'image')}](${src})`);
      ctx.appendix.images++;
      if (config.emitImageSrcsetCandidatesComment && candidates.length > 1) {
        lines.push(`${pfx}<!-- AI_IMAGE_CANDIDATES: ${candidates.join(' | ')} -->`);
      }
    }
    return lines;
  }
  if (tag === 'DL') {
    lines.push('');
    // HTML permits a div around each term/value group. Do not descend into
    // nested lists or pick up the same definition twice.
    for (const c of el.querySelectorAll(':scope > dt, :scope > dd, :scope > div > dt, :scope > div > dd')) {
      if (isSkippable(c, config) || (!config.includeHiddenMeaningfulText && !isContentVisible(c))) continue;
      if (c.tagName === 'DT') {
        const t = renderInlineChildren(ctx, c);
        if (t) lines.push(`${pfx}**${t}**`);
      } else if (c.tagName === 'DD') {
        const t = renderInlineChildren(ctx, c);
        if (t) t.split('\n').forEach((l, i) => lines.push(`${pfx}${i === 0 ? ': ' : '  '}${l}`));
      }
    }
    lines.push('');
    return lines;
  }
  if (tag === 'FIGURE') {
    lines.push('');
    for (const c of el.childNodes) {
      if (c.nodeType === Node.ELEMENT_NODE && (c as Element).tagName === 'FIGCAPTION') {
        const ct = renderInlineChildren(ctx, c as Element);
        if (ct) lines.push(`${pfx}> *${ct}*`);
      } else {
        lines.push(...renderNode(ctx, c, depth, opts));
      }
    }
    lines.push('');
    if (config.traverseShadowDom && el.shadowRoot) {
      for (const c of el.shadowRoot.childNodes) lines.push(...renderNode(ctx, c, depth, opts));
    }
    return lines;
  }
  if (isBadge(ctx, el)) {
    const t = renderInlineChildren(ctx, el);
    if (t) lines.push(`${pfx}[Badge: ${esc(ctx, t)}]`);
    return lines;
  }

  if (amazonProductRoot() && el.matches('[data-hook="review"]')) {
    const review = amazonReview(el);
    lines.push('', `${pfx}### ${esc(ctx, review.title)}`, '');
    if (review.author) lines.push(`${pfx}**${esc(ctx, review.author)}**`);
    if (review.metadata) lines.push(`${pfx}${esc(ctx, review.metadata)}`, '');
    if (review.link) lines.push(`${pfx}[Review](${absUrl(review.link)})`, '');
    if (review.body) lines.push(...renderNode(ctx, review.body, depth));
    return lines;
  }
  if (amazonProductRoot() && el.matches('[data-action~="a-expander-toggle"]')) {
    const title = cleanInline(el.querySelector('.a-expander-prompt')?.textContent || '');
    return title && el.classList.contains('a-expander-header') ? ['', `${pfx}### ${esc(ctx, title)}`, ''] : [];
  }

  // An accordion heading can be the tab itself. Its captured panel is emitted by renderButton.
  if (/^H[1-6]$/.test(tag) && role !== 'tab') {
    const level = Number(tag.slice(1));
    const t = renderInlineChildren(ctx, el);
    if (t) {
      // #8 (port of core#9): while the title-dedupe window is open, the first
      // heading the walk meets is skipped when its normalized textContent
      // equals the synthetic title heading (textContent, not the rendered
      // markdown — escaping must not defeat the comparison). The window closes
      // at this first heading either way, so an identical heading later in the
      // page is content and always renders.
      let skipAsTitleDup = false;
      if (ctx.state.pendingTitleDedupe) {
        skipAsTitleDup = cleanInline(el.textContent || '') === ctx.state.pendingTitleDedupe;
        ctx.state.pendingTitleDedupe = '';
      }
      if (!skipAsTitleDup) {
        lines.push('', `${'#'.repeat(level)} ${t}`, '');
        ctx.appendix.headings++;
      }
    }
  } else if (tag === 'PRE') {
    lines.push(...renderCodeBlock(ctx, el));
  } else if (tag === 'CODE') {
    if (!el.closest('pre')) {
      const t = config.preserveCodeWhitespace
        ? stripOuterBlankLines(el.textContent || '')
        : cleanInline(el.textContent || '');
      if (t) {
        if (t.includes('\n')) {
          const f = chooseCodeFence(t);
          lines.push('', f);
          t.split('\n').forEach((l) => lines.push(l));
          lines.push(f, '');
        } else {
          lines.push(`${pfx}\`${t}\``);
        }
      }
    }
  } else if (tag === 'P') {
    const t = renderInlineChildren(ctx, el);
    if (t) {
      lines.push('');
      if (ariaHiddenNote) lines.push(ariaHiddenNote);
      if (stepNote) lines.push(stepNote);
      if (importanceNote) lines.push(importanceNote);
      lines.push(t);
      lines.push('');
    }
  } else if (tag === 'A' && role !== 'button') {
    const href = absUrl(el.getAttribute('href') || '');
    if (!href) {
      const label = esc(ctx, anchorLabel(el, href));
      if (label) lines.push(`${pfx}- ${label}`);
      return lines;
    }
    if (isWordPressNoiseLink(href, config)) return lines;
    const ri = findFirstImgInAnchor(el);
    const oi = ri && isAnchorContentOnlyImage(el);
    if (ri && oi) {
      const src = resolveLazyImageSrc(ri).src;
      const alt = getImageSemanticLabel(ri, src);
      if (shouldSkipImage(src, alt, config)) return lines;
      let rendered = false;
      if (config.typeLinkedImages) {
        const cls = classifyLink(href, alt, true);
        if (cls.type === 'social') {
          lines.push(`${pfx}- [Social: ${esc(ctx, cls.label)}](${href})`);
          ctx.appendix.links++;
          rendered = true;
        } else if (cls.type === 'linked-image') {
          lines.push(`${pfx}- [Linked Image: ${esc(ctx, cls.label)}](${href})`);
          ctx.appendix.links++;
          ctx.appendix.images++;
          rendered = true;
        }
      }
      if (!rendered) {
        if (src) {
          lines.push(isLargeEmbeddedImage(src)
            ? `${pfx}- [${esc(ctx, alt || 'image')}](${href})`
            : `${pfx}- [![${esc(ctx, alt || 'image')}](${src})](${href})`);
          ctx.appendix.images++;
        } else {
          lines.push(`${pfx}- [${esc(ctx, alt || 'image')}](${href})`);
        }
        ctx.appendix.links++;
      }
    } else {
      let text = anchorLabel(el, href);
      if (href.startsWith('mailto:') || href.startsWith('tel:')) {
        text = cleanMailtoTelLabel(href, text);
      }
      // Skip generic empty links.
      if ((!text || text === 'link') && (el.getAttribute('href') === '#' || href === '#' || href.endsWith('/#'))) return lines;
      if (config.typeLinkedImages) {
        const cls = classifyLink(href, text, !!ri);
        if (cls.type === 'social') {
          lines.push(`${pfx}- [Social: ${esc(ctx, cls.label)}](${href})`);
          ctx.appendix.links++;
          return lines;
        }
      }
      if (text && href) {
        const isTabLink = el.getAttribute('role') === 'tab' ||
          !!el.closest('.nav-tabs,[role="tablist"]') ||
          ['tab', 'pill'].includes(el.getAttribute('data-bs-toggle') || el.getAttribute('data-toggle') || '');
        const activeSuffix = isTabLink && ctx.state.initiallyActiveTabs.has(el) ? ' (active)' : '';
        lines.push(`${pfx}- [${esc(ctx, text)}${activeSuffix}](${href})`);
        ctx.appendix.links++;
      } else if (href) {
        lines.push(`${pfx}- [link](${href})`);
        ctx.appendix.links++;
      }
    }
  } else if (
    tag === 'BUTTON' ||
    el.getAttribute('role') === 'button' ||
    el.getAttribute('role') === 'tab' ||
    el.getAttribute('role') === 'combobox'
  ) {
    lines.push(...renderButton(ctx, el, depth, opts));
  } else if (tag === 'IMG') {
    const { src, candidates } = resolveLazyImageSrc(el);
    const alt = getImageSemanticLabel(el, src);
    if (shouldSkipImage(src, alt, config)) return lines;
    if (alt || src) {
      lines.push(isLargeEmbeddedImage(src)
        ? `${pfx}[Embedded image: ${esc(ctx, alt || 'image')}]`
        : `${pfx}![${esc(ctx, alt || 'image')}](${src})`);
      ctx.appendix.images++;
      if (config.emitImageSrcsetCandidatesComment && candidates.length > 1) {
        lines.push(`${pfx}<!-- AI_IMAGE_CANDIDATES: ${candidates.join(' | ')} -->`);
      }
    }
  } else if (tag === 'FORM') {
    return renderForm(ctx, el as HTMLFormElement, depth);
  } else if (tag === 'TABLE') {
    return renderTable(ctx, el as HTMLTableElement, depth);
  } else if (tag === 'LI') {
    if (el.querySelector('p, div, section, article, table, blockquote, details, pre, figure, header, footer')) {
      const inner = [...el.childNodes].flatMap(child => renderNode(ctx, child, depth + 1, opts));
      while (inner.length && !inner[0]!.trim()) inner.shift();
      const marker = el.parentElement?.tagName === 'OL' ? `${opts.listIndex || 1}.` : '-';
      const baseIndent = INDENT.repeat(depth + 1);
      const continuation = pfx + ' '.repeat(Math.max(INDENT.length, marker.length + 1));
      if (inner.length) lines.push(`${pfx}${marker} ${inner.shift()!.trimStart()}`, ...inner.map(line => line.trim() ? continuation + (line.startsWith(baseIndent) ? line.slice(baseIndent.length) : line) : line), '');
      return lines;
    }
    const text = renderLiInlineText(ctx, el);
    const parentTag = el.parentElement ? el.parentElement.tagName : '';
    const listType = opts.listType || (parentTag === 'OL' ? 'ol' : 'ul');
    const pseudoB = config.includePseudoBeforeText ? getPseudoContent(el, '::before') : '';
    const pseudoA = config.includePseudoAfterText ? getPseudoContent(el, '::after') : '';
    const marker = listType === 'ol' ? `${opts.listIndex || 1}.` : '-';
    const incPB = pseudoB && !isRedundantListPseudoMarker(pseudoB, listType);
    const rt = cleanInline([incPB ? pseudoB : '', text, pseudoA].filter(Boolean).join(' '));
    if (rt) {
      if (ariaHiddenNote) lines.push(`${pfx}${ariaHiddenNote}`);
      if (stepNote) lines.push(`${pfx}${stepNote}`);
      if (importanceNote) lines.push(`${pfx}${importanceNote}`);
      lines.push(`${pfx}${marker} ${rt}`);
    }
    for (const c of el.children) {
      if (c.tagName === 'UL' || c.tagName === 'OL') {
        lines.push(...renderNode(ctx, c, depth + 1, opts));
      }
    }
  } else if (tag === 'UL' || tag === 'OL') {
    let listIndex = 0;
    // Some sites use a list as a container for DIV review cards. Keep those children too.
    for (const child of el.childNodes) {
      const isItem = child.nodeType === Node.ELEMENT_NODE && (child as Element).tagName === 'LI';
      if (isItem) listIndex++;
      lines.push(
        ...renderNode(ctx, child, depth, {
          ...opts,
          listType: tag === 'OL' ? 'ol' : 'ul',
          listIndex,
        }),
      );
    }
  } else if (tag === 'BLOCKQUOTE') {
    const inner: string[] = [];
    for (const c of el.childNodes) inner.push(...renderNode(ctx, c, depth, opts));
    const joined = inner.join('\n');
    if (joined.trim()) {
      lines.push('');
      joined.split('\n').forEach((l) => lines.push(`> ${l}`));
      lines.push('');
    }
  } else if (tag === 'DETAILS') {
    const se = el.querySelector(':scope > summary') || el.querySelector('summary');
    const st = se
      ? renderInlineChildren(ctx, se) ||
        'Expandable details'
      : 'Expandable details';
    lines.push('', `<!-- AI: DETAILS START: ${st} -->`, `**Details:** ${st}`, '');
    for (const c of el.childNodes) {
      if (c.nodeType === Node.ELEMENT_NODE && (c as Element).tagName === 'SUMMARY') continue;
      lines.push(...renderNode(ctx, c, depth, opts));
    }
    lines.push('', `<!-- AI: DETAILS END: ${st} -->`, '');
  } else {
    const ownBlock =
      BLOCK_TAGS.has(tag) &&
      !['DIV', 'SECTION', 'ARTICLE', 'ASIDE', 'HEADER', 'FOOTER', 'MAIN', 'NAV'].includes(tag);
    if (ownBlock) {
      const t = renderInlineChildren(ctx, el);
      if (t) {
        lines.push('');
        if (ariaHiddenNote) lines.push(ariaHiddenNote);
        if (stepNote) lines.push(stepNote);
        if (importanceNote) lines.push(importanceNote);
        lines.push(t);
        lines.push('');
      }
    } else {
      let renderedAtomic = false;
      if (importanceNote || ariaHiddenNote || stepNote) {
        const ot = getOwnText(el);
        if (ot && ot.length >= config.minAriaHiddenTextLength) {
          lines.push('');
          if (ariaHiddenNote) lines.push(ariaHiddenNote);
          if (stepNote) lines.push(stepNote);
          if (importanceNote) lines.push(importanceNote);
          lines.push(ot);
          lines.push('');
          if (el.getAttribute('aria-hidden') === 'true' || isStepNumberLike(ot)) {
            renderedAtomic = true;
          }
        }
      }
      if (!renderedAtomic) {
        for (const c of el.childNodes) lines.push(...renderNode(ctx, c, depth, opts));
      }
    }
  }

  if (config.traverseShadowDom && el.shadowRoot) {
    for (const c of el.shadowRoot.childNodes) lines.push(...renderNode(ctx, c, depth, opts));
  }
  if (opts.includeRegionMarkers) {
    if (region) lines.push('', `<!-- AI: ${region} END -->`, '');
    if (tag === 'MAIN' && !misplacedMain) lines.push('', '<!-- AI: MAIN CONTENT END -->', '');
    if (tag === 'HEADER') lines.push('', '<!-- AI: HEADER END -->', '');
    if (tag === 'FOOTER') lines.push('', '<!-- AI: FOOTER END -->', '');
  }
  return lines;
};
