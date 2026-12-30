import { safeJson } from '../utils/safeJson.js';

function extractTelegramMutationError(error, fallback) {
  if (!error) return fallback;
  if (typeof error === 'string') return error;
  if (Array.isArray(error)) return error[0] || fallback;
  const fieldMsg = error.token?.[0]
    || error.name?.[0]
    || error.workspace?.[0]
    || (typeof error.detail === 'string' ? error.detail : null)
    || (typeof error.error === 'string' ? error.error : null);
  if (fieldMsg) return fieldMsg;
  if (typeof error === 'object') {
    const first = Object.values(error).flat()[0];
    if (typeof first === 'string') return first;
  }
  return fallback;
}

async function parseJsonOrThrow(response) {
  const data = await safeJson(response, null);
  if (data === null) {
    throw new Error('Некоректна відповідь сервера (очікувався JSON)');
  }
  return data;
}

export const telegramApiMethods = {
  async getTelegramBots() {
    const response = await this.request('/telegram-bots/');
    if (!response.ok) {
      const error = await safeJson(response, {});
      throw new Error(extractTelegramMutationError(error, 'Не вдалося отримати список телеграм-ботів'));
    }
    return parseJsonOrThrow(response);
  },

  async createTelegramBot(data) {
    const response = await this.request('/telegram-bots/', {
      method: 'POST',
      body: JSON.stringify(data),
    });
    if (!response.ok) {
      const error = await safeJson(response, {});
      throw new Error(extractTelegramMutationError(error, 'Не вдалося створити телеграм-бота'));
    }
    return parseJsonOrThrow(response);
  },

  async updateTelegramBot(botId, data) {
    const response = await this.request(`/telegram-bots/${botId}/`, {
      method: 'PATCH',
      body: JSON.stringify(data),
    });
    if (!response.ok) {
      const error = await safeJson(response, {});
      throw new Error(extractTelegramMutationError(error, 'Не вдалося оновити телеграм-бота'));
    }
    return parseJsonOrThrow(response);
  },

  async deleteTelegramBot(botId) {
    const response = await this.request(`/telegram-bots/${botId}/`, {
      method: 'DELETE',
    });
    if (!response.ok) {
      const error = await safeJson(response, {});
      throw new Error(extractTelegramMutationError(error, 'Не вдалося видалити телеграм-бота'));
    }
    return true;
  },

  async verifyTelegramBot(botId) {
    const response = await this.request(`/telegram-bots/${botId}/verify/`, {
      method: 'POST',
    });
    if (!response.ok) {
      const error = await safeJson(response, {});
      throw new Error(extractTelegramMutationError(error, 'Не вдалося перевірити токен телеграм-бота'));
    }
    return parseJsonOrThrow(response);
  },

  async setTelegramBotWebhook(botId, publicBaseUrl) {
    const response = await this.request(`/telegram-bots/${botId}/set-webhook/`, {
      method: 'POST',
      body: JSON.stringify(publicBaseUrl ? { public_base_url: publicBaseUrl } : {}),
    });
    if (!response.ok) {
      const error = await safeJson(response, {});
      throw new Error(extractTelegramMutationError(error, 'Не вдалося увімкнути Telegram Webhook'));
    }
    return parseJsonOrThrow(response);
  },

  async deleteTelegramBotWebhook(botId) {
    const response = await this.request(`/telegram-bots/${botId}/delete-webhook/`, {
      method: 'POST',
    });
    if (!response.ok) {
      const error = await safeJson(response, {});
      throw new Error(extractTelegramMutationError(error, 'Не вдалося перемкнути бота на Polling'));
    }
    return parseJsonOrThrow(response);
  },
};
