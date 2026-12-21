// Quality metrics and fallbacks: main-render-to-body ratio check, technical
// completeness (<pre> count, code-group tablists), visible-text and noscript
// fallbacks for under-extracted pages.
// Ported from Rev-032v2 prototype (Section 40 + technical metrics from 41).

import { cleanBlock, cleanInline } from './utils';
import { isContentVisible } from './dom';

// body.innerText does not cross Shadow DOM and may report a tiny baseline for
// a fully loaded web-component dashboard. Read visible text nodes from both
// light and open shadow trees, but never follow slots twice or read hidden
// panels, menus, script/template payloads or SVG markup.
export const readComposedVisibleText = (root: Element): string => {
  const fragments: string[] = [];
  const visit = (node: Node, depth: number): void => {
    if (depth > 160) return;
    if (node.nodeType === Node.TEXT_NODE) {
      const value = cleanInline(node.textContent);
      if (value) fragments.push(value);
      return;
    }
    if (node.nodeType === Node.ELEMENT_NODE) {
      const element = node as Element;
      if (['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'SVG'].includes(element.tagName) ||
          !isContentVisible(element)) return;
      if (element.shadowRoot) visit(element.shadowRoot, depth + 1);
    }
    for (const child of node.childNodes) visit(child, depth + 1);
  };
  visit(root, 0);
  return cleanBlock(fragments.join(' '));
};
import type { AppendixData, QualityRatioStatus, ResolvedConfig } from '../types';

export interface QualityMetricsBlock {
  lines: string[];
  ratio: number;
  ratioStatus: QualityRatioStatus;
}

// A Markdown URL can be 200+ characters while its visible anchor label is
// only a few words. Comparing raw Markdown bytes with body.innerText caused
// false OVER-EXTRACTED-NOISE warnings across article, wiki and shop pages.
// This conservative text-size estimate removes URL destinations, synthetic
// comments and Markdown punctuation but keeps actual headings, data and code.
const estimatedSemanticLength = (markdown: string): number =>
  markdown
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/(?:https?:\/\/|mailto:|tel:)[^\s)\]>]+/gi, '')
    .replace(/[!`*_#\[\]()|>]/g, '')
    .replace(/\s+/g, ' ')
    .trim().length;

export const buildQualityMetricsBlock = (
  config: ResolvedConfig,
  appendix: AppendixData,
  mainRenderText: string,
  baselineText: string,
  baselineIsComposed = false,
  capturedTabContentChars = 0,
): QualityMetricsBlock => {
  const ratio = baselineText.length > 0 ? mainRenderText.length / baselineText.length : 1;
  // Captured tabs intentionally add content that was hidden from body.innerText
  // at baseline. Do not flag this legitimate expansion as excess page noise.
  const nonTabChars = Math.max(0, mainRenderText.length - capturedTabContentChars);
  const nonTabRatio = baselineText.length > 0 ? nonTabChars / baselineText.length : 1;
  const semanticChars = estimatedSemanticLength(mainRenderText);
  const semanticRatio = baselineText.length > 0 ? semanticChars / baselineText.length : 1;
  const estimatedTabSemanticChars = mainRenderText.length > 0
    ? capturedTabContentChars * semanticChars / mainRenderText.length : 0;
  const semanticNonTabRatio = baselineText.length > 0
    ? Math.max(0, semanticChars - estimatedTabSemanticChars) / baselineText.length : 1;
  let status: QualityRatioStatus = 'OK';
  if (semanticRatio < config.minMainRenderToBodyRatio) status = 'UNDER-EXTRACTED';
  else if (semanticNonTabRatio > config.maxMainRenderToBodyRatio) status = 'OVER-EXTRACTED-NOISE';
  if (!config.qualityCheckEnabled) return { lines: [], ratio, ratioStatus: status };
  const ls = [
    `<!-- AI: QUALITY METRICS -->`,
    `<!-- main_render_chars: ${mainRenderText.length} -->`,
    `<!-- ${baselineIsComposed ? 'composed_visible_text_chars' : 'body_inner_text_chars'} (baseline): ${baselineText.length} -->`,
    `<!-- main_to_body_ratio: ${ratio.toFixed(3)} -->`,
    `<!-- semantic_to_body_ratio: ${semanticRatio.toFixed(3)} -->`,
    ...(capturedTabContentChars > 0 ? [
      `<!-- captured_tab_content_chars: ${capturedTabContentChars} -->`,
      `<!-- non_tab_to_body_ratio: ${nonTabRatio.toFixed(3)} -->`,
      `<!-- non_tab_semantic_ratio: ${semanticNonTabRatio.toFixed(3)} -->`,
    ] : []),
    `<!-- ratio_status: ${status} -->`,
    `<!-- profile: ${config.activeProfile} -->`,
    `<!-- headings: ${appendix.headings} -->`,
    `<!-- links: ${appendix.links} -->`,
    `<!-- images: ${appendix.images} -->`,
    `<!-- forms: ${appendix.forms.length} -->`,
    `<!-- iframes: ${appendix.iframes.length} -->`,
    `<!-- code_blocks: ${appendix.codeBlocks} -->`,
    `<!-- captured_tabs: ${appendix.capturedTabs.length} -->`,
    `<!-- footer_links: ${appendix.footerLinks.length} -->`,
  ];
  if (status === 'OVER-EXTRACTED-NOISE') {
    ls.push(
      `<!-- WARNING: estimated semantic text is ${semanticNonTabRatio.toFixed(2)}x the visible baseline (excluding captured tabs). Check for duplicated content. -->`,
    );
  } else if (status === 'UNDER-EXTRACTED') {
    ls.push(`<!-- WARNING: estimated semantic text captured only ${(semanticRatio * 100).toFixed(1)}% of visible baseline. -->`);
  }
  ls.push('');
  return { lines: ls, ratio, ratioStatus: status };
};

export interface TechnicalCompletenessBlock {
  lines: string[];
  domPreCount: number;
  codeGroupTablists: number;
}

// Technical completeness metrics — catches code block loss.
export const buildTechnicalCompletenessBlock = (
  config: Pick<ResolvedConfig, 'qualityCheckEnabled'>,
): TechnicalCompletenessBlock => {
  const allPre = [...document.querySelectorAll('pre')];
  const codeGroupTabLists = [...document.querySelectorAll('[role="tablist"]')].filter((tl) => {
    const text = cleanInline((tl as HTMLElement).innerText || tl.textContent || '');
    return /\b(Python|TypeScript|JavaScript|npm|yarn|pnpm|bash|curl|Node|Ruby|Go|Java|PHP|C#|Swift|Kotlin|Rust)\b/i.test(
      text,
    );
  });
  const domPreCount = allPre.length;
  if (!config.qualityCheckEnabled) {
    return { lines: [], domPreCount, codeGroupTablists: codeGroupTabLists.length };
  }
  const lines = [
    '<!-- AI: TECHNICAL COMPLETENESS METRICS -->',
    `<!-- dom_pre_elements: ${domPreCount} -->`,
    `<!-- code_group_tablists: ${codeGroupTabLists.length} -->`,
  ];
  if (domPreCount >= 4) {
    lines.push(`<!-- NOTE: ${domPreCount} <pre> elements in DOM. Verify code_blocks count. -->`);
  }
  if (codeGroupTabLists.length >= 2) {
    lines.push(`<!-- NOTE: ${codeGroupTabLists.length} code-group tablists detected. -->`);
  }
  lines.push('');
  return { lines, domPreCount, codeGroupTablists: codeGroupTabLists.length };
};

export const buildVisibleTextFallback = (
  config: Pick<ResolvedConfig, 'qualityCheckEnabled' | 'minMainRenderToBodyRatio'>,
  mainRenderText: string,
  baselineText: string,
): string[] => {
  if (!config.qualityCheckEnabled || baselineText.length < 500) return [];
  const r = mainRenderText.length / baselineText.length;
  if (r >= config.minMainRenderToBodyRatio) return [];
  return [
    '',
    `<!-- AI: VISIBLE TEXT FALLBACK START (${(r * 100).toFixed(1)}% captured) -->`,
    '',
    baselineText,
    '',
    '<!-- AI: VISIBLE TEXT FALLBACK END -->',
    '',
  ];
};

export const buildNoscriptFallback = (
  config: Pick<
    ResolvedConfig,
    'emitNoscriptFallback' | 'noscriptOnlyIfMainRenderShort' | 'minMainRenderToBodyRatio'
  >,
  mainRenderText: string,
  baselineText: string,
): string[] => {
  if (!config.emitNoscriptFallback) return [];
  const ns = [...document.querySelectorAll('noscript')];
  if (!ns.length) return [];
  const isShort =
    baselineText.length > 500 &&
    mainRenderText.length / baselineText.length < config.minMainRenderToBodyRatio;
  if (config.noscriptOnlyIfMainRenderShort && !isShort) return [];
  const combined = ns
    .map((e) => cleanBlock(e.textContent || ''))
    .filter(Boolean)
    .join('\n\n');
  if (!combined) return [];
  return [
    '',
    '<!-- AI: NOSCRIPT FALLBACK START -->',
    '',
    combined,
    '',
    '<!-- AI: NOSCRIPT FALLBACK END -->',
    '',
  ];
};
