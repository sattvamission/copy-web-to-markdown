// Extract the live state of controls even when not wrapped in <form>.
// DOM textContent shows every <option>, not the currently selected value.
import type { ExtractContext } from '../types';
import { getDirectLabelText } from './dom';
import { cleanInline, escapeMd, sanitizeFormFieldValue } from './utils';

const safeText = (ctx: ExtractContext, value: string): string =>
  escapeMd(cleanInline(value).slice(0, 3000), ctx.config.stripNoisyAttributesInLinkText);

const labelFor = (el: Element): string => {
  const direct = getDirectLabelText(el);
  const labelledBy = (el.getAttribute('aria-labelledby') || '').split(/\s+/).filter(Boolean)
    .map(id => cleanInline(document.getElementById(id)?.textContent || '')).filter(Boolean).join(' ');
  const group = el.closest('.form-group, .form-field, .field, .control-group, [role="group"]');
  const groupLabel = group?.querySelector('label')?.textContent || '';
  return cleanInline(direct || labelledBy || el.getAttribute('aria-label') ||
    groupLabel || el.getAttribute('placeholder') || el.getAttribute('name') ||
    el.getAttribute('id') || '');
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
  const disabled = (el as HTMLInputElement).disabled === true ||
    el.getAttribute('aria-disabled') === 'true';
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
    const selected = el.querySelector('[role="option"][aria-selected="true"], [role="option"][data-state="checked"]');
    const value = cleanInline(el.getAttribute('aria-valuetext') || selected?.textContent || '');
    if (value) return format(ctx, label, value, disabled);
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
