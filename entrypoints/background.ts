// Background service worker: injects the extractor into the requested tab,
// persists results in storage.session so the popup can recover them even if it
// was closed while the extraction was still running, and manages the Agent
// Bridge WebSocket client that connects to @page2ai/mcp.

import {
  BRIDGE_ORIGINS,
  OPTIONS_GLOBAL_KEY,
  STEP_INJECT_ERROR,
  resultCacheKey,
  type BridgeKeyMessage,
  type BridgeStatusMessage,
  type CachedResult,
  type ExtractAck,
  type ExtractRequestMessage,
  type Page2aiMessage,
  type ProgressMessage,
} from '~/lib/messages';
import { BridgeManager, RECONNECT_ALARM, isBridgeKey, makeBridgeKey } from '~/lib/agent-bridge';
import { ignoreWorkerShutdown, reloadWhenIdle } from '~/lib/update-reload';

const errorText = (e: unknown): string =>
  e instanceof Error ? e.message : String(e);

const BRIDGE_STORAGE_KEY = 'agentBridge';
const BRIDGE_PORT_KEY = 'agentBridgePort';
const BRIDGE_KEY_KEY = 'agentBridgeKey';

let bridgeManager: BridgeManager | null = null;

// The key the user pastes into the MCP server's PAGE2AI_BRIDGE_KEY: made on first use,
// kept in storage.local (this profile only, never synced), replaced on «New key».
// Chained, so the popup and the bridge asking at once cannot make two keys.
let keyChain: Promise<string> = Promise.resolve('');
const getBridgeKey = (renew = false): Promise<string> => {
  keyChain = keyChain.catch(() => '').then(async () => {
    const stored = await browser.storage.local.get(BRIDGE_KEY_KEY);
    if (!renew && isBridgeKey(stored[BRIDGE_KEY_KEY])) return stored[BRIDGE_KEY_KEY] as string;
    const key = makeBridgeKey();
    await browser.storage.local.set({ [BRIDGE_KEY_KEY]: key });
    return key;
  });
  return keyChain;
};

const initBridge = async (): Promise<void> => {
  const stored = await browser.storage.local.get([BRIDGE_STORAGE_KEY, BRIDGE_PORT_KEY]);
  const enabled = stored[BRIDGE_STORAGE_KEY] === true;
  const port = typeof stored[BRIDGE_PORT_KEY] === 'number' ? stored[BRIDGE_PORT_KEY] : undefined;

  bridgeManager = new BridgeManager(() => getBridgeKey(), port);

  bridgeManager.setStateCallback((state, problem) => {
    const status: BridgeStatusMessage = { type: 'PAGE2AI_BRIDGE_STATUS', state, problem };
    void browser.runtime.sendMessage(status).catch(() => undefined);
  });

  if (enabled) {
    bridgeManager.enable();
  }
};

const startExtraction = async ({ tabId, options }: ExtractRequestMessage, copyToClipboard = false): Promise<void> => {
  // Stage options in the tab's isolated world first: executeScript({ files })
  // cannot pass args, and this cheap call also validates that the page is
  // injectable (chrome://, Web Store etc. reject here). Options must stay
  // JSON-serializable — never pass RegExp overrides through this path.
  await browser.scripting.executeScript({
    target: { tabId },
    func: (key: string, opts: unknown) => {
      (globalThis as Record<string, unknown>)[key] = opts;
    },
    args: [OPTIONS_GLOBAL_KEY, { ...options, ...(copyToClipboard ? { copyToClipboard: true } : {}) }],
  });

  // Fire the actual extraction WITHOUT awaiting it: executeScript resolves only
  // after the injected script's promise settles, which can take tens of seconds
  // on tab-heavy pages. Results arrive via runtime messages instead.
  void browser.scripting
    .executeScript({ target: { tabId }, files: ['/extractor.js'] })
    .catch((e) => {
      if (copyToClipboard) {
        void browser.action.setBadgeText({ tabId, text: '!' }).catch(ignoreWorkerShutdown);
        void browser.action.setTitle({ tabId, title: `Copy failed: ${errorText(e)}` }).catch(ignoreWorkerShutdown);
      }
      const msg: ProgressMessage = {
        type: 'PAGE2AI_PROGRESS',
        step: STEP_INJECT_ERROR,
        message: `Failed to inject extractor: ${errorText(e)}`,
        level: 'error',
        tabId,
      };
      void browser.runtime.sendMessage(msg).catch(() => undefined);
    });
};

