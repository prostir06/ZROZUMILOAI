// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from '../../api/client';
import RagPlayground from './RagPlayground';

describe('RagPlayground RTL interactions', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('submits query with selected topK and renders summary and chunk cards', async () => {
    const searchSpy = vi.spyOn(api, 'testWorkspaceRagSearch').mockResolvedValue({
      query: 'Як отримати сертифікат?',
      top_k: 3,
      search_source: 'internal',
      elapsed_ms: 42,
      results: [
        {
          document_name: 'faq.pdf',
          chunk_index: 2,
          score: 0.874,
          content: 'Сертифікат формується автоматично після складання фінального тесту.',
        },
        {
          document_name: 'rules.md',
          chunk_index: null,
          score: 64.2,
          content: 'Мінімальний прохідний бал становить 70%.',
        },
      ],
    });

    render(<RagPlayground workspaceId={15} />);

    const input = screen.getByLabelText('Тестовий запит RAG');
    const select = screen.getByLabelText('Кількість фрагментів');
    const submitBtn = screen.getByRole('button', { name: 'Перевірити пошук' });

    expect(submitBtn).toBeDisabled();

    fireEvent.change(input, { target: { value: '  Як отримати сертифікат?  ' } });
    fireEvent.change(select, { target: { value: '3' } });
    expect(submitBtn).not.toBeDisabled();

    fireEvent.click(submitBtn);

    await waitFor(() => {
      expect(searchSpy).toHaveBeenCalledWith(15, {
        query: 'Як отримати сертифікат?',
        topK: 3,
      });
    });

    expect(await screen.findByText('Знайдено 2 · 42 мс · джерело: internal')).toBeInTheDocument();
    expect(screen.getByText('faq.pdf')).toBeInTheDocument();
    expect(screen.getByText('Чанк #2')).toBeInTheDocument();
    expect(screen.getByText('87%')).toBeInTheDocument();
    expect(
      screen.getByText('Сертифікат формується автоматично після складання фінального тесту.'),
    ).toBeInTheDocument();

    expect(screen.getByText('rules.md')).toBeInTheDocument();
    expect(screen.getByText('64%')).toBeInTheDocument();
    expect(screen.getByText('Мінімальний прохідний бал становить 70%.')).toBeInTheDocument();
  });

  it('renders empty-state message when no chunks are found', async () => {
    vi.spyOn(api, 'testWorkspaceRagSearch').mockResolvedValue({
      query: 'Невідома тема',
      top_k: 5,
      search_source: 'internal',
      elapsed_ms: 19,
      results: [],
    });

    render(<RagPlayground workspaceId={15} />);

    fireEvent.change(screen.getByLabelText('Тестовий запит RAG'), {
      target: { value: 'Невідома тема' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Перевірити пошук' }));

    expect(await screen.findByText('Знайдено 0 · 19 мс · джерело: internal')).toBeInTheDocument();
    expect(screen.getByText(/Нічого не знайдено/)).toBeInTheDocument();
  });

  it('renders alert when API request fails', async () => {
    vi.spyOn(api, 'testWorkspaceRagSearch').mockRejectedValue(
      new Error('Помилка підключення до Ollama'),
    );

    render(<RagPlayground workspaceId={15} />);

    fireEvent.change(screen.getByLabelText('Тестовий запит RAG'), {
      target: { value: 'Де знайти розклад?' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Перевірити пошук' }));

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Помилка підключення до Ollama');
  });

  it('resets state on workspaceId change and ignores stale in-flight responses', async () => {
    let resolveInFlight;
    const inFlightPromise = new Promise((resolve) => {
      resolveInFlight = resolve;
    });

    vi.spyOn(api, 'testWorkspaceRagSearch')
      .mockResolvedValueOnce({
        query: 'Перший запит',
        top_k: 5,
        search_source: 'internal',
        elapsed_ms: 11,
        results: [
          {
            document_name: 'old.txt',
            chunk_index: 0,
            score: 0.91,
            content: 'Старий фрагмент',
          },
        ],
      })
      .mockReturnValueOnce(inFlightPromise);

    const { rerender } = render(<RagPlayground workspaceId={10} />);

    const input = screen.getByLabelText('Тестовий запит RAG');
    fireEvent.change(input, { target: { value: 'Перший запит' } });
    fireEvent.click(screen.getByRole('button', { name: 'Перевірити пошук' }));

    expect(await screen.findByText('old.txt')).toBeInTheDocument();

    // Trigger a second in-flight request on workspace 10, then switch to workspace 20
    fireEvent.change(input, { target: { value: 'Запит у польоті' } });
    fireEvent.click(screen.getByRole('button', { name: 'Перевірити пошук' }));

    rerender(<RagPlayground workspaceId={20} />);

    expect(screen.getByLabelText('Тестовий запит RAG')).toHaveValue('');
    expect(screen.queryByText('old.txt')).not.toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();

    // Resolve stale response from workspace 10 — must be ignored
    resolveInFlight({
      query: 'Запит у польоті',
      top_k: 5,
      search_source: 'internal',
      elapsed_ms: 33,
      results: [
        {
          document_name: 'stale.txt',
          chunk_index: 1,
          score: 0.99,
          content: 'Застарілий фрагмент',
        },
      ],
    });

    await waitFor(() => {
      expect(screen.queryByText('stale.txt')).not.toBeInTheDocument();
    });
  });
});
