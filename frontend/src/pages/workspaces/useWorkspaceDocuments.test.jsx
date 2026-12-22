// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from '../../api/client';
import * as NotificationContextModule from '../../context/NotificationContext';
import { useWorkspaceDocuments } from './useWorkspaceDocuments';

describe('useWorkspaceDocuments', () => {
  let confirmMock;
  let setErrorMock;

  beforeEach(() => {
    vi.restoreAllMocks();
    confirmMock = vi.fn().mockResolvedValue(true);
    setErrorMock = vi.fn();
    vi.spyOn(NotificationContextModule, 'useNotifications').mockReturnValue({
      confirm: confirmMock,
      notify: vi.fn(),
    });
    vi.spyOn(api, 'getWorkspaceDocuments').mockResolvedValue([
      { id: 1, original_filename: 'doc.txt', status: 'ready', chunk_count: 3 },
    ]);
    vi.spyOn(api, 'getWorkspaceRagStats').mockResolvedValue({
      documents_ready: 1,
      documents_total: 1,
      chunks_total: 3,
      documents_failed: 0,
    });
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('uploads document, reloads documents/stats, and clears file input value', async () => {
    const uploadSpy = vi.spyOn(api, 'uploadWorkspaceDocument').mockResolvedValue({ id: 2 });
    const { result } = renderHook(() =>
      useWorkspaceDocuments({ editingId: 5, setError: setErrorMock }),
    );

    const file = new File(['content'], 'manual.txt', { type: 'text/plain' });
    const event = { target: { files: [file], value: 'C:\\fakepath\\manual.txt' } };

    await act(async () => {
      await result.current.handleUploadDocument(event);
    });

    expect(uploadSpy).toHaveBeenCalledWith(5, file);
    expect(api.getWorkspaceDocuments).toHaveBeenCalledWith(5);
    expect(api.getWorkspaceRagStats).toHaveBeenCalledWith(5);
    expect(event.target.value).toBe('');
    expect(result.current.uploadingDocument).toBe(false);
    expect(result.current.documents).toHaveLength(1);
    expect(result.current.ragStats.chunks_total).toBe(3);
  });

  it('handles retry and reindexFailed actions', async () => {
    const retrySpy = vi.spyOn(api, 'retryWorkspaceDocument').mockResolvedValue({});
    const reindexSpy = vi.spyOn(api, 'reindexFailedWorkspaceDocuments').mockResolvedValue({});
    const { result } = renderHook(() =>
      useWorkspaceDocuments({ editingId: 5, setError: setErrorMock }),
    );

    await act(async () => {
      await result.current.handleRetryDocument(11);
      await result.current.handleReindexFailed();
    });

    expect(retrySpy).toHaveBeenCalledWith(5, 11);
    expect(reindexSpy).toHaveBeenCalledWith(5);
    expect(api.getWorkspaceDocuments).toHaveBeenCalledTimes(2);
  });

  it('skips deletion when confirm returns false and deletes when confirmed', async () => {
    const deleteSpy = vi.spyOn(api, 'deleteWorkspaceDocument').mockResolvedValue({});
    const { result } = renderHook(() =>
      useWorkspaceDocuments({ editingId: 5, setError: setErrorMock }),
    );

    confirmMock.mockResolvedValueOnce(false);
    await act(async () => {
      await result.current.handleDeleteDocument(10, 'doc.txt');
    });
    expect(deleteSpy).not.toHaveBeenCalled();

    confirmMock.mockResolvedValueOnce(true);
    await act(async () => {
      await result.current.handleDeleteDocument(10, 'doc.txt');
    });
    expect(confirmMock).toHaveBeenCalledTimes(2);
    expect(deleteSpy).toHaveBeenCalledWith(5, 10);
    expect(api.getWorkspaceDocuments).toHaveBeenCalledWith(5);
  });
});
