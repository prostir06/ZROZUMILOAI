import { consumeSSE } from '../utils/sse.js';
import { buildAuthHeader, isIso88591, safeJson } from './utils.js';

const DEFAULT_EMBED_TIMEOUT_MS = 30000;

/** HTTP-запит до backend API. */
export async function apiRequest(config, path, options = {}) {
  let controller = null;
  let timerId = null;
  if (!options.signal && typeof AbortController !== 'undefined') {
    controller = new AbortController();
    timerId = setTimeout(() => {
      controller.abort(new DOMException('Request timeout', 'TimeoutError'));
    }, DEFAULT_EMBED_TIMEOUT_MS);
  }
  try {
    const authHeader = buildAuthHeader(config);
    const headers = {
      'Content-Type': 'application/json',
      ...(authHeader ? { Authorization: authHeader } : {}),
      ...options.headers,
    };
    for (const [key, value] of Object.entries(headers)) {
      if (!isIso88591(key) || !isIso88591(value)) {
        delete headers[key];
      }
    }
    const response = await fetch(`${config.apiUrl}${path}`, {
      ...options,
      headers,
      signal: options.signal || controller?.signal,
    });
    return response;
  } catch (error) {
    if (error?.name === 'AbortError') {
      throw error;
    }
    throw new Error(error.message || 'Помилка мережі');
  } finally {
    if (timerId !== null) {
      clearTimeout(timerId);
    }
  }
}

/** Завантажити workspace і модель за Widget-Token. */
export async function fetchWorkspaceConfig(config) {
  if (!config) {
    return { workspace: null, model: '', initError: 'Конфігурація відсутня' };
  }

  if (!config.widgetToken) {
    return { workspace: null, model: '', initError: 'Потрібен data-widget-token.' };
  }

  if (!isIso88591(config.widgetToken)) {
    return {
      workspace: null,
      model: '',
      initError: 'Некоректний токен: токен містить неприпустимі не-ASCII символи. Будь ласка, замініть кириличний плейсхолдер у data-widget-token на дійсний токен із панелі Workspaces.',
    };
  }
  const response = await apiRequest(config, '/widget/config/');
  if (!response.ok) {
    const error = await safeJson(response);
    return {
      workspace: null,
      model: '',
      initError: error.error || error.detail || `Помилка конфігурації (${response.status})`,
    };
  }
  const data = await safeJson(response);
  const workspace = data.workspace || null;
  if (workspace) {
    workspace.greeting = data.greeting || '';
    workspace.faq_questions = data.faq_questions || [];
  }
  const model = data.model || workspace?.model_names?.[0] || '';
  const initError = !workspace ? 'Widget token недійсний або workspace недоступний.' : '';
  return { workspace, model, initError };
}

/** SSE-стрімінг відповіді чату. */
export async function sendChatMessageStream({
  config,
  workspace,
  messages,
  onChunk,
  signal,
}) {
  if (!config?.widgetToken) {
    throw new Error('Потрібен data-widget-token');
  }
  if (!workspace?.id) {
    throw new Error('Workspace не завантажено');
  }

  const body = { stream: true, messages };

  if (config.openedxCourseId) {
    body.openedx_course_id = config.openedxCourseId;
  }

  const response = await apiRequest(config, '/widget/chat/', {
    method: 'POST',
    body: JSON.stringify(body),
    signal,
  });

  if (!response.ok) {
    const error = await safeJson(response);
    const err = new Error(error.error || error.detail || 'Помилка чату');
    err.code = error.code || '';
    throw err;
  }

  await consumeSSE(response, onChunk, { signal, inactivityTimeoutMs: 90000 });
}

/** Надіслати feedback з embed через Widget-Token. */
export async function sendFeedback({ config, logId, payload, feedbackToken }) {
  const body = feedbackToken
    ? { ...payload, feedback_token: feedbackToken }
    : payload;
  const response = await apiRequest(config, `/widget/logs/${logId}/feedback/`, {
    method: 'POST',
    body: JSON.stringify(body),
  });
  if (!response.ok) {
    const error = await safeJson(response, {});
    throw new Error(error.error || error.detail || 'Не вдалося надіслати відгук');
  }
  return response;
}
