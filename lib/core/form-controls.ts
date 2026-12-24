// Extract the live state of controls even when not wrapped in <form>.
// DOM textContent shows every <option>, not the currently selected value.
import type { ExtractContext } from '../types';
import { getAriaName, getDirectLabelText, inertCopy } from './dom';
import { cleanInline, escapeMd, sanitizeFormFieldValue } from './utils';

const safeText = (ctx: ExtractContext, value: string): string =>
  escapeMd(cleanInline(value).slice(0, 3000), ctx.config.stripNoisyAttributesInLinkText);

// Some plain HTML forms put an unlabeled checkbox next to a short text node,
// e.g. <div><input type=checkbox> A checkbox</div>. Use that text only when
// the wrapper has exactly this one control and no other elements or links.
// Avoid associating arbitrary sibling descriptions or form-wide text.
export const getAdjacentCheckboxCaption = (el: Element): string => {
  if (el.tagName !== 'INPUT' || !['checkbox', 'radio'].includes((el as HTMLInputElement).type)) return '';
  const parent = el.parentElement;
  if (!parent || parent.tagName === 'LABEL' || parent.children.length !== 1 || parent.firstElementChild !== el) return '';
  const text = cleanInline([...parent.childNodes]
    .filter(node => node.nodeType === Node.TEXT_NODE)
    .map(node => node.textContent || '').join(' '));
  return text.length >= 2 && text.length <= 120 ? text : '';
};

const labelFor = (el: Element): string => {
  const direct = getDirectLabelText(el);
  const group = el.closest('.form-group, .form-field, .field, .control-group, [role="group"]');
  const groupLabel = group?.querySelector('label')?.textContent || '';
  const adjacentCaption = getAdjacentCheckboxCaption(el);
  // WAI-ARIA checkbox/radio/switch controls are allowed to take their
  // accessible name from their own child text (e.g. APG "All condiments").
  // Avoid treating another nested interactive widget as the control's name.
  const role = (el.getAttribute('role') || '').toLowerCase();
  let roleName = '';
  if (['checkbox', 'radio', 'switch'].includes(role) &&
      !el.querySelector('button,input,select,textarea,[role="checkbox"],[role="radio"],[role="switch"]')) {
    const safeCopy = inertCopy(el) as HTMLElement;
    // Accessible name-from-content excludes presentational/aria-hidden
    // descendants (e.g. both On and Off labels inside a W3C ARIA switch).
    safeCopy.querySelectorAll('svg,script,style,template,[hidden],[aria-hidden="true"],[role="presentation"],[role="none"]')
      .forEach(child => child.remove());
    roleName = cleanInline(safeCopy.textContent || '');
  }
  const contentLabel = roleName.length <= 120 ? roleName : '';
  const found = cleanInline(direct || getAriaName(el) ||
    adjacentCaption || contentLabel || groupLabel || el.getAttribute('placeholder') || el.getAttribute('name') ||
    el.getAttribute('id') || '');
  if (found) return found;
  const tag = el.tagName.toLowerCase();
  if (tag === 'input') {
    const type = (el as HTMLInputElement).type || 'text';
    return `${type === 'text' ? 'Text input' : type === 'checkbox' ? 'Checkbox' : type === 'radio' ? 'Radio' : type === 'file' ? 'File input' : type} (unlabeled)`;
  }
  return `${tag === 'textarea' ? 'Textarea' : tag === 'select' ? 'Select' : 'Control'} (unlabeled)`;
};

const secretField = (el: Element, label: string, type: string): boolean => {
  if (type === 'password' || type === 'hidden' || type === 'file') return true;
  const identifying = [el.getAttribute('name'), el.id, label, el.getAttribute('autocomplete')].join(' ');
  return /(?:password|passphrase|passcode|secret|credential|api[_-]?key|access[_-]?token|auth[_-]?token|security[_-]?code|one[_-]?time[_-]?code|otp|cc-number|cc-csc)/i.test(identifying);
};

const format = (ctx: ExtractContext, label: string, value: string, disabled: boolean, readonly = false): string =>
  '**' + safeText(ctx, label || 'Control') + '**: ' + safeText(ctx, value) +
  (disabled ? ' (disabled)' : '') + (readonly ? ' (readonly)' : '');

