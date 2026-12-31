import { computeOnPrimaryColor } from '../themes/runtime.js';
import {
  escapeHtml,
  formatMessageContent,
  getEmbedStatusText,
  readEmbedFeedbackClick,
  sanitizeColor,
} from './utils.js';

export const ASSISTANT_ICON_URL = '/zrozumilo-assistant.png';

/** Іконка Помічника біля відповіді ШІ. */
export function renderAssistantIcon() {
  return `<img src="${ASSISTANT_ICON_URL}" alt="" class="embed__assistant-icon" width="28" height="28" />`;
}

/** Обгортка для повідомлення асистента з іконкою. */
export function wrapAssistantMessage(innerHtml) {
  return `
    <div class="embed__assistant">
      ${renderAssistantIcon()}
      ${innerHtml}
    </div>
  `;
}

/** HTML індикатора «Помічник друкує». */
export function renderTypingIndicator() {
  return '<div class="embed__typing" aria-label="Помічник друкує"><span></span><span></span><span></span></div>';
}

/** HTML хмари частих запитань (над полем вводу). */
export function renderFaqCloud({ model, isStreaming = false, questions = [] }) {
  if (!model || questions.length === 0) {
    return '';
  }
  const chips = questions.map(
    (question) => `
      <button
        type="button"
        class="embed__faq-chip"
        data-question="${escapeHtml(question)}"
        ${isStreaming ? 'disabled' : ''}
      >${escapeHtml(question)}</button>
    `,
  ).join('');

  return `
    <div class="embed__faq" role="group" aria-label="Часті запитання">
      ${chips}
    </div>
  `;
}

/** HTML джерел RAG у відповіді асистента. */
export function renderSources(sources) {
  if (!Array.isArray(sources) || sources.length === 0) {
    return '';
  }
  const seen = new Set();
  const items = [];
  sources.forEach((src) => {
    if (!src) return;
    const rawLabel = typeof src === 'string'
      ? src
      : (src.title || src.filename || src.source || '');
    const label = String(rawLabel).trim();
    if (!label) return;
    const rawUrl = typeof src === 'object' ? String(src.url || '').trim() : '';
    let safeUrl = '';
    if (rawUrl) {
      try {
        const parsed = new URL(rawUrl);
        if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
          safeUrl = parsed.toString();
        }
      } catch {
        safeUrl = '';
      }
    }
    const dedupeKey = `${label}|${safeUrl}`;
    if (seen.has(dedupeKey)) return;
    seen.add(dedupeKey);
    if (safeUrl) {
      items.push(
        `<li><a href="${escapeHtml(safeUrl)}" target="_blank" rel="noopener noreferrer" class="embed__link">${escapeHtml(label)}</a></li>`,
      );
    } else {
      items.push(`<li>${escapeHtml(label)}</li>`);
    }
  });
  if (items.length === 0) {
    return '';
  }
  return `
    <details class="embed__sources">
      <summary>Джерела (${items.length})</summary>
      <ul class="embed__sources-list">${items.join('')}</ul>
    </details>
  `;
}

/** HTML-розмітка списку повідомлень або екрану привітання. */
export function renderMessages({ messages = [], isStreaming = false, typedGreeting = '' }) {
  if (messages.length === 0) {
    return `
      <div class="embed__welcome" aria-live="off">
        ${wrapAssistantMessage(`
          <div class="embed__message embed__message--assistant">
            <span id="embed-greeting">${escapeHtml(typedGreeting)}</span><span
              id="embed-greeting-cursor"
              class="embed__cursor"
              aria-hidden="true"
            >|</span>
          </div>
        `)}
      </div>
    `;
  }

  const html = messages.map((msg, index) => {
    const safeRole = msg.role === 'user' ? 'user' : 'assistant';
    const isPendingAssistant = (
      isStreaming
      && index === messages.length - 1
      && safeRole === 'assistant'
      && !msg.content.trim()
    );

    if (isPendingAssistant) {
      return wrapAssistantMessage(renderTypingIndicator());
    }

    const bubble = `
      <div class="embed__message embed__message--${safeRole}">
        ${formatMessageContent(msg.content, safeRole)}
        ${safeRole === 'assistant' && !isStreaming ? renderSources(msg.sources) : ''}
        ${safeRole === 'assistant' && msg.needsHandoff
          ? '<div class="embed__handoff">Якщо відповідь не допомогла — зверніться до підтримки курсу.</div>'
          : ''}
        ${safeRole === 'assistant' && msg.logId && msg.feedbackToken && !isStreaming
          ? `<div class="embed__feedback" data-log-id="${escapeHtml(String(msg.logId))}" data-feedback-token="${escapeHtml(msg.feedbackToken)}">
              <button type="button" class="embed__feedback-btn" data-feedback="up" aria-label="Корисна відповідь" aria-pressed="${msg.feedback === 'up' ? 'true' : 'false'}">👍</button>
              <button type="button" class="embed__feedback-btn" data-feedback="down" aria-label="Некорисна відповідь" aria-pressed="${msg.feedback === 'down' ? 'true' : 'false'}">👎</button>
              ${!msg.needsHandoff
                ? '<button type="button" class="embed__feedback-btn" data-handoff="1" aria-label="Запросити допомогу людини">До людини</button>'
                : ''}
            </div>`
          : ''}
      </div>
    `;
    if (safeRole === 'assistant') {
      return wrapAssistantMessage(bubble);
    }
    return bubble;
  }).join('');

  const lastMessage = messages[messages.length - 1];
  const showStandaloneTyping = isStreaming && lastMessage?.role !== 'assistant';

  const typing = showStandaloneTyping
    ? wrapAssistantMessage(renderTypingIndicator())
    : '';

  return html + typing;
}

