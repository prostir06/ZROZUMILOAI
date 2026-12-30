// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from '../api/client';
import TelegramBotsPage from './TelegramBotsPage';

const SAMPLE_WORKSPACES = [
  { id: 10, name: 'Курс лідерства' },
  { id: 20, name: 'Фінансова грамотність' },
];

const INITIAL_BOT = {
  id: 1,
  name: 'Бот підтримки',
  bot_username: 'support_bot',
  token_masked: '123456:***abcd',
  workspace: 10,
  workspace_name: 'Курс лідерства',
  is_active: true,
  last_poll_at: null,
  last_error: '',
};

describe('TelegramBotsPage RTL interactions', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.spyOn(api, 'getTelegramBots').mockResolvedValue([INITIAL_BOT]);
    vi.spyOn(api, 'getWorkspaces').mockResolvedValue(SAMPLE_WORKSPACES);
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('loads and displays bots table and creates a new bot via modal', async () => {
    const createSpy = vi.spyOn(api, 'createTelegramBot').mockResolvedValue({
      id: 2,
      name: 'Новий бот',
      bot_username: 'new_course_bot',
      token_masked: '999888:***wxyz',
      workspace: 20,
      workspace_name: 'Фінансова грамотність',
      is_active: true,
      last_poll_at: null,
      last_error: '',
    });

    render(<TelegramBotsPage />);

    expect(await screen.findByText('Бот підтримки')).toBeInTheDocument();
    expect(screen.getByText('@support_bot')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Додати бота/i }));
    expect(screen.getByRole('dialog')).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Назва'), { target: { value: 'Новий бот' } });
    fireEvent.change(screen.getByLabelText('Токен бота'), { target: { value: '999888:XYZ' } });
    fireEvent.change(screen.getByLabelText('Workspace'), { target: { value: '20' } });

    fireEvent.submit(screen.getByRole('button', { name: 'Створити' }).closest('form'));

    await waitFor(() => {
      expect(createSpy).toHaveBeenCalledWith({
        name: 'Новий бот',
        token: '999888:XYZ',
        workspace: 20,
        is_active: true,
      });
    });

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.getByText('Новий бот')).toBeInTheDocument();
    expect(screen.getByText('Бота "Новий бот" успішно створено')).toBeInTheDocument();
  });

  it('edits bot without token, verifies token, and deletes bot on confirmation', async () => {
    const updateSpy = vi.spyOn(api, 'updateTelegramBot').mockResolvedValue({
      ...INITIAL_BOT,
      name: 'Оновлений бот',
    });
    const verifySpy = vi.spyOn(api, 'verifyTelegramBot').mockResolvedValue({
      ...INITIAL_BOT,
      name: 'Оновлений бот',
      bot_username: 'verified_bot',
    });
    const deleteSpy = vi.spyOn(api, 'deleteTelegramBot').mockResolvedValue(true);
    vi.spyOn(window, 'confirm').mockReturnValue(true);

    render(<TelegramBotsPage />);
    expect(await screen.findByText('Бот підтримки')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Редагувати' }));
    expect(screen.getByRole('dialog')).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Назва'), { target: { value: 'Оновлений бот' } });
    fireEvent.submit(screen.getByRole('button', { name: 'Зберегти' }).closest('form'));

    await waitFor(() => {
      expect(updateSpy).toHaveBeenCalledWith(1, {
        name: 'Оновлений бот',
        workspace: 10,
        is_active: true,
      });
    });
    expect(screen.getByText('Оновлений бот')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Перевірити' }));
    await waitFor(() => {
      expect(verifySpy).toHaveBeenCalledWith(1);
      expect(screen.getByText('@verified_bot')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Видалити' }));
    await waitFor(() => {
      expect(deleteSpy).toHaveBeenCalledWith(1);
      expect(screen.queryByText('Оновлений бот')).not.toBeInTheDocument();
    });
  });

  it('logs error and renders alert when initial bots load fails', async () => {
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(api, 'getTelegramBots').mockRejectedValue(new Error('Сервер недоступний'));

    render(<TelegramBotsPage />);

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent('Сервер недоступний');
    });
    expect(errSpy).toHaveBeenCalled();
    errSpy.mockRestore();
  });

  it('toggles Telegram bot between Polling and Webhook modes', async () => {
    const setWebhookSpy = vi.spyOn(api, 'setTelegramBotWebhook').mockResolvedValue({
      ...INITIAL_BOT,
      delivery_mode: 'webhook',
      webhook_url: 'https://chat.example.com/api/telegram/webhook/1/',
    });
    const deleteWebhookSpy = vi.spyOn(api, 'deleteTelegramBotWebhook').mockResolvedValue({
      ...INITIAL_BOT,
      delivery_mode: 'polling',
      webhook_url: '',
    });

    render(<TelegramBotsPage />);
    expect(await screen.findByText('Бот підтримки')).toBeInTheDocument();
    expect(screen.getByText('Polling')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Webhook' }));
    await waitFor(() => {
      expect(setWebhookSpy).toHaveBeenCalledWith(1, window.location.origin);
      expect(screen.getByText('Webhook активний')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: 'На Polling' }));
    await waitFor(() => {
      expect(deleteWebhookSpy).toHaveBeenCalledWith(1);
      expect(screen.getByText('Polling')).toBeInTheDocument();
    });
  });
});
