// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from '../../api/client';
import RagGoldenSet from './RagGoldenSet';

describe('RagGoldenSet RTL interactions', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('loads golden cases on mount and renders empty state when none exist', async () => {
    const getSpy = vi.spyOn(api, 'getWorkspaceGoldenCases').mockResolvedValue([]);

    render(
      <RagGoldenSet
        workspaceId={12}
        documents={[
          { id: 1, original_filename: 'syllabus.pdf' },
          { id: 2, original_filename: 'syllabus.pdf' },
          { id: 3, original_filename: 'faq.md' },
        ]}
      />,
    );

    await waitFor(() => {
      expect(getSpy).toHaveBeenCalledWith(12);
    });

    expect(
      await screen.findByText('Додайте перший еталон, щоб перевіряти якість RAG після змін документів.'),
    ).toBeInTheDocument();

    const datalist = document.getElementById('golden-docs-12');
    expect(datalist).not.toBeNull();
    expect(datalist.querySelectorAll('option')).toHaveLength(2);
  });

  it('creates a new golden case and appends it to the list', async () => {
    vi.spyOn(api, 'getWorkspaceGoldenCases').mockResolvedValue([
      {
        id: 1,
        question: 'Який прохідний бал?',
        expected_document: 'syllabus.pdf',
        expected_keyword: '70%',
      },
    ]);

    const createSpy = vi.spyOn(api, 'createWorkspaceGoldenCase').mockResolvedValue({
      id: 2,
      question: 'Де отримати сертифікат?',
      expected_document: 'faq.md',
      expected_keyword: 'кабінет',
    });

    render(<RagGoldenSet workspaceId={12} documents={[]} />);

    expect(await screen.findByText('Який прохідний бал?')).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Еталонне запитання'), {
      target: { value: '  Де отримати сертифікат?  ' },
    });
    fireEvent.change(screen.getByLabelText('Очікуваний документ'), {
      target: { value: '  faq.md  ' },
    });
    fireEvent.change(screen.getByLabelText('Ключова фраза'), {
      target: { value: '  кабінет  ' },
    });

    fireEvent.click(screen.getByRole('button', { name: '+ Додати еталон' }));

    await waitFor(() => {
      expect(createSpy).toHaveBeenCalledWith(12, {
        question: 'Де отримати сертифікат?',
        expected_document: 'faq.md',
        expected_keyword: 'кабінет',
      });
    });

    expect(await screen.findByText('Де отримати сертифікат?')).toBeInTheDocument();
    expect(screen.getByText('faq.md')).toBeInTheDocument();
    expect(screen.getByText('кабінет')).toBeInTheDocument();
    expect(screen.getByLabelText('Еталонне запитання')).toHaveValue('');
  });

  it('deletes a golden case from the list', async () => {
    vi.spyOn(api, 'getWorkspaceGoldenCases').mockResolvedValue([
      {
        id: 101,
        question: 'Перше еталонне запитання',
        expected_document: 'doc1.pdf',
        expected_keyword: '',
      },
      {
        id: 102,
        question: 'Друге еталонне запитання',
        expected_document: 'doc2.pdf',
        expected_keyword: '',
      },
    ]);

    const deleteSpy = vi.spyOn(api, 'deleteWorkspaceGoldenCase').mockResolvedValue(true);
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true);

    render(<RagGoldenSet workspaceId={12} documents={[]} />);

    expect(await screen.findByText('Перше еталонне запитання')).toBeInTheDocument();
    const deleteButtons = screen.getAllByRole('button', { name: 'Видалити' });
    fireEvent.click(deleteButtons[0]);
    expect(confirmSpy).toHaveBeenCalledTimes(1);
    expect(deleteSpy).not.toHaveBeenCalled();

    fireEvent.click(deleteButtons[0]);
    expect(confirmSpy).toHaveBeenCalledTimes(2);

    await waitFor(() => {
      expect(deleteSpy).toHaveBeenCalledWith(12, 101);
    });

    await waitFor(() => {
      expect(screen.queryByText('Перше еталонне запитання')).not.toBeInTheDocument();
    });
    expect(screen.getByText('Друге еталонне запитання')).toBeInTheDocument();
  });

  it('runs Golden QA evaluation and renders KPIs and pass/fail badges', async () => {
    vi.spyOn(api, 'getWorkspaceGoldenCases').mockResolvedValue([
      {
        id: 1,
        question: 'Питання 1',
        expected_document: 'syllabus.pdf',
        expected_keyword: '70%',
      },
      {
        id: 2,
        question: 'Питання 2',
        expected_document: 'rules.pdf',
        expected_keyword: '',
      },
    ]);

    const runSpy = vi.spyOn(api, 'runWorkspaceGoldenEval').mockResolvedValue({
      top_k: 3,
      hit_rate: 0.5,
      mrr: 0.25,
      passed: 1,
      total: 2,
      elapsed_ms: 85,
      cases: [
        {
          id: 1,
          passed: true,
          matched_rank: 2,
          top_document: 'syllabus.pdf',
        },
        {
          id: 2,
          passed: false,
          matched_rank: null,
          top_document: 'other.pdf',
        },
      ],
    });

    render(<RagGoldenSet workspaceId={12} documents={[]} />);

    expect(await screen.findByText('Питання 1')).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Глибина перевірки Golden QA'), {
      target: { value: '3' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Перевірити якість RAG' }));

    await waitFor(() => {
      expect(runSpy).toHaveBeenCalledWith(12, { topK: 3 });
    });

    const kpiBox = await screen.findByLabelText('Результати Golden QA');
    expect(within(kpiBox).getByText('Hit@3: 50%')).toBeInTheDocument();
    expect(within(kpiBox).getByText('MRR: 0.25')).toBeInTheDocument();
    expect(within(kpiBox).getByText('Пройдено: 1/2')).toBeInTheDocument();
    expect(within(kpiBox).getByText('Час: 85 мс')).toBeInTheDocument();

    expect(screen.getByText('✓ Ранг #2')).toBeInTheDocument();
    expect(screen.getByText('✗ Не знайдено')).toBeInTheDocument();
    expect(screen.getByText('Знайдено: other.pdf')).toBeInTheDocument();
  });
});
