// Unlisted script: builds to /extractor.js and is injected on demand into the
// active tab's isolated world via chrome.scripting.executeScript({ files }).
// It runs the core extractor and streams progress + the final result back over
// runtime messaging; it never touches storage or downloads anything itself.

import { runExtractor } from '~/lib/core/extractor';
import { copyPageMarkdown } from '~/lib/copy-page';
import { createVisibleProgress } from '~/lib/visible-progress';
import {
  OPTIONS_GLOBAL_KEY,
  RUNNING_GLOBAL_KEY,
  STEP_BUSY,
  STEP_INJECT_ERROR,
  type ProgressMessage,
  type ResultMessage,
  type StagedOptions,
} from '~/lib/messages';

export default defineUnlistedScript(async () => {
  const g = globalThis as Record<string, unknown>;

  const send = (msg: ProgressMessage | ResultMessage): void => {
    try {
      // Rejections happen when no popup is open and the worker is between
      // wake-ups; the background listener persists results, so best-effort.
      void browser.runtime.sendMessage(msg).catch(() => undefined);
    } catch {
      // Extension context invalidated (reload/update) — nowhere to report.
    }
  };

  // The isolated world persists across injections in the same tab, so a
  // global flag is enough to prevent overlapping runs.
  if (g[RUNNING_GLOBAL_KEY]) {
    send({
      type: 'PAGE2AI_PROGRESS',
      step: STEP_BUSY,
      message: 'Extraction is already running in this tab',
      level: 'warn',
    });
    return;
  }
  // Every caller stages the options in the document first, and an isolated world
  // belongs to one document. None here means this is not the document the caller
  // checked: Chrome 155 runs a documentIds target that names a document now in the
  // back/forward cache in the tab's current document instead (T176).
  if (!(OPTIONS_GLOBAL_KEY in g)) {
    send({
      type: 'PAGE2AI_PROGRESS',
      step: STEP_INJECT_ERROR,
      message: 'The page changed before the extractor started: run the extraction again',
      level: 'error',
    });
    return;
  }
  g[RUNNING_GLOBAL_KEY] = true;

  const { bridgeRun, copyToClipboard, ...options } = (g[OPTIONS_GLOBAL_KEY] ?? {}) as StagedOptions;
  delete g[OPTIONS_GLOBAL_KEY];

  // Agent Bridge runs happen in background tabs; only a user's own extraction
  // gets an on-page notice. A site that disallows DOM injection still extracts.
  let visible: ReturnType<typeof createVisibleProgress> = null;
  const ru = browser.i18n.getUILanguage().startsWith('ru');
  if (!bridgeRun) {
    try { visible = createVisibleProgress(ru); } catch { /* Optional UI only. */ }
  }

  try {
    const result = await runExtractor(options, (step, message, level) => {
      send({ type: 'PAGE2AI_PROGRESS', step, message, level: level ?? 'info' });
      visible?.update(step, message, level ?? 'info');
    });
    // The bridge takes only the result of the run it started (T178).
    if (copyToClipboard && result.status === 'ok' && result.markdown) visible?.copying();
    const copied = copyToClipboard ? result.status === 'ok' && !!result.markdown && await copyPageMarkdown(result.markdown) : undefined;
    send({ type: 'PAGE2AI_RESULT', result, ...(bridgeRun ? { bridgeRun } : {}), ...(copied !== undefined ? { copied } : {}) });
    const ok = result.status === 'ok' && !!result.markdown && copied !== false;
    visible?.finish(ok, result.status !== 'ok'
      ? (ru ? 'Извлечение завершилось с ошибкой. Проверьте результат в расширении.' : 'Extraction failed. Check the result in the popup.')
      : copied === false ? (ru ? 'Не удалось скопировать текст. Откройте окно расширения.' : 'Could not copy text. Open the extension popup.')
        : copied === true ? (ru ? 'Markdown скопирован в буфер обмена.' : 'Markdown copied to clipboard.')
          : (ru ? 'Результат готов в окне расширения.' : 'The result is ready in the popup.'));
  } catch (error) {
    visible?.finish(false, error instanceof Error ? error.message : String(error));
    throw error;
  } finally {
    g[RUNNING_GLOBAL_KEY] = false;
  }
});
