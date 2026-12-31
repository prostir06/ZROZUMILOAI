/**
 * Embed-чат у iframe: отримує конфіг від widget.js, керує станом та взаємодією.
 */
import { formatChatError } from '../utils/chatError.js';
import './embed.css';
import { createEmbedState } from './embed-state.js';
import { fetchWorkspaceConfig, sendChatMessageStream, sendFeedback } from './embed-api.js';
import { clearPersistedMessages, loadPersistedMessages, savePersistedMessages } from './utils.js';
import {
  appendAssistantText,
  applyThemeColor,
  attachFaqListeners,
  attachFeedbackListeners,
  isNearBottom,
  renderEmbedLayout,
  renderMessages,
  scrollToBottom,
} from './embed-dom.js';

const root = document.getElementById('embed-root');
const CONFIG_TIMEOUT_MS = 15000;

const store = createEmbedState();
let typewriterTimer = null;
let activeStreamController = null;

/** Перервати активну генерацію відповіді. */
function handleStop() {
  activeStreamController?.abort();
}

/** Зупинити анімацію «друкування» привітання. */
function stopGreetingTypewriter() {
  if (typewriterTimer) {
    clearInterval(typewriterTimer);
    typewriterTimer = null;
  }
}

/** Оновити текст привітання в DOM без повного render. */
function updateGreetingElement() {
  const greetingEl = root?.querySelector('#embed-greeting');
  const cursorEl = root?.querySelector('#embed-greeting-cursor');
  const typedGreeting = store.getState().typedGreeting;
  const fullGreeting = store.getGreetingText();

  if (greetingEl) {
    greetingEl.textContent = typedGreeting;
  }
  if (cursorEl) {
    cursorEl.hidden = typedGreeting.length >= fullGreeting.length;
  }
}

/** Ефект друкування привітання при відкритті форми. */
function startGreetingTypewriter() {
  const greeting = store.getGreetingText();
  const state = store.getState();
  if (
    typewriterTimer
    || state.messages.length > 0
    || !state.model
    || state.typedGreeting.length >= greeting.length
  ) {
    return;
  }

  const prefersReducedMotion = typeof window !== 'undefined'
    && window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches;
  if (prefersReducedMotion) {
    store.setState({ typedGreeting: greeting });
    updateGreetingElement();
    return;
  }

  store.setState({ typedGreeting: '' });
  let index = 0;
  typewriterTimer = setInterval(() => {
    if (index >= greeting.length) {
      stopGreetingTypewriter();
      updateGreetingElement();
      return;
    }
    store.setState((prev) => ({ typedGreeting: prev.typedGreeting + greeting[index] }));
    index += 1;
    updateGreetingElement();
  }, 28);
}

/** Оновлення лише блоку повідомлень (без повного render). */
function updateMessages() {
  const container = root?.querySelector('#embed-messages');
  if (!container) {
    return;
  }

  const wasNearBottom = isNearBottom(container);
  const state = store.getState();

  container.innerHTML = renderMessages({
    messages: state.messages,
    isStreaming: state.isStreaming,
    typedGreeting: state.typedGreeting,
  });

  if (wasNearBottom) {
    scrollToBottom(container);
  }

  attachFeedbackListeners(container, handleFeedback);
}

const pendingFeedbackIds = new Set();

