// A lightweight, page-visible indicator for user-initiated extractions only.
// Shadow DOM keeps site styles out; placing the host outside <body> keeps it
// out of page-content and fallback captures. It never intercepts mouse input.
type ProgressLevel = 'info' | 'ok' | 'warn' | 'error';

export const createVisibleProgress = (ru: boolean) => {
  const copying = ru ? 'Копирование страницы' : 'Copying page';
  const root = document.documentElement;
  if (!root) return null;

  root.querySelector('[data-page2ai-progress-host]')?.remove();
  const host = document.createElement('div');
  host.setAttribute('data-page2ai-progress-host', '');
  const shadow = host.attachShadow({ mode: 'open' });
  shadow.innerHTML = `
    <style>
      :host {
        all: initial;
        position: fixed;
        top: max(18px, env(safe-area-inset-top));
        left: 50%;
        transform: translateX(-50%);
        width: min(420px, calc(100vw - 28px));
        z-index: 2147483647;
        pointer-events: none;
        font-family: system-ui, -apple-system, "Segoe UI", sans-serif;
      }
      .card {
        box-sizing: border-box;
        overflow: hidden;
        border-radius: 13px;
        border: 1px solid rgba(255, 255, 255, .15);
        background: rgba(25, 29, 41, .97);
        color: #fff;
        padding: 12px 16px 13px;
        box-shadow: 0 12px 34px rgba(0, 0, 0, .30);
        -webkit-font-smoothing: antialiased;
      }
      .title { font-size: 14px; font-weight: 650; line-height: 1.4; }
      .detail { margin-top: 4px; color: #d3d8e4; font-size: 12px; line-height: 1.35; }
      .track { margin-top: 10px; height: 4px; overflow: hidden; background: #4a5162; border-radius: 4px; }
      .fill { height: 100%; width: 32%; border-radius: inherit; background: #78adff; animation: travel 1.25s ease-in-out infinite alternate; }
      :host([data-state="ok"]) .fill { width: 100%; animation: none; background: #50d6a0; }
      :host([data-state="error"]) .fill { width: 100%; animation: none; background: #ff8c92; }
      :host([data-state="ok"]) .title { color: #8aefba; }
      :host([data-state="error"]) .title { color: #ff9da2; }
      @keyframes travel { from { transform: translateX(-90%); } to { transform: translateX(310%); } }
      @media (prefers-reduced-motion: reduce) { .fill { animation: none; width: 100%; } }
    </style>
    <div class="card" role="status" aria-live="polite" aria-atomic="true">
      <div class="title"></div><div class="detail"></div>
      <div class="track" aria-hidden="true"><div class="fill"></div></div>
    </div>`;
  const title = shadow.querySelector<HTMLElement>('.title')!;
  const detail = shadow.querySelector<HTMLElement>('.detail')!;
  root.append(host);

  const set = (heading: string, description: string, state: 'busy' | 'ok' | 'error' = 'busy') => {
    host.dataset.state = state;
    title.textContent = heading;
    detail.textContent = description;
  };
  set(copying, (ru ? 'Подготовка содержимого…' : 'Preparing content…'));

  return {
    update(step: string, message: string, level: ProgressLevel) {
      if (level === 'error') { set((ru ? 'Ошибка при извлечении' : 'Extraction failed'), message, 'error'); return; }
      switch (step) {
        case 'spa-wait': set(copying, (ru ? 'Ожидание загрузки содержимого…' : 'Waiting for the page to load…')); break;
        case 'lazy-load': set(copying, (ru ? 'Загрузка скрытого содержимого…' : 'Loading deferred content…')); break;
        case 'tabs': case 'dropdowns': set(copying, (ru ? 'Сбор вкладок и раскрывающихся разделов…' : 'Reading tabs and expandable sections…')); break;
        case 'postprocess': case 'done': set(copying, (ru ? 'Обработка текста и Markdown…' : 'Formatting Markdown…')); break;
        default: break; // Keep the current phase for diagnostic messages.
      }
    },
    copying() { set(copying, (ru ? 'Сохранение текста в буфер обмена…' : 'Copying text to the clipboard…')); },
    finish(ok: boolean, description: string) {
      set(ok ? (ru ? 'Готово — страница обработана' : 'Page ready') : (ru ? 'Не удалось скопировать страницу' : 'Could not copy the page'), description, ok ? 'ok' : 'error');
      window.setTimeout(() => host.remove(), ok ? 3000 : 6500);
    },
    remove() { host.remove(); },
  };
};
