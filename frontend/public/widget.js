/**
 * ZrozumiloAI — вбудовуваний віджет чату підтримки.
 *
 * data-атрибути тега <script>:
 *   data-widget-token   — токен віджета (wt_...)
 *   data-api-url        — базовий URL API (за замовч. origin скрипта + /api)
 *   data-embed-url      — URL embed.html (за замовч. origin + /embed.html)
 *   data-title          — заголовок панелі чату
 *   data-color          — колір кнопки (hex, напр. #0D9E96)
 *   data-position       — left | right
 *   data-z-index        — z-index панелі та кнопки
 *   data-openedx-course-id — фільтр курсу Open edX для Meilisearch
 */
(function initZrozumiloWidget() {
  const currentScript = document.currentScript;

  /** Дозволити лише безпечний hex-колір для CSS. */
  function sanitizeColor(color) {
    const value = String(color || '').trim();
    if (/^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(value)) {
      return value;
    }
    return '#0D9E96';
  }

  /** Прибрати небезпечні символи з заголовка iframe. */
  function sanitizeTitle(title) {
    const value = String(title || 'Підтримка').trim();
    const cleaned = value.replace(/[<>"']/g, '');
    return cleaned.slice(0, 80) || 'Підтримка';
  }

  /** Обчислити контрастний колір тексту (#0f172a або #fff) для hex-фону. */
  function computeContrastColor(hexColor) {
    let hex = String(hexColor || '').slice(1);
    if (hex.length === 3) {
      hex = hex.split('').map((c) => c + c).join('');
    }
    const r = parseInt(hex.slice(0, 2), 16) / 255;
    const g = parseInt(hex.slice(2, 4), 16) / 255;
    const b = parseInt(hex.slice(4, 6), 16) / 255;
    const toLinear = (c) => (c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
    const lum = 0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b);
    return lum > 0.35 ? '#0f172a' : '#fff';
  }

  /** Монтування віджета після готовності DOM. */
  function mountWidget() {
    const script = currentScript || document.querySelector('script[data-widget-token]');
    if (!script) {
      console.error('[ZrozumiloAI] Не вдалося знайти тег script');
      return;
    }

    let scriptOrigin;
    try {
      scriptOrigin = new URL(script.src, window.location.href).origin;
    } catch (error) {
      console.error('[ZrozumiloAI] Некоректний src скрипта:', error);
      return;
    }

    const widgetToken = script.dataset.widgetToken
      || script.getAttribute('data-widget-token');

    if (!widgetToken) {
      console.error(
        '[ZrozumiloAI] Потрібен data-widget-token',
      );
      return;
    }

    if (widgetToken && Array.from(widgetToken).some((ch) => ch.charCodeAt(0) > 127)) {
      console.warn(
        '[ZrozumiloAI] data-widget-token містить не-ASCII символи. Будь ласка, замініть кириличний плейсхолдер на реальний токен з адмін-панелі Workspaces.',
      );
    }

    const parsedZIndex = Number(script.dataset.zIndex);
    const zIndex = Number.isFinite(parsedZIndex) ? parsedZIndex : 999999;

    const config = {
      apiUrl: script.dataset.apiUrl || `${scriptOrigin}/api`,
      embedUrl: script.dataset.embedUrl || `${scriptOrigin}/embed.html`,
      widgetToken,
      title: sanitizeTitle(script.dataset.title),
      color: sanitizeColor(script.dataset.color),
      position: script.dataset.position === 'left' ? 'left' : 'right',
      zIndex,
      openedxCourseId: (
        script.dataset.openedxCourseId
        || script.getAttribute('data-openedx-course-id')
        || ''
      ).trim(),
    };

    if (document.getElementById('zrozumiloai-widget-root')) {
      console.warn('[ZrozumiloAI] Віджет уже ініціалізовано на цій сторінці');
      return;
    }

    const root = document.createElement('div');
    root.id = 'zrozumiloai-widget-root';
    root.setAttribute('aria-live', 'polite');
    document.body.appendChild(root);

    const shadow = root.attachShadow({ mode: 'open' });
    const side = config.position === 'left' ? 'left' : 'right';
    const safeTitle = sanitizeTitle(config.title);

    const launcherFg = computeContrastColor(config.color);
    shadow.innerHTML = `
    <style>
      :host, * { box-sizing: border-box; font-family: Inter, system-ui, sans-serif; }
      .launcher {
        position: fixed;
        bottom: 24px;
        ${side}: 24px;
        z-index: ${config.zIndex};
        width: 56px;
        height: 56px;
        border: none;
        border-radius: 50%;
        background: ${config.color};
        color: ${launcherFg};
        cursor: pointer;
        box-shadow: 0 4px 20px rgba(0,0,0,0.18);
        display: flex;
        align-items: center;
        justify-content: center;
        transition: transform 0.2s ease, box-shadow 0.2s ease;
      }
      .launcher:hover { transform: scale(1.05); box-shadow: 0 6px 24px rgba(0,0,0,0.22); }
      .launcher:focus-visible { outline: 2px solid ${launcherFg}; outline-offset: 2px; }
      .launcher svg { width: 26px; height: 26px; fill: currentColor; }
      .panel {
        position: fixed;
        bottom: 92px;
        ${side}: 24px;
        z-index: ${config.zIndex};
        width: min(400px, calc(100vw - 32px));
        height: min(560px, calc(100vh - 120px));
        height: min(560px, calc(100dvh - 120px));
        border: none;
        border-radius: 16px;
        box-shadow: 0 12px 40px rgba(0,0,0,0.18);
        background: #fff;
        display: none;
        overflow: hidden;
      }
      .panel--open { display: block; }
      @media (max-width: 480px) {
        .panel {
          bottom: 0;
          ${side}: 0;
          width: 100vw;
          height: 100vh;
          height: 100dvh;
          border-radius: 0;
        }
        .launcher { bottom: 16px; ${side}: 16px; }
      }
      @media (prefers-reduced-motion: reduce) {
        .launcher { transition: none; }
        .launcher:hover { transform: none; }
      }
    </style>
    <button type="button" class="launcher" aria-label="Відкрити чат підтримки" aria-expanded="false">
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 2H4c-1.1 0-2 .9-2 2v18l4-4h14c1.1 0 2-.9 2-2V4c0-1.1-.9-2-2-2zm0 14H5.2L4 17.2V4h16v12z"/></svg>
    </button>
    <iframe
      class="panel"
      title="${safeTitle}"
      allow="clipboard-write"
      sandbox="allow-scripts allow-same-origin allow-forms"
    ></iframe>
  `;

    const launcher = shadow.querySelector('.launcher');
    const panel = shadow.querySelector('.panel');
    let isOpen = false;
    let loadTimeoutId = null;
    let readyReceived = false;
    const embedOrigin = (function resolveEmbedOrigin() {
      try {
        const parsed = new URL(config.embedUrl, scriptOrigin);
        if (!['http:', 'https:'].includes(parsed.protocol)) {
          return scriptOrigin;
        }
        return parsed.origin;
      } catch (error) {
        console.warn('[ZrozumiloAI] Некоректний embedOrigin, використано scriptOrigin:', error);
        return scriptOrigin;
      }
    }());

    function sendConfig() {
      if (!panel.contentWindow) {
        return;
      }
      try {
        panel.contentWindow.postMessage(
          { type: 'zrozumiloai-config', config },
          embedOrigin,
        );
      } catch (error) {
        console.error('[ZrozumiloAI] Не вдалося надіслати конфіг:', error);
      }
    }

    function clearLoadTimeout() {
      if (loadTimeoutId) {
        clearTimeout(loadTimeoutId);
        loadTimeoutId = null;
      }
    }

    panel.addEventListener('load', () => {
      clearLoadTimeout();
    });

    function buildEmbedUrl() {
      // Стабільний URL без Date.now() — дозволяє кешувати embed assets (P0).
      try {
        const parsed = new URL(config.embedUrl, scriptOrigin);
        if (!['http:', 'https:'].includes(parsed.protocol)) {
          return `${scriptOrigin}/embed.html`;
        }
        return parsed.toString();
      } catch (error) {
        console.error('[ZrozumiloAI] Некоректний embedUrl:', error);
        return `${scriptOrigin}/embed.html`;
      }
    }

    function setOpen(open) {
      isOpen = open;
      panel.classList.toggle('panel--open', open);
      launcher.setAttribute('aria-expanded', open ? 'true' : 'false');
      launcher.setAttribute('aria-label', open ? 'Закрити чат підтримки' : 'Відкрити чат підтримки');
      launcher.innerHTML = open
        ? '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M19 6.41 17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12z"/></svg>'
        : '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 2H4c-1.1 0-2 .9-2 2v18l4-4h14c1.1 0 2-.9 2-2V4c0-1.1-.9-2-2-2zm0 14H5.2L4 17.2V4h16v12z"/></svg>';
      if (open) {
        if (!panel.src) {
          clearLoadTimeout();
          readyReceived = false;
          panel.src = buildEmbedUrl();
          loadTimeoutId = setTimeout(() => {
            if (!readyReceived) {
              console.error('[ZrozumiloAI] Таймаут завантаження iframe чату');
            }
          }, 15000);
        } else if (readyReceived && panel.contentWindow) {
          panel.contentWindow.postMessage({ type: 'zrozumiloai-focus' }, embedOrigin);
        }
      } else {
        clearLoadTimeout();
      }
    }

    const listenerController = new AbortController();
    const { signal } = listenerController;

    launcher.addEventListener('click', () => setOpen(!isOpen));

    window.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && isOpen) {
        setOpen(false);
        launcher.focus();
      }
    }, { signal });

    window.addEventListener('message', (event) => {
      if (event.origin !== embedOrigin || event.source !== panel.contentWindow) {
        return;
      }
      if (event.data?.type === 'zrozumiloai-close') {
        setOpen(false);
        launcher.focus();
      }
      if (event.data?.type === 'zrozumiloai-ready') {
        readyReceived = true;
        clearLoadTimeout();
        sendConfig();
      }
    }, { signal });

    window.addEventListener('zrozumiloai-course-change', (event) => {
      const nextCourseId = String(event?.detail?.courseId || '').trim();
      if (nextCourseId === config.openedxCourseId) {
        return;
      }
      config.openedxCourseId = nextCourseId;
      sendConfig();
    }, { signal });

    window.ZrozumiloAIWidget = {
      destroy() {
        clearLoadTimeout();
        listenerController.abort();
        root.remove();
      },
    };
  }

  if (document.body) {
    mountWidget();
  } else {
    document.addEventListener('DOMContentLoaded', mountWidget);
  }
})();