/** Надіслати feedback з embed через Widget-Token. */
async function handleFeedback(logId, payload, feedbackToken) {
  if (pendingFeedbackIds.has(logId)) {
    return;
  }
  pendingFeedbackIds.add(logId);
  let block = null;
  try {
    const escapedLogId = typeof CSS !== 'undefined' && typeof CSS.escape === 'function'
      ? CSS.escape(String(logId))
      : String(logId).replace(/["\\]/g, '\\$&');
    block = root?.querySelector(`.embed__feedback[data-log-id="${escapedLogId}"]`);
    block?.querySelectorAll('button').forEach((btn) => {
      btn.disabled = true;
    });
    await sendFeedback({
      config: store.getState().config,
      logId,
      payload,
      feedbackToken,
    });
    store.updateFeedback(logId, payload);
    savePersistedMessages(store.getState().config, store.getState().messages);
    updateMessages();
    const statusEl = root?.querySelector('#embed-status');
    if (statusEl && statusEl.classList.contains('embed__status--error')) {
      statusEl.className = 'embed__status';
      statusEl.removeAttribute('role');
      statusEl.textContent = '';
    }
  } catch (err) {
    console.error('[ZrozumiloAI Embed] feedback error:', err);
    const statusEl = root?.querySelector('#embed-status');
    if (statusEl) {
      statusEl.className = 'embed__status embed__status--error';
      statusEl.setAttribute('role', 'alert');
      statusEl.textContent = err.message || 'Не вдалося надіслати відгук.';
    }
  } finally {
    pendingFeedbackIds.delete(logId);
    block?.querySelectorAll('button').forEach((btn) => {
      btn.disabled = false;
    });
  }
}

/** Повний перерендер UI embed-чату. */
function render() {
  if (!root) {
    return;
  }

  const state = store.getState();
  root.innerHTML = renderEmbedLayout({
    ...state,
    questions: store.getFaqQuestions(),
  });

  if (!state.config) {
    return;
  }

  root.querySelector('.embed__close')?.addEventListener('click', () => {
    const targetOrigin = store.getState().trustedOrigin || '*';
    window.parent.postMessage({ type: 'zrozumiloai-close' }, targetOrigin);
  });

  root.querySelector('.embed__clear')?.addEventListener('click', () => {
    activeStreamController?.abort();
    activeStreamController = null;
    stopGreetingTypewriter();
    clearPersistedMessages(store.getState().config);
    store.setState({
      messages: [],
      isStreaming: false,
      typedGreeting: '',
    });
    render();
    root?.querySelector('#embed-input')?.focus();
  });

  const form = root.querySelector('#embed-form');
  const input = root.querySelector('#embed-input');

  root.querySelector('#embed-stop')?.addEventListener('click', handleStop);

  form?.addEventListener('submit', (event) => {
    event.preventDefault();
    handleSend(input?.value || '');
  });

  input?.addEventListener('input', () => {
    input.style.height = 'auto';
    input.style.height = `${Math.min(input.scrollHeight, 120)}px`;
  });

  input?.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
      event.preventDefault();
      form?.requestSubmit();
    }
  });

  attachFaqListeners(root, (question) => handleSend(question));
  attachFeedbackListeners(root.querySelector('#embed-messages'), handleFeedback);

  if (state.messages.length === 0 && state.model) {
    updateGreetingElement();
    if (state.typedGreeting.length < store.getGreetingText().length && !typewriterTimer) {
      startGreetingTypewriter();
    }
  }

  scrollToBottom(root.querySelector('#embed-messages'));
}