export default defineBackground(() => {
  // A toggle can arrive while initBridge still awaits storage: chain on it.
  const bridgeReady = initBridge().catch(ignoreWorkerShutdown);

  browser.commands.onCommand.addListener((command, commandTab) => {
    if (command !== 'copy-page') return;
    void (async () => {
      const tab = commandTab?.id != null ? commandTab : (await browser.tabs.query({ active: true, currentWindow: true }))[0];
      if (tab?.id == null) return;
      const tabId = tab.id;
      try {
        await bridgeReady;
        if (bridgeManager?.ownsTab(tabId)) throw new Error('This tab belongs to an AI agent');
        await browser.action.setBadgeText({ tabId, text: '…' });
        await startExtraction({ type: 'PAGE2AI_EXTRACT', tabId, options: { profile: 'auto' } }, true);
      } catch (error) {
        await browser.action.setBadgeText({ tabId, text: '!' });
        await browser.action.setTitle({ tabId, title: `Copy failed: ${errorText(error)}` });
      }
    })().catch(() => undefined);
  });

  // Both wake a sleeping worker, and waking runs initBridge above: the alarm every
  // 30 s while the bridge is on and not connected (a server started later), the
  // startup event once per browser start (alarms may not survive a restart).
  browser.alarms.onAlarm.addListener((alarm) => {
    if (alarm.name === RECONNECT_ALARM) void bridgeReady.then(() => bridgeManager?.onAlarm(alarm.name));
  });
  browser.runtime.onStartup.addListener(() => undefined);

  // A connected bridge keeps this worker awake, and Chrome installs an update only
  // when it sleeps: reload into the update once no bridge request is in flight.
  browser.runtime.onUpdateAvailable.addListener(() => {
    reloadWhenIdle(async () => {
      await bridgeReady;
      return bridgeManager?.isBusy() ?? false;
    }, () => browser.runtime.reload());
  });

  // The grant itself turns the bridge on: the popup that asked may be gone by
  // the time the user answers the prompt, and its .then with it. A revoke
  // (chrome://extensions, about:addons, or the switch) turns it off.
  const touchesBridge = (p: { origins?: string[] }): boolean =>
    Boolean(p.origins?.some((o) => BRIDGE_ORIGINS.includes(o)));
  browser.permissions.onAdded.addListener((p) => {
    if (!touchesBridge(p)) return;
    void browser.storage.local.set({ [BRIDGE_STORAGE_KEY]: true }).catch(ignoreWorkerShutdown);
    void bridgeReady.then(() => bridgeManager?.enable());
  });
  browser.permissions.onRemoved.addListener((p) => {
    if (!touchesBridge(p)) return;
    void browser.storage.local.set({ [BRIDGE_STORAGE_KEY]: false }).catch(ignoreWorkerShutdown);
    void bridgeReady.then(() => bridgeManager?.disable());
  });

  browser.runtime.onMessage.addListener((message, sender, sendResponse) => {
    const msg = message as Page2aiMessage;

    if (msg?.type === 'PAGE2AI_EXTRACT') {
      // A tab the Agent Bridge opened is the agent's until the bridge closes it: a run
      // started here would put the user's options and result in place of the agent's.
      if (bridgeManager?.ownsTab(msg.tabId)) {
        sendResponse({
          ok: false,
          error: 'this tab was opened for an AI agent by the Agent Bridge and closes by itself once the page is read',
        } satisfies ExtractAck);
        return undefined;
      }
      startExtraction(msg, msg.copyToClipboard === true)
        .then(() => sendResponse({ ok: true } satisfies ExtractAck))
        .catch((e) => sendResponse({ ok: false, error: errorText(e) } satisfies ExtractAck));
      return true; // keep the channel open for the async response
    }

    if (msg?.type === 'PAGE2AI_RESULT' && sender.tab?.id != null) {
      const tabId = sender.tab.id;

      // Bridge intercept: if this tab was created by a bridge convert request and the
      // result is of the run the bridge started, route it to the MCP server and close
      // the tab. The sender's own URL and document, not the tab's: the tab may have
      // moved on since.
      if (bridgeManager?.onResult(tabId, msg.result, sender.url ?? sender.tab.url ?? '', sender.documentId, msg.bridgeRun)) {
        return undefined;
      }

      const cached: CachedResult = {
        result: msg.result,
        url: sender.tab.url ?? '',
        savedAt: Date.now(),
      };
      void browser.storage.session.set({ [resultCacheKey(tabId)]: cached }).catch(ignoreWorkerShutdown);
      void browser.action.setBadgeBackgroundColor({ tabId, color: msg.copied === false ? '#dc2626' : '#16a34a' }).catch(ignoreWorkerShutdown);
      void browser.action.setBadgeText({ tabId, text: msg.copied === false ? '!' : '✓' }).catch(ignoreWorkerShutdown);
      if (msg.copied !== undefined) {
        const title = msg.copied ? 'Full page copied as Markdown' : 'Copy failed. Open Copy Web to Markdown and try again.';
        void browser.action.setTitle({ tabId, title }).catch(ignoreWorkerShutdown);
      }
    }

    if (msg?.type === 'PAGE2AI_PROGRESS' && msg.step === STEP_INJECT_ERROR) {
      const tabId = sender.tab?.id ?? msg.tabId;
      if (tabId != null) {
        bridgeManager?.onInjectError(tabId, msg.message);
      }
    }

    if (msg?.type === 'PAGE2AI_BRIDGE_TOGGLE') {
      void browser.storage.local.set({ [BRIDGE_STORAGE_KEY]: msg.enabled }).catch(ignoreWorkerShutdown);
      void bridgeReady.then(() => {
        if (msg.enabled) {
          void bridgeManager?.enable();
        } else {
          bridgeManager?.disable();
        }
      });
      return undefined;
    }

    if (msg?.type === 'PAGE2AI_BRIDGE_STATUS_QUERY') {
      void bridgeReady.then(() => sendResponse({
        state: bridgeManager?.getState() ?? 'disconnected',
        problem: bridgeManager?.getProblem() ?? null,
      }));
      return true; // answered after initBridge settles
    }

    if (msg?.type === 'PAGE2AI_BRIDGE_KEY') {
      const { renew } = msg as BridgeKeyMessage;
      void getBridgeKey(renew === true).then(async (key) => {
        sendResponse({ key });
        if (renew) {
          await bridgeReady;
          bridgeManager?.restart();
        }
      }).catch(ignoreWorkerShutdown);
      return true;
    }

    return undefined;
  });

  // A navigation invalidates the cached result for that tab.
  browser.tabs.onUpdated.addListener((tabId, changeInfo) => {
    if (changeInfo.status === 'loading') {
      void browser.storage.session.remove(resultCacheKey(tabId)).catch(ignoreWorkerShutdown);
      void browser.action.setBadgeText({ tabId, text: '' }).catch(ignoreWorkerShutdown);
    }
  });

  browser.tabs.onRemoved.addListener((tabId) => {
    void browser.storage.session.remove(resultCacheKey(tabId)).catch(ignoreWorkerShutdown);
  });
});