/** HTML заголовка віджета. */
export function renderHeader({ config, workspace, canClear = false }) {
  return `
    <header class="embed__header">
      <div>
        <div class="embed__title">${escapeHtml(config?.title || 'Підтримка')}</div>
        ${workspace ? `<div class="embed__subtitle">${escapeHtml(workspace.name)}</div>` : ''}
      </div>
      <div class="embed__header-actions">
        ${canClear
          ? `<button
              type="button"
              class="embed__clear"
              aria-label="Очистити історію"
              title="Очистити історію"
            ><svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor" aria-hidden="true"><path d="M6 19c0 1.1.9 2 2 2h8c1.1 0 2-.9 2-2V7H6v12zM19 4h-3.5l-1-1h-5l-1 1H5v2h14V4z"/></svg></button>`
          : ''}
        <button type="button" class="embed__close" aria-label="Закрити">×</button>
      </div>
    </header>
  `;
}

/** HTML блоку статусу віджета. */
export function renderStatus({ config, workspace, model, initError }) {
  const isError = !workspace || !model;
  return `
    <div
      class="embed__status ${isError ? 'embed__status--error' : ''}"
      id="embed-status"
      ${isError ? 'role="alert"' : ''}
    >
      ${getEmbedStatusText(config, workspace, model, initError)}
    </div>
  `;
}

/** Повний HTML каркас embed-чату. */
export function renderEmbedLayout(state) {
  const {
    config,
    workspace,
    model,
    initError,
    messages = [],
    isStreaming = false,
    typedGreeting = '',
    questions = [],
  } = state;

  if (!config) {
    return '<div class="embed__status">Завантаження…</div>';
  }

  return `
    <div class="embed">
      ${renderHeader({ config, workspace, canClear: messages.length > 0 && !isStreaming })}
      ${renderStatus({ config, workspace, model, initError })}
      <div class="embed__messages" id="embed-messages" role="log" aria-live="polite">
        ${renderMessages({ messages, isStreaming, typedGreeting })}
      </div>
      <div class="embed__footer">
        ${renderFaqCloud({ model, isStreaming, questions })}
        <form class="embed__input-row" id="embed-form">
          <textarea
            id="embed-input"
            rows="1"
            aria-label="Текст повідомлення"
            placeholder="Напишіть повідомлення…"
            ${!model || isStreaming ? 'disabled' : ''}
          ></textarea>
          ${isStreaming
            ? `<button
                type="button"
                id="embed-stop"
                class="embed__stop"
                aria-label="Зупинити генерацію відповіді"
              >Зупинити</button>`
            : `<button type="submit" class="embed__send" ${!model ? 'disabled' : ''}>
                Надіслати
              </button>`}
        </form>
      </div>
    </div>
  `;
}

/** Застосувати колір теми до CSS Custom Properties. */
export function applyThemeColor(color) {
  if (typeof document === 'undefined') {
    return;
  }
  const sanitized = sanitizeColor(color);
  document.documentElement.style.setProperty('--color-primary', sanitized);
  document.documentElement.style.setProperty('--color-user', sanitized);
  document.documentElement.style.setProperty('--color-on-primary', computeOnPrimaryColor(sanitized));
}

/** Перевірка близькості скролу до низу. */
export function isNearBottom(container, threshold = 80) {
  if (!container) {
    return false;
  }
  const distance = container.scrollHeight - container.scrollTop - container.clientHeight;
  return distance <= threshold;
}

/** Прокрутка контейнера до низу. */
export function scrollToBottom(container) {
  if (container) {
    container.scrollTop = container.scrollHeight;
  }
}

/** Дописати текст у останню бульбашку асистента зі збереженням stick-to-bottom. */
export function appendAssistantText(container, text) {
  if (!container) {
    return false;
  }
  if (container.querySelector('.embed__typing')) {
    return false;
  }
  const bubbles = container.querySelectorAll('.embed__message--assistant');
  const last = bubbles[bubbles.length - 1];
  if (!last) {
    return false;
  }
  const shouldScroll = isNearBottom(container);
  last.insertAdjacentText('beforeend', text);
  if (shouldScroll) {
    scrollToBottom(container);
  }
  return true;
}

/** Підключити обробники кліків на часті запитання. */
export function attachFaqListeners(root, onSelectQuestion) {
  root?.querySelectorAll('.embed__faq-chip').forEach((button) => {
    button.addEventListener('click', () => {
      onSelectQuestion(button.dataset.question || button.textContent || '');
    });
  });
}

/** Підключити обробники оцінок 👍 / 👎 / «До людини». */
export function attachFeedbackListeners(container, onFeedback) {
  container?.querySelectorAll('.embed__feedback').forEach((block) => {
    block.onclick = (event) => {
      const parsed = readEmbedFeedbackClick(event.target, block);
      if (!parsed) {
        return;
      }
      onFeedback(parsed.logId, parsed.payload, parsed.feedbackToken);
    };
  });
}