/** Обробка надсилання повідомлення користувачем. */
async function handleSend(text) {
  const content = text.trim();
  const state = store.getState();
  if (!content || !state.model || !state.workspace || state.isStreaming) {
    return;
  }

  stopGreetingTypewriter();
  store.setState({ typedGreeting: store.getGreetingText() });

  store.addMessage({ role: 'user', content });
  savePersistedMessages(store.getState().config, store.getState().messages);
  store.setState({ isStreaming: true });
  render();

  const chatMessages = store.getState().messages
    .filter((msg) => String(msg?.content || '').trim().length > 0)
    .map((msg) => ({ role: msg.role, content: msg.content }));
  store.addMessage({ role: 'assistant', content: '' });
  updateMessages();

  const container = root?.querySelector('#embed-messages');
  const controller = new AbortController();
  activeStreamController = controller;

  try {
    await sendChatMessageStream({
      config: store.getState().config,
      workspace: store.getState().workspace,
      model: store.getState().model,
      messages: chatMessages,
      signal: controller.signal,
      onChunk: (chunk) => {
        if (activeStreamController !== controller) {
          return;
        }
        if (chunk.message?.content) {
          store.updateLastAssistantMessage((msg) => ({
            content: msg.content + chunk.message.content,
          }));
          const appended = appendAssistantText(container, chunk.message.content);
          if (!appended) {
            updateMessages();
          }
        }
        if (chunk.error) {
          store.updateLastAssistantMessage({ content: `Помилка: ${chunk.error}` });
          updateMessages();
        }
        if (
          Array.isArray(chunk.sources) && chunk.sources.length > 0
          || chunk.log_id != null
          || typeof chunk.needs_handoff === 'boolean'
          || (typeof chunk.feedback_token === 'string' && chunk.feedback_token)
        ) {
          store.updateLastAssistantMessage({
            ...(Array.isArray(chunk.sources) && chunk.sources.length > 0
              ? { sources: chunk.sources }
              : {}),
            ...(chunk.log_id != null ? { logId: chunk.log_id } : {}),
            ...(typeof chunk.needs_handoff === 'boolean'
              ? { needsHandoff: chunk.needs_handoff }
              : {}),
            ...(typeof chunk.feedback_token === 'string' && chunk.feedback_token
              ? { feedbackToken: chunk.feedback_token }
              : {}),
          });
          updateMessages();
        }
      },
    });
  } catch (err) {
    if (activeStreamController !== controller) {
      return;
    }
    if (err?.name === 'AbortError') {
      const lastMsg = store.getState().messages.at(-1);
      if (lastMsg?.role === 'assistant' && !lastMsg.content.trim()) {
        store.setState((prev) => ({
          messages: prev.messages.slice(0, -1),
        }));
      }
      return;
    }
    console.error('[ZrozumiloAI Embed] Streaming error:', err);
    store.updateLastAssistantMessage({ content: formatChatError(err) });
    updateMessages();
  } finally {
    const isCurrentStream = activeStreamController === controller;
    if (isCurrentStream) {
      activeStreamController = null;
      const currentMessages = store.getState().messages;
      const lastMsg = currentMessages.at(-1);
      if (lastMsg?.role === 'assistant' && !String(lastMsg.content || '').trim()) {
        store.setState({
          messages: currentMessages.slice(0, -1),
          isStreaming: false,
        });
      } else {
        store.setState({ isStreaming: false });
      }
      savePersistedMessages(store.getState().config, store.getState().messages);
      render();
      root?.querySelector('#embed-input')?.focus();
    }
  }
}

/** Обмежити apiUrl поточним origin, щоб не приймати підміну хоста через postMessage. */
function normalizeEmbedConfig(nextConfig) {
  const safeInput = nextConfig && typeof nextConfig === 'object' ? nextConfig : {};
  const currentOrigin = window.location.origin;
  const defaultApiUrl = `${currentOrigin}/api`;
  const rawApiUrl = safeInput.apiUrl;
  let safeApiUrl = defaultApiUrl;
  if (rawApiUrl) {
    try {
      const parsed = new URL(rawApiUrl, currentOrigin);
      if (parsed.origin === currentOrigin) {
        safeApiUrl = parsed.toString().replace(/\/$/, '');
      }
    } catch (err) {
      console.warn('[ZrozumiloAI Embed] Invalid apiUrl, using default:', err);
      safeApiUrl = defaultApiUrl;
    }
  }
  return { ...safeInput, apiUrl: safeApiUrl };
}

let configSeq = 0;
let appliedConfigKey = '';
let appliedBaseConfigKey = '';

function getBaseConfigKey(cfg) {
  const rest = { ...(cfg || {}) };
  delete rest.openedxCourseId;
  return JSON.stringify(rest);
}

