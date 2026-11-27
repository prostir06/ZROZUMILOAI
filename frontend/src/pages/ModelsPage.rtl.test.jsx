// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from '../api/client';
import ModelsPage from './ModelsPage';

describe('ModelsPage pull stream lifecycle', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.spyOn(api, 'getModels').mockResolvedValue({ models: [] });
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('aborts active pullModelStream controller on unmount', async () => {
    const controller = new AbortController();
    const abortSpy = vi.spyOn(controller, 'abort');
    const pullSpy = vi.spyOn(api, 'pullModelStream').mockReturnValue(controller);

    const { unmount } = render(<ModelsPage />);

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
});
