import { downloadBlobResponse } from '../utils/download.js';
import { safeJson } from '../utils/safeJson.js';

export const backupApiMethods = {
  async getBackups() {
    const response = await this.request('/backups/');
    if (!response.ok) {
      const error = await safeJson(response, {});
      throw new Error(error.error || 'Не вдалося отримати резервні копії');
    }
    return response.json();
  },

  async createBackup() {
    const response = await this.request('/backups/', { method: 'POST' });
    if (!response.ok) {
      const error = await safeJson(response, {});
      throw new Error(error.error || 'Не вдалося створити резервну копію');
    }
    return response.json();
  },

  async getBackupTaskStatus(taskId) {
    const response = await this.request(`/backups/tasks/${encodeURIComponent(taskId)}/`);
    if (!response.ok) {
      const error = await safeJson(response, {});
      throw new Error(error.error || 'Не вдалося перевірити статус backup');
    }
    return response.json();
  },

  async deleteBackup(filename) {
    const response = await this.request(
      `/backups/${encodeURIComponent(filename)}/`,
      { method: 'DELETE' },
    );
    if (!response.ok) {
      const error = await safeJson(response, {});
      throw new Error(error.error || 'Не вдалося видалити резервну копію');
    }
    return response.json();
  },

  async downloadBackup(filename) {
    const response = await this.request(
      `/backups/${encodeURIComponent(filename)}/download/`,
    );

    if (!response.ok) {
      throw new Error('Не вдалося завантажити резервну копію');
    }

    await downloadBlobResponse(response, filename);
  },
};
