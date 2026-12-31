// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from '../../api/client';
import QuickGapAnswerModal from './QuickGapAnswerModal';

describe('QuickGapAnswerModal', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('renders nothing when gap is null', () => {
    const { container } = render(
      <QuickGapAnswerModal gap={null} workspaceId={1} onClose={vi.fn()} onSaved={vi.fn()} />,
    );
    expect(container.firstChild).toBeNull();
  });

  it('uploads RAG markdown, adds Golden QA case, and resolves gap on submit', async () => {
    const uploadSpy = vi.spyOn(api, 'uploadWorkspaceDocument').mockResolvedValue({ id: 9 });
    const goldenSpy = vi.spyOn(api, 'createWorkspaceGoldenCase').mockResolvedValue({ id: 12 });
    const resolveSpy = vi.spyOn(api, 'resolveKnowledgeGap').mockResolvedValue({});
    const onSaved = vi.fn();
    const onClose = vi.fn();
    const gap = { id: 42, prompt: 'Як отримати сертифікат?' };

    render(
      <QuickGapAnswerModal gap={gap} workspaceId={5} onClose={onClose} onSaved={onSaved} />,
    );

    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(screen.getByText('Як отримати сертифікат?')).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Еталонна відповідь (буде проіндексована у RAG)'), {
      target: { value: 'Наберіть 60% балів у фінальному тесті.' },
    });
    fireEvent.change(screen.getByLabelText('Ключове слово для Golden QA (опційно)'), {
      target: { value: '60% балів' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Зберегти та вирішити' }));

    await waitFor(() => {
      expect(uploadSpy).toHaveBeenCalledWith(5, expect.any(File));
      expect(goldenSpy).toHaveBeenCalledWith(5, {
        question: 'Як отримати сертифікат?',
        expected_document: 'faq-gap-42.md',
        expected_keyword: '60% балів',
      });
      expect(resolveSpy).toHaveBeenCalledWith(5, 42, true);
      expect(onSaved).toHaveBeenCalledWith(gap);
      expect(onClose).toHaveBeenCalledTimes(1);
    });
  });

  it('skips Golden QA creation when checkbox is unchecked and shows alert on error', async () => {
    vi.spyOn(api, 'uploadWorkspaceDocument').mockRejectedValue(new Error('Upload failed'));
    const goldenSpy = vi.spyOn(api, 'createWorkspaceGoldenCase').mockResolvedValue({});
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

    render(
      <QuickGapAnswerModal
        gap={{ id: 7, prompt: 'Де розклад?' }}
        workspaceId={3}
        onClose={vi.fn()}
        onSaved={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole('checkbox'));
    fireEvent.change(screen.getByLabelText('Еталонна відповідь (буде проіндексована у RAG)'), {
      target: { value: 'У вкладці Розклад.' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Зберегти та вирішити' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Upload failed');
    expect(goldenSpy).not.toHaveBeenCalled();
    expect(consoleSpy).toHaveBeenCalled();
  });

  it('prevents double-submit while saving and closes on Escape key', async () => {
    let resolveUpload;
    const pendingUpload = new Promise((resolve) => {
      resolveUpload = resolve;
    });
    const uploadSpy = vi.spyOn(api, 'uploadWorkspaceDocument').mockReturnValue(pendingUpload);
    vi.spyOn(api, 'createWorkspaceGoldenCase').mockResolvedValue({ id: 1 });
    vi.spyOn(api, 'resolveKnowledgeGap').mockResolvedValue({});
    const onClose = vi.fn();

    render(
      <QuickGapAnswerModal
        gap={{ id: 8, prompt: 'Коли іспит?' }}
        workspaceId={2}
        onClose={onClose}
        onSaved={vi.fn()}
      />,
    );

    fireEvent.change(screen.getByLabelText('Еталонна відповідь (буде проіндексована у RAG)'), {
      target: { value: 'Іспит у пʼятницю.' },
    });
    const submitBtn = screen.getByRole('button', { name: 'Зберегти та вирішити' });
    fireEvent.click(submitBtn);
    fireEvent.click(submitBtn);

    expect(uploadSpy).toHaveBeenCalledTimes(1);
    expect(submitBtn).toBeDisabled();

    // Escape is ignored while saving is in progress
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).not.toHaveBeenCalled();

    resolveUpload({ id: 1 });
    await waitFor(() => {
      expect(submitBtn).not.toBeDisabled();
    });

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).toHaveBeenCalled();
  });
});
