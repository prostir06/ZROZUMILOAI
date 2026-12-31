import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../../api/client';
import { useNotifications } from '../../context/NotificationContext';

/**
 * Manages workspace RAG documents, stats, upload/delete/retry/reindex actions,
 * and visibility-aware polling for documents in `processing` state.
 */
export function useWorkspaceDocuments({ editingId, setError }) {
  const { confirm } = useNotifications();
  const [documents, setDocuments] = useState([]);
  const [uploadingDocument, setUploadingDocument] = useState(false);
  const [ragStats, setRagStats] = useState(null);
  const requestSeqRef = useRef(0);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const loadRagStats = useCallback(async (workspaceId) => {
    try {
      return await api.getWorkspaceRagStats(workspaceId);
    } catch (err) {
      console.error('Failed to load RAG stats:', err);
      return null;
    }
  }, []);

  const loadDocuments = useCallback(async (workspaceId) => {
    const seq = ++requestSeqRef.current;
    try {
      const [docs, stats] = await Promise.all([
        api.getWorkspaceDocuments(workspaceId),
        loadRagStats(workspaceId),
      ]);
      if (!mountedRef.current || seq !== requestSeqRef.current) {
        return true;
      }
      setDocuments(docs);
      setRagStats(stats);
      return true;
    } catch (err) {
      if (!mountedRef.current || seq !== requestSeqRef.current) {
        return false;
      }
      console.error('Failed to load workspace documents:', err);
      setError?.(err.message || 'Не вдалося завантажити документи');
      setDocuments([]);
      setRagStats(null);
      return false;
    }
  }, [loadRagStats, setError]);

  const hasProcessing = documents.some((doc) => doc.status === 'processing');
  const hasProcessingRef = useRef(hasProcessing);
  hasProcessingRef.current = hasProcessing;

  // Polling processing status after async ingest (pauses when tab is hidden).
  useEffect(() => {
    if (!editingId || !hasProcessing) {
      return undefined;
    }

    const poll = () => {
      if (typeof document !== 'undefined' && document.hidden) {
        return;
      }
      if (hasProcessingRef.current) {
        loadDocuments(editingId);
      }
    };

    const timer = setInterval(poll, 2500);

    const handleVisibilityChange = () => {
      if (typeof document !== 'undefined' && !document.hidden && hasProcessingRef.current) {
        loadDocuments(editingId);
      }
    };

    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', handleVisibilityChange);
    }

    return () => {
      clearInterval(timer);
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', handleVisibilityChange);
      }
    };
  }, [editingId, hasProcessing, loadDocuments]);

  const handleUploadDocument = useCallback(async (event) => {
    const file = event?.target?.files?.[0];
    if (!file || !editingId) return;

    setError?.('');
    setUploadingDocument(true);
    try {
      await api.uploadWorkspaceDocument(editingId, file);
      await loadDocuments(editingId);
    } catch (err) {
      console.error('Failed to upload workspace document:', err);
      setError?.(err.message || 'Помилка завантаження документа');
    } finally {
      setUploadingDocument(false);
      if (event?.target) {
        event.target.value = '';
      }
    }
  }, [editingId, loadDocuments, setError]);

  const handleDeleteDocument = useCallback(async (documentId, filename) => {
    if (!editingId) return;
    const confirmed = await confirm({
      title: 'Видалити документ',
      message: `Видалити документ "${filename}"?`,
      confirmLabel: 'Видалити',
      danger: true,
    });
    if (!confirmed) {
      return;
    }
    setError?.('');
    try {
      await api.deleteWorkspaceDocument(editingId, documentId);
      loadDocuments(editingId);
    } catch (err) {
      console.error('Failed to delete workspace document:', err);
      setError?.(err.message || 'Помилка видалення документа');
    }
  }, [confirm, editingId, loadDocuments, setError]);

  const handleRetryDocument = useCallback(async (documentId) => {
    if (!editingId) return;
    setError?.('');
    try {
      await api.retryWorkspaceDocument(editingId, documentId);
      await loadDocuments(editingId);
    } catch (err) {
      console.error('Failed to retry document index:', err);
      setError?.(err.message || 'Помилка повторної індексації');
    }
  }, [editingId, loadDocuments, setError]);

  const handleReindexFailed = useCallback(async () => {
    if (!editingId) return;
    setError?.('');
    try {
      await api.reindexFailedWorkspaceDocuments(editingId);
      await loadDocuments(editingId);
    } catch (err) {
      console.error('Failed to reindex failed documents:', err);
      setError?.(err.message || 'Помилка reindex');
    }
  }, [editingId, loadDocuments, setError]);

  return {
    documents,
    setDocuments,
    uploadingDocument,
    ragStats,
    setRagStats,
    loadDocuments,
    loadRagStats,
    handleUploadDocument,
    handleDeleteDocument,
    handleRetryDocument,
    handleReindexFailed,
  };
}

export default useWorkspaceDocuments;
