import { safeJson as sharedSafeJson } from '../utils/safeJson.js';

/** Привітання embed-віджета при відкритті. */
export const EMBED_GREETING = 'Вітаю! Я Помічник на платформі Зрозуміло!';

export const MAX_PERSISTED_MESSAGES = 40;

/** Необоротний короткий хеш токена (FNV-1a), щоб не зберігати сирий widgetToken у ключі. */
function _hashToken(token) {
  let hash = 0x811c9dc5;
  for (let i = 0; i < token.length; i += 1) {
    hash ^= token.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16);
}

/** Ключ sessionStorage для збереження історії діалогу за хешем токена і курсом. */
export function getSessionStorageKey(config) {
  const token = String(config?.widgetToken || '').trim();
  if (!token) {
    return '';
  }
  const courseId = String(config?.openedxCourseId || '').trim();
  return `zrozumiloai_embed_history:${_hashToken(token)}:${courseId}`;
}

export function loadPersistedMessages(config, storage) {
  const key = getSessionStorageKey(config);
  if (!key) {
    return [];
  }
  try {
    const targetStorage = storage === undefined ? window.sessionStorage : storage;
    if (!targetStorage) {
      return [];
    }
    const raw = targetStorage.getItem(key);
    if (!raw) {
      return [];
    }
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) {
      return [];
    }
    return parsed
      .filter((m) => m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string')
      .slice(-MAX_PERSISTED_MESSAGES);
  } catch (err) {
    console.warn('[ZrozumiloAI Embed] Не вдалося прочитати історію із sessionStorage:', err);
    return [];
  }
}

export function savePersistedMessages(config, messages, storage) {
  const key = getSessionStorageKey(config);
  if (!key) {
    return;
  }
  try {
    const targetStorage = storage === undefined ? window.sessionStorage : storage;
    if (!targetStorage) {
      return;
    }
    const clean = (Array.isArray(messages) ? messages : [])
      .filter((m) => m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string' && m.content.trim())
      .slice(-MAX_PERSISTED_MESSAGES)
      .map(({ role, content }) => ({ role, content }));
    targetStorage.setItem(key, JSON.stringify(clean));
  } catch (err) {
    console.warn('[ZrozumiloAI Embed] Не вдалося зберегти історію в sessionStorage:', err);
  }
}

export function clearPersistedMessages(config, storage) {
  const key = getSessionStorageKey(config);
  if (!key) {
    return;
  }
  try {
    const targetStorage = storage === undefined ? window.sessionStorage : storage;
    targetStorage?.removeItem(key);
  } catch (err) {
    console.warn('[ZrozumiloAI Embed] Не вдалося очистити історію в sessionStorage:', err);
  }
}

/** Часті запитання у хмарі швидких кнопок embed-чату. */
export const EMBED_FAQ_QUESTIONS = [
  'Як зареєструватися?',
  'Як отримати сертифікат?',
  'Чи має Зрозуміло! акредитацію або ліцензію?',
];

/** Дозволити лише hex-колір для CSS custom properties. */
export function sanitizeColor(color) {
  const value = String(color || '').trim();
  if (/^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(value)) {
    return value;
  }
  return '#0D9E96';
}

/** Екранування HTML для безпечного рендеру тексту. */
export function escapeHtml(text) {
  if (text == null || text === '') {
    return '';
  }
  return String(text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** Підтримка **жирного** тексту в відповідях асистента. */
export function formatBoldTextHtml(text) {
  if (!text) {
    return '';
  }
  const escaped = escapeHtml(text);
  return escaped.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
}

/** Безпечне форматування базового Markdown (код, посилання, жирний, списки) для відповідей асистента. */
export function formatAssistantMarkdownHtml(text) {
  if (!text) {
    return '';
  }
  const safeInput = String(text).replace(/[\uFFF0\uFFF1]/g, '');
  const escaped = escapeHtml(safeInput);
  const codeTokens = [];
  const withCodePlaceholders = escaped.replace(/`([^`\n]+?)`/g, (_, code) => {
    const token = `\uFFF0CODE_${codeTokens.length}\uFFF1`;
    codeTokens.push(`<code class="embed__code">${code}</code>`);
    return token;
  });

  const linkTokens = [];
  const withLinks = withCodePlaceholders.replace(
    /\[([^\]]+?)\]\((https?:\/\/[^\s()\uFFF0\uFFF1]+(?:\([^\s()\uFFF0\uFFF1]*\)[^\s()\uFFF0\uFFF1]*)*)\)/g,
    (_, label, url) => {
      const token = `\uFFF0LINK_${linkTokens.length}\uFFF1`;
      linkTokens.push(
        `<a class="embed__link" href="${url}" target="_blank" rel="noopener noreferrer">${label}</a>`,
      );
      return token;
    },
  );
  const withBold = withLinks.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
  const withBullets = withBold.replace(/^[-*]\s+(.+)$/gm, '<span class="embed__bullet">• $1</span>');

  return withBullets
    .replace(/\uFFF0LINK_(\d+)\uFFF1/g, (_, idx) => linkTokens[Number(idx)] ?? '')
    .replace(/\uFFF0CODE_(\d+)\uFFF1/g, (_, idx) => codeTokens[Number(idx)] ?? '');
}

/** Форматування вмісту повідомлення залежно від ролі. */
export function formatMessageContent(text, role) {
  if (role === 'assistant') {
    return formatAssistantMarkdownHtml(text);
  }
  return escapeHtml(text);
}

export { truncateText } from '../utils/text.js';

/** Безпечний парсинг JSON з fetch Response (для embed API). */
export const safeJson = (response, fallback = {}) => sharedSafeJson(response, fallback);

/** Перевірка, що рядок містить лише ISO-8859-1 (ByteString) символи (код <= 255). */
export function isIso88591(str) {
  if (typeof str !== 'string') return true;
  for (let i = 0; i < str.length; i++) {
    if (str.charCodeAt(i) > 255) return false;
  }
  return true;
}

/** Текст Authorization для widget token. */
export function buildAuthHeader(config) {
  if (!config?.widgetToken) {
    return '';
  }
  const token = String(config.widgetToken).trim();
  if (!isIso88591(token)) {
    return '';
  }
  return `Widget-Token ${token}`;
}

/** Текст статусу embed-чату залежно від workspace/model. */
export function getEmbedStatusText(config, workspace, model, initError = '') {
  if (initError) {
    return escapeHtml(initError);
  }
  if (!config) {
    return '';
  }
  if (!workspace) {
    return 'Widget token недійсний або workspace недоступний.';
  }
  if (!model) {
    return 'Модель не налаштована для цього workspace.';
  }
  return `Модель: ${escapeHtml(model)}`;
}

/**
 * Розбір кліку по feedback-кнопці embed.
 * Повертає null, якщо клік не по кнопці або немає log id.
 */
export function readEmbedFeedbackClick(target, block) {
  const btn = target?.closest?.('[data-feedback],[data-handoff]');
  if (!btn || !block) {
    return null;
  }
  const logId = Number(block.getAttribute('data-log-id'));
  if (!logId) {
    return null;
  }
  const payload = {};
  if (btn.hasAttribute('data-feedback')) {
    payload.feedback = btn.getAttribute('data-feedback');
  }
  if (btn.hasAttribute('data-handoff')) {
    payload.needs_handoff = true;
  }
  if (!payload.feedback && !payload.needs_handoff) {
    return null;
  }
  const feedbackToken = block.dataset?.feedbackToken || block.getAttribute('data-feedback-token') || '';
  return { logId, payload, feedbackToken };
}