export const renderControlState = (ctx: ExtractContext, el: Element): string | null => {
  const tag = el.tagName.toLowerCase();
  const role = (el.getAttribute('role') || '').toLowerCase();
  const nativeRange = tag === 'meter' || tag === 'progress';
  if (role === 'img' && !['input', 'textarea', 'select'].includes(tag)) {
    const name = getAriaName(el);
    if (name && !/\p{L}|\d/u.test((el as HTMLElement).innerText || '')) return safeText(ctx, name);
  }
  const ariaRange = ['meter', 'progressbar', 'slider', 'spinbutton'].includes(role);
  const field = ['input', 'textarea', 'select'].includes(tag);
  if (!field && !nativeRange && !ariaRange && !['checkbox', 'radio', 'switch', 'combobox', 'listbox'].includes(role)) return null;
  const disabled = (el as HTMLInputElement).disabled === true ||
    el.getAttribute('aria-disabled') === 'true';

  // A rendered bar or slider can have no text nodes at all. Never infer zero
  // for an indeterminate bar, or use the fallback markup in place of its live value.
  if (!field && (nativeRange || ariaRange)) {
    const bar = el as HTMLMeterElement | HTMLProgressElement;
    const current = nativeRange && el.hasAttribute('value') ? String(bar.value) : cleanInline(el.getAttribute('aria-valuenow'));
    const max = nativeRange ? String(bar.max) : cleanInline(el.getAttribute('aria-valuemax'));
    const description = cleanInline(el.getAttribute('aria-valuetext'));
    if (!current && !description) return null;
    const number = current && max ? current + '/' + max : current;
    const detail = description || (role === 'progressbar' ? cleanInline((el as HTMLElement).innerText) : '');
    const value = number && detail && detail !== number && detail !== current ? number + ' (' + detail + ')' : number || detail;
    return format(ctx, getAriaName(el) || getDirectLabelText(el) || role || tag, value, disabled);
  }

  const label = labelFor(el);
  if (tag === 'select') {
    const select = el as HTMLSelectElement;
    const values = Array.from(select.selectedOptions)
      .map(option => cleanInline(option.textContent || option.label || option.value))
      .filter(Boolean);
    const selected = values.length ? values.join(', ') : '(not selected)';
    const value = sanitizeFormFieldValue(select.name || select.id || label, selected, 'select', ctx.config);
    return format(ctx, label, value, disabled);
  }

  if (tag === 'input') {
    const input = el as HTMLInputElement;
    const type = (input.type || 'text').toLowerCase();
    if (['hidden', 'submit', 'reset', 'button', 'image'].includes(type)) return null;
    if (type === 'file') {
      const names = Array.from(input.files || []).map(file => file.name);
      return format(ctx, label, names.length ? names.join(', ') : '(no file selected)', disabled);
    }
    if (type === 'checkbox' || type === 'radio') {
      return format(ctx, label, input.indeterminate ? 'indeterminate' : input.checked ? 'checked' : 'unchecked', disabled);
    }
    if (secretField(el, label, type)) return format(ctx, label, '[REDACTED]', disabled);
    const value = sanitizeFormFieldValue(input.name || input.id || label, input.value, type, ctx.config);
    return format(ctx, label, value || '(empty)', disabled, input.readOnly);
  }

  if (tag === 'textarea') {
    const area = el as HTMLTextAreaElement;
    const value = secretField(el, label, 'textarea') ? '[REDACTED]' :
      sanitizeFormFieldValue(area.name || area.id || label, area.value, 'textarea', ctx.config);
    return format(ctx, label, value || '(empty)', disabled, area.readOnly);
  }

  // Accessible custom controls: no clicks or page mutation.
  if (['checkbox', 'radio', 'switch'].includes(role)) {
    const checked = el.getAttribute('aria-checked') || el.getAttribute('data-state');
    if (checked === 'true' || checked === 'checked' || checked === 'on') return format(ctx, label, 'checked', disabled);
    if (checked === 'false' || checked === 'unchecked' || checked === 'off') return format(ctx, label, 'unchecked', disabled);
    if (checked === 'mixed' || checked === 'indeterminate') return format(ctx, label, 'indeterminate', disabled);
  }
  if (role === 'combobox' || role === 'listbox') {
    // Select-only ARIA comboboxes often put their listbox outside the trigger
    // and connect it by aria-controls/aria-owns. The trigger's child text can
    // contain a placeholder while the selected option lives in that popup.
    const selectedSelector = '[role="option"][aria-selected="true"], [role="option"][data-state="checked"]';
    const selected = [...el.querySelectorAll(selectedSelector)];
    const root = el.getRootNode() as Document | ShadowRoot;
    for (const id of (el.getAttribute('aria-controls') || el.getAttribute('aria-owns') || '').split(/\s+/).filter(Boolean)) {
      const popup = root.getElementById?.(id);
      if (popup && popup !== el && (popup.getAttribute('role') === 'listbox' || popup.querySelector('[role="option"]'))) {
        selected.push(...popup.querySelectorAll(selectedSelector));
      }
    }
    const options = [...new Set(selected)].map(option => cleanInline(option.textContent || '')).filter(Boolean);
    const shown = role === 'combobox' ? cleanInline(el.textContent || '') : '';
    const value = cleanInline(el.getAttribute('aria-valuetext') ||
      (options.length ? options.join(', ') : shown || '(not selected)'));
    const expanded = el.getAttribute('aria-expanded');
    return format(ctx, label, value, disabled) + (expanded === null ? '' : ` (expanded:${expanded})`);
  }
  return null;
};


// Custom-select libraries often paint a second, purely visual copy of the
// native <select> value. Skip only a known presentation wrapper whose complete
// visible text matches the adjacent live selected value; never infer from text
// equality alone (a real caption may legitimately repeat the same words).
export const isNativeSelectMirror = (el: Element): boolean => {
  const cls = typeof el.className === 'string' ? el.className : '';
  const isWrapper = /(?:^|\s)(?:customSelect|customSelectInner|chosen-single|select2-selection__rendered|selectpicker-rendered|select-value)(?:\s|$)/i.test(cls);
  if (!isWrapper) return false;
  const container = el.parentElement;
  const select = container?.querySelector('select') ||
    (container?.parentElement?.querySelectorAll('select').length === 1
      ? container.parentElement.querySelector('select') : null);
  if (!select) return false;
  const selected = Array.from(select.selectedOptions)
    .map(opt => cleanInline(opt.textContent || opt.label || opt.value))
    .filter(Boolean).join(', ');
  return !!selected && cleanInline(el.textContent || '') === selected;
};
