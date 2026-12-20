import { consumeSSE } from '../utils/sse.js';
import { buildAuthHeader, isIso88591, safeJson } from './utils.js';

/** HTTP-запит до backend API. */
export async function apiRequest(config, path, options = {}) {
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
    });
    return response;
  } catch (error) {
    if (error?.name === 'AbortError') {
      throw error;
    }
    throw new Error(error.message || 'Помилка мережі');
  }
}

/** Завантажити workspace і модель за токеном або API-ключем. */
export async function fetchWorkspaceConfig(config) {
  if (!config) {
    return { workspace: null, model: '', initError: 'Конфігурація відсутня' };
  }

  if (config.widgetToken) {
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

  if (config.apiKey && !isIso88591(config.apiKey)) {
    return {
      workspace: null,
      model: '',
      initError: 'Некоректний API-ключ: містить неприпустимі не-ASCII символи.',
    };
  }

  const response = await apiRequest(config, '/workspaces/my/');
  if (!response.ok) {
    const error = await safeJson(response);
    return {
      workspace: null,
      model: '',
      initError: error.error || error.detail || `Помилка завантаження workspace (${response.status})`,
    };
  }

  const workspaces = await safeJson(response, []);
  const workspace = Array.isArray(workspaces)
    ? (workspaces.find((item) => item.name === config.workspaceName) || null)
    : null;
  const model = workspace?.model_names?.[0] || '';
  const initError = !workspace ? `Workspace «${config.workspaceName}» не знайдено.` : '';
  return { workspace, model, initError };
}

/** SSE-стрімінг відповіді чату. */
export async function sendChatMessageStream({
  config,
  workspace,
  model,
  messages,
  onChunk,
  signal,
}) {
  if (!workspace?.id && !config?.widgetToken) {
    throw new Error('Workspace не завантажено');
  }

  const chatPath = config.widgetToken ? '/widget/chat/' : '/ollama/chat/';
  const body = config.widgetToken
    ? { stream: true, messages }
    : {
      model,
      workspace_id: workspace.id,
      stream: true,
      messages,
    };

  if (config.openedxCourseId) {
    body.openedx_course_id = config.openedxCourseId;
  }

  const response = await apiRequest(config, chatPath, {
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

  await consumeSSE(response, onChunk, { signal });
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
