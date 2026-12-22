// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import DocumentsRagSection from './DocumentsRagSection';

vi.mock('./RagPlayground', () => ({
  default: ({ workspaceId }) => <div data-testid="rag-playground">Playground:{workspaceId}</div>,
}));

vi.mock('./RagGoldenSet', () => ({
  default: ({ workspaceId }) => <div data-testid="rag-golden-set">GoldenSet:{workspaceId}</div>,
}));

describe('DocumentsRagSection', () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('renders empty state and handles file upload', () => {
    const onUpload = vi.fn();
    render(
      <DocumentsRagSection
        workspaceId={7}
        documents={[]}
        ragStats={null}
        uploadingDocument={false}
        onUpload={onUpload}
        onRetry={vi.fn()}
        onDelete={vi.fn()}
        onReindexFailed={vi.fn()}
      />,
    );

    expect(screen.getByText('Ще немає документів для RAG.')).toBeInTheDocument();
    expect(screen.getByTestId('rag-playground')).toHaveTextContent('Playground:7');
    expect(screen.getByTestId('rag-golden-set')).toHaveTextContent('GoldenSet:7');

    const fileInput = screen.getByLabelText('Завантажити файл');
    const file = new File(['hello rag'], 'guide.txt', { type: 'text/plain' });
    fireEvent.change(fileInput, { target: { files: [file] } });
    expect(onUpload).toHaveBeenCalledTimes(1);
  });

  it('renders uploading state with disabled file input', () => {
    render(
      <DocumentsRagSection
        workspaceId={7}
        documents={[]}
        ragStats={null}
        uploadingDocument
        onUpload={vi.fn()}
        onRetry={vi.fn()}
        onDelete={vi.fn()}
        onReindexFailed={vi.fn()}
      />,
    );

    expect(screen.getByLabelText('Завантажити файл')).toBeDisabled();
    expect(screen.getByText('Індексація документа…')).toBeInTheDocument();
  });

  it('renders ragStats, document statuses, and triggers retry/delete/reindexFailed callbacks', () => {
    const onRetry = vi.fn();
    const onDelete = vi.fn();
    const onReindexFailed = vi.fn();

    render(
      <DocumentsRagSection
        workspaceId={7}
        documents={[
          {
            id: 10,
            original_filename: 'syllabus.pdf',
            status: 'ready',
            chunk_count: 12,
            created_at: '2026-12-20T10:00:00Z',
          },
          {
            id: 11,
            original_filename: 'notes.md',
            status: 'processing',
            chunk_count: 0,
            created_at: '2026-12-20T10:05:00Z',
          },
          {
            id: 12,
            original_filename: 'broken.docx',
            status: 'failed',
            error_message: 'Corrupted archive',
            chunk_count: 0,
            created_at: '2026-12-20T10:10:00Z',
          },
        ]}
        ragStats={{
          documents_ready: 1,
          documents_total: 3,
          chunks_total: 12,
          documents_failed: 1,
        }}
        uploadingDocument={false}
        onUpload={vi.fn()}
        onRetry={onRetry}
        onDelete={onDelete}
        onReindexFailed={onReindexFailed}
      />,
    );

    expect(screen.getByText(/RAG: 1\/3 готово, 12 фрагментів, помилок: 1/)).toBeInTheDocument();
    expect(screen.getByText('Готовий')).toBeInTheDocument();
    expect(screen.getByText('Обробка')).toBeInTheDocument();
    expect(screen.getByText('Помилка')).toBeInTheDocument();
    expect(screen.getByText('Corrupted archive')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Повторити всі failed' }));
    expect(onReindexFailed).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: 'Повторити' }));
    expect(onRetry).toHaveBeenCalledWith(12);

    const deleteButtons = screen.getAllByRole('button', { name: 'Видалити' });
    expect(deleteButtons).toHaveLength(3);
    fireEvent.click(deleteButtons[0]);
    expect(onDelete).toHaveBeenCalledWith(10, 'syllabus.pdf');
  });
});
