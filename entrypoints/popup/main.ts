// Popup: the single driver of extraction. Sends the request to the background
// (which injects /extractor.js), renders streamed progress, and offers
// clipboard copy + .md download. Clipboard lives here because the popup has
// document focus; content scripts and service workers do not.

import './style.css';
import { copyWithImages } from './images';
import {
  BRIDGE_ORIGINS,
  STEP_BUSY,
  STEP_INJECT_ERROR,
  resultCacheKey,
  type CachedResult,
  type ExtractAck,
  type ExtractRequestMessage,
  type Page2aiMessage,
} from '~/lib/messages';
import type {
  BridgeKeyMessage,
  BridgeProblem,
  BridgeStatusQueryMessage,
  BridgeToggleMessage,
} from '~/lib/messages';
import type { AutoProfile, ExtractResult } from '~/lib/types';

type StatusTone = 'info' | 'busy' | 'ok' | 'warn' | 'error';

const $ = <T extends HTMLElement>(sel: string): T => {
  const node = document.querySelector<T>(sel);
  if (!node) throw new Error(`popup: missing element ${sel}`);
  return node;
};

const el = {
  version: $<HTMLSpanElement>('#version'),
  pageHost: $<HTMLDivElement>('#page-host'),
  profile: $<HTMLSelectElement>('#profile'),
  shortcutLabel: $<HTMLSpanElement>('#shortcut-label'),
  configureShortcut: $<HTMLButtonElement>('#configure-shortcut'),
  extract: $<HTMLButtonElement>('#extract'),
  withImages: $<HTMLInputElement>('#with-images'),
  status: $<HTMLDivElement>('#status'),
  log: $<HTMLDetailsElement>('#log'),
  logCount: $<HTMLSpanElement>('#log-count'),
  logList: $<HTMLUListElement>('#log-list'),
  result: $<HTMLElement>('#result'),
  stats: $<HTMLDivElement>('#stats'),
  copy: $<HTMLButtonElement>('#copy'),
  download: $<HTMLButtonElement>('#download'),
  previewText: $<HTMLTextAreaElement>('#preview-text'),
  bridgeToggle: $<HTMLInputElement>('#bridge-toggle'),
  bridgeStatus: $<HTMLSpanElement>('#bridge-status'),
  bridgePanel: $<HTMLElement>('#bridge-panel'),
  bridgeHelp: $<HTMLParagraphElement>('#bridge-help'),
  bridgeKey: $<HTMLElement>('#bridge-key'),
  bridgeKeyShow: $<HTMLButtonElement>('#bridge-key-show'),
  bridgeKeyCopy: $<HTMLButtonElement>('#bridge-key-copy'),
  bridgeKeyNew: $<HTMLButtonElement>('#bridge-key-new'),
};

const MAX_LOG_ENTRIES = 300;
const ru = browser.i18n.getUILanguage().startsWith('ru');
if (ru) {
  document.documentElement.lang = 'ru';
  document.querySelectorAll<HTMLElement>('[data-ru]').forEach(node => {
    node.textContent = node.dataset.ru!;
  });
}
const extractLabel = $<HTMLSpanElement>('#extract-label');
const copyLabel = extractLabel.textContent;

let activeTabId: number | null = null;
let activeTabUrl = '';
let lastResult: ExtractResult | null = null;
let extracting = false;

const RESTRICTED_PREFIXES = [
  'chrome://', 'chrome-extension://', 'chrome-untrusted://', 'devtools://',
  'edge://', 'about:', 'view-source:', 'https://chromewebstore.google.com',
];

const isRestrictedUrl = (url: string): boolean =>
  RESTRICTED_PREFIXES.some((p) => url.startsWith(p));

const setStatus = (text: string, tone: StatusTone = 'info'): void => {
  el.status.hidden = false;
  el.status.textContent = text;
  el.status.dataset.tone = tone;
};

const setExtracting = (on: boolean): void => {
  extracting = on;
  el.extract.disabled = on;
  extractLabel.textContent = on ? (ru ? 'Копирование…' : 'Copying…') : copyLabel;
};

