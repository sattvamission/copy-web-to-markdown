import { cleanInline } from './utils';
import { collectAnchorText, inertCopy } from './dom';

export const amazonProductRoot = (): HTMLElement | null =>
  /(^|\.)amazon\.(?:[a-z]{2,3}|co\.[a-z]{2}|com\.[a-z]{2})$/i.test(location.hostname) &&
  /\/(?:dp|gp\/product)\/[A-Z0-9]{10}(?:[/?]|$)/i.test(location.pathname)
    ? document.getElementById('dp') : null;

export const AMAZON_NOISE_SELECTORS = [
  '[data-hook="helpfulVoteWidget"]', '[data-hook="reviewReportAbuse"]',
  '[data-hook="reviewExpandButtonContainer"]', '[data-hook="translationSpinner"]',
  '[data-hook="cr-reviews-sorting-dropdown"]', '.a-teaser-describedby-collapsed',
  '.a-teaser-describedby-expanded', '.a-reactive-container-gradient',
  '.a-expander-prompt:not(.a-expander-header .a-expander-prompt)',
  '.a-truncate:has(.a-truncate-full) .a-truncate-cut',
  '.a-price:has(> .a-offscreen) > span[aria-hidden="true"]',
  '#altImages button',
];

export const amazonLinkLabel = (el: Element, fallback: string): string => {
  if (!amazonProductRoot()) return fallback;
  const image = el.querySelector('img');
  if (!image) return fallback;
  const copy = inertCopy(el);
  copy.querySelectorAll('img').forEach(img => img.remove());
  const text = collectAnchorText(copy);
  const alt = cleanInline(image.getAttribute('alt') || '');
  if (text && alt.startsWith(text.replace(/(?:\.\.\.|…)$/, ''))) return alt;
  if (alt && text.startsWith(alt.replace(/(?:\.\.\.|…)$/, ''))) return text;
  return fallback;
};

// Amazon uses local sibling panels instead of aria-controls. No click or request is needed.
export const amazonDisclosureElements = (): HTMLElement[] => {
  const root = amazonProductRoot();
  if (!root) return [];
  const elements = [...root.querySelectorAll<HTMLElement>('.a-expander-container')]
    .filter(el => !el.closest('[role="dialog"], [aria-modal="true"], .a-popover, .a-modal, dialog'))
    .filter(el => el.querySelector('[data-action~="a-expander-toggle"]'))
    .flatMap(el => [el, ...el.querySelectorAll<HTMLElement>(':scope > .a-expander-content')]);
  return [...elements, ...root.querySelectorAll<HTMLElement>('.a-truncate-full')]
    .filter(el => !el.closest('[role="dialog"], [aria-modal="true"], .a-popover, .a-modal, dialog'));
};

export const amazonReview = (el: Element) => {
  const text = (selector: string) => { const node = el.querySelector(selector); return node ? collectAnchorText(node) : ''; };
  return {
    title: text('[data-hook="reviewTitle"], [data-hook="review-title"]') || 'Customer review',
    author: text('.a-profile-name'),
    metadata: ['[data-hook="review-star-rating"], [data-hook="cmps-review-star-rating"]', '[data-hook="review-date"]', '[data-hook="product-variation-attributes"], [data-hook="format-strip"]', '[data-hook="avp-badge"]'].map(text).filter(Boolean).join(' · '),
    link: el.querySelector('[data-hook="review-title"], a:has([data-hook="reviewTitle"])')?.getAttribute('href'),
    body: el.querySelector('[data-hook="reviewRichContentContainer"], [data-hook="review-body"], [data-hook="reviewText"]'),
  };
};

export const missingAmazonImageDescriptions = (markdown: string): string[] => {
  const root = amazonProductRoot();
  if (!root) return [];
  const descriptions = new Map<string, string>();
  root.querySelectorAll<HTMLElement>('#imageBlock img, #imageBlock [role="img"], #imageBlock [aria-label], #imageBlock [aria-description], #aplus img, #productDescription img').forEach(img => {
    const labels = [img.getAttribute('alt'), img.getAttribute('aria-description'), img.getAttribute('aria-label')];
    if (img.tagName !== 'IMG' && img.getAttribute('role') !== 'img' && !img.hasAttribute('aria-description') && (img.getAttribute('aria-label') || '').length < 60) return;
    for (const id of `${img.getAttribute('aria-describedby') || ''} ${img.getAttribute('aria-labelledby') || ''}`.split(/\s+/)) {
      const label = document.getElementById(id);
      if (label) labels.push(collectAnchorText(label));
    }
    for (const label of labels) {
      const alt = cleanInline(label || '');
      if (!alt || /^(?:logo|image|product image|thumbnail|\d+)$/i.test(alt) || markdown.includes(alt)) continue;
      const image = img.tagName === 'IMG' ? img as HTMLImageElement : img.querySelector('img');
      descriptions.set(alt, image?.getAttribute('data-src') || image?.currentSrc || image?.src || '');
    }
  });
  if (!descriptions.size) return [];
  return ['', '## Product image descriptions', '', ...[...descriptions].map(([alt, src]) => src ? `![${alt.replace(/[\[\]]/g, '\\$&')}](${src})` : alt), ''];
};
