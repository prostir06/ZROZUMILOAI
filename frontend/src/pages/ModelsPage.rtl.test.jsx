// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from '../api/client';
import { NotificationProvider } from '../context/NotificationContext';
import ModelsPage from './ModelsPage';

function renderModelsPage() {
  return render(
    <NotificationProvider>
      <ModelsPage />
    </NotificationProvider>,
  );
}

describe('ModelsPage', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('aborts active pullModelStream controller on unmount', async () => {
    vi.spyOn(api, 'getModels').mockResolvedValue({ models: [] });
    const controller = new AbortController();
    const abortSpy = vi.spyOn(controller, 'abort');
    const pullSpy = vi.spyOn(api, 'pullModelStream').mockReturnValue(controller);

    const { unmount } = renderModelsPage();

    await waitFor(() => {
      expect(screen.getByPlaceholderText('Назва моделі, напр. llama3.2')).toBeInTheDocument();
    });

    fireEvent.change(screen.getByPlaceholderText('Назва моделі, напр. llama3.2'), {
      target: { value: 'llama3.2' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Завантажити' }));

    expect(pullSpy).toHaveBeenCalledWith('llama3.2', expect.any(Function));
    expect(abortSpy).not.toHaveBeenCalled();

    unmount();
    expect(abortSpy).toHaveBeenCalledTimes(1);
  });

  it('tracks SSE pull progress and reloads models when pull finishes', async () => {
    const getModelsSpy = vi
      .spyOn(api, 'getModels')
      .mockResolvedValueOnce({ models: [] })
      .mockResolvedValueOnce({
        models: [
          {
            name: 'llama3.2',
            size: 1024 * 1024 * 1024,
            modified_at: '2026-12-20T12:00:00Z',
          },
        ],
      });

    let streamCallback;
    vi.spyOn(api, 'pullModelStream').mockImplementation((_name, cb) => {
      streamCallback = cb;
      return new AbortController();
    });

    renderModelsPage();

    await waitFor(() => {
      expect(screen.getByText('Моделі не знайдено. Завантажте першу модель.')).toBeInTheDocument();
    });

    const input = screen.getByPlaceholderText('Назва моделі, напр. llama3.2');
    fireEvent.change(input, { target: { value: 'llama3.2' } });
    fireEvent.click(screen.getByRole('button', { name: 'Завантажити' }));

    expect(screen.getByRole('progressbar', { name: 'Прогрес завантаження моделі' })).toHaveTextContent(
      'Початок завантаження...',
    );

    act(() => {
      streamCallback({ status: 'downloading', completed: 50, total: 100 });
    });
    const progressbar = screen.getByRole('progressbar');
    expect(progressbar).toHaveTextContent('downloading: 50%');
    expect(progressbar).toHaveAttribute('aria-valuemin', '0');
    expect(progressbar).toHaveAttribute('aria-valuemax', '100');
    expect(progressbar).toHaveAttribute('aria-valuenow', '50');
    expect(progressbar).toHaveAttribute('aria-valuetext', 'downloading: 50%');

    await act(async () => {
      streamCallback({ status: 'done' });
    });

    await waitFor(() => {
      expect(getModelsSpy).toHaveBeenCalledTimes(2);
      expect(screen.getByText('llama3.2')).toBeInTheDocument();
    });
    expect(screen.queryByRole('progressbar')).not.toBeInTheDocument();
    expect(input).toHaveValue('');
  });

  it('cancels active model pull when clicking Скасувати', async () => {
    vi.spyOn(api, 'getModels').mockResolvedValue({ models: [] });
    const controller = new AbortController();
    const abortSpy = vi.spyOn(controller, 'abort');
    vi.spyOn(api, 'pullModelStream').mockReturnValue(controller);

    renderModelsPage();

    await waitFor(() => {
      expect(screen.getByPlaceholderText('Назва моделі, напр. llama3.2')).toBeInTheDocument();
    });

    fireEvent.change(screen.getByPlaceholderText('Назва моделі, напр. llama3.2'), {
      target: { value: 'llama3.2' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Завантажити' }));

    const cancelBtn = screen.getByRole('button', { name: 'Скасувати' });
    expect(cancelBtn).toBeInTheDocument();
    fireEvent.click(cancelBtn);

    expect(abortSpy).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('progressbar')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Скасувати' })).not.toBeInTheDocument();
  });

  it('confirms model deletion via ConfirmDialog and respects cancel', async () => {
    const getModelsSpy = vi.spyOn(api, 'getModels').mockResolvedValue({
      models: [
        {
          name: 'qwen2.5:7b',
          size: 4 * 1024 * 1024 * 1024,
          modified_at: '2026-12-20T12:00:00Z',
        },
      ],
    });
    const deleteSpy = vi.spyOn(api, 'deleteModel').mockResolvedValue({});

    renderModelsPage();

    await waitFor(() => {
      expect(screen.getByText('qwen2.5:7b')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Видалити' }));
    let dialog = await screen.findByRole('alertdialog');
    expect(within(dialog).getByText('Видалити модель "qwen2.5:7b"?')).toBeInTheDocument();

    fireEvent.click(within(dialog).getByRole('button', { name: 'Скасувати' }));
    await waitFor(() => {
      expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    });
    expect(deleteSpy).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Видалити' }));
    dialog = await screen.findByRole('alertdialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Видалити' }));

    await waitFor(() => {
      expect(deleteSpy).toHaveBeenCalledWith('qwen2.5:7b');
    });
    expect(getModelsSpy).toHaveBeenCalledTimes(2);
  });
});