const appendLog = (step: string, message: string, level: string): void => {
  el.log.hidden = false;
  const li = document.createElement('li');
  li.dataset.level = level;
  li.textContent = `[${step}] ${message}`;
  el.logList.append(li);
  while (el.logList.childElementCount > MAX_LOG_ENTRIES) {
    el.logList.firstElementChild?.remove();
  }
  el.logCount.textContent = String(el.logList.childElementCount);
};

const formatChars = (n: number): string =>
  n >= 10_000 ? `${(n / 1000).toFixed(1)}k` : String(n);

const describeResult = (r: ExtractResult): string => {
  const parts = ru
    ? [`Профиль: ${r.profile}`, `${formatChars(r.markdown.length)} зн.`]
    : [`profile: ${r.profile}`, `${formatChars(r.markdown.length)} chars`];
  if (r.tabsCaptured) parts.push(`${r.tabsCaptured} ${ru ? 'вкл.' : 'tabs'}`);
  if (r.dropdownsCaptured) parts.push(`${r.dropdownsCaptured} ${ru ? 'списков' : 'dropdowns'}`);
  if (r.quality) parts.push(`${ru ? 'Качество' : 'Quality'}: ${r.quality.ratioStatus} (${r.quality.ratio.toFixed(2)})`);
  return parts.join(' · ');
};

const copyMarkdown = async (markdown: string): Promise<boolean> => {
  try {
    // clipboardWrite permission lifts the transient-activation requirement,
    // but the popup document must still be focused.
    await navigator.clipboard.writeText(markdown);
    return true;
  } catch {
    try {
      el.previewText.hidden = false;
      el.previewText.select();
      return document.execCommand('copy');
    } catch {
      return false;
    }
  }
};

const showResult = (result: ExtractResult, opts: { fromCache?: boolean } = {}): void => {
  lastResult = result;
  el.result.hidden = false;
  el.stats.textContent = describeResult(result);
  el.previewText.value = result.markdown;

  if (activeTabId != null) {
    void browser.action.setBadgeText({ tabId: activeTabId, text: '' }).catch(() => undefined);
  }

  if (result.status === 'fallback-after-crash') {
    const detail = result.error ? ` (${result.error.name}: ${result.error.message})` : '';
    setStatus(
      result.markdown
        ? `Extractor crashed — plain-text fallback is available${detail}`
        : `Extractor crashed and fail-safe export is disabled${detail}`,
      'error',
    );
    return;
  }
  if (opts.fromCache) {
    setStatus(ru ? 'Предыдущая копия этой страницы' : 'Result from the previous extraction of this page', 'info');
  }
};

const copyResult = async (markdown: string, automatic: boolean): Promise<void> => {
  const withImages = el.withImages.checked;
  let warning = ru ? 'Не удалось добавить картинки' : 'Could not add images';
  if (withImages && activeTabId != null) {
    el.copy.disabled = el.extract.disabled = el.withImages.disabled = true;
    setStatus(ru ? 'Готовлю картинки…' : 'Preparing images…', 'busy');
    try {
      const sheet = await copyWithImages(activeTabId, activeTabUrl, markdown);
      if (sheet?.count) {
        setStatus(ru
          ? `Скопированы Markdown и картинки (${sheet.count} из ${sheet.total}) одним PNG`
          : `Copied Markdown and ${sheet.count} of ${sheet.total} images in one PNG`,
          sheet.count === sheet.total ? 'ok' : 'warn');
        return;
      }
      if (sheet) warning = sheet.total
        ? (ru ? 'Картинки недоступны для копирования' : 'Images unavailable')
        : (ru ? 'Подходящих картинок нет' : 'No suitable images');
    } catch {
      // The page changed, the browser refused PNG, or the popup lost focus.
    } finally {
      el.copy.disabled = el.extract.disabled = el.withImages.disabled = false;
    }
  }
  const copied = await copyMarkdown(markdown);
  if (withImages && copied) setStatus(`${warning}. ${ru ? "Скопирован только Markdown." : "Copied Markdown only."}`, 'warn');
  else if (automatic) setStatus(
    copied
      ? (ru ? 'Markdown скопирован в буфер обмена' : 'Markdown copied to clipboard')
      : (ru ? 'Откройте предпросмотр и скопируйте текст вручную' : 'Open the preview to copy the text manually'),
    copied ? 'ok' : 'warn',
  );
  else setStatus(copied ? (ru ? 'Скопировано' : 'Copied to clipboard') : (ru ? 'Скопируйте текст из предпросмотра' : 'Select the preview text manually'), copied ? 'ok' : 'error');
};