/** Застосувати конфіг від батьківського віджета. */
async function applyConfig(nextConfig) {
  const safeConfig = normalizeEmbedConfig(nextConfig);
  const configKey = JSON.stringify(safeConfig);
  const baseConfigKey = getBaseConfigKey(safeConfig);
  const prevState = store.getState();

  if (prevState.config && configKey === appliedConfigKey) {
    return;
  }

  // Якщо змінився лише openedxCourseId — перемикаємо контекст без повторного GET /api/widget/config/.
  if (prevState.config && prevState.workspace && baseConfigKey === appliedBaseConfigKey) {
    appliedConfigKey = configKey;
    if (prevState.messages.length > 0) {
      savePersistedMessages(prevState.config, prevState.messages);
    }
    activeStreamController?.abort();
    activeStreamController = null;
    stopGreetingTypewriter();
    const persistedMessages = loadPersistedMessages(safeConfig);
    store.setState({
      config: safeConfig,
      messages: persistedMessages,
      isStreaming: false,
      typedGreeting: '',
    });
    render();
    if (store.getState().model) {
      root?.querySelector('#embed-input')?.focus();
    }
    return;
  }

  appliedConfigKey = configKey;
  appliedBaseConfigKey = baseConfigKey;
  const seq = ++configSeq;

  if (prevState.config && prevState.messages.length > 0) {
    savePersistedMessages(prevState.config, prevState.messages);
  }
  activeStreamController?.abort();
  activeStreamController = null;
  stopGreetingTypewriter();
  applyThemeColor(safeConfig.color);
  const persistedMessages = loadPersistedMessages(safeConfig);
  store.setState({
    config: safeConfig,
    workspace: null,
    model: '',
    initError: '',
    messages: persistedMessages,
    isStreaming: false,
    typedGreeting: '',
  });

  render();
  try {
    const { workspace, model, initError } = await fetchWorkspaceConfig(safeConfig);
    if (seq !== configSeq) return;
    store.setState({ workspace, model, initError });
  } catch (err) {
    if (seq !== configSeq) return;
    store.setState({
      workspace: null,
      model: '',
      initError: err.message || 'Помилка ініціалізації чату',
    });
    console.error('[ZrozumiloAI Embed] fetchWorkspaceConfig error:', err);
  }
  if (seq !== configSeq) return;
  render();
  if (store.getState().model) {
    root?.querySelector('#embed-input')?.focus();
  }
}

/** Слухач postMessage: приймає конфіг або фокус лише від батьківського вікна та довіреного origin. */
window.addEventListener('message', (event) => {
  if (event.source !== window.parent) {
    return;
  }
  const trustedOrigin = store.getState().trustedOrigin;
  if (event.data?.type === 'zrozumiloai-focus') {
    if (trustedOrigin && event.origin !== trustedOrigin) {
      return;
    }
    root?.querySelector('#embed-input')?.focus();
    return;
  }
  if (event.data?.type !== 'zrozumiloai-config') {
    return;
  }
  if (trustedOrigin && event.origin !== trustedOrigin) {
    return;
  }
  store.setState({ trustedOrigin: event.origin });
  applyConfig(event.data.config).catch((err) => {
    console.error('[ZrozumiloAI Embed] applyConfig:', err);
  });
});

function notifyReady() {
  window.parent.postMessage({ type: 'zrozumiloai-ready' }, '*');
}

document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') {
    const targetOrigin = store.getState().trustedOrigin || '*';
    window.parent.postMessage({ type: 'zrozumiloai-close' }, targetOrigin);
  }
});

notifyReady();
render();

// Повторні запити конфігу, поки widget.js не відповість.
const readyRetry = setInterval(() => {
  if (store.getState().config) {
    clearInterval(readyRetry);
    return;
  }
  notifyReady();
}, 500);

// Таймаут, якщо конфіг не надійшов від widget.js.
setTimeout(() => {
  clearInterval(readyRetry);
  if (!store.getState().config && root) {
    root.innerHTML = '<div class="embed__status embed__status--error">Не вдалося завантажити конфігурацію чату.</div>';
  }
}, CONFIG_TIMEOUT_MS);