const onFreshResult = async (result: ExtractResult): Promise<void> => {
  setExtracting(false);
  showResult(result);
  if (result.status === 'fallback-after-crash' || !result.markdown) return;
  await copyResult(result.markdown, true);
};

const onMessage = (message: unknown, sender: { tab?: { id?: number } }): void => {
  const msg = message as Page2aiMessage;
  // Messages from content scripts carry sender.tab; background-originated
  // progress carries an explicit tabId. Ignore other tabs' traffic.
  const senderTabId = sender.tab?.id ?? (msg.type === 'PAGE2AI_PROGRESS' ? msg.tabId : undefined);
  if (senderTabId != null && senderTabId !== activeTabId) return;

  if (msg.type === 'PAGE2AI_PROGRESS') {
    appendLog(msg.step, msg.message, msg.level);
    if (msg.step === STEP_INJECT_ERROR) {
      setExtracting(false);
      setStatus(msg.message, 'error');
    } else if (msg.step === STEP_BUSY) {
      setStatus(msg.message, 'warn');
    } else if (extracting) {
      setStatus(msg.message, msg.level === 'info' ? 'busy' : msg.level);
    }
    return;
  }
  // A run the Agent Bridge started belongs to the agent: not shown here, and never
  // put on the user's clipboard (onFreshResult copies).
  if (msg.type === 'PAGE2AI_RESULT' && !msg.bridgeRun) {
    void onFreshResult(msg.result);
  }
};

const startExtract = async (): Promise<void> => {
  if (extracting || activeTabId == null) return;
  setExtracting(true);
  lastResult = null;
  el.result.hidden = true;
  el.logList.replaceChildren();
  el.logCount.textContent = '0';
  el.log.hidden = true;
  setStatus(ru ? 'Подготовка страницы…' : 'Preparing page…', 'busy');

  const request: ExtractRequestMessage = {
    type: 'PAGE2AI_EXTRACT',
    tabId: activeTabId,
    options: { profile: el.profile.value as AutoProfile },
  };
  let ack: ExtractAck | undefined;
  try {
    ack = (await browser.runtime.sendMessage(request)) as ExtractAck;
  } catch (e) {
    ack = { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
  if (!ack?.ok) {
    setExtracting(false);
    setStatus(`Could not start: ${ack?.error ?? 'no response from background'}`, 'error');
  }
};

const downloadResult = (): void => {
  if (!lastResult?.markdown) return;
  const blob = new Blob([lastResult.markdown], { type: 'text/markdown;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = lastResult.filename || 'page.md';
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
};

// The switch works on every page, including those the popup cannot extract
// (the New Tab page, the Web Store): it is wired before init's early returns.
const initBridgeSwitch = async (): Promise<void> => {
  el.bridgeToggle.addEventListener('change', () => {
    const toggle = (enabled: boolean): void => {
      const msg: BridgeToggleMessage = { type: 'PAGE2AI_BRIDGE_TOGGLE', enabled };
      void browser.runtime.sendMessage(msg);
    };
    if (!el.bridgeToggle.checked) {
      toggle(false);
      // Least privilege: the site access goes with the bridge.
      void browser.permissions.remove({ origins: BRIDGE_ORIGINS }).catch(() => undefined);
      updateBridgeStatusText('disconnected');
      el.bridgePanel.hidden = true;
      return;
    }
    // Requested first and without an await before it: Firefox accepts
    // permissions.request only directly inside the user's input handler.
    browser.permissions.request({ origins: BRIDGE_ORIGINS }).then(
      (granted) => {
        if (!granted) {
          el.bridgeToggle.checked = false;
          updateBridgeStatusText('needs-access');
          return;
        }
        toggle(true);
        updateBridgeStatusText('connecting');
        el.bridgePanel.hidden = false;
      },
      () => {
        el.bridgeToggle.checked = false;
        updateBridgeStatusText('needs-access');
      },
    );
  });

  initBridgeKey();
  const stored = await browser.storage.local.get('agentBridge');
  el.bridgeToggle.checked = stored.agentBridge === true;
  if (!el.bridgeToggle.checked) {
    updateBridgeStatusText('disconnected');
    return;
  }
  el.bridgePanel.hidden = false;
  const hasAccess = await browser.permissions.contains({ origins: BRIDGE_ORIGINS }).catch(() => false);
  if (!hasAccess) {
    updateBridgeStatusText('needs-access');
    return;
  }
  const query: BridgeStatusQueryMessage = { type: 'PAGE2AI_BRIDGE_STATUS_QUERY' };
  const reply = (await browser.runtime.sendMessage(query).catch(() => null)) as
    { state?: string; problem?: BridgeProblem | null } | null;
  updateBridgeStatusText(reply?.state ?? 'connecting', reply?.problem ?? null);
};

const KEY_MASK = '••••••••••••';

// copyMarkdown's fallback selects the preview, which holds the page's Markdown: for the
// key, ef12464 copied that and said «Copied». This one copies the text it is given.
const copyText = async (text: string): Promise<boolean> => {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const area = document.createElement('textarea');
    area.value = text;
    area.readOnly = true;
    area.style.position = 'fixed';
    area.style.opacity = '0';
    document.body.append(area);
    area.select();
    try {
      return document.execCommand('copy');
    } catch {
      return false;
    } finally {
      area.remove();
    }
  }
};

const fetchBridgeKey = async (renew = false): Promise<string> => {
  const msg: BridgeKeyMessage = { type: 'PAGE2AI_BRIDGE_KEY', renew };
  const reply = (await browser.runtime.sendMessage(msg).catch(() => null)) as { key?: string } | null;
  return reply?.key ?? '';
};

// The key is shown only on request and copied without its name: the value a
// settings field or an "env" entry takes (the server also accepts NAME=value).
const initBridgeKey = (): void => {
  let visible = false;
  let renewArmed: ReturnType<typeof setTimeout> | null = null;
  el.bridgeKeyShow.addEventListener('click', async () => {
    visible = !visible;
    el.bridgeKey.textContent = visible ? await fetchBridgeKey() : KEY_MASK;
    el.bridgeKeyShow.textContent = visible ? 'Hide' : 'Show';
  });
  el.bridgeKeyCopy.addEventListener('click', async () => {
    const key = await fetchBridgeKey();
    const copied = key ? await copyText(key) : false;
    el.bridgeKeyCopy.textContent = copied ? 'Copied' : 'Copy failed: use Show';
    setTimeout(() => { el.bridgeKeyCopy.textContent = 'Copy key'; }, 2000);
  });
  // Two clicks: a new key cuts off every MCP client that holds the old one.
  el.bridgeKeyNew.addEventListener('click', async () => {
    if (!renewArmed) {
      el.bridgeKeyNew.textContent = 'Click again: the old key stops working';
      renewArmed = setTimeout(() => { renewArmed = null; el.bridgeKeyNew.textContent = 'New key'; }, 5000);
      return;
    }
    clearTimeout(renewArmed);
    renewArmed = null;
    el.bridgeKeyNew.textContent = 'New key';
    const key = await fetchBridgeKey(true);
    if (visible) el.bridgeKey.textContent = key;
    el.bridgeHelp.textContent = 'New key made. Paste it into every MCP client that had the old one, then restart them.';
  });
};

const init = async (): Promise<void> => {
  void initBridgeSwitch();
  el.version.textContent = `v${browser.runtime.getManifest().version}`;
  el.configureShortcut.addEventListener('click', () => void browser.tabs.create({
    url: /YaBrowser\//i.test(navigator.userAgent) ? 'browser://tune' : 'chrome://extensions/shortcuts',
  }));
  const command = (await browser.commands.getAll()).find(command => command.name === 'copy-page');
  el.shortcutLabel.textContent = command?.shortcut || (ru ? 'Не задано' : 'Unassigned');
  el.extract.addEventListener('click', () => void startExtract());
  el.copy.addEventListener('click', async () => {
    if (!lastResult?.markdown) return;
    await copyResult(lastResult.markdown, false);
  });
  el.download.addEventListener('click', downloadResult);

  const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id) {
    setStatus(ru ? 'Нет активной вкладки' : 'No active tab found', 'error');
    el.extract.disabled = true;
    return;
  }
  activeTabId = tab.id;
  activeTabUrl = tab.url ?? '';
  if (activeTabUrl) {
    try {
      el.pageHost.textContent = new URL(activeTabUrl).hostname;
      el.pageHost.title = activeTabUrl;
    } catch {
      el.pageHost.textContent = '';
    }
  }
  if (isRestrictedUrl(activeTabUrl)) {
    setStatus(ru ? 'Откройте обычную веб-страницу' : 'Open a web page to copy its contents', 'warn');
    el.extract.disabled = true;
    return;
  }

  browser.runtime.onMessage.addListener(onMessage);

  // Recover a result cached by the background while the popup was closed.
  const key = resultCacheKey(tab.id);
  const stored = await browser.storage.session.get(key);
  const cached = stored[key] as CachedResult | undefined;
  if (cached?.result && (!cached.url || !activeTabUrl || cached.url === activeTabUrl)) {
    showResult(cached.result, { fromCache: true });
  }

  el.extract.focus();
};

// A short label beside the switch, and below it what to do about it.
const BRIDGE_PROBLEMS: Record<BridgeProblem, [string, string]> = {
  'no-server': ['waiting for the MCP server',
    'Start your MCP client with @page2ai/mcp 0.6 or later; it listens on port 3025. Already running? Update it: an older server refuses this browser.'],
  'no-key': ['the server has no key',
    'The MCP server is running without this browser’s key. Paste the key below into its settings, then restart the MCP client. Several MCP clients? The one started first holds the port: give the key to each.'],
  'unknown-key': ['the server has another key',
    'The MCP server holds a different key (an old one, or another browser’s). Replace an old key with this one; for several browsers, separate their keys with commas. Then restart the MCP client.'],
  refused: ['key refused',
    'The MCP server did not accept this browser’s key. Paste it into its settings again, then restart the MCP client.'],
  untrusted: ['unverified MCP server',
    'The program on port 3025 could not prove it knows this browser’s key, so the extension sends it nothing and opens no pages for it. Quit that program, or start your MCP client first.'],
  'outdated-server': ['update the MCP server',
    'The MCP server is older than this extension. Quit and reopen the MCP client: one that starts npx -y page2ai-mcp then runs the newest server; if its settings name a version, change it. A server older than 0.6 also needs the key below.'],
  'outdated-extension': ['update extension',
    'The MCP server is newer than this extension. Update Copy Web to Markdown.'],
  busy: ['another browser is connected',
    'Another browser or profile is connected to this MCP server. This one connects when that one disconnects.'],
};

const BRIDGE_STATES: Record<string, [string, string]> = {
  disconnected: ['', ''],
  connecting: ['connecting…', ''],
  connected: ['connected', 'Agents’ page_to_markdown calls open pages in this browser, in background tabs.'],
  'needs-access': ['needs site access',
    'Turn the switch on again and allow access to all sites: the bridge opens the pages agents ask for.'],
};

const updateBridgeStatusText = (state: string, problem: BridgeProblem | null = null): void => {
  // Between two attempts the state reads disconnected: the problem still stands
  // (switching off clears it).
  const withProblem = state !== 'connected' && state !== 'needs-access' && problem != null;
  const [label, help] = withProblem ? BRIDGE_PROBLEMS[problem] : BRIDGE_STATES[state] ?? ['', ''];
  el.bridgeStatus.textContent = label;
  el.bridgeStatus.dataset.state = state;
  if (withProblem) el.bridgeStatus.dataset.problem = problem;
  else delete el.bridgeStatus.dataset.problem;
  el.bridgeHelp.textContent = help;
};

const onBridgeStatus = (message: unknown): void => {
  const msg = message as Page2aiMessage;
  if (msg?.type === 'PAGE2AI_BRIDGE_STATUS') {
    updateBridgeStatusText(msg.state, msg.problem);
  }
};

browser.runtime.onMessage.addListener(onBridgeStatus);

void init();
